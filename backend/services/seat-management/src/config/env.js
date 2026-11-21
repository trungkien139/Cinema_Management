const dotenv = require("dotenv");

dotenv.config();

module.exports = {
  port: Number(process.env.PORT || 4001),
  databaseUrl:
    process.env.DATABASE_URL ||
    "postgresql://cinema:cinema_dev_password@localhost:5432/cinema_management",
  redisUri: process.env.REDIS_URI || "redis://localhost:6379",
  seatHoldMinutes: Number(process.env.SEAT_HOLD_MINUTES || 1),
  lockTtlMs: Number(process.env.LOCK_TTL_MS || 10_000),
};
