#!/usr/bin/env bash
# First-time setup of the backup server (a second Eskiz VPS in Uzbekistan)
# that receives the app server's nightly backups over rsync. Idempotent.
#
# Run as root from an uploaded copy of deploy/:
#   rsync -a deploy/ root@<backup-ip>:/root/tripme-deploy/
#   ssh root@<backup-ip> 'ADMIN_PUBKEYS="$(cat)" bash /root/tripme-deploy/backup-host.sh' \
#     < ~/.ssh/tripme_vps_deploy.pub
#
# Once the app server has its backup key (/root/.ssh/tripme_backup.pub there),
# allow it to write, and only to write into BACKUP_ROOT through rrsync:
#   ssh deploy@<backup-ip> 'sudo BACKUP_PUBKEY="$(cat)" BACKUP_FROM=<app-private-ip> bash /opt/tripme-backup-host/backup-host.sh' \
#     < tripme_backup.pub
# BACKUP_FROM (optional) limits the key to that source address.
#
# Steps: packages -> timezone -> admin user + keys -> backup user + rrsync key
# -> SSH hardening (keys only, no root, no passwords) -> ufw 22 -> fail2ban ->
# unattended-upgrades -> journald cap.

set -euo pipefail

ADMIN_USER="${ADMIN_USER:-deploy}"
BACKUP_USER="${BACKUP_USER:-tripme-backup}"
BACKUP_ROOT="${BACKUP_ROOT:-/srv/backups/tripme}"
INSTALL_DIR="${INSTALL_DIR:-/opt/tripme-backup-host}"
TIMEZONE="${TIMEZONE:-Asia/Tashkent}"
REBOOT_TIME="${REBOOT_TIME:-04:45}"
SRC="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"

export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

step() { printf '\n==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

put() {
  local file="$1" content="$2" mode="${3:-644}"
  if [ -f "$file" ] && [ "$(cat "$file")" = "$content" ]; then return 1; fi
  install -d "$(dirname "$file")"
  printf '%s\n' "$content" > "$file"
  chmod "$mode" "$file"
  return 0
}

valid_key() { printf '%s\n' "$1" | ssh-keygen -l -f /dev/stdin >/dev/null 2>&1; }

[ "$(id -u)" = 0 ] || die "run as root"
# shellcheck disable=SC1091
. /etc/os-release
if [ "${ID:-}" != ubuntu ] || [ "${VERSION_ID:-}" != "24.04" ]; then
  [ "${FORCE:-0}" = 1 ] || die "expected Ubuntu 24.04, found ${PRETTY_NAME:-unknown} (FORCE=1 to continue)"
fi

step "packages"
apt-get update -q
apt-get install -yq --no-install-recommends \
  ca-certificates ufw fail2ban python3-systemd unattended-upgrades apt-listchanges rsync openssh-server sudo
RRSYNC="$(command -v rrsync || true)"
[ -n "$RRSYNC" ] || die "rrsync not found (it ships with the rsync package on Ubuntu 24.04)"
note "rrsync: $RRSYNC"

step "timezone $TIMEZONE"
if [ "$(cat /etc/timezone 2>/dev/null)" != "$TIMEZONE" ]; then
  timedatectl set-timezone "$TIMEZONE" 2>/dev/null || {
    ln -sf "/usr/share/zoneinfo/$TIMEZONE" /etc/localtime
    echo "$TIMEZONE" > /etc/timezone
  }
fi
note "$(date)"

step "admin user $ADMIN_USER"
id -u "$ADMIN_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$ADMIN_USER"
usermod -p '*' "$ADMIN_USER"
put "/etc/sudoers.d/90-tripme-$ADMIN_USER" "$ADMIN_USER ALL=(ALL) NOPASSWD:ALL" 440 || true
visudo -cqf "/etc/sudoers.d/90-tripme-$ADMIN_USER"
ADMIN_HOME="$(getent passwd "$ADMIN_USER" | cut -d: -f6)"
ADMIN_KEYS_FILE="$ADMIN_HOME/.ssh/authorized_keys"
install -d -m 700 -o "$ADMIN_USER" -g "$ADMIN_USER" "$ADMIN_HOME/.ssh"
touch "$ADMIN_KEYS_FILE"
KEYS="${ADMIN_PUBKEYS:-}"
if [ -z "$KEYS" ] && [ -s /root/.ssh/authorized_keys ]; then
  KEYS="$(cat /root/.ssh/authorized_keys)"
  note "no ADMIN_PUBKEYS given: copying root's authorized_keys"
fi
while IFS= read -r key; do
  case "$key" in ''|'#'*) continue ;; esac
  valid_key "$key" || die "not a valid public key: ${key:0:40}..."
  grep -qxF "$key" "$ADMIN_KEYS_FILE" || { printf '%s\n' "$key" >> "$ADMIN_KEYS_FILE"; note "added admin key ${key:0:30}... ${key##* }"; }
