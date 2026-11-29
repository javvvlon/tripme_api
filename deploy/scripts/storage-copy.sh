#!/usr/bin/env bash
# Copy every object from the old storage (Supabase Storage over S3) into
# Garage, both buckets: public images (tripme_content -> tripme-content) and
# private order documents (tripme_documents -> tripme-documents). Keys and
# Content-Type are kept; Cache-Control is set per bucket (public immutable /
# private no-store). "copy", not "sync": nothing is deleted on either side,
# and a second run only moves what is new, so run it once early and again
# during the cutover window.
#
#   scripts/storage-copy.sh            copy, then compare sizes and counts
#   scripts/storage-copy.sh --check    compare only
#
# Source settings come from the environment or are asked for:
#   SRC_S3_ENDPOINT    https://<ref>.storage.supabase.co/storage/v1/s3
#   SRC_S3_REGION      ap-southeast-1
#   SRC_S3_BUCKET          tripme_content
#   SRC_S3_PRIVATE_BUCKET  tripme_documents
#   SRC_S3_ACCESS_KEY_ID / SRC_S3_SECRET_ACCESS_KEY
#     (Supabase -> Storage -> S3 -> access keys; Railway has the same pair
#      as SUPABASE_S3_ACCESS_KEY_ID / SUPABASE_S3_SECRET_ACCESS_KEY)
set -euo pipefail

. "$(dirname "$0")/lib.sh"
cd "$TRIPME_DIR"
require_env_file

ask() {
  local name="$1" prompt="$2" secret="${3:-}"
  if [ -z "${!name:-}" ]; then
    if [ -n "$secret" ]; then read -r -s -p "$prompt: " "${name?}"; echo; else read -r -p "$prompt: " "${name?}"; fi
  fi
  export "${name?}"
}
ask SRC_S3_ENDPOINT "Source S3 endpoint"
ask SRC_S3_REGION "Source region"
ask SRC_S3_BUCKET "Source public bucket (tripme_content)"
ask SRC_S3_PRIVATE_BUCKET "Source documents bucket (tripme_documents)"
ask SRC_S3_ACCESS_KEY_ID "Source access key id"
ask SRC_S3_SECRET_ACCESS_KEY "Source secret access key" secret

BUCKET="$(envget STORAGE_BUCKET)"; BUCKET="${BUCKET:-tripme-content}"
PRIVATE_BUCKET="$(envget STORAGE_PRIVATE_BUCKET)"; PRIVATE_BUCKET="${PRIVATE_BUCKET:-tripme-documents}"

export RCLONE_CONFIG_SRC_TYPE=s3
export RCLONE_CONFIG_SRC_PROVIDER=Other
export RCLONE_CONFIG_SRC_ENDPOINT="$SRC_S3_ENDPOINT"
export RCLONE_CONFIG_SRC_REGION="$SRC_S3_REGION"
export RCLONE_CONFIG_SRC_FORCE_PATH_STYLE=true
export RCLONE_CONFIG_SRC_ACCESS_KEY_ID="$SRC_S3_ACCESS_KEY_ID"
export RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY="$SRC_S3_SECRET_ACCESS_KEY"

rclone() {
  compose --profile tools run --rm -T \
    -e RCLONE_CONFIG_SRC_TYPE -e RCLONE_CONFIG_SRC_PROVIDER -e RCLONE_CONFIG_SRC_ENDPOINT \
    -e RCLONE_CONFIG_SRC_REGION -e RCLONE_CONFIG_SRC_FORCE_PATH_STYLE \
    -e RCLONE_CONFIG_SRC_ACCESS_KEY_ID -e RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY \
    rclone "$@"
}

copy_bucket() {
  local src="$1" dst="$2" cache="$3"
  if [ "$MODE" != "--check" ]; then
    log "copying src:$src -> garage:$dst"
    rclone copy "src:$src" "garage:$dst" \
      --metadata \
      --header-upload "Cache-Control: $cache" \
      --transfers 8 --checkers 16 --stats 30s --stats-one-line -q
  fi
  log "comparing src:$src and garage:$dst (sizes, one-way)"
  rclone check "src:$src" "garage:$dst" --size-only --one-way -q
  log "source:  $(rclone size "src:$src" --json -q)"
  log "garage:  $(rclone size "garage:$dst" --json -q)"
}

MODE="${1:-}"
copy_bucket "$SRC_S3_BUCKET" "$BUCKET" "public, max-age=31536000, immutable"
copy_bucket "$SRC_S3_PRIVATE_BUCKET" "$PRIVATE_BUCKET" "private, no-store"
