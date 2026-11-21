const { Pool } = require("pg");

let pool = null;

async function initSchema(activePool) {
  await activePool.query(`
    CREATE TABLE IF NOT EXISTS movies (
      movie_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      genre TEXT NOT NULL,
      rating TEXT NOT NULL,
      poster TEXT NOT NULL,
      showtime_key TEXT UNIQUE NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_movies_active ON movies (active);

    CREATE TABLE IF NOT EXISTS events (
      event_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      count TEXT NOT NULL,
      banner TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_events_active ON events (active);

    CREATE TABLE IF NOT EXISTS showtimes (
      showtime_id TEXT PRIMARY KEY,
      movie_id TEXT NOT NULL,
      movie_title TEXT NOT NULL,
      showtime_key TEXT NOT NULL,
      label TEXT NOT NULL,
      starts_at TIMESTAMPTZ NOT NULL,
      seat_price NUMERIC(12, 2) NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_showtimes_movie_id ON showtimes (movie_id);
    CREATE INDEX IF NOT EXISTS idx_showtimes_active_starts ON showtimes (active, starts_at);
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
