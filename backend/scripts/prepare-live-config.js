const fs = require("node:fs");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const root = path.resolve(__dirname, "../.."),
  file = path.join(root, "infra/live/.env");
if (fs.existsSync(file)) {
  console.log("Live configuration already exists; preserving secrets.");
  process.exit(0);
}
const env = Object.fromEntries(
  JSON.parse(
    execFileSync(
      "docker",
      ["inspect", "--format", "{{json .Config.Env}}", "cinema-backend"],
      { encoding: "utf8" },
    ),
  ).map((x) => {
    const at = x.indexOf("=");
    return [x.slice(0, at), x.slice(at + 1)];
  }),
);
const actual = JSON.parse(
  execFileSync(
    "docker",
    [
      "exec",
      "cinema-backend",
      "node",
      "-e",
      `console.log(JSON.stringify({booking:require('/app/services/booking-order/src/config/env'),payment:require('/app/services/payment/src/config/env'),seat:require('/app/services/seat-management/src/config/env'),notification:require('/app/services/notification/src/config/env')}))`,
    ],
    { encoding: "utf8" },
  ),
);
const b = actual.booking,
  p = actual.payment,
  n = actual.notification;
const url = new URL(b.databaseUrl);
if (url.username !== "postgres")
  throw new Error(
    "Source uses a non-postgres owner; explicit role mapping required",
  );
const postgres = Object.fromEntries(
  JSON.parse(
    execFileSync(
      "docker",
      ["inspect", "--format", "{{json .Config.Env}}", "cinema-postgres"],
      { encoding: "utf8" },
    ),
  ).map((x) => {
    const at = x.indexOf("=");
    return [x.slice(0, at), x.slice(at + 1)];
  }),
);
const password = decodeURIComponent(url.password) || postgres.POSTGRES_PASSWORD;
const dbName = decodeURIComponent(url.pathname.slice(1));
if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(dbName))
  throw new Error("Unsupported database identifier");
const values = {
  ...Object.fromEntries(
    Object.entries(env).filter(([k]) =>
      /^(JWT_|SMTP_|VNPAY_|ADMIN_REG_SECRET|INTERNAL_SERVICE_SECRET|PAYMENT_PROVIDER|ALLOW_MOCK_PAYMENTS|SEAT_HOLD_MINUTES)/.test(
        k,
      ),
    ),
  ),
  LIVE_DATABASE_NAME: dbName,
  LIVE_PG_PORT: "55433",
  LIVE_WEB_PORT: "5174",
  LIVE_PG_PASSWORD: password,
  LIVE_REPLICATION_PASSWORD: crypto.randomBytes(32).toString("hex"),
  JWT_SECRET: b.jwtSecret,
  JWT_ACCESS_EXPIRES_IN: b.jwtAccessExpiresIn || "15m",
  JWT_REFRESH_EXPIRES_DAYS: String(b.jwtRefreshExpiresDays || 7),
  ADMIN_REG_SECRET:
    b.adminRegistrationSecret ||
    env.ADMIN_REG_SECRET ||
    crypto.randomBytes(32).toString("hex"),
  INTERNAL_SERVICE_SECRET: b.internalServiceSecret,
  PAYMENT_PROVIDER: p.paymentProvider,
  ALLOW_MOCK_PAYMENTS: String(p.allowMockPayments),
  SEAT_HOLD_MINUTES: String(
    actual.seat.seatHoldMinutes || b.seatHoldMinutes || 1,
  ),
  FRONTEND_URL: "http://localhost:5174",
  SMTP_HOST: n.smtpHost || "",
  SMTP_PORT: String(n.smtpPort || 587),
  SMTP_USER: n.smtpUser || "",
  SMTP_PASS: n.smtpPass || "",
  SMTP_FROM: n.smtpFrom || "",
  VNPAY_TMN_CODE: p.vnPayTmnCode || "",
  VNPAY_HASH_SECRET: p.vnPayHashSecret || "",
  VNPAY_PAYMENT_URL: p.vnPayPaymentUrl || "",
  VNPAY_REFUND_URL: p.vnPayRefundUrl || "",
  VNPAY_RETURN_URL: p.vnPayReturnUrl || "",
  VNPAY_IPN_URL: p.vnPayIpnUrl || "",
};
const source = new URL(url);
source.hostname = "127.0.0.1";
source.port = "55432";
values.LIVE_SOURCE_DATABASE_URL = source.toString();
const admin = new URL(source);
admin.hostname = "db-primary";
admin.port = "5432";
admin.password = password;
values.LIVE_ADMIN_DATABASE_URL = admin.toString();
for (const domain of [
  "catalog",
  "seat",
  "booking",
  "payment",
  "notification",
]) {
  const runtime = new URL(admin);
  runtime.username = "cinema_" + domain;
  runtime.password = crypto.randomBytes(32).toString("hex");
  values["LIVE_" + domain.toUpperCase() + "_DATABASE_URL"] = runtime.toString();
}
const quote = (value) =>
  "'" + String(value).replaceAll("\\", "\\\\").replaceAll("'", "\\'") + "'";
fs.writeFileSync(
  file,
  Object.entries(values)
    .map(([k, v]) => `${k}=${quote(v)}`)
    .join("\n") + "\n",
  { mode: 0o600 },
);
console.log(
  JSON.stringify({
    database: dbName,
    frontendPort: 5174,
    preservedJwt: true,
    source: "running cinema-backend",
    secretFile: "infra/live/.env",
    permissions: "0600",
  }),
);
