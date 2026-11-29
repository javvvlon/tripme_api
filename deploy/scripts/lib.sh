# Shared helpers for the scripts in /opt/tripme. Source it, don't run it.
# Every script works on $TRIPME_DIR (default /opt/tripme) and its .env.

TRIPME_DIR="${TRIPME_DIR:-/opt/tripme}"

log() { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
warn() { log "WARN: $*" >&2; }
die() { log "ERROR: $*" >&2; exit 1; }

require_env_file() {
  [ -f "$TRIPME_DIR/.env" ] || die "$TRIPME_DIR/.env is missing (copy .env.server.example and fill it)"
}

# Value of KEY in .env with surrounding quotes stripped. Reads one line, never
# sources the file, so odd characters in other values cannot run as shell.
envget() {
  local line
  line="$(grep -E "^$1=" "$TRIPME_DIR/.env" | tail -n 1 || true)"
  line="${line#*=}"
  case "$line" in
    \"*\") line="${line#\"}"; line="${line%\"}" ;;
    \'*\') line="${line#\'}"; line="${line%\'}" ;;
  esac
  printf '%s' "$line"
}

# Replace (or append) KEY=VALUE in .env atomically, keeping mode 600.
setenv_kv() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp "$TRIPME_DIR/.env.XXXXXX")"
  awk -v k="$key" -v v="$value" '
    index($0, k "=") == 1 { if (!done) print k "=" v; done = 1; next }
    { print }
    END { if (!done) print k "=" v }
  ' "$TRIPME_DIR/.env" > "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$TRIPME_DIR/.env"
}

compose() { docker compose "$@"; }

# First host of API_HOSTS ("api.tripme.uz, api-new.tripme.uz" -> api.tripme.uz).
primary_host() {
  local hosts
  hosts="$(envget API_HOSTS)"
  hosts="${hosts%%,*}"
  printf '%s' "${hosts// /}"
}
