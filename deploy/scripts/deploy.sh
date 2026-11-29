#!/usr/bin/env bash
# Release one API image on the VPS. Called by .github/workflows/deploy-vps.yml
# over SSH, and safe to run by hand:
#
#   cd /opt/tripme && scripts/deploy.sh sha-<commit>
#
# Steps: record the tag in .env -> bring infra up to the current compose
# file -> pull the image -> run migrations in a one-off container -> recreate
# api -> wait for health (container check, then HTTPS through Caddy).
# If health fails, api goes back to the previous tag and the script exits 1.
# Migrations are never reverted automatically: keep them additive.
#
# Env switches: DEPLOY_SKIP_PULL=1 (image already local),
# DEPLOY_SKIP_MIGRATIONS=1, HEALTH_CURL_OPTS (e.g. -k for a local CA).
set -euo pipefail

. "$(dirname "$0")/lib.sh"
cd "$TRIPME_DIR"
require_env_file

TAG="${1:-}"
[[ "$TAG" =~ ^[A-Za-z0-9._-]{1,128}$ ]] || die "usage: scripts/deploy.sh <image-tag>"

if command -v flock >/dev/null; then
  exec 9>"$TRIPME_DIR/.deploy.lock"
  flock -n 9 || die "another deploy is running"
fi

IMAGE="$(envget API_IMAGE)"
PREV="$(envget API_TAG)"

wait_healthy() {
  local id status
  for _ in $(seq 1 45); do
    id="$(compose ps -q api)"
    status="$( [ -n "$id" ] && docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || echo missing)"
    case "$status" in
      healthy) break ;;
      unhealthy) return 1 ;;
    esac
    sleep 2
  done
  [ "${status:-}" = healthy ] || return 1

  local host port
  host="$(primary_host)"
  port="$(envget HTTPS_PORT)"; port="${port:-443}"
  # shellcheck disable=SC2086
  curl -fsS --max-time 15 ${HEALTH_CURL_OPTS:-} --resolve "$host:$port:127.0.0.1" \
    "https://$host:$port/api/v1/health" >/dev/null
}

log "deploying $IMAGE:$TAG (previous: ${PREV:-none})"
setenv_kv API_TAG "$TAG"

compose up -d --remove-orphans postgres redis garage caddy
compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 \
  || warn "caddy reload failed; it keeps the previous config (docker compose logs caddy)"

if [ "${DEPLOY_SKIP_PULL:-0}" != 1 ]; then
  compose pull api
fi

if [ "${DEPLOY_SKIP_MIGRATIONS:-0}" != 1 ]; then
  log "running migrations"
  if ! compose run --rm --no-deps -T api node dist/shared/database/migrate.js; then
    setenv_kv API_TAG "$PREV"
    die "migrations failed; api left on ${PREV:-its old image}, .env restored"
  fi
fi

compose up -d --no-deps api

if wait_healthy; then
  [ -n "$PREV" ] && [ "$PREV" != "$TAG" ] && printf '%s\n' "$PREV" > "$TRIPME_DIR/.release-previous"
  printf '%s\n' "$TAG" > "$TRIPME_DIR/.release-current"
  docker images "$IMAGE" --format '{{.Tag}}' | grep -vxF -e "$TAG" -e "${PREV:-none}" \
    | xargs -r -I{} docker rmi "$IMAGE:{}" >/dev/null 2>&1 || true
  docker image prune -f >/dev/null 2>&1 || true
  log "healthy: $IMAGE:$TAG"
  exit 0
fi

warn "health check failed for $TAG"
compose logs --tail 80 api >&2 || true
if [ -n "$PREV" ] && [ "$PREV" != "$TAG" ]; then
  log "rolling api back to $PREV"
  setenv_kv API_TAG "$PREV"
  compose up -d --no-deps api
  wait_healthy && log "rollback healthy: $PREV" || warn "rollback is not healthy either"
fi
exit 1
