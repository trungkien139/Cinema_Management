const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

module.exports = {
  port: Number(process.env.PORT || 4003),
  databaseUrl:
    process.env.DATABASE_URL ||
    "postgresql://postgres:postgres@127.0.0.1:55432/cinema_management",
  seatServiceBaseUrl: process.env.SEAT_SERVICE_BASE_URL || "http://localhost:4001",
  paymentServiceBaseUrl:
    process.env.PAYMENT_SERVICE_BASE_URL || "http://localhost:4004",
  paymentProvider: process.env.PAYMENT_PROVIDER || "vnpay",
  internalServiceSecret: process.env.INTERNAL_SERVICE_SECRET || "cinema-dev-internal-secret",
  jwtSecret: process.env.JWT_SECRET || "cinema-dev-secret",
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || "15m",
  jwtRefreshExpiresDays: Number(process.env.JWT_REFRESH_EXPIRES_DAYS || 7),
  adminRegistrationSecret: process.env.ADMIN_REG_SECRET || "",
  kafkaBrokers: (process.env.KAFKA_BROKERS || "127.0.0.1:9092").split(",").map((b) => b.trim()).filter(Boolean),
  smtpUser: process.env.SMTP_USER || "",
  smtpPass: process.env.SMTP_PASS || "",
  smtpFrom: process.env.SMTP_FROM || process.env.SMTP_USER || "",
  seatHoldMinutes: Number(process.env.SEAT_HOLD_MINUTES || 1),
};
