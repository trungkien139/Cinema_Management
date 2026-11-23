const fs = require("node:fs");
const path = require("node:path");
async function migrate(options = {}) {
  const env = require("../services/booking-order/src/config/env");
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: options.databaseUrl || env.databaseUrl, max: 1, connectionTimeoutMillis: 10000 });
  let client;
  try {
    client = await pool.connect();
    // schema.sql owns BEGIN/COMMIT and its advisory lock, including legacy upgrades.
    // Use one connection; never wrap a transaction-owning SQL file in another BEGIN.
    await client.query(fs.readFileSync(options.schemaPath || process.env.CINEMA_SCHEMA_PATH ||
      path.resolve(__dirname, "../../database/schema.sql"), "utf8"));
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client?.release();
    await pool.end();
  }
}
if (require.main === module)
  migrate().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
module.exports = { migrate };
