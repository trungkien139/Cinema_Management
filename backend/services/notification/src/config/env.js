const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

module.exports = {
  databaseUrl: process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:55432/cinema_management',
  internalServiceSecret: process.env.INTERNAL_SERVICE_SECRET || "cinema-dev-internal-secret",
  smtpHost: process.env.SMTP_HOST || '', smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpUser: process.env.SMTP_USER || '', smtpPass: process.env.SMTP_PASS || '', smtpFrom: process.env.SMTP_FROM || '',
  port: Number(process.env.PORT || 4005),
  kafkaBrokers: (process.env.KAFKA_BROKERS || "127.0.0.1:9092")
    .split(",")
    .map((b) => b.trim())
    .filter(Boolean),
};
