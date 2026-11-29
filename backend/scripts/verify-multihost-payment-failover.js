// Controlled application-replica interruption. Only reads an existing fixture payment.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const root = path.resolve(__dirname, '../..');
const config = require('dotenv').parse(fs.readFileSync(path.join(root, 'infra/multihost/.env')));
const container = 'cinema-lan-a-payment-1';
const report = { startedAt: new Date().toISOString(), stoppedReplica: 'payment-a', passed: false, requests: [] };
function docker(command) {
  const result = spawnSync('docker', command, { encoding: 'utf8', timeout: 40000 });
  if (result.error || result.status !== 0) throw new Error('Docker operation failed: ' + command[0]);
}
async function run() {
  assert.equal(process.env.MULTIHOST_ALLOW_SERVICE_FAULT_TEST, 'true', 'Explicitly enable the controlled fault test');
  const fixture = JSON.parse(fs.readFileSync(path.join(root, 'docs/verification/multihost/startup-rollout-flow-v3.json')));
  assert.ok(fixture.passed && fixture.mockPayment);
  report.bookingId = fixture.bookingId;
  let stopped = false;
  const instances = new Set();
  try {
    docker(['stop', '-t', '20', container]); stopped = true;
    const started = Date.now();
    for (const node of ['a', 'b', 'c']) {
      let successes = 0;
      for (let i = 0; i < 6; i++) {
        const row = { edge: node };
        try {
          const response = await fetch(`http://${config['IP_' + node.toUpperCase()]}:18082/api/payments/internal/domain/state`, {
            method: 'POST', headers: { 'Content-Type': 'application/json',
              'X-Internal-Service-Secret': config.INTERNAL_SERVICE_SECRET },
            body: JSON.stringify({ bookingId: fixture.bookingId }), signal: AbortSignal.timeout(15000),
          });
          row.status = response.status; row.instance = response.headers.get('x-instance-id');
          const state = await response.json();
          if (response.ok && state.payment?.booking_id === fixture.bookingId && state.payment.status === 'REFUNDED') {
            successes++; instances.add(row.instance);
            if (report.firstSuccessMs === undefined) report.firstSuccessMs = Date.now() - started;
          } else row.error = state.error || 'PAYMENT_STATE_MISMATCH';
        } catch (error) { row.error = error.name; }
        report.requests.push(row);
      }
      assert.ok(successes > 0, 'No surviving Payment reached through edge ' + node);
    }
    report.survivingInstances = [...instances].sort();
    assert.deepEqual(report.survivingInstances, ['payment-b', 'payment-c']);
    report.requestsVerified = report.requests.filter(r => !r.error).length;
    report.passed = true;
  } finally {
    if (stopped) {
      docker(['start', container]);
      for (let i = 0; i < 30; i++) {
        try {
          const response = await fetch(`http://${config.IP_A}:14004/ready`, { signal: AbortSignal.timeout(6000) });
          if (response.ok) { report.restoredReplicaReady = true; break; }
        } catch {}
        await sleep(1000);
      }
      if (!report.restoredReplicaReady) report.passed = false;
    }
    report.completedAt = new Date().toISOString();
    fs.writeFileSync(path.join(root, 'docs/verification/multihost/startup-rollout-payment-failover.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
    assert.ok(report.passed, 'Payment failover/restoration incomplete; see report');
  }
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
