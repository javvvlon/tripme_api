#!/usr/bin/env bash
# First-time setup of an Ubuntu 24.04 VPS for the TripMe stack. Idempotent:
# every step checks the current state first, so re-running it is safe (and is
# how changes to this script or to deploy/systemd/ reach the server).
#
# Run as root from an uploaded copy of deploy/:
#   rsync -a deploy/ root@<ip>:/root/tripme-deploy/
#   ssh root@<ip> 'DEPLOY_PUBKEYS="$(cat)" bash /root/tripme-deploy/bootstrap.sh' \
#     < ~/.ssh/tripme_vps_deploy.pub
#
# DEPLOY_PUBKEYS may hold several keys, one per line (CI key + your own).
# Without it, root's authorized_keys are copied to the deploy user.
#
# Steps: packages -> timezone -> deploy user + keys -> SSH hardening (keys
# only, no root, no passwords) -> ufw 22/80/443 -> fail2ban ->
# unattended-upgrades (reboot 04:30 if needed) -> Docker Engine + compose
# plugin from download.docker.com -> 2 GB swapfile, swappiness 10 ->
# journald cap -> /opt/tripme layout -> weekly backup timer.
set -euo pipefail

DEPLOY_USER="${DEPLOY_USER:-deploy}"
TRIPME_DIR="${TRIPME_DIR:-/opt/tripme}"
TIMEZONE="${TIMEZONE:-Asia/Tashkent}"
SWAP_SIZE="${SWAP_SIZE:-2G}"
SWAPPINESS="${SWAPPINESS:-10}"
REBOOT_TIME="${REBOOT_TIME:-04:30}"
SRC_DIR="$(cd "$(dirname "$0")" && pwd)"

export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

step() { printf '\n==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# Write $2 to file $1 only when the content differs; return 0 if it changed.
put() {
  local file="$1" content="$2" mode="${3:-644}"
  if [ -f "$file" ] && [ "$(cat "$file")" = "$content" ]; then return 1; fi
  install -d "$(dirname "$file")"
  printf '%s\n' "$content" > "$file"
  chmod "$mode" "$file"
  return 0
}

[ "$(id -u)" = 0 ] || die "run as root"
# shellcheck disable=SC1091
. /etc/os-release
if [ "${ID:-}" != ubuntu ] || [ "${VERSION_ID:-}" != "24.04" ]; then
  [ "${FORCE:-0}" = 1 ] || die "expected Ubuntu 24.04, found ${PRETTY_NAME:-unknown} (FORCE=1 to continue)"
fi

step "packages"
apt-get update -q
apt-get install -yq --no-install-recommends \
  ca-certificates curl gnupg ufw fail2ban python3-systemd unattended-upgrades \
  apt-listchanges rsync age jq openssh-server sudo cron

step "timezone $TIMEZONE"
if [ "$(cat /etc/timezone 2>/dev/null)" != "$TIMEZONE" ]; then
  timedatectl set-timezone "$TIMEZONE" 2>/dev/null || {
    ln -sf "/usr/share/zoneinfo/$TIMEZONE" /etc/localtime
    echo "$TIMEZONE" > /etc/timezone
  }
fi
note "$(date)"

step "user $DEPLOY_USER"
if ! id -u "$DEPLOY_USER" >/dev/null 2>&1; then
  useradd -m -s /bin/bash "$DEPLOY_USER"
fi
# "*" = no password can ever match, but the account is not "locked", so key
# logins keep working whatever sshd's PAM setting is.
usermod -p '*' "$DEPLOY_USER"
put "/etc/sudoers.d/90-tripme-$DEPLOY_USER" "$DEPLOY_USER ALL=(ALL) NOPASSWD:ALL" 440 || true
visudo -cqf "/etc/sudoers.d/90-tripme-$DEPLOY_USER"

HOME_DIR="$(getent passwd "$DEPLOY_USER" | cut -d: -f6)"
AUTH_KEYS="$HOME_DIR/.ssh/authorized_keys"
install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$HOME_DIR/.ssh"
touch "$AUTH_KEYS"
KEYS="${DEPLOY_PUBKEYS:-}"
if [ -z "$KEYS" ] && [ -s /root/.ssh/authorized_keys ]; then
  KEYS="$(cat /root/.ssh/authorized_keys)"
  note "no DEPLOY_PUBKEYS given: copying root's authorized_keys"
fi
while IFS= read -r key; do
  case "$key" in ''|'#'*) continue ;; esac
  printf '%s\n' "$key" | ssh-keygen -l -f /dev/stdin >/dev/null 2>&1 || die "not a valid public key: ${key:0:40}..."
  grep -qxF "$key" "$AUTH_KEYS" || { printf '%s\n' "$key" >> "$AUTH_KEYS"; note "added key ${key:0:30}... ${key##* }"; }
