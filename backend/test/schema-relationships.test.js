const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const sql = fs.readFileSync(path.resolve(__dirname, '../../database/schema.sql'), 'utf8');
test('schema links enforce new writes, preserve legacy orphans and rerun without duplicating foreign keys',
  { skip: !process.env.CINEMA_TEST_DATABASE_URL }, async () => {
    const { Pool } = require('pg');
    const admin = new Pool({ connectionString: process.env.CINEMA_TEST_DATABASE_URL });
    const schema = `relationships_${crypto.randomUUID().replace(/-/g, '')}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.CINEMA_TEST_DATABASE_URL);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const pool = new Pool({ connectionString: url.toString(), max: 1 });
    const fkStatus = () => pool.query(`SELECT conname, convalidated FROM pg_constraint
      WHERE contype='f' AND connamespace=current_schema()::regnamespace ORDER BY conname`);
    try {
      await pool.query(sql);
      const fresh = (await fkStatus()).rows;
      assert.equal(fresh.length, 22);
      assert.ok(fresh.every(row => row.convalidated));
      const userId = crypto.randomUUID();
      await pool.query("INSERT INTO users(id,full_name,email,password_hash) VALUES($1,'Schema Test','schema@example.test','fixture')", [userId]);
      await pool.query("INSERT INTO movies(movie_id,title,genre,rating,poster,showtime_key) VALUES('film','Film','Drama','8','poster','film')");
      await pool.query(`INSERT INTO showtimes(showtime_id,movie_id,movie_title,showtime_key,label,starts_at,seat_price)
        VALUES('session','film','Film','film','20:00',NOW()+INTERVAL '1 day',120000)`);
      await assert.rejects(pool.query("INSERT INTO seats(showtime_id,seat_id) VALUES('missing-session','A1')"), { code: '23503' });
      // Production hold service writes the seat pointer BEFORE inserting its hold.
      await pool.query('BEGIN');
      await pool.query("INSERT INTO seats(showtime_id,seat_id,status,hold_id,held_by) VALUES('session','A1','HELD','hold-1',$1)", [userId]);
      await pool.query(`INSERT INTO seat_holds(hold_id,showtime_id,seat_id,user_id,expires_at)
        VALUES('hold-1','session','A1',$1,NOW()+INTERVAL '5 minutes')`, [userId]);
      await pool.query('COMMIT');
      await pool.query('BEGIN');
      await pool.query("UPDATE seats SET hold_id='missing-hold' WHERE showtime_id='session' AND seat_id='A1'");
      await assert.rejects(pool.query('COMMIT'), { code: '23503' });
      // Invalid ticket scans must still be recorded, while the scanning admin must exist.
      await pool.query("INSERT INTO ticket_scans(booking_id,scanned_by,result) VALUES('unknown-ticket',$1,'TICKET_NOT_FOUND')", [userId]);
      await assert.rejects(pool.query("INSERT INTO ticket_scans(booking_id,scanned_by,result) VALUES('unknown-ticket','unknown-user','TICKET_NOT_FOUND')"), { code: '23503' });
      await pool.query(sql);
      assert.deepEqual((await fkStatus()).rows, fresh);

      // Reproduce the installed legacy layout (UUID parent IDs, TEXT references, missing showtime).
      await pool.query(`DO $$ DECLARE r RECORD; BEGIN
        FOR r IN SELECT conrelid::regclass AS tbl,conname FROM pg_constraint
          WHERE contype='f' AND connamespace=current_schema()::regnamespace LOOP
          EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',r.tbl,r.conname);
        END LOOP; END $$`);
      await pool.query('ALTER TABLE users ALTER COLUMN id TYPE UUID USING id::uuid');
      await pool.query('ALTER TABLE bookings ALTER COLUMN booking_id TYPE UUID USING booking_id::uuid');
      const bookingId = crypto.randomUUID();
      await pool.query(`INSERT INTO bookings(booking_id,user_id,movie_title,showtime_id,showtime_label,
        show_date,show_month,show_year,seat_ids,seat_price,total_amount,hold_expires_at)
        VALUES($1,$2,'Historic film','missing-history','Historic',1,1,2020,ARRAY['A1'],120000,120000,NOW())`, [bookingId, userId]);
      const before = (await pool.query('SELECT to_jsonb(b) AS content FROM bookings b')).rows;
      await pool.query(sql);
      assert.deepEqual((await pool.query('SELECT to_jsonb(b) AS content FROM bookings b')).rows, before);
      const upgraded = (await fkStatus()).rows;
      assert.equal(upgraded.length, 22);
      assert.deepEqual(upgraded.filter(row => !row.convalidated).map(row => row.conname), ['bookings_showtime_id_fkey']);
      await assert.rejects(pool.query(`INSERT INTO bookings(booking_id,user_id,movie_title,showtime_id,showtime_label,
        show_date,show_month,show_year,seat_ids,seat_price,total_amount,hold_expires_at)
        VALUES($1,$2,'Invalid','missing-history','Invalid',1,1,2020,ARRAY['A1'],120000,120000,NOW())`, [crypto.randomUUID(), userId]), { code: '23503' });
      await pool.query(sql);
      assert.deepEqual((await fkStatus()).rows, upgraded);
      // Once the genuine missing parent is restored, rerunning validates the old rows too.
      await pool.query(`INSERT INTO showtimes(showtime_id,movie_id,movie_title,showtime_key,label,starts_at,seat_price)
        VALUES('missing-history','film','Historic film','film','Historic','2020-01-01',120000)`);
      await pool.query(sql);
      assert.ok((await fkStatus()).rows.every(row => row.convalidated));
    } finally {
      await pool.query('ROLLBACK').catch(() => {});
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  });
