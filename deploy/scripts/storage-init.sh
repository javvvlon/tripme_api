#!/usr/bin/env bash
# Idempotent Garage setup for a fresh (or existing) stack:
#   1. give the single node a role in the cluster layout,
#   2. import the API's access key from .env (STORAGE_ACCESS_KEY_ID/SECRET),
#   3. create the public bucket, grant the key read/write/owner, enable
#      website reads;
#   4. create the private documents bucket, grant the key, website reads off.
# Safe to re-run; each step checks before it changes anything.
#
#   cd /opt/tripme && scripts/storage-init.sh
set -euo pipefail

. "$(dirname "$0")/lib.sh"
cd "$TRIPME_DIR"
require_env_file

BUCKET="$(envget STORAGE_BUCKET)"; BUCKET="${BUCKET:-tripme-content}"
PRIVATE_BUCKET="$(envget STORAGE_PRIVATE_BUCKET)"; PRIVATE_BUCKET="${PRIVATE_BUCKET:-tripme-documents}"
KEY_ID="$(envget STORAGE_ACCESS_KEY_ID)"
KEY_SECRET="$(envget STORAGE_SECRET_ACCESS_KEY)"
CAPACITY="$(envget GARAGE_CAPACITY)"; CAPACITY="${CAPACITY:-30G}"

[[ "$KEY_ID" =~ ^GK[0-9a-f]{24}$ ]] || die "STORAGE_ACCESS_KEY_ID must be GK + 24 hex chars (see .env.server.example)"
[[ "$KEY_SECRET" =~ ^[0-9a-f]{64}$ ]] || die "STORAGE_SECRET_ACCESS_KEY must be 64 hex chars"

garage() { compose exec -T -e RUST_LOG=warn garage /garage "$@"; }

compose up -d garage >/dev/null

for _ in $(seq 1 30); do
  garage status >/dev/null 2>&1 && break
  sleep 1
done
garage status >/dev/null 2>&1 || die "garage did not come up; check: docker compose logs garage"

layout="$(garage layout show)"
if grep -q "No nodes currently have a role" <<<"$layout"; then
  node="$(garage node id -q | cut -d@ -f1)"
  version="$(sed -n 's/^Current cluster layout version: \([0-9]*\).*/\1/p' <<<"$layout")"
  log "assigning layout role to node ${node:0:16} (capacity $CAPACITY)"
  garage layout assign -z dc1 -c "$CAPACITY" "$node" >/dev/null
  garage layout apply --version "$(( ${version:-0} + 1 ))" >/dev/null
else
  log "layout already assigned"
fi

if garage key info "$KEY_ID" >/dev/null 2>&1; then
  log "access key ${KEY_ID} already present"
else
  log "importing access key ${KEY_ID}"
  garage key import --yes -n tripme-api "$KEY_ID" "$KEY_SECRET" >/dev/null
fi

ensure_bucket() {
  if garage bucket info "$1" >/dev/null 2>&1; then
    log "bucket $1 already exists"
  else
    log "creating bucket $1"
    garage bucket create "$1" >/dev/null
  fi
  garage bucket allow --read --write --owner "$1" --key "$KEY_ID" >/dev/null
}

[ "$BUCKET" != "$PRIVATE_BUCKET" ] || die "STORAGE_BUCKET and STORAGE_PRIVATE_BUCKET must differ"

ensure_bucket "$BUCKET"
garage bucket website --allow "$BUCKET" >/dev/null
log "bucket $BUCKET: key ${KEY_ID} has RWO, public website reads on"

ensure_bucket "$PRIVATE_BUCKET"
garage bucket website --deny "$PRIVATE_BUCKET" >/dev/null
log "bucket $PRIVATE_BUCKET: key ${KEY_ID} has RWO, website reads off (signed links only)"
