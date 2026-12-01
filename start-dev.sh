#!/usr/bin/env bash
# Start the configured CineMax deployment and verify business readiness.
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# Explicit profile wins; the configured multihost deployment takes precedence
# over a historic live marker. Never silently switch databases on startup.
stack="${CINEMA_STACK:-auto}"
if [[ "${1:-}" == --stack ]]; then
  [[ $# -ge 2 ]] || { echo 'Cần giá trị sau --stack: multihost|live|local' >&2; exit 1; }
  stack="$2"; shift 2
fi
if [[ "${1:-}" == --help || "${1:-}" == -h ]]; then
  cat <<'HELP'
Usage: ./start-dev.sh [--stack multihost|live|local] [--status]

Default: multihost when infra/multihost/.env exists, otherwise the active live
stack, otherwise the legacy local development stack. CINEMA_STACK overrides auto.

Multihost: opens Docker Desktop on Mac if needed; starts the configured containers,
shared web entry and installed monitoring; verifies PostgreSQL primary, quorum and
all five local APIs. Uses the existing data, secrets and containers. No migrations,
volume deletion, new cluster bootstrap or forced PostgreSQL promotion.

B/C must have power, Docker Desktop and Tailscale running. An A-only restart cannot
restore a three-node cluster's quorum. --status diagnoses without starting services.
Optional: PORTAINER_PASSWORD enables starting existing containers on reachable B/C
via their registered Portainer Agents. No password is embedded or saved by this script.

Local only: WEB_PORT=5174 ./start-dev.sh --stack local
The local/live profiles have separate data; they are never an automatic fallback.
HELP
  exit 0
fi
if [[ "$stack" == auto ]]; then
  if [[ -f "$ROOT_DIR/infra/multihost/.env" ]]; then stack=multihost
  elif [[ -f "$ROOT_DIR/infra/live/.active.json" ]]; then stack=live
  else stack=local; fi
fi
case "$stack" in
  multihost) exec python3 "$ROOT_DIR/infra/multihost/start-all.py" "$@" ;;
  live) exec "$ROOT_DIR/infra/live/start.sh" "$@" ;;
  local) ;;
  *) printf 'Stack không hợp lệ: %s. Xem --help.\n' "$stack" >&2; exit 1 ;;
esac
COMPOSE_FILE="$ROOT_DIR/database/docker-compose.yml"
ENV_FILE="$ROOT_DIR/database/.env"
WEB_PORT_EXPLICIT="${WEB_PORT:+1}"
WEB_PORT="${WEB_PORT:-5173}"

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  cat <<'HELP'
Usage: ./start-dev.sh
       WEB_PORT=5174 ./start-dev.sh

Requires Docker Compose and Node.js >= 22.12 (with npm).
Creates database/.env when missing and generates missing development service/admin secrets.
Existing configured secrets are preserved. Docker uses database/.env, not backend/.env.
PostgreSQL is published on localhost:55432 by default (POSTGRES_PORT in database/.env).
For an existing volume, POSTGRES_USER/PASSWORD/DB and DOCKER_DATABASE_URL must match its credentials.
By default, tries ports 5173 through 5192 and uses the first available port.
An explicit WEB_PORT is strict: it must be available.

Frontend runs in this terminal. Ctrl+C stops frontend; Docker services keep running.
To stop backend and infrastructure without removing data:
  docker compose -f database/docker-compose.yml stop
HELP
  exit 0
fi
if [[ $# -ne 0 ]]; then
  printf 'Tham số không hợp lệ. Xem: %s --help\n' "$0" >&2
  exit 1
fi

for command_name in docker node npm curl; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    printf 'Thiếu lệnh %s. Hãy cài đặt trước khi khởi động.\n' "$command_name" >&2
    exit 1
  fi
done
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 12)) { console.error("Cần Node.js >= 22.12 để chạy frontend."); process.exit(1); }'
docker compose version >/dev/null
if ! docker info >/dev/null 2>&1; then
  printf 'Docker chưa sẵn sàng. Hãy mở Docker Desktop hoặc khởi động Docker daemon.\n' >&2
  exit 1
fi

# Choose the port before starting Docker so payment redirects use the same URL as Vite.
WEB_PORT="$(node - "$WEB_PORT" "$WEB_PORT_EXPLICIT" <<'NODE'
const net = require('node:net');
const port = Number(process.argv[2]);
const explicit = process.argv[3] === '1';
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('WEB_PORT phải là số nguyên từ 1 đến 65535.'); process.exit(1);
}
function available(candidate) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', error => error.code === 'EADDRINUSE' ? resolve(false) : reject(error));
    server.listen(candidate, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}
