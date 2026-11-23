const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

module.exports = {
  internalServiceSecret: process.env.INTERNAL_SERVICE_SECRET || "cinema-dev-internal-secret",
  port: Number(process.env.PORT || 4001),
  databaseUrl:
    process.env.DATABASE_URL ||
    "postgresql://cinema:cinema_dev_password@localhost:55432/cinema_management",
  redisUri: process.env.REDIS_URI || "redis://localhost:6379",
  seatHoldMinutes: Number(process.env.SEAT_HOLD_MINUTES || 1),
  lockTtlMs: Number(process.env.LOCK_TTL_MS || 10_000),
};
