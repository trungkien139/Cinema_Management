const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCreateConfig } = require('../../infra/multihost/repair-payment-port');
function fixture() {
  return { Id: 'a'.repeat(64), Image: 'sha256:immutable', Config: {
    Image: 'floating-tag', Env: ['INSTANCE_ID=payment-c','DATABASE_URL=not-a-real-secret','JWT_SECRET=test-only'],
    Cmd: ['node','services/payment/src/server.js'], Entrypoint: ['docker-entrypoint.sh'],
    Labels: { 'com.docker.compose.service': 'payment' }, ExposedPorts: { '4004/tcp': {} }, Healthcheck: { Test: ['CMD','node','health.js'] } },
    HostConfig: { PortBindings: { '4004/tcp': [{ HostIp: '0.0.0.0', HostPort: '14004' }], '9999/tcp': [{ HostIp:'127.0.0.1', HostPort:'19999' }] },
      NetworkMode: 'cinema-lan-c_default', Memory: 123456, RestartPolicy: { Name: 'unless-stopped' }, Binds: ['old-path:/app/read-only:ro'] },
    Mounts: [{Type:'bind',Source:'C:\\Cinema Project\\read-only',Destination:'/app/read-only',RW:false}],
    NetworkSettings: { Networks: { 'cinema-lan-c_default': { Aliases: ['payment', 'cinema-lan-c-payment-1', 'a'.repeat(64)] } } } };
}
test('repair changes only host mapping and pins the same image while retaining environment and runtime settings', () => {
  const before = fixture(), copy = structuredClone(before), next = buildCreateConfig(before, 24004);
  assert.deepEqual(before, copy);
  assert.equal(next.Image, before.Image);
  for (const key of ['Env','Cmd','Entrypoint','Healthcheck','Labels']) assert.deepEqual(next[key],before.Config[key]);
  assert.deepEqual(next.HostConfig.PortBindings['4004/tcp'], [{ HostIp:'0.0.0.0',HostPort:'24004' }]);
  assert.deepEqual(next.HostConfig.PortBindings['9999/tcp'],before.HostConfig.PortBindings['9999/tcp']);
  assert.equal(next.HostConfig.Memory,before.HostConfig.Memory);
  assert.deepEqual(next.HostConfig.RestartPolicy,before.HostConfig.RestartPolicy);
});
test('Docker Desktop mounts and service DNS aliases survive recreation', () => {
  const next = buildCreateConfig(fixture(),24004);
  assert.deepEqual(next.HostConfig.Binds,['/run/desktop/mnt/host/c/Cinema Project/read-only:/app/read-only:ro']);
  assert.deepEqual(next.NetworkingConfig.EndpointsConfig['cinema-lan-c_default'].Aliases,['payment','cinema-lan-c-payment-1']);
});
test('invalid port is rejected before generating a container configuration', () => {
  for (const port of [0,80,65536,24004.5,'24004']) assert.throws(()=>buildCreateConfig(fixture(),port),/INVALID_HOST_PORT/);
});
