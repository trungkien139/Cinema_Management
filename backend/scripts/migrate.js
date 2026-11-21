const fs = require("node:fs");
const path = require("node:path");
async function migrate() {
  const env = require("../services/booking-order/src/config/env");
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: env.databaseUrl });
  const { transaction } = require("../shared/transaction");
  try {
    await transaction(pool, async (client) => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('cinema-schema',0))",
      );
      await client.query(
        fs.readFileSync(
          process.env.CINEMA_SCHEMA_PATH ||
            path.resolve(__dirname, "../../database/schema.sql"),
          "utf8",
        ),
      );
      await require("../services/booking-order/src/config/migrations").ensureBookingSchema(
        client,
      );
      await require("../services/payment/src/modules/payment/payment.migrations").ensurePaymentSchema(
        client,
      );
    });
  } finally {
    await pool.end();
  }
}
if (require.main === module)
  migrate().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
module.exports = { migrate };
