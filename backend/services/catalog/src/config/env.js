const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

module.exports = {
  port: Number(process.env.PORT || 4006),
  databaseUrl:
    process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5432/cinema_management",
  jwtSecret: process.env.JWT_SECRET || "cinema-dev-secret",
};