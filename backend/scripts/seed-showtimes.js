// Top up the schedule on an existing database: ensures all cinema rooms exist
// and gives every active movie at least --min-future (default 3) upcoming
// showtimes spread over the next days. Never touches existing sessions.
// Usage: node scripts/seed-showtimes.js [--min-future 3]
const { Pool } = require('pg');
const env = require('../services/booking-order/src/config/env');
const { topUpShowtimes } = require('../services/catalog/src/modules/catalog/schedule.seed');

function argValue(flag, fallback) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? Number(process.argv[index + 1]) : fallback;
}

(async () => {
  const pool = new Pool({ connectionString: env.databaseUrl });
  try {
    const minFuture = argValue('--min-future', 3);
    const result = await topUpShowtimes(pool, { minFuture });
    console.log(JSON.stringify({ ...result, minFuture }, null, 2));
  } finally {
    await pool.end();
  }
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