done <<<"$KEYS"
chown "$DEPLOY_USER:$DEPLOY_USER" "$AUTH_KEYS"
chmod 600 "$AUTH_KEYS"
KEY_COUNT="$(grep -cE '^(ssh-|ecdsa-|sk-)' "$AUTH_KEYS" || true)"
note "$KEY_COUNT key(s) in $AUTH_KEYS"

step "ssh hardening"
if [ "$KEY_COUNT" -gt 0 ]; then
  # 00- so it wins over 50-cloud-init.conf: sshd keeps the first value it reads.
  if put /etc/ssh/sshd_config.d/00-tripme.conf "# Managed by TripMe bootstrap.sh
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
PermitRootLogin no
AllowUsers $DEPLOY_USER
MaxAuthTries 4
LoginGraceTime 30
X11Forwarding no"; then
    install -d -m 755 /run/sshd
    sshd -t || { rm -f /etc/ssh/sshd_config.d/00-tripme.conf; die "sshd config test failed; nothing changed"; }
    systemctl reload ssh 2>/dev/null || systemctl restart ssh 2>/dev/null || note "ssh service not running (container?)"
    note "applied; existing sessions stay open. Test 'ssh $DEPLOY_USER@<ip>' in a new terminal before closing this one."
  fi
  sshd -T 2>/dev/null | grep -E '^(passwordauthentication|permitrootlogin|pubkeyauthentication|kbdinteractiveauthentication) ' | sed 's/^/    /'
else
  note "SKIPPED: $DEPLOY_USER has no SSH key yet, so password and root login stay as they are."
  note "Re-run with DEPLOY_PUBKEYS set."
fi

step "firewall (ufw)"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow 22/tcp comment ssh >/dev/null
ufw allow 80/tcp comment http >/dev/null
ufw allow 443/tcp comment https >/dev/null
ufw allow 443/udp comment http3 >/dev/null
ufw --force enable >/dev/null
ufw status | sed 's/^/    /'

step "fail2ban"
if put /etc/fail2ban/jail.d/tripme.local "[DEFAULT]
backend = systemd
bantime = 1h
findtime = 10m
maxretry = 5

[sshd]
enabled = true"; then
  systemctl restart fail2ban 2>/dev/null || true
fi
systemctl enable --now fail2ban >/dev/null 2>&1 || note "fail2ban not started (container?)"

step "unattended-upgrades (security updates, reboot at $REBOOT_TIME when required)"
put /etc/apt/apt.conf.d/20auto-upgrades 'APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";' || true
put /etc/apt/apt.conf.d/52tripme-unattended-upgrades "Unattended-Upgrade::Automatic-Reboot \"true\";
Unattended-Upgrade::Automatic-Reboot-Time \"$REBOOT_TIME\";
Unattended-Upgrade::Remove-Unused-Kernel-Packages \"true\";
Unattended-Upgrade::Remove-Unused-Dependencies \"true\";" || true
systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true

step "docker engine + compose plugin"
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  for pkg in docker.io docker-doc docker-compose docker-compose-v2 podman-docker containerd runc; do
    if dpkg -s "$pkg" >/dev/null 2>&1; then apt-get remove -yq "$pkg"; fi
  done
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${UBUNTU_CODENAME:-$VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
if put /etc/docker/daemon.json '{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" },
  "live-restore": true
}'; then
  systemctl restart docker 2>/dev/null || true
fi
systemctl enable --now docker >/dev/null 2>&1 || true
usermod -aG docker "$DEPLOY_USER"
note "$(docker --version 2>/dev/null); $(docker compose version 2>/dev/null)"

