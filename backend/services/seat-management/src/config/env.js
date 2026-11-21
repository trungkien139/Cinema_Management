const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

module.exports = {
  port: Number(process.env.PORT || 4001),
  databaseUrl:
    process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5432/cinema_management",
  redisUri: process.env.REDIS_URI || "redis://127.0.0.1:6379",
  seatHoldMinutes: Number(process.env.SEAT_HOLD_MINUTES || 10),
  lockTtlMs: Number(process.env.LOCK_TTL_MS || 10_000),
};
