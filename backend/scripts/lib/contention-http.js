const assert = require('node:assert/strict');

function failure(error) {
  return { name: error.name || 'Error', code: error.cause?.code || error.code || null,
    message: error.name === 'TypeError' ? 'HTTP connection failed' : error.message };
}

async function api(base, route, body, token, key, method, timeoutMs = 60000) {
  const start = Date.now();
  const response = await fetch(base + route, {
    method: method || (body ? 'POST' : 'GET'), signal: AbortSignal.timeout(timeoutMs),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  // Preserve HTTP failures even when a proxy returns HTML instead of JSON.
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { data = { error: 'NON_JSON_HTTP_RESPONSE' }; }
  return { status: response.status, data, instance: response.headers.get('x-instance-id'), durationMs: Date.now() - start };
}

async function preflight(targets, transport, report, timeoutMs = 12000) {
  report.preflight = await Promise.all(targets.map(async target => {
    try {
      const result = await api(target.base, transport === 'direct' ? '/ready' : '/api/bookings',
        undefined, undefined, undefined, 'GET', timeoutMs);
      return { host: target.host, base: target.base, status: result.status, instance: result.instance,
        durationMs: result.durationMs,
        passed: result.status === (transport === 'direct' ? 200 : 401) && result.instance === 'booking-' + target.host };
    } catch (error) { return { host: target.host, base: target.base, passed: false, error: failure(error) }; }
  }));
  const bad = report.preflight.filter(result => !result.passed);
  assert.equal(bad.length, 0, 'Booking preflight failed: ' + bad.map(r =>
    `${r.host.toUpperCase()}: ${r.error?.code || r.error?.name || `HTTP ${r.status}, instance=${r.instance}`}`).join('; ')
    + '. No fixture accounts or contention requests were created.');
}

async function race(users, body, report, timeoutMs = 60000) {
  // All requests are dispatched together, exactly once with their original stable keys.
  // Do not retry writes: an absent response may still have committed a booking.

  // đồng thời gửi 20 requests 
  const results = await Promise.all(users.map(async (user, index) => {
    const start = Date.now();
    try {
      const response = await api(user.base, '/api/bookings/create', body, user.token, user.key, undefined, timeoutMs);
      return { client: index + 1, host: user.host, status: response.status, instance: response.instance,
        durationMs: response.durationMs, bookingId: response.status === 201 ? response.data.bookingId : null,
        error: response.status >= 400 ? response.data.error || 'HTTP_ERROR' : null };
    } catch (error) {
      return { client: index + 1, host: user.host, status: null, instance: null,
        durationMs: Date.now() - start, transportError: failure(error) };
    }
  }));

  report.attempts = results;
  report.statuses = results.filter(r => r.status !== null).map(r => r.status);
  report.instances = results.filter(r => r.status !== null).map(r => r.instance);
  report.responseCount = report.statuses.length;
  report.transportFailures = results.filter(r => r.transportError);
  report.responsesByHost = Object.fromEntries([...new Set(users.map(u => u.host))].map(host => [host, {
    expected: users.filter(u => u.host === host).length,
    received: results.filter(r => r.host === host && r.status !== null).length,
  }]));
  return results;
}


// kiểm chứng 1 thành công, 19 lỗi
function assertContention(report) {
  assert.equal(report.responseCount, report.clientCount, 'Every contender must receive an HTTP response: '
    + report.transportFailures.map(r => `client ${r.client}/${r.host}: ${r.transportError.code || r.transportError.name}`).join('; '));
  assert.ok(report.attempts.every(r => r.instance === 'booking-' + r.host), 'Requests must hit their selected Booking replica; gateway fallback is not proof of that replica');
  assert.equal(report.statuses.filter(s => s === 201).length, 1, 'Exactly one contender may hold the seat');
  assert.equal(report.statuses.filter(s => s === 409).length, report.clientCount - 1, 'Every losing contender must receive a conflict');
  assert.ok(report.attempts.filter(r => r.status === 201).every(r => typeof r.bookingId === 'string' && r.bookingId), 'A successful response must identify its booking');
}
module.exports = { api, preflight, race, assertContention, failure };