step "swap $SWAP_SIZE, swappiness $SWAPPINESS"
want_kb=$(( ${SWAP_SIZE%G} * 1024 * 1024 ))
have_kb="$(awk 'NR > 1 { sum += $3 } END { print sum + 0 }' /proc/swaps)"
swapfile_kb="$(awk '$1 == "/swapfile" { print $3 }' /proc/swaps)"
if [ -n "$swapfile_kb" ] && [ "$swapfile_kb" -lt $(( want_kb * 9 / 10 )) ]; then
  note "/swapfile is $(( swapfile_kb / 1024 )) MB: growing it to $SWAP_SIZE"
  swapoff /swapfile
  rm -f /swapfile
  swapfile_kb=""
  have_kb="$(awk 'NR > 1 { sum += $3 } END { print sum + 0 }' /proc/swaps)"
fi
if [ -n "$swapfile_kb" ]; then
  note "/swapfile already active ($(( swapfile_kb / 1024 )) MB)"
elif [ "$have_kb" -ge $(( want_kb * 9 / 10 )) ]; then
  note "existing swap ($(( have_kb / 1024 )) MB) already covers $SWAP_SIZE"
else
  if [ ! -f /swapfile ]; then
    fallocate -l "$SWAP_SIZE" /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=$(( ${SWAP_SIZE%G} * 1024 )) status=none
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  swapon /swapfile 2>/dev/null || note "swapon refused (container or no permission); check on the real server"
fi
if [ -f /swapfile ]; then
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
if put /etc/sysctl.d/99-tripme.conf "vm.swappiness = $SWAPPINESS"; then
  sysctl -q -p /etc/sysctl.d/99-tripme.conf 2>/dev/null || note "sysctl not applied (container?)"
fi
note "$(swapon --show --noheadings 2>/dev/null || true)"

step "journald cap (200 MB)"
if put /etc/systemd/journald.conf.d/tripme.conf "[Journal]
SystemMaxUse=200M"; then
  systemctl restart systemd-journald 2>/dev/null || true
fi

step "$TRIPME_DIR"
install -d -m 750 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$TRIPME_DIR"
install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$TRIPME_DIR/backups"
if [ "$SRC_DIR" != "$TRIPME_DIR" ]; then
  rsync -a --chown="$DEPLOY_USER:$DEPLOY_USER" \
    --include='/docker-compose.yml' --include='/backup.sh' --include='/*.example' --include='/*.md' \
    --include='/caddy/***' --include='/garage/***' --include='/scripts/***' --include='/systemd/***' \
    --exclude='*' "$SRC_DIR/" "$TRIPME_DIR/"
  chmod 750 "$TRIPME_DIR"
fi
if [ ! -f "$TRIPME_DIR/.env" ]; then
  install -m 600 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$TRIPME_DIR/.env.server.example" "$TRIPME_DIR/.env"
  note "created $TRIPME_DIR/.env from the example: fill it before 'docker compose up'"
fi
if [ ! -f "$TRIPME_DIR/backup.env" ]; then
  install -m 600 -o root -g root "$TRIPME_DIR/backup.env.example" "$TRIPME_DIR/backup.env"
  sed -i 's/^BACKUP_TARGET=ssh$/BACKUP_TARGET=none/' "$TRIPME_DIR/backup.env"
  note "created $TRIPME_DIR/backup.env: backup.sh refuses to run until BACKUP_TARGET (ssh or s3) and BACKUP_AGE_RECIPIENT are set"
fi

step "backup timer"
install -m 644 "$TRIPME_DIR/systemd/tripme-backup.service" /etc/systemd/system/tripme-backup.service
install -m 644 "$TRIPME_DIR/systemd/tripme-backup.timer" /etc/systemd/system/tripme-backup.timer
systemctl daemon-reload 2>/dev/null || true
systemctl enable --now tripme-backup.timer >/dev/null 2>&1 || note "timer not enabled (container?)"
note "$(systemctl list-timers tripme-backup.timer --no-pager 2>/dev/null | sed -n 2p)"

step "done"
note "Next: fill $TRIPME_DIR/.env, then follow MIGRATION.md from step 4."
