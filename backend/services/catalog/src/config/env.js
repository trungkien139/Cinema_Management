const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

module.exports = {
  redisUri: process.env.REDIS_URI || "redis://localhost:6379",
  port: Number(process.env.PORT || 4006),
  databaseUrl:
    process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:55432/cinema_management",
  jwtSecret: process.env.JWT_SECRET || "cinema-dev-secret",
};