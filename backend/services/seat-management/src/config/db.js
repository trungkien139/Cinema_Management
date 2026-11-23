const { createPool } = require("../../../../shared/database");
const env = require("./env");

const pool = createPool(env.databaseUrl);

async function connectDb() {
  await pool.query("SELECT 1");
}

module.exports = { pool, connectDb };