done <<<"$KEYS"
chown "$ADMIN_USER:$ADMIN_USER" "$ADMIN_KEYS_FILE"
chmod 600 "$ADMIN_KEYS_FILE"
ADMIN_KEY_COUNT="$(grep -cE '^(ssh-|ecdsa-|sk-)' "$ADMIN_KEYS_FILE" || true)"
note "$ADMIN_KEY_COUNT admin key(s)"

step "backup user $BACKUP_USER -> $BACKUP_ROOT"
id -u "$BACKUP_USER" >/dev/null 2>&1 || useradd -m -s /bin/sh "$BACKUP_USER"
usermod -p '*' "$BACKUP_USER"
install -d -m 755 "$(dirname "$BACKUP_ROOT")"
install -d -m 700 -o "$BACKUP_USER" -g "$BACKUP_USER" "$BACKUP_ROOT"
BACKUP_HOME="$(getent passwd "$BACKUP_USER" | cut -d: -f6)"
BACKUP_KEYS_FILE="$BACKUP_HOME/.ssh/authorized_keys"
install -d -m 700 -o "$BACKUP_USER" -g "$BACKUP_USER" "$BACKUP_HOME/.ssh"
touch "$BACKUP_KEYS_FILE"
if [ -n "${BACKUP_PUBKEY:-}" ]; then
  valid_key "$BACKUP_PUBKEY" || die "BACKUP_PUBKEY is not a valid public key"
  options="command=\"$RRSYNC $BACKUP_ROOT\",restrict"
  [ -z "${BACKUP_FROM:-}" ] || options="from=\"$BACKUP_FROM\",$options"
  line="$options $BACKUP_PUBKEY"
  if ! grep -qxF "$line" "$BACKUP_KEYS_FILE"; then
    blob="$(printf '%s' "$BACKUP_PUBKEY" | awk '{ print $2 }')"
    grep -vF "$blob" "$BACKUP_KEYS_FILE" > "$BACKUP_KEYS_FILE.new" || true
    printf '%s\n' "$line" >> "$BACKUP_KEYS_FILE.new"
    mv "$BACKUP_KEYS_FILE.new" "$BACKUP_KEYS_FILE"
    note "set rrsync-restricted key ${BACKUP_PUBKEY##* }${BACKUP_FROM:+ from $BACKUP_FROM}"
  fi
fi
chown "$BACKUP_USER:$BACKUP_USER" "$BACKUP_KEYS_FILE"
chmod 600 "$BACKUP_KEYS_FILE"
note "$(grep -c rrsync "$BACKUP_KEYS_FILE" || true) restricted key(s); $(df -h "$BACKUP_ROOT" | awk 'NR == 2 { print $4 " free" }')"

step "ssh hardening"
if [ "$ADMIN_KEY_COUNT" -gt 0 ]; then
  if put /etc/ssh/sshd_config.d/00-tripme.conf "# Managed by TripMe backup-host.sh
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
PermitRootLogin no
AllowUsers $ADMIN_USER $BACKUP_USER
MaxAuthTries 4
LoginGraceTime 30
X11Forwarding no"; then
    install -d -m 755 /run/sshd
    sshd -t || { rm -f /etc/ssh/sshd_config.d/00-tripme.conf; die "sshd config test failed; nothing changed"; }
    systemctl reload ssh 2>/dev/null || systemctl restart ssh 2>/dev/null || note "ssh service not running (container?)"
    note "applied; test 'ssh $ADMIN_USER@<ip>' in a new terminal before closing this one."
  fi
  sshd -T 2>/dev/null | grep -E '^(passwordauthentication|permitrootlogin|allowusers) ' | sed 's/^/    /'
else
  note "SKIPPED: $ADMIN_USER has no SSH key yet, so password and root login stay as they are."
fi

step "firewall (ufw): ssh only"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow 22/tcp comment ssh >/dev/null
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

step "journald cap (100 MB)"
if put /etc/systemd/journald.conf.d/tripme.conf "[Journal]
SystemMaxUse=100M"; then
  systemctl restart systemd-journald 2>/dev/null || true
fi

step "$INSTALL_DIR"
install -d -m 755 "$INSTALL_DIR"
[ "$SRC" = "$INSTALL_DIR/backup-host.sh" ] || install -m 755 "$SRC" "$INSTALL_DIR/backup-host.sh"

step "done"
note "Backups land in $BACKUP_ROOT. On the app server set BACKUP_TARGET=ssh and BACKUP_SSH_TARGET=$BACKUP_USER@<backup-ip>:/"
