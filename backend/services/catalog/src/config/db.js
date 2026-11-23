const { createPool } = require("../../../../shared/database");

let pool = null;

async function connectDb(databaseUrl) {
  pool = createPool(databaseUrl);
  await pool.query('SELECT 1');
  return pool;
}

function getPool() {
  if (!pool) {
    throw new Error("PostgreSQL pool not initialized. Call connectDb first.");
  }
  return pool;
}

function query(text, params) {
  return getPool().query(text, params);
}

module.exports = { connectDb, getPool, query };
