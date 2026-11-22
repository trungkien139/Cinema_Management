const defaults = require('./catalog.defaults.json');
const { transaction } = require('../../../../../shared/transaction');
const { topUpShowtimes } = require('./schedule.seed');

// Explicit recovery, never called on every startup. Existing movies and schedules remain intact.
async function recoverWebCatalog(pool, { withDemoShowtimes = false, allowDemo = false, now = new Date() } = {}) {
  if (withDemoShowtimes && !allowDemo) throw new Error('DEMO_SCHEDULE_REQUIRES_MOCK_PAYMENT');
  return transaction(pool, async db => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('recover-web-catalog',0))");
    const result = { insertedMovies: 0, matchedMovies: 0, insertedShowtimes: 0, conflicts: [] };
    for (const [index, movie] of defaults.entries()) {
      const existing = (await db.query('SELECT * FROM movies WHERE LOWER(TRIM(title)) = LOWER(TRIM($1)) ORDER BY created_at LIMIT 1 FOR UPDATE', [movie.title])).rows[0];
      let movieId = existing?.movie_id;
      if (!existing) {
        movieId = `web-${movie.id}`;
        const inserted = await db.query(`INSERT INTO movies
          (movie_id,title,genre,rating,poster,showtime_key,backdrop_url,trailer_url,duration,release_date,display_order)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING RETURNING movie_id`,
          [movieId,movie.title,movie.genre,movie.rating,movie.poster,movie.showtimeKey,movie.backdrop || '',movie.trailerUrl || '',movie.duration || '',movie.releaseDate || '',index+1]);
        if (!inserted.rowCount) {result.conflicts.push(movie.title);continue;}
        result.insertedMovies++;
      } else {
        result.matchedMovies++;
        // Enrich only fields that were missing from the old SQL model; preserve administrator edits and visibility.
        await db.query(`UPDATE movies SET
          backdrop_url=CASE WHEN backdrop_url='' THEN $2 ELSE backdrop_url END,
          trailer_url=CASE WHEN trailer_url='' THEN $3 ELSE trailer_url END,
          duration=CASE WHEN duration='' THEN $4 ELSE duration END,
          release_date=CASE WHEN release_date='' THEN $5 ELSE release_date END
          WHERE movie_id=$1`,[movieId,movie.backdrop || '',movie.trailerUrl || '',movie.duration || '',movie.releaseDate || '']);
      }
      await db.query(`INSERT INTO catalog_imports(source_key,movie_id,source_data) VALUES($1,$2,$3)
        ON CONFLICT(source_key) DO NOTHING`,[`original-web:${movie.id}`,movieId,movie]);
    }
    if (withDemoShowtimes) result.insertedShowtimes = await addMissingDemoShowtimes(db, now);
    return result;
  });
}

async function addMissingDemoShowtimes(db, now) {
  // Rich demo schedule: ensures all halls exist, then tops every active movie
  // up to a few upcoming showings spread over the next days.
  try {
    const result = await topUpShowtimes(db, { minFuture: 3, now });
    return result.inserted;
  } catch (error) {
    if (error.message === 'NO_ACTIVE_ROOM_FOR_SCHEDULE') throw new Error('NO_ACTIVE_ROOM_FOR_DEMO');
    throw error;
  }
}
module.exports={recoverWebCatalog};
