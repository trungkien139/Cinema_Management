const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { postInternal, closeHttpClients } = require('../shared/http-client');
const env = { internalServiceSecret: 'test-only' };
async function serve(t, handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  return `http://127.0.0.1:${server.address().port}`;
}
test.after(closeHttpClients);
test('internal request has a total deadline and returns a controlled transport error', async t => {
  const url = await serve(t, () => {}), start = Date.now();
  await assert.rejects(postInternal(env, url, {}, { timeoutMs: 100, service: 'PAYMENT' }), error =>
    error.statusCode === 503 && error.message === 'PAYMENT_SERVICE_UNAVAILABLE');
  assert.ok(Date.now() - start < 1000);
});
test('an explicitly idempotent request retries a lost response with the same key', async t => {
  const keys = [];
  const url = await serve(t, (req, res) => {
    keys.push(req.headers['idempotency-key']);
    if (keys.length === 1) return req.socket.destroy();
    res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true}');
  });
  const response = await postInternal(env, url, {}, { retries: 1, idempotencyKey: 'same-operation' });
  assert.equal(response.data.ok, true); assert.deepEqual(keys, ['same-operation','same-operation']);
});
test('a non-idempotent request never retries an ambiguous transport result', async t => {
  let calls = 0;
  const url = await serve(t, req => { calls++; req.socket.destroy(); });
  await assert.rejects(postInternal(env, url, {})); assert.equal(calls, 1);
  await assert.rejects(postInternal(env, url, {}, { retries: 1 }), /RETRY_REQUIRES_IDEMPOTENCY_KEY/);
  assert.equal(calls, 1);
});
test('business conflicts are preserved and are not retried', async t => {
  let calls = 0;
  const url = await serve(t, (_req, res) => { calls++; res.writeHead(409, { 'Content-Type':'application/json' }); res.end('{"error":"SEAT_BUSY"}'); });
  await assert.rejects(postInternal(env, url, {}, { retries: 1, idempotencyKey:'same' }), error =>
    error.response?.status === 409 && error.response.data.error === 'SEAT_BUSY');
  assert.equal(calls, 1);
});
