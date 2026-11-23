const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {recoverWebCatalog}=require('../services/catalog/src/modules/catalog/catalog.recovery');
test('original web catalog recovery preserves existing data, metadata and history and is idempotent', {skip:!process.env.CINEMA_TEST_DATABASE_URL},async()=>{
 const {Pool}=require('pg');
 const admin=new Pool({connectionString:process.env.CINEMA_TEST_DATABASE_URL});
 const schema=`catalog_recovery_${crypto.randomUUID().replace(/-/g,'')}`;
 await admin.query(`CREATE SCHEMA ${schema}`);
 const url=new URL(process.env.CINEMA_TEST_DATABASE_URL);url.searchParams.set('options',`-c search_path=${schema}`);
 const pool=new Pool({connectionString:url.toString()});
 try{
  await pool.query(fs.readFileSync(path.resolve(__dirname,'../../database/schema.sql'),'utf8'));
  await pool.query(`INSERT INTO movies(movie_id,title,genre,rating,poster,showtime_key) VALUES
    ('movie-1','Admin Custom Film','Drama','9','/admin-poster.svg','admin-custom'),
    ('existing-dune','Dune: Part Two','Custom genre','10','/custom-dune.svg','custom-dune')`);
  await pool.query("UPDATE movies SET active=FALSE,trailer_url='https://example.test/custom-trailer' WHERE movie_id='existing-dune'");
  await pool.query(`INSERT INTO showtimes(showtime_id,movie_id,movie_title,showtime_key,label,starts_at,ends_at,seat_price)
    VALUES('historic-session','movie-1','Admin Custom Film','admin-custom','Historic',NOW()-INTERVAL '2 days',NOW()-INTERVAL '1 day',99000)`);
  await pool.query("INSERT INTO users(id,full_name,email,password_hash) VALUES('historic-user','Test','test@example.test','test-hash')");
  await pool.query(`INSERT INTO bookings(booking_id,user_id,movie_title,showtime_id,showtime_label,show_date,show_month,show_year,seat_ids,seat_price,total_amount,hold_expires_at,booking_status,payment_status)
    VALUES('historic-booking','historic-user','Admin Custom Film','historic-session','Historic',20,11,2026,ARRAY['A1'],99000,99000,NOW()-INTERVAL '2 days','BOOKED','PAID')`);
  const originalMovie=(await pool.query("SELECT * FROM movies WHERE movie_id='movie-1'")).rows[0];
  const originalBooking=(await pool.query('SELECT * FROM bookings')).rows[0];
  const originalSession=(await pool.query("SELECT * FROM showtimes WHERE showtime_id='historic-session'")).rows[0];
  await assert.rejects(recoverWebCatalog(pool,{withDemoShowtimes:true}),/REQUIRES_MOCK_PAYMENT/);
  const result=await recoverWebCatalog(pool,{withDemoShowtimes:true,allowDemo:true});
  assert.equal(result.insertedMovies,19);assert.equal(result.matchedMovies,1);assert.equal(result.insertedShowtimes,60);
  assert.deepEqual((await pool.query("SELECT * FROM movies WHERE movie_id='movie-1'")).rows[0],originalMovie);
  assert.deepEqual((await pool.query('SELECT * FROM bookings')).rows[0],originalBooking);
  assert.deepEqual((await pool.query("SELECT * FROM showtimes WHERE showtime_id='historic-session'")).rows[0],originalSession);
  const dune=(await pool.query("SELECT * FROM movies WHERE movie_id='existing-dune'")).rows[0];
  assert.equal(dune.active,false);assert.equal(dune.poster,'/custom-dune.svg');assert.equal(dune.trailer_url,'https://example.test/custom-trailer');assert.equal(dune.duration,'166 min');
  const restored=(await pool.query("SELECT * FROM movies WHERE movie_id='web-movie-2'")).rows[0];
  assert.equal(restored.title,'Oppenheimer');assert.ok(restored.poster.startsWith('https://'));assert.ok(restored.trailer_url);assert.ok(restored.backdrop_url);assert.equal(restored.duration,'180 min');
  const overlaps=(await pool.query(`SELECT 1 FROM showtimes a JOIN showtimes b ON a.room_id=b.room_id AND a.showtime_id<b.showtime_id
    AND a.starts_at<b.ends_at AND b.starts_at<a.ends_at WHERE a.starts_at>NOW() AND b.starts_at>NOW()`)).rows;
  assert.equal(overlaps.length,0);
  const again=await recoverWebCatalog(pool,{withDemoShowtimes:true,allowDemo:true});
  assert.equal(again.insertedMovies,0);assert.equal(again.insertedShowtimes,0);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS total FROM catalog_imports')).rows[0].total,20);
 }finally{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();}
});
