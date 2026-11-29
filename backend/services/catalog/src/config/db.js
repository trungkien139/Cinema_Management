const { createPool } = require("../../../../shared/database");

let pool = null;

function initPool(databaseUrl) {
  if (!pool) pool = createPool(databaseUrl);
  return pool;
}

async function connectDb(databaseUrl) {
  initPool(databaseUrl);
  await require('../../../../shared/database').checkDatabase(pool);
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

module.exports = { connectDb, initPool, getPool, query };
