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

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id SERIAL PRIMARY KEY,
      token_hash TEXT UNIQUE NOT NULL,
      user_id TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      revoked BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON refresh_tokens (user_id);

    CREATE TABLE IF NOT EXISTS bookings (
      booking_id UUID PRIMARY KEY,
      user_id TEXT NOT NULL,
      movie_title TEXT NOT NULL,
      showtime_id TEXT NOT NULL,
      showtime_label TEXT NOT NULL,
      show_date INT NOT NULL,
      show_month INT NOT NULL,
      show_year INT NOT NULL,
      seat_ids TEXT[] NOT NULL,
      seat_price NUMERIC(12, 2) NOT NULL,
      total_amount NUMERIC(12, 2) NOT NULL,
      hold_ids TEXT[] NOT NULL DEFAULT '{}',
      hold_expires_at TIMESTAMPTZ DEFAULT NULL,
      booking_status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
      payment_status TEXT NOT NULL DEFAULT 'UNPAID',
      payment_ref TEXT DEFAULT NULL,
      payment_method TEXT DEFAULT NULL,
      refund_ref TEXT DEFAULT NULL,
      refunded_at TIMESTAMPTZ DEFAULT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_bookings_user_id ON bookings (user_id);
    CREATE INDEX IF NOT EXISTS idx_bookings_showtime_id ON bookings (showtime_id);
    CREATE INDEX IF NOT EXISTS idx_bookings_payment_status ON bookings (payment_status);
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
