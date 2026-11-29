#!/usr/bin/env bash
# Restore a pg_dump custom-format file into the stack's Postgres, replacing
# schema "public". Used once for the Supabase dump and again for any restore
# from backups/db/ (restore.md).
#
#   scripts/db-import.sh <file.dump | file.dump.age> [--yes]
#
# Stops api first and leaves it stopped; start it after checking migrations:
#   docker compose run --rm --no-deps api node dist/shared/database/migrate.js
#   docker compose up -d api
#
# Runs through the pg-tools service (Postgres 17 client), so a dump written
# by a newer pg_dump than the server still loads: the archive is turned into
# SQL, "SET transaction_timeout" (a 17-only setting) is dropped, and psql
# applies it in one transaction. Supabase-only entries are skipped: CREATE
# SCHEMA public (recreated here), RLS switches and policies (they name roles
# like anon/authenticated that do not exist here; the API connects as the
# table owner anyway). For .age files set AGE_IDENTITY=/path/to/identity.
set -euo pipefail

. "$(dirname "$0")/lib.sh"
cd "$TRIPME_DIR"
require_env_file

FILE="${1:-}"
[ -f "$FILE" ] || die "usage: scripts/db-import.sh <file.dump|file.dump.age> [--yes]"
DB="$(envget POSTGRES_DB)"
DB_USER="$(envget POSTGRES_USER)"

mkdir -p "$TRIPME_DIR/backups"
WORK="$(mktemp -d "$TRIPME_DIR/backups/.restore.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
NAME="$(basename "$WORK")"

case "$FILE" in
  *.age)
    [ -n "${AGE_IDENTITY:-}" ] || die "set AGE_IDENTITY to the age identity file"
    age -d -i "$AGE_IDENTITY" -o "$WORK/restore.dump" "$FILE"
    ;;
  *)
    cp "$FILE" "$WORK/restore.dump"
    ;;
esac

if [ "${2:-}" != "--yes" ]; then
  printf 'This REPLACES schema public in database "%s" with %s.\nType the database name to continue: ' "$DB" "$FILE"
  read -r answer
  [ "$answer" = "$DB" ] || die "aborted"
fi

pgtools() { compose --profile tools run --rm -T --no-deps pg-tools "$@"; }

compose up -d postgres >/dev/null
for _ in $(seq 1 30); do
  compose exec -T postgres pg_isready -U "$DB_USER" -d "$DB" >/dev/null 2>&1 && break
  sleep 1
done

pgtools pg_restore --list "/backups/$NAME/restore.dump" > "$WORK/full.list"
grep -vE '^[0-9]+; [0-9]+ [0-9]+ (SCHEMA - public |COMMENT - SCHEMA public |POLICY |ROW SECURITY |PUBLICATION |PUBLICATION TABLE |SUBSCRIPTION )' \
  "$WORK/full.list" > "$WORK/keep.list" || true
skipped="$(( $(wc -l < "$WORK/full.list") - $(wc -l < "$WORK/keep.list") ))"

log "stopping api"
compose stop api >/dev/null 2>&1 || true

log "restoring $(grep -c ' TABLE DATA ' "$WORK/keep.list" || true) tables (skipping $skipped Supabase-only entries)"
compose exec -T postgres psql -X -q -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB" \
  -c 'DROP SCHEMA IF EXISTS public CASCADE' -c 'CREATE SCHEMA public' 2>&1 | grep -v '^NOTICE\|^DETAIL\|^drop cascades' || true
pgtools sh -c "
  set -e -o pipefail
  pg_restore --no-owner --no-privileges -L /backups/$NAME/keep.list -f - /backups/$NAME/restore.dump \
    | awk '!body && /^SET transaction_timeout = / { next } /^CREATE / { body = 1 } { print }' \
    | psql -X -q -v ON_ERROR_STOP=1 --single-transaction -o /dev/null
  psql -X -q -c 'ANALYZE'
"

compose exec -T postgres psql -X -A -t -U "$DB_USER" -d "$DB" -c "
  select 'tables: ' || count(*) from pg_tables where schemaname = 'public'
  union all select 'last migration: ' || coalesce((select name from public.migrations order by id desc limit 1), 'none')
  union all select 'users: ' || (select count(*) from public.users)
  union all select 'orders: ' || (select count(*) from public.orders)"
log "restore done; api is stopped (see the header of this script for the next two commands)"
