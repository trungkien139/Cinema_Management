#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"
if [[ "${1:-}" == --help || "${1:-}" == -h ]]; then
  printf '%s\n' 'Live stack: 5 services (2 Booking / 2 Seat), Nginx, PostgreSQL/Patroni + 3 etcd.' './start-dev.sh starts this active deployment; data and secrets remain in infra/live/.env and Docker volumes.' 'The active availability profile uses Redis Sentinel, 3 Kafka voters, 2 Nginx, 2 HAProxy and 5 independent databases. PostgreSQL is never rebuilt/recreated during ordinary startup.'
  exit 0
fi
[[ $# -eq 0 ]] || { printf 'Unsupported arguments. Use --help.\n' >&2; exit 1; }
[[ -f infra/live/.env && -f infra/live/.active.json ]] || { printf 'Live cutover has not completed; see docs/LIVE_DEPLOYMENT.md.\n' >&2; exit 1; }
docker info >/dev/null
availability="$(node -e 'process.stdout.write(require("./backend/scripts/live-data").config().LIVE_AVAILABILITY || "false")')"
if [[ "$availability" != true ]]; then
for dependency in cinema-redis cinema-kafka; do
  owner="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$dependency")"
  [[ "$owner" == database ]] || { printf 'Unexpected owner for %s.\n' "$dependency" >&2; exit 1; }
  docker start "$dependency" >/dev/null
done
fi
compose() { docker compose --env-file infra/live/.env -f infra/live/compose.yml "$@"; }
# Application builds must never roll both stateful PG nodes simultaneously.
compose build migrate
npm run build --prefix frontend/web
compose up -d --no-recreate etcd1 etcd2 etcd3 pg-a pg-b db-primary
if [[ "$availability" == true ]]; then
  compose up -d --no-recreate db-primary-2 redis-a redis-b redis-c sentinel-a sentinel-b sentinel-c kafka-a kafka-b kafka-c
fi
compose exec -T db-primary haproxy -c -f /usr/local/etc/haproxy/haproxy.cfg
proxy_id="$(compose ps -q db-primary)"
docker kill --signal USR2 "$proxy_id" >/dev/null
node backend/scripts/wait-live-database.js
compose up -d --no-deps migrate
for ((attempt=0; attempt<90; attempt++)); do
  job_id="$(compose ps -a -q migrate)"
  job_state="$(docker inspect --format '{{.State.Status}} {{.State.ExitCode}}' "$job_id")"
  if [[ "$job_state" == 'exited 0' ]]; then break; fi
  if [[ "$job_state" == exited* ]]; then compose logs --tail=20 migrate; exit 1; fi
  if [[ "$attempt" == 89 ]]; then printf 'Migration timeout; application rollout stopped.\n' >&2; exit 1; fi
  sleep 1
done
compose up -d --no-deps catalog booking booking-2 seat seat-2 payment notification gateway
if [[ "$availability" == true ]]; then
  compose up -d --no-deps gateway-2
fi
node backend/scripts/check-live.js --wait
if [[ "$availability" == true ]]; then
  node backend/scripts/check-availability-live.js
fi
