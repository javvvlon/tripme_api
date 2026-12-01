#!/usr/bin/env bash
#
# @author Javlon Khalimjonov <khalimjanov2000@gmail.com>

set -euo pipefail

cd "$(dirname "$0")/.."

EMAIL=""

for arg in "$@"; do
    case "$arg" in
        --email=*) EMAIL="${arg#*=}" ;;
        -h|--help) echo "usage: ./scripts/delete-user.sh --email=<address>"; exit 0 ;;
        *)         echo "unknown option: $arg" >&2; exit 1 ;;
    esac
done

if [ -z "$EMAIL" ]; then
    echo "usage: ./scripts/delete-user.sh --email=<address>" >&2
    exit 1
fi

if [ ! -f .env ]; then
    echo "no .env found — copy .env.example and fill in DATABASE_URL and JWT_SECRET" >&2
    exit 1
fi

if [ ! -f dist/modules/auth/cli/delete-user.js ] \
   || [ src/modules/auth/cli/delete-user.ts -nt dist/modules/auth/cli/delete-user.js ]; then
    echo "building…"
    npm run build >/dev/null
fi

node dist/modules/auth/cli/delete-user.js --email="$EMAIL"

echo
read -rp "This cannot be undone. Type the email again to delete everything above: " CONFIRM

if [ "$CONFIRM" != "$EMAIL" ]; then
    echo "not deleted"
    exit 1
fi

node dist/modules/auth/cli/delete-user.js --email="$EMAIL" --execute
