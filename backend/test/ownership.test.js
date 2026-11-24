const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const crypto = require("node:crypto");
const { migrate, tables } = require("../scripts/migrate-ownership");
test(
  "ownership migrates one domain at a time, denies foreign tables and rolls back without losing rows",
  { skip: !process.env.CINEMA_TEST_DATABASE_URL },
  async (t) => {
    const admin = new Pool({
      connectionString: process.env.CINEMA_TEST_DATABASE_URL,
    });
    const name =
      "cinema_ownership_test_" + crypto.randomBytes(6).toString("hex");
    await admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(process.env.CINEMA_TEST_DATABASE_URL);
    url.pathname = "/" + name;
    const root = url.toString();
    const password = "ownership-test-runtime";
    const pools = [];
    try {
      await require("../scripts/migrate").migrate({ databaseUrl: root });
      const db = new Pool({ connectionString: root });
      pools.push(db);
      await db.query(`
        INSERT INTO users(id,full_name,email,password_hash) VALUES('owner-user','Ownership fixture','ownership@example.test','not-a-login-hash');
        INSERT INTO movies(movie_id,title,genre,rating,poster,showtime_key) VALUES('owner-film','Ownership fixture','Drama','8','poster','owner-film');
        INSERT INTO showtimes(showtime_id,movie_id,movie_title,showtime_key,label,starts_at,seat_price) VALUES('owner-show','owner-film','Ownership fixture','owner-film','09:00',NOW()+INTERVAL '1 day',100);
        INSERT INTO seats(showtime_id,seat_id) VALUES('owner-show','A1');
        INSERT INTO bookings(booking_id,user_id,movie_title,showtime_id,showtime_label,show_date,show_month,show_year,seat_ids,seat_price,total_amount,hold_expires_at)
          VALUES('owner-booking','owner-user','Ownership fixture','owner-show','09:00',24,11,2026,ARRAY['A1'],100,100,NOW()+INTERVAL '5 minutes');
        INSERT INTO payments(payment_ref,booking_id,user_id,amount,status) VALUES('owner-payment','owner-booking','owner-user',100,'PENDING');
        INSERT INTO notifications(event_id,booking_id,recipient,subject,content) VALUES('owner-event','owner-booking','ownership@example.test','Fixture','Fixture');
      `);
      await migrate({ url: root, action: "prepare" });
      for (const domain of Object.keys(tables))
        await migrate({ url: root, action: "up", domain, password });
      const counts = {};
      for (const [domain, ts] of Object.entries(tables)) {
        const table = ts[0];
        counts[domain] = Number(
          (await db.query(`SELECT count(*) n FROM ${domain}.${table}`)).rows[0]
            .n,
        );
      }
      for (const n of Object.values(counts)) assert.equal(n, 1);
      await t.test(
        "all twenty role/foreign-domain pairs reject both SELECT and DELETE",
        async () => {
          for (const domain of Object.keys(tables)) {
            const own = new URL(root);
            own.username = "cinema_" + domain;
            own.password = password;
            const pool = new Pool({ connectionString: own.toString() });
            pools.push(pool);
            await pool.query(`SELECT * FROM ${tables[domain][0]} LIMIT 1`);
            for (const foreign of Object.keys(tables).filter(
              (x) => x !== domain,
            )) {
              await assert.rejects(
                pool.query(
                  `SELECT * FROM ${foreign}.${tables[foreign][0]} LIMIT 1`,
                ),
                (e) => e.code === "42501",
              );
              await assert.rejects(
                pool.query(
                  `DELETE FROM ${foreign}.${tables[foreign][0]} WHERE FALSE`,
                ),
                (e) => e.code === "42501",
              );
            }
          }
        },
      );
      await t.test(
        "projection ignores duplicate and old versions",
        async () => {
          const u = new URL(root);
          u.username = "cinema_booking";
          u.password = password;
          const pool = new Pool({ connectionString: u.toString() });
          pools.push(pool);
          const apply =
            require("../services/booking-order/src/modules/booking/reporting.projection").applyEvents;
          await apply(pool, [
            {
              showtime_id: "projection-test",
              event_id: "9",
              payload: { capacity: 100 },
            },
            {
              showtime_id: "projection-test",
              event_id: "9",
              payload: { capacity: 1 },
            },
            {
              showtime_id: "projection-test",
              event_id: "8",
              payload: { capacity: 2 },
            },
          ]);
          const row = (
            await pool.query(
              "SELECT event_version::text,payload FROM reporting_sessions WHERE showtime_id='projection-test'",
            )
          ).rows[0];
          assert.equal(row.event_version, "9");
          assert.equal(row.payload.capacity, 100);
        },
      );
      for (const domain of Object.keys(tables).reverse())
        await migrate({ url: root, action: "down", domain });
      for (const [domain, ts] of Object.entries(tables))
        assert.equal(
          Number(
            (await db.query(`SELECT count(*) n FROM public.${ts[0]}`)).rows[0]
              .n,
          ),
          counts[domain],
        );
      assert.ok(
        (
          await db.query(
            "SELECT 1 FROM pg_constraint WHERE conname='payments_booking_id_fkey'",
          )
        ).rowCount,
      );
    } finally {
      await Promise.all(pools.map((p) => p.end()));
      await admin.end();
    }
    // Disposable database is intentionally retained for inspection; never delete an application database.
  },
);
