const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

module.exports = {
  port: Number(process.env.PORT || 4001),
  mongoUri:
    process.env.MONGO_URI || "mongodb+srv://<user>:<password>@<cluster>.mongodb.net/cinema_management",
  redisUri: process.env.REDIS_URI || "redis://localhost:6379",
  seatHoldMinutes: Number(process.env.SEAT_HOLD_MINUTES || 10),
  lockTtlMs: Number(process.env.LOCK_TTL_MS || 10_000),
};
