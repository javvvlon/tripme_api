#!/usr/bin/env bash
# Weekly backup, run as root by tripme-backup.timer (Sundays 03:30 Asia/Tashkent):
#   1. pg_dump (custom format, compressed), verified with pg_restore --list,
#      encrypted with age; kept per BACKUP_KEEP_DAILY / BACKUP_KEEP_WEEKLY;
#   2. mirror of both storage buckets into backups/storage/<bucket>; files
#      deleted or overwritten since the last run move to
#      backups/storage-trash/<stamp>/<bucket>
#      and are kept 28 days; the private bucket (passports, contracts) is
#      also packed into backups/documents/documents-<stamp>.tar.age;
#   3. push to an off-server target inside Uzbekistan (rsync over SSH, or an
#      S3-compatible bucket): the encrypted dumps, the encrypted documents
#      archives and the public bucket. The plain private-bucket mirror never
#      leaves this server.
# Refuses to run without BACKUP_AGE_RECIPIENT or with BACKUP_TARGET=none.
# Config: /opt/tripme/backup.env (copy backup.env.example). Restore: restore.md.
set -euo pipefail

. "$(dirname "$0")/scripts/lib.sh"
cd "$TRIPME_DIR"
require_env_file

if [ -f "$TRIPME_DIR/backup.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$TRIPME_DIR/backup.env"
  set +a
fi

BACKUP_DIR="$TRIPME_DIR/backups"
KEEP_DAILY="${BACKUP_KEEP_DAILY:-7}"
KEEP_WEEKLY="${BACKUP_KEEP_WEEKLY:-4}"
TRASH_DAYS="${BACKUP_TRASH_DAYS:-28}"
MIN_FREE_MB="${BACKUP_MIN_FREE_MB:-2048}"
TARGET="${BACKUP_TARGET:-}"
BUCKET="$(envget STORAGE_BUCKET)"; BUCKET="${BUCKET:-tripme-content}"
PRIVATE_BUCKET="$(envget STORAGE_PRIVATE_BUCKET)"; PRIVATE_BUCKET="${PRIVATE_BUCKET:-tripme-documents}"
STAMP="$(date +%Y%m%d-%H%M)"

ping_url() {
  [ -n "${BACKUP_PING_URL:-}" ] || return 0
  curl -fsS -m 10 --retry 3 "${BACKUP_PING_URL}$1" >/dev/null 2>&1 || true
}
trap 'ping_url /fail' ERR

[ -n "${BACKUP_AGE_RECIPIENT:-}" ] || { ping_url /fail; die "BACKUP_AGE_RECIPIENT is not set: backups are always encrypted (see backup.env.example)"; }
command -v age >/dev/null || { ping_url /fail; die "age is not installed"; }
case "$TARGET" in
  ssh|s3) ;;
  *) ping_url /fail; die "BACKUP_TARGET must be ssh or s3 (got '${TARGET}'): backups have to leave this server" ;;
esac

if command -v flock >/dev/null; then
  exec 8>"$TRIPME_DIR/.backup.lock"
  flock -n 8 || die "another backup is running"
fi

mkdir -p "$BACKUP_DIR/db/daily" "$BACKUP_DIR/db/weekly" "$BACKUP_DIR/storage" "$BACKUP_DIR/storage-trash" "$BACKUP_DIR/documents"
chmod 700 "$BACKUP_DIR"

free_mb="$(df -Pk "$BACKUP_DIR" | awk 'NR == 2 { print int($4 / 1024) }')"
[ "$free_mb" -ge "$MIN_FREE_MB" ] || die "only ${free_mb} MB free under $BACKUP_DIR (need $MIN_FREE_MB)"

# --- 1. database -------------------------------------------------------------
partial="$BACKUP_DIR/db/daily/.db-$STAMP.dump.partial"
final="$BACKUP_DIR/db/daily/db-$STAMP.dump"
log "dumping database"
compose exec -T postgres sh -c \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --compress=6 --no-owner --no-privileges' \
  > "$partial"
compose exec -T postgres pg_restore --list < "$partial" > /dev/null \
  || { rm -f "$partial"; die "dump failed verification"; }

age -r "$BACKUP_AGE_RECIPIENT" -o "$final.age" "$partial"
rm -f "$partial"
final="$final.age"
chmod 600 "$final"
log "database: $(basename "$final") ($(du -h "$final" | cut -f1))"

if [ "$(date +%u)" = 7 ]; then
  cp -p "$final" "$BACKUP_DIR/db/weekly/"
fi

