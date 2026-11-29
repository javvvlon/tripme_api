#!/usr/bin/env bash
# Rehearse the VPS stack on this machine with throwaway secrets.
#
#   deploy/local/run-local.sh up     build the image, lay out a fake /opt/tripme,
#                                    start the stack, init storage, deploy
#   deploy/local/run-local.sh down   stop it and delete its volumes and folder
#
# Project name tripme-vps-test; only Caddy is published, on 127.0.0.1:8080/8443.
# Suppliers run on fixtures and eSIM is off, so nothing leaves the machine
# except Caddy's local CA setup. Never point this at production services.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="${TRIPME_TEST_DIR:-${TMPDIR:-/tmp}/tripme-vps-test}"
DIR="${DIR%/}"
export TRIPME_DIR="$DIR"

hex() { openssl rand -hex "$1"; }

layout() {
  mkdir -p "$DIR/backups"
  cp "$REPO/deploy/docker-compose.yml" "$REPO/deploy/backup.sh" "$DIR/"
  cp "$REPO/deploy/local/compose.local.yml" "$DIR/"
  rm -rf "$DIR/caddy" "$DIR/garage" "$DIR/scripts"
  cp -R "$REPO/deploy/caddy" "$REPO/deploy/garage" "$REPO/deploy/scripts" "$DIR/"
}

write_env() {
  [ -f "$DIR/.env" ] && return 0
  umask 077
  cat > "$DIR/.env" <<EOF
COMPOSE_PROJECT_NAME=tripme-vps-test
COMPOSE_FILE=docker-compose.yml:compose.local.yml
API_IMAGE=tripme_api
API_TAG=local
API_HOSTS=localhost
FILES_HOSTS=files.localhost
ACME_EMAIL=ops@example.test
HTTP_PORT=8080
HTTPS_PORT=8443
POSTGRES_DB=tripme
POSTGRES_USER=tripme
POSTGRES_PASSWORD=$(hex 24)
REDIS_PASSWORD=$(hex 24)
GARAGE_RPC_SECRET=$(hex 32)
GARAGE_ADMIN_TOKEN=$(hex 32)
GARAGE_CAPACITY=5G
STORAGE_ACCESS_KEY_ID=GK$(hex 12)
STORAGE_SECRET_ACCESS_KEY=$(hex 32)
STORAGE_BUCKET=tripme-content
STORAGE_PRIVATE_BUCKET=tripme-documents
STORAGE_PUBLIC_URL=https://localhost:8443
STORAGE_SIGNED_URL_ORIGIN=https://files.localhost:8443
SUPPLIER_LIVE=0
CORS_ORIGINS=http://localhost:3010
SITE_URL=http://localhost:3010
API_PUBLIC_URL=https://localhost:8443
JWT_SECRET=$(hex 32)
ESIM_PROVIDER=off
MESSAGING_DEV=sms,email
EOF
}

case "${1:-}" in
  up)
    if ! docker image inspect tripme_api:local >/dev/null 2>&1; then
      docker build -f "$REPO/deploy/Dockerfile" -t tripme_api:local "$REPO"
    fi
    layout
    write_env
    cd "$DIR"
    docker compose up -d postgres redis garage caddy
    scripts/storage-init.sh
    DEPLOY_SKIP_PULL=1 HEALTH_CURL_OPTS=-k scripts/deploy.sh local
    curl -fsSk https://localhost:8443/api/v1/health && echo
    echo "stack is up in $DIR"
    ;;
  down)
    if [ -f "$DIR/.env" ]; then
      (cd "$DIR" && docker compose --profile tools down -v --remove-orphans)
    fi
    rm -rf "$DIR"
    echo "removed tripme-vps-test and $DIR"
    ;;
  *)
    echo "usage: $0 up|down" >&2
    exit 1
    ;;
esac
