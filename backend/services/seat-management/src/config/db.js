const { Pool } = require("pg");

let pool = null;

function mapSeatRow(row) {
  if (!row) return null;
  return {
    showtimeId: row.showtime_id,
    seatId: row.seat_id,
    status: row.status,
    holdId: row.hold_id,
    heldBy: row.held_by,
    holdExpiresAt: row.hold_expires_at ? new Date(row.hold_expires_at) : null,
    version: Number(row.version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapHoldRow(row) {
  if (!row) return null;
  return {
    holdId: row.hold_id,
    showtimeId: row.showtime_id,
    seatId: row.seat_id,
    userId: row.user_id,
    status: row.status,
    expiresAt: row.expires_at ? new Date(row.expires_at) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function initSchema(activePool) {
  await activePool.query(`
    CREATE TABLE IF NOT EXISTS seats (
      showtime_id TEXT NOT NULL,
      seat_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'AVAILABLE',
      hold_id TEXT DEFAULT NULL,
      held_by TEXT DEFAULT NULL,
      hold_expires_at TIMESTAMPTZ DEFAULT NULL,
      version INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (showtime_id, seat_id)
    );
    CREATE INDEX IF NOT EXISTS idx_seats_showtime_id ON seats (showtime_id);
    CREATE INDEX IF NOT EXISTS idx_seats_status_expires ON seats (status, hold_expires_at);

    CREATE TABLE IF NOT EXISTS holds (
      hold_id UUID PRIMARY KEY,
      showtime_id TEXT NOT NULL,
      seat_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_holds_showtime_id ON holds (showtime_id);
    CREATE INDEX IF NOT EXISTS idx_holds_user_id ON holds (user_id);
    CREATE INDEX IF NOT EXISTS idx_holds_status_expires ON holds (status, expires_at);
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

module.exports = { connectDb, getPool, query, mapSeatRow, mapHoldRow };