prune() {
  local dir="$1" keep="$2" pattern="${3:-db-*.dump*}"
  find "$dir" -maxdepth 1 -type f -name "$pattern" -print | sort -r | tail -n "+$((keep + 1))" \
    | while IFS= read -r old; do rm -f -- "$old"; done
}
prune "$BACKUP_DIR/db/daily" "$KEEP_DAILY"
prune "$BACKUP_DIR/db/weekly" "$KEEP_WEEKLY"

# --- 2. storage mirror ----------------------------------------------------------
for bucket in "$BUCKET" "$PRIVATE_BUCKET"; do
  log "mirroring bucket $bucket"
  compose --profile tools run --rm -T rclone sync "garage:$bucket" "/backups/storage/$bucket" \
    --backup-dir "/backups/storage-trash/$STAMP/$bucket" --stats-one-line --stats 0 -q
done
find "$BACKUP_DIR/storage-trash" -mindepth 1 -maxdepth 1 -type d -mtime "+$TRASH_DAYS" -exec rm -rf {} +
log "storage: $(du -sh "$BACKUP_DIR/storage" | cut -f1) mirrored"

docs_partial="$BACKUP_DIR/documents/.documents-$STAMP.tar.age.partial"
docs_final="$BACKUP_DIR/documents/documents-$STAMP.tar.age"
tar -C "$BACKUP_DIR/storage" -cf - "$PRIVATE_BUCKET" | age -r "$BACKUP_AGE_RECIPIENT" -o "$docs_partial"
mv "$docs_partial" "$docs_final"
chmod 600 "$docs_final"
prune "$BACKUP_DIR/documents" "$KEEP_WEEKLY" 'documents-*.tar.age'
log "documents: $(basename "$docs_final") ($(du -h "$docs_final" | cut -f1))"

date '+%F %T %z' > "$BACKUP_DIR/LAST_SUCCESS"

# --- 3. off-server copy ---------------------------------------------------------
case "$TARGET" in
  ssh)
    : "${BACKUP_SSH_TARGET:?set BACKUP_SSH_TARGET in backup.env}"
    log "rsync to $BACKUP_SSH_TARGET"
    rsync -a --delete --delete-excluded --partial --exclude '.*.partial' \
      --include '/db/***' --include '/documents/***' \
      --include '/storage/' --include "/storage/$BUCKET/***" \
      --include '/storage-trash/' --include '/storage-trash/*/' --include "/storage-trash/*/$BUCKET/***" \
      --include '/LAST_SUCCESS' --exclude '*' \
      -e "ssh -i ${BACKUP_SSH_KEY:-/root/.ssh/tripme_backup} -p ${BACKUP_SSH_PORT:-22} -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${BACKUP_SSH_KNOWN_HOSTS:-$TRIPME_DIR/backup_known_hosts}" \
      "$BACKUP_DIR/" "${BACKUP_SSH_TARGET%/}/"
    ;;
  s3)
    : "${BACKUP_S3_ENDPOINT:?}" "${BACKUP_S3_BUCKET:?}" "${BACKUP_S3_ACCESS_KEY_ID:?}" "${BACKUP_S3_SECRET_ACCESS_KEY:?}"
    export RCLONE_CONFIG_OFFSITE_TYPE=s3
    export RCLONE_CONFIG_OFFSITE_PROVIDER="${BACKUP_S3_PROVIDER:-Other}"
    export RCLONE_CONFIG_OFFSITE_ENDPOINT="$BACKUP_S3_ENDPOINT"
    export RCLONE_CONFIG_OFFSITE_REGION="${BACKUP_S3_REGION:-}"
    export RCLONE_CONFIG_OFFSITE_FORCE_PATH_STYLE="${BACKUP_S3_FORCE_PATH_STYLE:-true}"
    export RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY_ID"
    export RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_ACCESS_KEY"
    log "rclone sync to s3 $BACKUP_S3_BUCKET/${BACKUP_S3_PREFIX:-tripme}"
    compose --profile tools run --rm -T \
      -e RCLONE_CONFIG_OFFSITE_TYPE -e RCLONE_CONFIG_OFFSITE_PROVIDER -e RCLONE_CONFIG_OFFSITE_ENDPOINT \
      -e RCLONE_CONFIG_OFFSITE_REGION -e RCLONE_CONFIG_OFFSITE_FORCE_PATH_STYLE \
      -e RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID -e RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY \
      rclone sync /backups "offsite:$BACKUP_S3_BUCKET/${BACKUP_S3_PREFIX:-tripme}" \
      --filter '- .*.partial' --filter '+ /db/**' --filter '+ /documents/**' \
      --filter "+ /storage/$BUCKET/**" --filter "+ /storage-trash/*/$BUCKET/**" \
      --filter '+ /LAST_SUCCESS' --filter '- **' --delete-excluded --stats 0 -q
    ;;
esac

ping_url ""
log "backup finished"
