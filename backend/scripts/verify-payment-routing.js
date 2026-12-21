// Read-only routing probe. Does not create a booking, initiate/complete payment or change infrastructure.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const config = require('dotenv').parse(fs.readFileSync(path.join(root, 'infra/multihost/.env')));
const report = { startedAt: new Date().toISOString(), readOnly: true, checks: [] };
async function probe(name, address, owner = false) {
  const started = Date.now();
  try {
    const response = await fetch(address + (owner ? '/api/payments/internal/domain/state' : '/ready'), {
      method: owner ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(owner ? { 'X-Internal-Service-Secret': config.INTERNAL_SERVICE_SECRET } : {}) },
      ...(owner ? { body: JSON.stringify({ bookingId: 'kb23-read-only-connectivity-probe' }) } : {}),
      signal: AbortSignal.timeout(10000),
    });
    await response.text();
    return { name, status: response.status, instance: response.headers.get('x-instance-id'), durationMs: Date.now() - started };
  } catch (error) {
    return { name, status: null, error: error.name === 'TimeoutError' ? 'CONNECT_OR_RESPONSE_TIMEOUT' : error.cause?.code || error.code || error.name, durationMs: Date.now() - started };
  }
}
(async () => {
  report.checks = await Promise.all([
    probe('payment-c-direct', `http://${config.IP_C}:${config.PAYMENT_PORT_C || 14004}`),
    probe('payment-through-gateway-c', `http://${config.IP_C}:18082`, true),
    probe('payment-through-gateway-a', `http://${config.IP_A}:18082`, true),
    probe('payment-through-gateway-b', `http://${config.IP_B}:18082`, true),
    ...(String(config.PAYMENT_PORT_C || 14004) !== '14004' ? [probe('payment-c-legacy-endpoint', `http://${config.IP_C}:14004`)] : []),
  ]);
  // Run specifically while A/B Payment are stopped: the serving replica must be C.
  report.passed = report.checks.every(c => c.status === 200 && c.instance === 'payment-c');
  report.completedAt = new Date().toISOString();
  const output = path.join(root, 'docs/verification/demo-manual/payment-routing-latest.json');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
})().catch(error => { console.error(error.message); process.exitCode = 1; });
