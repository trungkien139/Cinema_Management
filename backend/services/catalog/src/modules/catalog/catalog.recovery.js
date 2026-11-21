const crypto = require('node:crypto');
const defaults = require('./catalog.defaults.json');
const { transaction } = require('../../../../../shared/transaction');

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
  const room = (await db.query(`SELECT r.* FROM rooms r WHERE r.active
    AND EXISTS(SELECT 1 FROM room_seats s WHERE s.room_id=r.room_id)
    ORDER BY (r.room_id='room-main') DESC,r.room_id LIMIT 1`)).rows[0];
  if (!room) throw new Error('NO_ACTIVE_ROOM_FOR_DEMO');
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`room:${room.room_id}`]);
  const movies = (await db.query(`SELECT m.* FROM movies m WHERE m.active
    AND NOT EXISTS(SELECT 1 FROM showtimes s JOIN rooms r ON r.room_id=s.room_id
      WHERE s.movie_id=m.movie_id AND s.active AND r.active AND s.starts_at>$1)
    ORDER BY m.display_order,m.created_at`,[now])).rows;
  const parts = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const part = type => parts.find(p=>p.type===type).value;
  const midnight = new Date(`${part('year')}-${part('month')}-${part('day')}T00:00:00+07:00`).getTime();
  const slots = [9*60,12*60+30,16*60,19*60+30,23*60];
  let inserted=0;
  for (const movie of movies) {
    const minutes = Number.parseInt(movie.duration,10) || 180;
    if (minutes<1 || minutes>480) throw new Error('INVALID_MOVIE_DURATION');
    let scheduled=false;
    for (let day=0;day<60 && !scheduled;day++) for (const slot of slots) {
      const start=new Date(midnight+day*86400000+slot*60000),end=new Date(start.getTime()+minutes*60000);
      if (start.getTime()<=now.getTime()+30*60000) continue;
      const overlap=await db.query(`SELECT 1 FROM showtimes WHERE room_id=$1 AND active
        AND starts_at<$3::timestamptz+INTERVAL '15 minutes'
        AND COALESCE(ends_at,starts_at+INTERVAL '3 hours')>$2::timestamptz-INTERVAL '15 minutes' LIMIT 1`,[room.room_id,start,end]);
      if(overlap.rowCount)continue;
      const hour=String(Math.floor(slot/60)).padStart(2,'0'),minute=String(slot%60).padStart(2,'0');
      await db.query(`INSERT INTO showtimes(showtime_id,movie_id,movie_title,showtime_key,label,starts_at,ends_at,seat_price,room_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,120000,$8)`,[crypto.randomUUID(),movie.movie_id,movie.title,movie.showtime_key,`${hour}:${minute}`,start,end,room.room_id]);
      inserted++;scheduled=true;break;
    }
    if(!scheduled)throw new Error('NO_FREE_DEMO_SLOT');
  }
  return inserted;
}
module.exports={recoverWebCatalog};
