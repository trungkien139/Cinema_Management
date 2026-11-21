const { Pool } = require("pg");

let pool = null;

async function connectDb(databaseUrl) {
  pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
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
