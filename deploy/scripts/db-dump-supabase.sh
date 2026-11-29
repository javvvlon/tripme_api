#!/usr/bin/env bash
# One-off dump of the Supabase database for the cutover (MIGRATION.md).
# Schema "public" only (our tables; Supabase's auth/storage/realtime schemas
# stay behind), no owners, no grants, no publications. pg_dump runs in a
# throwaway postgres:17 container so the client is never older than the
# server.
#
#   scripts/db-dump-supabase.sh --info          server version + locale only
#   scripts/db-dump-supabase.sh [output-file]   default backups/supabase-<stamp>.dump
#
# The connection string is read from SUPABASE_DB_URL or asked for without
# echo; it is never written to disk. Use the SESSION pooler (port 5432 on
# aws-0-<region>.pooler.supabase.com), not the transaction pooler (6543):
# pg_dump needs a real session. Append ?sslmode=require.
set -euo pipefail

. "$(dirname "$0")/lib.sh"
cd "$TRIPME_DIR"

CLIENT_IMAGE="${PG_CLIENT_IMAGE:-postgres:17-alpine}"

if [ -z "${SUPABASE_DB_URL:-}" ]; then
  read -r -s -p "Supabase session-pooler URL (postgresql://postgres.<ref>:...@...:5432/postgres?sslmode=require): " SUPABASE_DB_URL
  echo
fi
[ -n "$SUPABASE_DB_URL" ] || die "no connection string"
export PGURL="$SUPABASE_DB_URL"

if [ "${1:-}" = "--info" ]; then
  docker run --rm -e PGURL "$CLIENT_IMAGE" psql "$PGURL" -X -A -t -v ON_ERROR_STOP=1 -c "
    select 'server_version: ' || current_setting('server_version')
    union all select 'encoding: ' || pg_encoding_to_char(encoding) || ', datcollate: ' || datcollate || ', datctype: ' || datctype
      from pg_database where datname = current_database()
    union all select 'public tables: ' || count(*) from pg_tables where schemaname = 'public'
    union all select 'database size: ' || pg_size_pretty(pg_database_size(current_database()))"
  exit 0
fi

OUT="${1:-backups/supabase-$(date +%Y%m%d-%H%M).dump}"
mkdir -p "$(dirname "$OUT")"
OUT_DIR="$(cd "$(dirname "$OUT")" && pwd)"
OUT_NAME="$(basename "$OUT")"

log "dumping schema public to $OUT_DIR/$OUT_NAME"
docker run --rm -e PGURL --user "$(id -u):$(id -g)" -v "$OUT_DIR:/out" "$CLIENT_IMAGE" \
  pg_dump --dbname="$PGURL" \
    --schema=public \
    --no-owner --no-privileges \
    --no-publications --no-subscriptions --no-security-labels \
    --format=custom --compress=6 \
    --file="/out/$OUT_NAME"

chmod 600 "$OUT_DIR/$OUT_NAME"
tables="$(docker run --rm -i "$CLIENT_IMAGE" pg_restore --list < "$OUT_DIR/$OUT_NAME" | grep -c ' TABLE DATA ' || true)"
log "done: $(du -h "$OUT_DIR/$OUT_NAME" | cut -f1), $tables tables with data"
