const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

module.exports = {
  port: Number(process.env.PORT || 4006),
  mongoUri: process.env.MONGO_URI || "mongodb+srv://<user>:<password>@<cluster>.mongodb.net/cinema_management",
  jwtSecret: process.env.JWT_SECRET || "cinema-dev-secret",
};