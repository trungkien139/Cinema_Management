// Opt-in live API verification: distinct users, multiple Booking replicas, one seat.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const root = path.resolve(__dirname, '../..');
const config = require('dotenv').parse(fs.readFileSync(path.join(root, 'infra/multihost/.env')));
const report = { startedAt: new Date().toISOString(), passed: false };
async function api(base, route, body, token, key, method) {
  const response = await fetch(base + route, {
    method: method || (body ? 'POST' : 'GET'), signal: AbortSignal.timeout(60000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, data: await response.json(), instance: response.headers.get('x-instance-id') };
}
async function run() {
  assert.equal(process.env.MULTIHOST_SMOKE_FIXTURE_ACCOUNT, 'true', 'Explicitly enable disposable API accounts');
  const hosts = (process.env.MULTIHOST_CONTENTION_HOSTS || 'a,c').split(',');
  assert.ok(hosts.length >= 2 && hosts.length <= 3);
  assert.equal(new Set(hosts).size, hosts.length);
  assert.ok(hosts.every(h => ['a', 'b', 'c'].includes(h)));
  const clients = Number(process.env.MULTIHOST_CONTENTION_CLIENTS || hosts.length);
  assert.ok(Number.isInteger(clients) && clients >= hosts.length && clients <= 50);
  const ctx = await require('./split-multihost-databases').connection();
  // This verifier needs the discovered URL, not a long-lived admin lease.
  ctx.db.release(); ctx.db = null;
  const url = new URL(ctx.url); url.pathname = '/cinema_booking';
  const db = new Pool({ connectionString: url.toString(), connectionTimeoutMillis: 10000 });
  const users = [], bookings = [];
  const edge = `http://${config.IP_A}:5174`;
  try {
    for (let index = 0; index < clients; index++) {
      const host = hosts[index % hosts.length];
      const base = `http://${config['IP_' + host.toUpperCase()]}:14003`;
      const email = 'seat-contention-' + crypto.randomUUID() + '@example.invalid';
      const password = crypto.randomBytes(24).toString('base64url');
      const registered = await api(edge, '/api/auth/register', { fullName: 'Seat contention verification', email, password });
      assert.ok(registered.status < 300, 'Fixture registration failed');
      const user = { id: registered.data.user.id, base };
      users.push(user);
      const login = await api(edge, '/api/auth/login', { email, password });
      assert.equal(login.status, 200); user.token = login.data.accessToken;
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
    const body = { showtimeId: show.showtimeId, seatIds: [seat.seatId] };
    const attempts = await Promise.allSettled(users.map(async user => {
      const response = await api(user.base, '/api/bookings/create', body, user.token, crypto.randomUUID());
      if (response.status < 300) bookings.push({ user, id: response.data.bookingId });
      return response;
    }));
    const responses = attempts.filter(r => r.status === 'fulfilled').map(r => r.value);
    assert.equal(responses.length, clients, 'Every contender must receive an HTTP response');
    report.hosts = hosts; report.instances = responses.map(r => r.instance);
    report.clientCount = clients;
    report.statuses = responses.map(r => r.status);
    report.seatId = seat.seatId; report.showtimeId = show.showtimeId;
    assert.equal(new Set(report.instances).size, hosts.length, 'Requests must hit all selected replicas');
    assert.equal(bookings.length, 1, 'Exactly one contender may hold the seat');
    assert.equal(responses.filter(r => r.status === 409).length, clients - 1,
      'Every losing contender must receive a conflict');
    report.passed = true;
  } finally {
    const cleanupErrors = [];
    for (const booking of bookings) {
      try {
        const cancelled = await api(booking.user.base, '/api/bookings/' + booking.id,
          undefined, booking.user.token, undefined, 'DELETE');
        assert.ok(cancelled.status < 300, 'Fixture booking must be cancelled');
      } catch (error) { cleanupErrors.push({ bookingId: booking.id, error: error.message }); }
    }
    report.cancelledFixtureBookings = bookings.length;
    for (const user of users) {
      await db.query('UPDATE booking.users SET active=false,token_version=token_version+1 WHERE id::text=$1', [String(user.id)]);
      await db.query('UPDATE booking.refresh_tokens SET revoked=true WHERE user_id=$1', [String(user.id)]);
    }
    report.disabledFixtureAccounts = users.length;
    await db.end(); await ctx.pool.end();
    report.completedAt = new Date().toISOString();
    if (cleanupErrors.length) { report.cleanupErrors = cleanupErrors; report.passed = false; }
    fs.writeFileSync(path.join(root, 'docs/verification/multihost/startup-rollout-contention.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
    if (cleanupErrors.length) throw new Error('Fixture cleanup incomplete; see report');
  }
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
