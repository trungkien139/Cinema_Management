// Runs inside a short-lived Docker helper on Windows C. No database operations.
const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
function hostPath(value) {
  return /^[A-Za-z]:[\\/]/.test(value)
    ? '/run/desktop/mnt/host/' + value[0].toLowerCase() + '/' + value.slice(3).replaceAll('\\', '/') : value;
}
function buildCreateConfig(old, port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('INVALID_HOST_PORT');
  const config = structuredClone(old.Config);
  config.Image = old.Image; // immutable local image, not a floating tag
  config.HostConfig = structuredClone(old.HostConfig);
  config.HostConfig.PortBindings ||= {};
  config.HostConfig.PortBindings['4004/tcp'] = [{ HostIp: '0.0.0.0', HostPort: String(port) }];
  config.ExposedPorts = { ...config.ExposedPorts, '4004/tcp': {} };
  if (config.HostConfig.Binds?.length) {
    config.HostConfig.Binds = old.Mounts.filter(m => ['bind', 'volume'].includes(m.Type)).map(m =>
      (m.Type === 'bind' ? hostPath(m.Source) : m.Name) + ':' + m.Destination + (m.RW ? ':rw' : ':ro'));
  }
  config.NetworkingConfig = { EndpointsConfig: Object.fromEntries(Object.entries(old.NetworkSettings.Networks).map(([name, data]) =>
    [name, { Aliases: (data.Aliases || []).filter(alias => alias !== old.Id && alias !== old.Id.slice(0, 12)) }])) };
  return config;
}
function request(method, route, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ socketPath: '/var/run/docker.sock', path: route, method,
      headers: { 'Content-Type': 'application/json', ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, res => {
      const chunks = []; res.on('data', chunk => chunks.push(chunk));res.on('end', () => {
        const raw = Buffer.concat(chunks).toString();
        if (res.statusCode >= 300 && res.statusCode !== 304) return reject(Error('DOCKER_API_' + res.statusCode + ': ' + raw.slice(0, 350)));
        try { resolve(raw ? JSON.parse(raw) : null); } catch { reject(Error('INVALID_DOCKER_API_RESPONSE')); }
      });
    });
    req.setTimeout(120000, () => req.destroy(Error('DOCKER_API_TIMEOUT')));req.on('error', reject);req.end(data);
  });
}
async function run() {
  if (process.env.CINEMAX_PORT_REPAIR_ALLOW !== 'true') throw Error('EXPLICIT_REPAIR_OPT_IN_REQUIRED');
  const node = process.env.CINEMAX_PORT_REPAIR_NODE;
  if (node !== 'c') throw Error('THIS_REPAIR_ONLY_TARGETS_NODE_C');
  const port = Number(process.env.CINEMAX_PORT_REPAIR_HOST_PORT || 24004);
  const name = 'cinema-lan-c-payment-1';
  const old = await request('GET', '/containers/' + name + '/json');
  const values = Object.fromEntries((old.Config.Env || []).map(v => { const i = v.indexOf('='); return [v.slice(0, i), v.slice(i + 1)]; }));
  if (old.Config.Labels?.['com.docker.compose.project'] !== 'cinema-lan-c'
    || old.Config.Labels?.['com.docker.compose.service'] !== 'payment'
    || values.INSTANCE_ID !== 'payment-c' || values.INDEPENDENT_DATABASES !== 'true'
    || !new URL(values.DATABASE_URL).pathname.endsWith('/cinema_payment')) throw Error('WRONG_CONTAINER_OR_DATABASE');
  const binding = old.HostConfig.PortBindings?.['4004/tcp'];
  if (old.State.Running && binding?.some(b => b.HostPort === String(port))) {
    console.log(JSON.stringify({ changed: false, container: name, hostPort: port }));return;
  }
  const id = crypto.randomUUID();const backupName = name + '-before-port-' + id.slice(0, 8);
  fs.mkdirSync('/backup', { recursive: true });fs.writeFileSync('/backup/payment-c-' + id + '.json', JSON.stringify(old), { mode: 0o600 });
  const config = buildCreateConfig(old, port);
  if (old.State.Running) await request('POST', '/containers/' + old.Id + '/stop?t=40');
  await request('POST', '/containers/' + old.Id + '/rename?name=' + encodeURIComponent(backupName));
  let created;
  try {
    created = (await request('POST', '/containers/create?name=' + name, config)).Id;
    await request('POST', '/containers/' + created + '/start');
    const deadline = Date.now() + 150000;
    let actual;
    while (Date.now() < deadline) {
      actual = await request('GET', '/containers/' + created + '/json');
      if (!actual.State.Running) throw Error('REPAIRED_CONTAINER_STOPPED');
      if (actual.State.Health?.Status === 'healthy') break;
      await new Promise(r => setTimeout(r, 2000));
    }
    if (actual.State.Health?.Status !== 'healthy') throw Error('LOCAL_HEALTH_TIMEOUT');
    if (JSON.stringify(actual.Config.Env) !== JSON.stringify(old.Config.Env) || actual.Image !== old.Image
      || JSON.stringify(actual.Config.Cmd) !== JSON.stringify(old.Config.Cmd)
      || JSON.stringify(actual.Config.Entrypoint) !== JSON.stringify(old.Config.Entrypoint)) throw Error('UNEXPECTED_RUNTIME_CONFIGURATION_CHANGE');
    // The Windows wrapper verifies the real published port before removing this stopped backup.
    console.log(JSON.stringify({ changed: true, container: name, hostPort: port, backupContainer: backupName,
      localHealth: 'healthy', imageAndEnvironmentPreserved: true, databaseOperations: false }));
  } catch (error) {
    if (created) await request('DELETE', '/containers/' + created + '?force=true').catch(() => {});
    await request('POST', '/containers/' + old.Id + '/rename?name=' + name).catch(() => {});
    if (old.State.Running) await request('POST', '/containers/' + old.Id + '/start').catch(() => {});
    throw error;
  }
}
module.exports = { buildCreateConfig };
if (require.main === module) run().catch(error => { console.error(error.message);process.exitCode = 1; });
