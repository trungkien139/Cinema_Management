#!/usr/bin/env bash
# CineMax multihost (Tailscale) - macOS/Linux helper (machine A; also works on B/C with bash).
# Usage (from the repo root):  ./infra/multihost/start.sh <step>
# Steps: build | etcd | pg | haproxy | redis | kafka | init | apps | status | stop
# Same meaning and order as start.ps1.
set -euo pipefail
HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd -- "$HERE/../.." && pwd)"
ENV_FILE="$HERE/.env"
STEP="${1:-}"
[[ -f "$ENV_FILE" ]] || { echo "Missing infra/multihost/.env - copy .env.example and fill it in." >&2; exit 1; }

env_value() { sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" "$ENV_FILE" | head -n1 | sed 's/[[:space:]]#.*$//; s/\r$//; s/[[:space:]]*$//'; }
NODE="$(env_value NODE)"
NODE_IP="$(env_value NODE_IP)"
[[ "$NODE" =~ ^[abc]$ ]] || { echo "NODE in .env must be a, b or c (found '$NODE')." >&2; exit 1; }
[[ "$(env_value JWT_SECRET)" != replace-me ]] || { echo "Fill in the secrets in infra/multihost/.env first." >&2; exit 1; }

compose() { docker compose --env-file "$ENV_FILE" -f "$HERE/compose.yml" "$@"; }
require_node() { [[ " $* " == *" $NODE "* ]] || { echo "Step '$STEP' is not used on machine $NODE." >&2; exit 1; }; }
case "$NODE" in
  a) APPS=(catalog notification) ;;
  b) APPS=(catalog seat booking payment gateway) ;;
  c) APPS=(seat booking payment notification gateway) ;;
esac

echo "== Machine $NODE ($NODE_IP) - step: $STEP"
case "$STEP" in
  build)
    compose build bootstrap
    if [[ "$NODE" != a ]]; then
      compose build pg
      (cd "$ROOT/frontend/web" && npm ci --no-audit --no-fund && npm run build)
    fi ;;
  etcd) compose up -d etcd ;;
  pg) require_node b c; compose up -d --no-recreate pg ;;
  haproxy) require_node b c; compose up -d haproxy ;;
  redis) compose up -d redis sentinel ;;
  kafka) compose up -d kafka ;;
  init) require_node b; compose run --rm kafka-init; compose run --rm bootstrap ;;
  apps) compose up -d "${APPS[@]}" ;;
  status)
    compose ps
    for check in "etcd health|http://$NODE_IP:2379/health" "patroni (pg)|http://$NODE_IP:18080/patroni" \
                 "web (haproxy)|http://$NODE_IP:5174/" "nginx internal|http://$NODE_IP:18082/health"; do
      printf '%-16s %-45s HTTP %s\n' "${check%%|*}" "${check#*|}" \
        "$(curl -s -m 4 --noproxy '*' -o /dev/null -w '%{http_code}' "${check#*|}" || true)"
    done ;;
  stop) compose stop ;;
  *) echo "Usage: $0 build|etcd|pg|haproxy|redis|kafka|init|apps|status|stop" >&2; exit 1 ;;
esac
