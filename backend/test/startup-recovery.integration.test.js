const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');

test('all five real services survive DB outage at boot and after readiness, then recover without process restart',
  { skip: !process.env.STARTUP_TEST_PG_URL, timeout: 90000 }, async t => {
    const { Pool } = require('pg');
    const direct = new URL(process.env.STARTUP_TEST_PG_URL);
    assert.equal(direct.pathname, '/startup_fixture', 'Only the dedicated disposable fixture may be used');
    const admin = new Pool({ connectionString: direct.toString(), connectionTimeoutMillis: 5000 });
    t.after(() => admin.end());
    const end = Date.now() + 20000;
    for (;;) {
      try { await admin.query('SELECT 1'); break; }
      catch (error) { if (Date.now() > end) throw error; await sleep(100); }
    }
    await require('../scripts/migrate').migrate({ databaseUrl: direct.toString() });
    await require('../scripts/migrate-ownership').migrate({ url: direct.toString(), action: 'prepare' });
    // Reproduce the production crash: a checked-out client loses its connection
    // between queries, when pg-pool's idle listener is intentionally absent.
    const previousHosts = process.env.DATABASE_FAILOVER_HOSTS;
    try {
      for (const failover of [false, true]) {
        process.env.DATABASE_FAILOVER_HOSTS = failover ? direct.host + ',' + direct.host : '';
        const pool = require('../shared/database').createPool(direct.toString(), { connectionTimeoutMillis: 2000 });
        try {
          const client = await pool.connect();
          const pid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
          await admin.query('SELECT pg_terminate_backend($1)', [pid]);
          await sleep(100);
          await assert.rejects(client.query('SELECT 1'));
          client.release();
          assert.equal((await pool.query('SELECT 1 AS n')).rows[0].n, 1);
          // Exercise callback checkout too (native pg-pool.query uses this form).
          const lease = failover ? await pool.connect().then(client => ({ client, release: () => client.release() }))
            : await new Promise((resolve, reject) => pool.connect((error, client, release) =>
              error ? reject(error) : resolve({ client, release })));
          const nextPid = (await lease.client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
          await admin.query('SELECT pg_terminate_backend($1)', [nextPid]);
          await sleep(100);
          lease.release();
          assert.equal((await pool.query('SELECT 1 AS n')).rows[0].n, 1);
        } finally { await pool.end(); }
      }
    } finally {
      if (previousHosts === undefined) delete process.env.DATABASE_FAILOVER_HOSTS;
      else process.env.DATABASE_FAILOVER_HOSTS = previousHosts;
    }
    let online = false;
    const sockets = new Set();
    const proxy = net.createServer(socket => {
      sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
      if (!online) { socket.destroy(); return; }
      const upstream = net.connect(Number(direct.port), direct.hostname);
      sockets.add(upstream); upstream.on('error', () => socket.destroy());
      upstream.on('close', () => sockets.delete(upstream));
      socket.pipe(upstream).pipe(socket); socket.on('close', () => upstream.destroy());
    });
    proxy.listen(0, '127.0.0.1'); await once(proxy, 'listening');
    t.after(async () => { for (const s of sockets) s.destroy(); await new Promise(r => proxy.close(r)); });
    const url = new URL(direct); url.port = String(proxy.address().port);
    const children = [];
    t.after(async () => {
      for (const entry of children) if (entry.child.exitCode === null) entry.child.kill('SIGTERM');
      await Promise.all(children.map(async entry => {
        if (entry.child.exitCode !== null) return;
        await Promise.race([entry.exited, sleep(7000)]);
        if (entry.child.exitCode === null) { entry.child.kill('SIGKILL'); await entry.exited; }
      }));
    });
    for (const service of ['catalog', 'booking-order', 'seat-management', 'payment', 'notification']) {
      // Stay outside macOS's outbound ephemeral range to avoid a client taking the
      // released port while the child process is loading its modules.
      let portServer;
      for (;;) {
        portServer = net.createServer();
        try { portServer.listen(20000 + require('node:crypto').randomInt(10000)); await once(portServer, 'listening'); break; }
        catch (error) { if (error.code !== 'EADDRINUSE') throw error; }
      }
      const port = portServer.address().port;await new Promise(r => portServer.close(r));
      const child = spawn(process.execPath, ['services/' + service + '/src/server.js'], {
        cwd: path.resolve(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, NODE_ENV: 'test', PORT: String(port), DATABASE_URL: url.toString(),
          DATABASE_FAILOVER_HOSTS: '', DATA_OWNERSHIP: 'false', INDEPENDENT_DATABASES: 'false',
          REDIS_URI: process.env.STARTUP_TEST_REDIS_URL, REDIS_SENTINELS: '',
          KAFKA_BROKERS: '127.0.0.1:1', PAYMENT_PROVIDER: 'mock', ALLOW_MOCK_PAYMENTS: 'true',
          DB_CONNECT_TIMEOUT_MS: '1000', DB_POOL_MAX: '2', READINESS_TIMEOUT_MS: '1000',
          READINESS_REQUIRE_WRITABLE_DB: 'true', SHUTDOWN_TIMEOUT_MS: '6000',
          JWT_SECRET: 'disposable-startup-fixture', INTERNAL_SERVICE_SECRET: 'disposable-startup-fixture' },
      });
      const entry = { service, port, child, logs: '', exited: once(child, 'exit') };
      child.stdout.on('data', b => entry.logs += b);child.stderr.on('data', b => entry.logs += b);children.push(entry);
    }
    async function status(entry, route) {
      return fetch(`http://127.0.0.1:${entry.port}${route}`, { signal: AbortSignal.timeout(2000) });
    }
    for (const entry of children) {
      const deadline = Date.now() + 15000;
      for (;;) {
        try { if ((await status(entry, '/live')).status === 200) break; } catch {}
        assert.equal(entry.child.exitCode, null, entry.logs);
        assert.ok(Date.now() < deadline, entry.logs); await sleep(30);
      }
      assert.equal((await status(entry, '/ready')).status, 503, entry.logs);
      assert.equal((await status(entry, '/api/blocked-while-offline')).status, 503, entry.logs);
    }
    async function allReady() {
      for (const entry of children) {
        const deadline = Date.now() + 20000;
        while ((await status(entry, '/ready')).status !== 200) {
          assert.equal(entry.child.exitCode, null, entry.logs);
          assert.ok(Date.now() < deadline, entry.service + ': ' + entry.logs); await sleep(100);
        }
      }
    }
    online = true; await allReady();
    online = false; for (const s of sockets) s.destroy();await sleep(1200);
    for (const entry of children) {
      assert.equal(entry.child.exitCode, null, entry.logs);
      assert.equal((await status(entry, '/live')).status, 200);
      assert.equal((await status(entry, '/ready')).status, 503, entry.logs);
    }
    online = true; await sleep(1100);await allReady();
    for (const entry of children) assert.equal(entry.child.exitCode, null, entry.logs);
  });
