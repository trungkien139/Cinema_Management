const { Pool } = require("pg");
const env = require("./env");

const pool = new Pool({ connectionString: env.databaseUrl });

async function connectDb() {
  await pool.query("SELECT 1");
}

module.exports = { pool, connectDb };
