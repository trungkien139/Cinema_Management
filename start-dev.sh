#!/usr/bin/env bash
# Start PostgreSQL, Redis, Kafka and backend in Docker, then Vite in this terminal.
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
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

printf '\nĐang khởi động PostgreSQL, Redis, Kafka và backend...\n'
if ! compose up -d --build; then
  printf 'Không khởi động được Docker stack. PostgreSQL dùng POSTGRES_PORT (mặc định 55432); kiểm tra thêm các cổng 6379, 9092, 4001, 4003, 4004, 4006.\n' >&2
  compose ps -a
  exit 1
fi

for service_port in 4001 4003 4004 4006; do
  printf 'Chờ dịch vụ tại cổng %s...\n' "$service_port"
  ready=false
  for ((attempt = 0; attempt < 90; attempt++)); do
    if curl --fail --silent --max-time 2 "http://127.0.0.1:$service_port/health" >/dev/null; then
      ready=true
      break
    fi
    backend_id="$(compose ps -a -q backend)"
    if [[ -n "$backend_id" ]]; then
      backend_state="$(docker inspect --format '{{.State.Status}}' "$backend_id")"
      if [[ "$backend_state" == "restarting" || "$backend_state" == "exited" || "$backend_state" == "dead" ]]; then
        compose logs --tail=40 backend
        printf 'Backend đang lỗi (%s). Nếu log báo authentication failed, kiểm tra POSTGRES_USER/PASSWORD/DB và DOCKER_DATABASE_URL trong database/.env theo volume hiện có; không xóa volume.\n' "$backend_state" >&2
        exit 1
      fi
    fi
    sleep 1
  done
  if [[ "$ready" != true ]]; then
    compose logs --tail=60 backend
    printf 'Dịch vụ cổng %s chưa sẵn sàng. Docker stack được giữ lại để kiểm tra.\n' "$service_port" >&2
    exit 1
  fi
done

printf 'Chờ Kafka và dịch vụ thông báo...\n'
messaging_ready=false
for ((attempt = 0; attempt < 30; attempt++)); do
  if compose exec -T backend node -e '
    const { Kafka, logLevel } = require("kafkajs");
    const admin = new Kafka({ brokers: process.env.KAFKA_BROKERS.split(","), logLevel: logLevel.NOTHING,
      connectionTimeout: 2000, requestTimeout: 3000, retry: { retries: 0 } }).admin();
    (async () => {
      try {
        await admin.connect(); await admin.listTopics();
        const response = await fetch("http://localhost:4005/health", { signal: AbortSignal.timeout(2000) });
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
  printf 'Kafka hoặc notification chưa sẵn sàng. Xem log bằng: docker compose -f database/docker-compose.yml logs backend kafka\n' >&2
  exit 1
fi

cd "$ROOT_DIR/frontend/web"
if [[ ! -d node_modules ]] || ! npm ls --depth=0 >/dev/null 2>&1; then
  printf '\nĐang cài dependencies frontend theo package-lock.json...\n'
  npm ci
fi
printf '\nWeb: %s\nBackend API: http://localhost:4003\nPostgreSQL host port: cấu hình POSTGRES_PORT trong database/.env (mặc định 55432).\nCtrl+C dừng frontend; DB/backend vẫn chạy trong Docker.\n\n' "$FRONTEND_URL"
exec npm run dev -- --host 127.0.0.1 --port "$WEB_PORT" --strictPort
