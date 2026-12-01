// Real API smoke against the mock provider; ends by refunding/cancelling its booking.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('pg');
const { connection } = require('./split-multihost-databases');
const root = path.resolve(__dirname, '../..');
const c = require('dotenv').parse(fs.readFileSync(path.join(root, 'infra/multihost/.env')));
const base = process.env.MULTIHOST_SMOKE_ORIGIN || `http://${c.IP_A}:5174`;
const origin = new URL(base);
const configuredEdge = origin.protocol === 'http:' && origin.port === '5174'
  && [c.IP_A, c.IP_B, c.IP_C].includes(origin.hostname);
const configuredService = origin.origin === 'https://cinemax.tail411db8.ts.net';
assert.ok((configuredEdge || configuredService) && origin.pathname === '/'
  && !origin.username && !origin.password && !origin.search && !origin.hash,
  'Use a configured CineMax edge or the shared HTTPS service');
if (configuredService) assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0',
  'Shared HTTPS acceptance requires certificate verification');
const report = { startedAt: new Date().toISOString(), origin: base, mockPayment: true, passed: false };
if (configuredService) report.certificateValidation = true;
async function apiOnce(route, body, token, key, method) {
  const response = await fetch(base + route, {
    method: method || (body ? 'POST' : 'GET'), signal: AbortSignal.timeout(60000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(`${route}: ${response.status} ${data.error || ''}`),
    { status: response.status, code: data.error });
  return { data, instance: response.headers.get('x-instance-id') };
}
async function api(route, body, token, key, method) {
  const readOnly = (method || (body ? 'POST' : 'GET')) === 'GET';
  for (let attempt = 0; ; attempt++) {
    try { return await apiOnce(route, body, token, key, method); }
    catch (error) {
      if (!readOnly || attempt >= 3 || (error.status && error.status < 500)) throw error;
      // Read-only HTTP verification may reconnect after a proxy/primary change.
      // Writes retain their existing idempotency/explicit reconciliation rules.
      (report.readRetries ||= []).push({ route, status: error.status || null, error: error.code || error.name });
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
}
(async () => {
  assert.equal(c.INDEPENDENT_DATABASES, 'true');
  assert.equal(c.PAYMENT_PROVIDER, 'mock');
  assert.ok(process.env.MULTIHOST_SMOKE_ADMIN_PASSWORD || process.env.MULTIHOST_SMOKE_FIXTURE_ACCOUNT === 'true',
    'Provide a smoke password or explicitly enable a temporary fixture account');
  const ctx = await connection();
  const pools = {};
  let session, booking, fixtureId;
  try {
    for (const domain of ['catalog', 'seat', 'booking', 'payment', 'notification']) {
      const url = new URL(ctx.url); url.pathname = '/cinema_' + domain;
      pools[domain] = new Pool({ connectionString: url.toString(), connectionTimeoutMillis: 10000 });
    }
    if (process.env.MULTIHOST_SMOKE_FIXTURE_ACCOUNT === 'true') {
      const email = 'migration-check-' + crypto.randomUUID() + '@example.invalid';
      const password = crypto.randomBytes(24).toString('base64url');
      const registration = (await api('/api/auth/register', {
        fullName: 'Database migration verification', email, password, adminSecret: c.ADMIN_REG_SECRET,
      })).data;
      fixtureId = registration.user.id;
      session = (await api('/api/auth/login', { email, password })).data;
      report.fixturePasswordLogin = true;
      report.sessionMethod = 'Dedicated API-registered smoke fixture; existing users/passwords unchanged; fixture disabled after verification';
    } else {
      session = (await api('/api/auth/login', { email: 'admin', password: process.env.MULTIHOST_SMOKE_ADMIN_PASSWORD })).data;
      report.existingAdminLogin = true;
    }
    assert.equal(session.user.role, 'ADMIN');
    const token = session.accessToken;
    const movies = (await api('/api/catalog/movies')).data.items;
    assert.ok(movies.length >= 20); report.movies = movies.length;
    const movie = movies[0];
    await api('/api/catalog/admin/movies/' + encodeURIComponent(movie.movieId), { title: movie.title }, token, undefined, 'PATCH');
    const journal = (await pools.catalog.query("SELECT status FROM catalog.sales_operations ORDER BY created_at DESC LIMIT 1")).rows[0];
    let barrier;
    // Thaw may complete via the existing recovery worker after a transient
    // inter-service failure. Verify the documented eventual recovery deadline.
    for (let attempt = 0; attempt < 60; attempt++) {
      barrier = (await pools.seat.query('SELECT operation_id FROM seat.sales_barrier WHERE id=1')).rows[0];
      if (barrier?.operation_id === null) break;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.equal(journal.status, 'COMMITTED'); assert.equal(barrier.operation_id, null);
    report.crossDatabaseSalesBarrier = true;
    const shows = (await api('/api/catalog/showtimes')).data.items;
    let show, seat;
    for (const candidate of shows.slice(0, 10)) {
      const seats = (await api('/api/seats/' + encodeURIComponent(candidate.showtimeId))).data.items;
      seat = seats.find(s => s.status === 'AVAILABLE');
      if (seat) { show = candidate; break; }
    }
    assert.ok(show && seat, 'Need an existing future showtime with an available seat; never seed production to force a test');
    const key = crypto.randomUUID(), body = { showtimeId: show.showtimeId, seatIds: [seat.seatId] };
    const created = await api('/api/bookings/create', body, token, key); booking = created.data;
    report.bookingId = booking.bookingId;
    report.bookingAcknowledgedAt = new Date().toISOString();
    const instances = new Set([created.instance]);
    const expectedReplicas = Number(process.env.MULTIHOST_EXPECTED_REPLICAS || 3);
    for (let i = 0; i < 15 && instances.size < expectedReplicas; i++) {
      const replay = await api('/api/bookings/create', body, token, key);
      assert.equal(replay.data.bookingId, booking.bookingId); instances.add(replay.instance);
    }
    assert.equal(instances.size, expectedReplicas); report.bookingInstances = [...instances];
    // Repeating pay for the same booking is explicitly idempotent. A lock-busy
    // conflict is allowed under contention; never retry ambiguous/other errors.
    async function pay() {
      for (let attempt = 0; attempt < 5; attempt++) {
        try { return await api('/api/bookings/pay', { bookingId: booking.bookingId }, token); }
        catch (error) {
          if (error.status !== 409 || error.code !== 'OPERATION_IN_PROGRESS' || attempt === 4) throw error;
          report.paymentBusyRetries = (report.paymentBusyRetries || 0) + 1;
          await new Promise(resolve => setTimeout(resolve, 1500));
        }
      }
    }
    const payments = await Promise.all([pay(), pay()]);
    assert.equal(payments[0].data.paymentRef, payments[1].data.paymentRef);
    await api('/api/bookings/mock-payment', { bookingId: booking.bookingId, outcome: 'SUCCESS' }, token);
    const paid = (await api('/api/bookings/status/' + booking.bookingId, undefined, token)).data;
    assert.equal(paid.bookingStatus, 'BOOKED'); assert.equal(paid.paymentStatus, 'PAID');
    report.paid = true;
    report.paymentAcknowledgedAt = new Date().toISOString();
    assert.equal((await pools.payment.query('SELECT count(*)::int n FROM payment.payments WHERE booking_id=$1', [booking.bookingId])).rows[0].n, 1);
    report.singlePayment = true;
    async function cancelAndReconcile() {
      for (let attempt = 0; attempt < 10; attempt++) {
        try { return (await api('/api/bookings/' + booking.bookingId, undefined, token, undefined, 'DELETE')).data; }
        catch (error) {
          if (error.status !== 409) throw error;
          // Cancellation resumes the same durable CANCELLING operation. A
          // racing recovery/refund/release may already have completed it.
          const state = (await api('/api/bookings/status/' + booking.bookingId, undefined, token)).data;
          report.cancelReconciliations = (report.cancelReconciliations || 0) + 1;
          if (state.bookingStatus === 'CANCELLED' && state.paymentStatus === 'REFUNDED') return state;
          if (state.bookingStatus !== 'CANCELLING' || attempt === 9) throw error;
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
    }
    const cancelled = await cancelAndReconcile();
    assert.equal(cancelled.bookingStatus, 'CANCELLED'); assert.equal(cancelled.paymentStatus, 'REFUNDED');
    report.cancelledAndRefunded = true;
    report.cancelAcknowledgedAt = new Date().toISOString();
    const seats = (await api('/api/seats/' + show.showtimeId)).data.items;
    assert.equal(seats.find(s => s.seatId === seat.seatId).status, 'AVAILABLE'); report.seatReleased = true;
    for (let i = 0; i < 30; i++) {
      const notifications = (await pools.notification.query('SELECT event_id FROM notification.notifications WHERE booking_id=$1', [booking.bookingId])).rows;
      if (notifications.length >= 2) { report.notificationEvents = notifications.map(n => n.event_id); break; }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    assert.ok(report.notificationEvents?.length >= 2, 'Paid/cancel events must reach independent Notification database');
    report.sourceRuntimeSessions = (await ctx.db.query(`SELECT count(*)::int n FROM pg_stat_activity
      WHERE datname='cinema_management' AND usename LIKE 'cinema_%'`)).rows[0].n;
    assert.equal(report.sourceRuntimeSessions, 0);
    report.passed = true;
  } finally {
    if (booking && session && !report.cancelledAndRefunded) {
      try { await api('/api/bookings/' + booking.bookingId, undefined, session.accessToken, undefined, 'DELETE'); }
      catch (error) { report.cleanupError = error.message; }
    }
    if (fixtureId) {
      await pools.booking.query('UPDATE booking.users SET active=false,token_version=token_version+1 WHERE id::text=$1', [String(fixtureId)]);
      await pools.booking.query('UPDATE booking.refresh_tokens SET revoked=true WHERE user_id=$1', [String(fixtureId)]);
      report.fixtureDisabled = true;
    }
    await Promise.all(Object.values(pools).map(p => p.end())); ctx.db.release(); await ctx.pool.end();
    report.completedAt = new Date().toISOString();
    const reportFile = process.env.MULTIHOST_SMOKE_REPORT || 'docs/verification/multihost/independent-flow.json';
    fs.writeFileSync(path.resolve(root, reportFile), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
