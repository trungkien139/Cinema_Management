const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { api, preflight, race, assertContention } = require('../scripts/lib/contention-http');
async function server(t, handler) {
  const instance = http.createServer(handler);
  await new Promise(resolve => instance.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { instance.closeAllConnections(); instance.close(resolve); }));
  return 'http://127.0.0.1:' + instance.address().port;
}
function respond(res, host, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'x-instance-id': 'booking-' + host });
  res.end(JSON.stringify(data));
}
test('20 simultaneous clients retain distinct keys and prove all three gateway replicas', async t => {
  const keys = [], base = await server(t, (req, res) => {
    const host = req.url.split('/')[1];
    if (req.method === 'GET') return respond(res, host, 401, { error: 'INVALID_TOKEN' });
    keys.push(req.headers['idempotency-key']);
    respond(res, host, keys.length === 1 ? 201 : 409, keys.length === 1 ? { bookingId: 'fixture-only' } : { error: 'SEAT_UNAVAILABLE' });
  });
  const targets = ['a', 'b', 'c'].map(host => ({ host, base: base + '/' + host }));
  const report = { clientCount: 20 };
  await preflight(targets, 'edge', report);
  const users = Array.from({ length: 20 }, (_, index) => ({ ...targets[index % 3], key: 'key-' + index, token: 'test' }));
  await race(users, { showtimeId: 'show', seatIds: ['A1'] }, report);assertContention(report);
  assert.equal(new Set(keys).size, 20);assert.equal(keys.length, 20);
  assert.deepEqual(Object.values(report.responsesByHost).map(r => r.received), [7, 7, 6]);
});
test('unreachable host fails preflight before any writes and retains the host error', async t => {
  let writes = 0;
  const base = await server(t, (req, res) => {
    if (req.method !== 'GET') writes++;
    if (req.url.startsWith('/c/')) return req.socket.destroy();
    respond(res, req.url.split('/')[1], 401, { error: 'INVALID_TOKEN' });
  });
  const report = {};
  await assert.rejects(preflight(['a', 'b', 'c'].map(host => ({ host, base: base + '/' + host })), 'edge', report), /C:/);
  assert.equal(writes, 0);assert.equal(report.preflight[2].passed, false);assert.ok(report.preflight[2].error.code);
});
test('gateway fallback to another machine cannot pass replica verification', async t => {
  const base = await server(t, (_req, res) => respond(res, 'a', 401, { error: 'INVALID_TOKEN' }));
  const report = {};
  await assert.rejects(preflight([{ host: 'c', base }], 'edge', report), /instance=booking-a/);
});
test('lost write response is recorded once and is never retried', async t => {
  let writes = 0;
  const base = await server(t, (req, res) => { writes++; req.socket.destroy(); });
  const report = { clientCount: 1 };
  await race([{ host: 'c', base, token: 'secret-not-in-report', key: 'stable-key' }], {}, report);
  assert.equal(writes, 1);assert.equal(report.responseCount, 0);assert.equal(report.attempts[0].host, 'c');
  assert.ok(report.transportFailures[0].transportError.code);
  assert.throws(() => assertContention(report), /client 1\/c/);
  assert.ok(!JSON.stringify(report).includes('secret-not-in-report'));
});
test('HTML proxy errors count as HTTP responses, not missing contenders', async t => {
  const base = await server(t, (_req, res) => { res.writeHead(503, { 'Content-Type': 'text/html' });res.end('<h1>Unavailable</h1>'); });
  const result = await api(base, '/anything');
  assert.equal(result.status, 503);assert.equal(result.data.error, 'NON_JSON_HTTP_RESPONSE');
});
