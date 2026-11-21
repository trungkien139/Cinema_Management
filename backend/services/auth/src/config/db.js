const { Pool } = require("pg");

let pool = null;

async function initSchema(activePool) {
  await activePool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      password_reset_token_hash TEXT NOT NULL DEFAULT '',
      password_reset_expires_at TIMESTAMPTZ DEFAULT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'CUSTOMER',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);
    CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);
  `);
}

async function connectDb(databaseUrl) {
  const fallbackUrl = "postgresql://postgres:postgres@127.0.0.1:5432/cinema_management";
  try {
    pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
    await pool.query("SELECT 1");
  } catch (err) {
    if (databaseUrl !== fallbackUrl) {
      console.warn(`Primary DATABASE_URL failed (${err.message}), falling back to ${fallbackUrl}`);
      pool = new Pool({ connectionString: fallbackUrl, connectionTimeoutMillis: 5000 });
      await pool.query("SELECT 1");
    } else {
      throw err;
    }
  }
  await initSchema(pool);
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
