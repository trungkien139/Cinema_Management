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
if [[ "$STEP" == apps ]]; then
  for domain in catalog seat booking payment notification; do
    key="$(printf '%s' "$domain" | tr '[:lower:]' '[:upper:]')_DATABASE_NAME"
    database="$(env_value "$key")"
    if [[ "$(env_value INDEPENDENT_DATABASES)" == true ]]; then
      [[ "$database" == "cinema_$domain" ]] || { echo "Set $key=cinema_$domain after verified migration." >&2; exit 1; }
    else
      [[ -z "$database" || "$database" == cinema_management ]] || { echo "Independent targets require INDEPENDENT_DATABASES=true on every host." >&2; exit 1; }
    fi
  done
fi
APPS=(catalog seat booking payment notification gateway)

echo "== Machine $NODE ($NODE_IP) - step: $STEP"
case "$STEP" in
  build)
    compose build bootstrap
    compose build pg
    (cd "$ROOT/frontend/web" && npm ci --no-audit --no-fund && npm run build) ;;
  etcd) compose up -d etcd ;;
  pg)
    if [[ "$NODE" == a ]]; then
      cluster_id="$(compose exec -T etcd etcdctl get /cinema-lan/cinema-lan/initialize --print-value-only)"
      [[ "$cluster_id" =~ ^[0-9]+$ ]] || {
        echo 'No initialized Patroni cluster found in etcd. Start B/C first; A must join the existing cluster.' >&2
        exit 1
      }
    fi
    compose up -d --no-recreate pg ;;
  haproxy)
    [[ -f "$HERE/haproxy.cfg" && -r "$HERE/haproxy.cfg" ]] || {
      echo "Missing/unreadable file: $HERE/haproxy.cfg. Restore the file from the repo; do not create an empty directory." >&2
      exit 1
    }
    # Check the actual container mount, environment expansion and HAProxy syntax before replacement.
    compose run --rm --no-deps -T haproxy haproxy -c -f /usr/local/etc/haproxy/haproxy.cfg
    compose up -d --force-recreate haproxy ;;
  redis) compose up -d redis sentinel ;;
  kafka) compose up -d kafka ;;
  init) require_node b; compose run --rm kafka-init; compose run --rm bootstrap ;;
  apps) compose up -d "${APPS[@]}" ;;
  status)
    compose ps
    for check in "etcd health|http://$NODE_IP:2379/health" "patroni (pg)|http://$NODE_IP:18080/patroni" \
                 "web (haproxy)|http://$NODE_IP:5174/" "nginx internal|http://$NODE_IP:18082/health"; do
      curl_exit=0
      code="$(curl -s --connect-timeout 2 -m 6 --noproxy '*' -o /dev/null -w '%{http_code}' "${check#*|}")" || curl_exit=$?
      if [[ "$curl_exit" == 0 ]]; then
        printf '%-16s %-45s HTTP %s\n' "${check%%|*}" "${check#*|}" "$code"
      else
        printf '%-16s %-45s UNREACHABLE (curl exit %s; no HTTP response)\n' "${check%%|*}" "${check#*|}" "$curl_exit"
      fi
    done ;;
  stop) compose stop ;;
  *) echo "Usage: $0 build|etcd|pg|haproxy|redis|kafka|init|apps|status|stop" >&2; exit 1 ;;
esac
