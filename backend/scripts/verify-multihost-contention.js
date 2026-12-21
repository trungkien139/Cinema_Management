// Opt-in live API verification: distinct users, three Booking replicas, one seat.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { api, preflight, race, assertContention, failure } = require('./lib/contention-http');
const root = path.resolve(__dirname, '../..');
const config = require('dotenv').parse(fs.readFileSync(path.join(root, 'infra/multihost/.env')));
const report = { startedAt: new Date().toISOString(), passed: false };
async function run() {
  assert.equal(process.env.MULTIHOST_SMOKE_FIXTURE_ACCOUNT, 'true', 'Explicitly enable disposable API accounts');
  const hosts = (process.env.MULTIHOST_CONTENTION_HOSTS || 'a,c').split(',');
  assert.ok(hosts.length >= 2 && hosts.length <= 3);
  assert.equal(new Set(hosts).size, hosts.length);
  assert.ok(hosts.every(h => ['a', 'b', 'c'].includes(h)));
  const clients = Number(process.env.MULTIHOST_CONTENTION_CLIENTS || hosts.length);
  assert.ok(Number.isInteger(clients) && clients >= hosts.length && clients <= 50);
  const transport = process.env.MULTIHOST_CONTENTION_TRANSPORT || 'edge';
  assert.ok(['edge', 'direct'].includes(transport), 'Transport must be edge or direct');
  const targets = hosts.map(host => ({ host,
    base: `http://${config['IP_' + host.toUpperCase()]}:${transport === 'direct' ? 14003 : 5174}` }));
  Object.assign(report, { hosts, clientCount: clients, transport, attempts: [], statuses: [], instances: [],
    cancelledFixtureBookings: 0, disabledFixtureAccounts: 0 });
  const users = [];
  let ctx, db, mainError;
  try {
    console.error('Kiểm tra đường truy cập và đúng Booking instance trên từng máy...');
    await preflight(targets, transport, report);
    ctx = await require('./split-multihost-databases').connection();
    ctx.db.release(); ctx.db = null;
    const url = new URL(ctx.url); url.pathname = '/cinema_booking';
    db = new Pool({ connectionString: url.toString(), connectionTimeoutMillis: 10000, query_timeout: 15000 });
    db.on('error', () => {});
    const edge = `http://${config.IP_A}:5174`;
    console.error(`Chuẩn bị ${clients} tài khoản thử; chưa gửi các request tranh ghế...`);

    // tạo 20 tài khoản
    for (let index = 0; index < clients; index++) {
      const target = targets[index % targets.length];
      const email = 'seat-contention-' + crypto.randomUUID() + '@example.invalid';
      const password = crypto.randomBytes(24).toString('base64url');
      const registered = await api(edge, '/api/auth/register', { fullName: 'Seat contention verification', email, password });

      
      assert.equal(registered.status, 201, 'Fixture registration failed');
      const user = { id: registered.data.user.id, ...target, key: crypto.randomUUID() };
      users.push(user);
      const login = await api(edge, '/api/auth/login', { email, password });
      assert.equal(login.status, 200); user.token = login.data.accessToken;
      // Verify actual authenticated DB access on every target before dispatching writes.
      if (index < hosts.length) {
        const check = await api(user.base, '/api/bookings', undefined, user.token);
        assert.equal(check.status, 200, 'Authenticated Booking preflight failed');
        assert.equal(check.instance, 'booking-' + user.host, 'Wrong replica during authenticated preflight');
      }
      if ((index + 1) % 5 === 0) console.error(`Đã chuẩn bị ${index + 1}/${clients} tài khoản.`);
    }
    const shows = await api(edge, '/api/catalog/showtimes'); assert.equal(shows.status, 200);
    let show, seat;
    for (const candidate of shows.data.items.slice(0, 10)) {
      const seats = await api(edge, '/api/seats/' + encodeURIComponent(candidate.showtimeId));
      assert.equal(seats.status, 200);
      seat = seats.data.items.find(s => s.status === 'AVAILABLE');
      if (seat) { show = candidate; break; }
    }
    assert.ok(show && seat, 'Need an existing future showtime; never seed to force a test');
    Object.assign(report, { movieTitle: show.movieTitle || show.title || null, startsAt: show.startsAt,
      seatId: seat.seatId, showtimeId: show.showtimeId });
    console.error(`Gửi đồng thời ${clients} request cho cùng một ghế qua ${hosts.length} web gateway...`);
    await race(users, { showtimeId: show.showtimeId, seatIds: [seat.seatId] }, report);
    assertContention(report);
    report.passed = true;
  } catch (error) {
    mainError = error; report.error = failure(error);
  } finally {
    const cleanupErrors = [];
    if (db && users.length) {
      try {
        // Reconcile even successful writes whose HTTP response was lost. These users and
        // keys belong only to this run; never cancel unrelated customer bookings.
        const rows = (await db.query(`SELECT booking_id,user_id,booking_status,payment_status FROM booking.bookings
          WHERE user_id::text=ANY($1::text[]) AND request_key=ANY($2::text[])`,
        [users.map(u => String(u.id)), users.map(u => u.key)])).rows;
        report.fixtureBookingsFound = rows.length;
        for (const booking of rows) {
          const user = users.find(u => String(u.id) === String(booking.user_id));
          try {
            assert.equal(booking.payment_status, 'UNPAID', 'Never cancel a paid booking in this hold-only test');
            const cancelled = await api(user.base, '/api/bookings/' + booking.booking_id,
              undefined, user.token, undefined, 'DELETE');
            assert.ok(cancelled.status < 300, 'Fixture booking must be cancelled');
            report.cancelledFixtureBookings++;
          } catch (error) { cleanupErrors.push({ bookingId: booking.booking_id, error: failure(error) }); }
        }
      } catch (error) { cleanupErrors.push({ phase: 'booking-reconciliation', error: failure(error) }); }
      for (const user of users) {
        try {
          await db.query('UPDATE booking.users SET active=false,token_version=token_version+1 WHERE id::text=$1', [String(user.id)]);
          await db.query('UPDATE booking.refresh_tokens SET revoked=true WHERE user_id=$1', [String(user.id)]);
          report.disabledFixtureAccounts++;
        } catch (error) { cleanupErrors.push({ phase: 'disable-fixture', userId: user.id, error: failure(error) }); }
      }
    }
    if (db) await db.end().catch(error => cleanupErrors.push({ phase: 'close-db', error: failure(error) }));
    if (ctx) await ctx.pool.end().catch(error => cleanupErrors.push({ phase: 'close-discovery', error: failure(error) }));
    report.completedAt = new Date().toISOString();
    if (cleanupErrors.length) { report.cleanupErrors = cleanupErrors; report.passed = false; }
    const directory = path.join(root, 'docs/verification/multihost');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'startup-rollout-contention.json'), JSON.stringify(report, null, 2) + '\n');
    const history = path.join(root, 'docs/verification/demo-manual'); fs.mkdirSync(history, { recursive: true });
    const snapshot = path.join(history, 'kb1-run-' + crypto.randomUUID() + '.json');
    fs.writeFileSync(snapshot, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify(report));
    if (cleanupErrors.length && !mainError) mainError = new Error('Fixture cleanup incomplete; see report');
  }
  if (mainError) throw mainError;
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
