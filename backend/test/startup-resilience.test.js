const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { createStartup } = require('../shared/startup');
const { createProbe } = require('../shared/observability');

test('database startup retries serially, starts workers once and aborts backoff on shutdown', async () => {
  const startup = createStartup('fixture', { initialDelayMs: 10, maxDelayMs: 20 });
  let calls = 0, active = 0, maxActive = 0, workers = 0;
  await startup.run(async () => {
    maxActive = Math.max(maxActive, ++active);
    await sleep(5); active--;
    if (++calls < 3) throw Object.assign(new Error('offline'), { code: 'ECONNREFUSED' });
  }, () => { workers++; });
  assert.equal(startup.state.ready, true); assert.equal(maxActive, 1); assert.equal(workers, 1);
  await startup.run(() => { throw Error('must not initialize again'); });
  assert.equal(workers, 1); await startup.stop(); assert.equal(startup.state.ready, false);
  const waiting = createStartup('waiting', { initialDelayMs: 60000 });
  waiting.run(() => { throw Object.assign(new Error('offline'), { code: 'ECONNREFUSED' }); });
  await sleep(5);
  const start = Date.now(); await waiting.stop(); assert.ok(Date.now() - start < 100);
});

test('invalid credentials remain visible as a startup failure without a retry or worker loop', async () => {
  const startup = createStartup('bad-config', { initialDelayMs: 1 });
  let calls = 0;
  await startup.run(() => { calls++; throw Object.assign(new Error('invalid password'), { code: '28P01' }); });
  await sleep(20);
  assert.equal(calls, 1); assert.equal(startup.state.status, 'failed');
  assert.equal(startup.state.errorCode, '28P01'); assert.equal(startup.state.ready, false);
});

test('concurrent readiness timeouts cannot enqueue more DB probes; recovery permits a fresh probe', async () => {
  let release, calls = 0;
  const probe = createProbe(() => { calls++; return new Promise(resolve => { release = resolve; }); }, { timeoutMs: 15, cacheMs: 5 });
  const results = await Promise.all(Array.from({ length: 40 }, () => probe()));
  assert.ok(results.every(r => !r.ok)); assert.equal(calls, 1);
  await sleep(25); await Promise.all(Array.from({ length: 40 }, () => probe())); assert.equal(calls, 1);
  release(); await sleep(1);
  const next = probe(); await sleep(1); assert.equal(calls, 2); release();
  assert.equal((await next).ok, true);
});

test('HTTP stays live but rejects business traffic during startup and automatically recovers', async t => {
  const express = require('express'); const { mount } = require('../shared/observability');
  const startup = createStartup('fixture', { initialDelayMs: 10, maxDelayMs: 20 });
  let online = false, executed = 0;
  const db = { query: async () => { if (!online) throw Object.assign(new Error('offline'), { code: 'ECONNREFUSED' }); } };
  const app = express(); mount(app, 'fixture', { db, startup: startup.state });
  app.post('/api/write', (_req, res) => { executed++; res.json({ ok: true }); });
  const server = app.listen(0, '127.0.0.1'); await require('node:events').once(server, 'listening');
  t.after(async () => { await startup.stop(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const initialized = startup.run(() => db.query('SELECT 1'));
  assert.equal((await fetch(base + '/live')).status, 200);
  const unavailable = await fetch(base + '/api/write', { method: 'POST' });
  assert.equal(unavailable.status, 503); assert.equal(unavailable.headers.get('retry-after'), '5'); assert.equal(executed, 0);
  assert.equal((await fetch(base + '/ready')).status, 503);
  online = true; await initialized;
  assert.equal((await fetch(base + '/ready')).status, 200);
  assert.equal((await fetch(base + '/api/write', { method: 'POST' })).status, 200); assert.equal(executed, 1);
});