(async () => {
  for (let candidate = port; candidate <= Math.min(65535, port + (explicit ? 0 : 19)); candidate++) {
    if (await available(candidate)) {
      if (candidate !== port) console.error(`Cổng ${port} đang bận; tự chọn cổng frontend ${candidate}.`);
      console.log(candidate);
      return;
    }
  }
  throw new Error(explicit
    ? `Cổng frontend ${port} đang được sử dụng. Bỏ WEB_PORT để tự chọn cổng, hoặc đặt WEB_PORT khác.`
    : 'Không còn cổng frontend trống từ 5173 đến 5192. Hãy đặt WEB_PORT khác.');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
NODE
)"

# Read dotenv as data, never source it as executable shell code or print secrets.
node - "$ENV_FILE" "$ROOT_DIR/database/.env.example" <<'NODE'
const fs = require('node:fs');
const crypto = require('node:crypto');
const [file, example] = process.argv.slice(2);
const exists = fs.existsSync(file);
let content = fs.readFileSync(exists ? file : example, 'utf8');
let changed = !exists;
for (const key of ['INTERNAL_SERVICE_SECRET', 'ADMIN_REG_SECRET']) {
  if (process.env[key]?.trim()) continue;
  const pattern = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=([^\\r\\n]*)$`, 'm');
  const match = content.match(pattern);
  const value = (match?.[1] || '').split(/\s+#/)[0].trim().replace(/^(['"])(.*)\1$/, '$2');
  if (value && !value.startsWith('replace-')) continue;
  const line = `${key}=${crypto.randomBytes(32).toString('hex')}`;
  content = match ? content.replace(pattern, line) : `${content.trimEnd()}\n${line}\n`;
  changed = true;
}
if (changed) {
  fs.writeFileSync(file, content, { mode: 0o600 });
  console.log('Đã chuẩn bị database/.env và các secret dev còn thiếu; giữ nguyên cấu hình đã có.');
}
NODE

# Match payment redirects to the actual local Vite port without modifying saved configuration.
export FRONTEND_URL="http://localhost:$WEB_PORT"
compose() { docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }

# Only retire the legacy all-in-one backend when its Compose working directory
# proves that it belongs to this checkout. Never stop another project's container.
legacy_id="$(docker ps -q --filter 'name=^/cinema-backend$')"
if [[ -n "$legacy_id" ]]; then
  legacy_owner="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$legacy_id")"
  legacy_service="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.service"}}' "$legacy_id")"
  if [[ "$legacy_owner" != "$ROOT_DIR/database" || "$legacy_service" != "backend" ]]; then
    printf 'Container cinema-backend không xác minh được là của checkout này; hãy kiểm tra chủ sở hữu trước khi đổi deployment.\n' >&2
    exit 1
  fi
  printf 'Chuyển backend cũ của dự án sang các container độc lập; giữ nguyên PostgreSQL và volume.\n'
  docker stop --time 35 "$legacy_id" >/dev/null
fi

printf '\nĐang chạy migration job rồi khởi động 5 service độc lập...\n'
if ! compose up -d --build; then
  compose ps -a
  compose logs --tail=40 migrate
  if [[ -n "$legacy_id" ]]; then
    printf 'Rollout lỗi; dừng các API mới rồi khôi phục backend cũ của dự án.\n' >&2
    compose stop catalog seat-management booking-order payment notification
    docker start "$legacy_id" >/dev/null
  fi
  exit 1
fi

booking_port=4003
for service_name in seat-management booking-order payment catalog; do
  case "$service_name" in
    seat-management) internal_port=4001 ;;
    booking-order) internal_port=4003 ;;
    payment) internal_port=4004 ;;
    catalog) internal_port=4006 ;;
  esac
  binding="$(compose port "$service_name" "$internal_port")"
  host_port="${binding##*:}"
  if [[ "$service_name" == booking-order ]]; then booking_port="$host_port"; fi
  printf 'Chờ %s tại cổng %s...\n' "$service_name" "$host_port"
  ready=false
  for ((attempt = 0; attempt < 90; attempt++)); do
    if curl --fail --silent --max-time 2 "http://127.0.0.1:$host_port/health" >/dev/null; then
      ready=true
      break
    fi
    service_id="$(compose ps -a -q "$service_name")"
    service_state="$(docker inspect --format '{{.State.Status}}' "$service_id")"
    if [[ "$service_state" == restarting || "$service_state" == exited || "$service_state" == dead ]]; then
      compose logs --tail=40 "$service_name" migrate
      printf '%s đang lỗi (%s). Kiểm tra cấu hình theo volume hiện có; không xóa volume.\n' "$service_name" "$service_state" >&2
      exit 1
    fi
    sleep 1
  done
  if [[ "$ready" != true ]]; then
    compose logs --tail=60 "$service_name"
    exit 1
  fi
done

printf 'Chờ Kafka và dịch vụ thông báo...\n'
messaging_ready=false
for ((attempt = 0; attempt < 30; attempt++)); do
  if compose exec -T notification node -e '
    const { Kafka, logLevel } = require("kafkajs");
    const admin = new Kafka({ brokers: process.env.KAFKA_BROKERS.split(","), logLevel: logLevel.NOTHING,
      connectionTimeout: 2000, requestTimeout: 3000, retry: { retries: 0 } }).admin();
    (async () => {
      try {
        await admin.connect(); await admin.listTopics();
        const response = await fetch("http://127.0.0.1:4005/health", { signal: AbortSignal.timeout(2000) });
        if (!response.ok) throw new Error("Notification unavailable");
      } catch { process.exitCode = 1; }
      finally { await admin.disconnect().catch(() => {}); }
    })();
  ' >/dev/null 2>&1; then
    messaging_ready=true
    break
  fi
  sleep 1
done
if [[ "$messaging_ready" != true ]]; then
  printf 'Kafka hoặc notification chưa sẵn sàng. Xem logs notification booking-order kafka.\n' >&2
  exit 1
fi

cd "$ROOT_DIR/frontend/web"
if [[ ! -d node_modules ]] || ! npm ls --depth=0 >/dev/null 2>&1; then
  printf '\nĐang cài dependencies frontend theo package-lock.json...\n'
  npm ci
fi
printf '\nWeb: %s\nBackend API: http://localhost:%s\nPostgreSQL host port: cấu hình POSTGRES_PORT trong database/.env (mặc định 55432).\nCtrl+C dừng frontend; DB/backend vẫn chạy trong Docker.\n\n' "$FRONTEND_URL" "$booking_port"
exec npm run dev -- --host 127.0.0.1 --port "$WEB_PORT" --strictPort
