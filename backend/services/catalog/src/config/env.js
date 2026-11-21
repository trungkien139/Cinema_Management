const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

module.exports = {
  redisUri: process.env.REDIS_URI || "redis://localhost:6379",
  port: Number(process.env.PORT || 4006),
  databaseUrl:
    process.env.DATABASE_URL || "postgresql://cinema:cinema_dev_password@localhost:55432/cinema_management",
  jwtSecret: process.env.JWT_SECRET || "cinema-dev-secret",
};