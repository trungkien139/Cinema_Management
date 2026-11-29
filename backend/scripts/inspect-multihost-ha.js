// Read-only checks for controlled host-loss trials. No promotion/reset/config writes.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const Redis = require('ioredis');
const { Kafka } = require('kafkajs');
const c = require('dotenv').parse(fs.readFileSync(path.resolve(__dirname, '../../infra/multihost/.env')));
async function inspect() {
  const nodes = (process.env.HA_NODES || 'a,b,c').split(',');
  assert.ok(nodes.length >= 2 && nodes.every(n => ['a','b','c'].includes(n)));
  const ip = n => c['IP_' + n.toUpperCase()];
  const etcd = await Promise.all(nodes.map(async node => {
    const response = await fetch(`http://${ip(node)}:2379/health`, { signal: AbortSignal.timeout(5000) });
    const health = await response.json();
    assert.ok(response.ok && (health.health === true || health.health === 'true'), 'etcd quorum health');
    return { node, http: response.status, ...health };
  }));
  const members = await Promise.all(nodes.map(async node => {
    const response = await fetch(`http://${ip(node)}:18080/patroni`, { signal: AbortSignal.timeout(5000) });
    assert.ok(response.ok);
    return { node, ...await response.json() };
  }));
  const primaries = members.filter(m => m.role === 'primary' && m.state === 'running');
  assert.equal(primaries.length, 1, 'Exactly one reachable writable primary');
  const leader = primaries[0];
  assert.ok(members.every(m => m.state === 'running' && m.timeline === leader.timeline
    && m.database_system_identifier === leader.database_system_identifier));
  assert.ok(members.filter(m => m.role !== 'primary').every(m => m.replication_state === 'streaming'));
  function pool(database, host = ip(leader.node), port = 25432) {
    const p = new Pool({ host, port, database, user: 'postgres', password: c.PG_SUPERUSER_PASSWORD,
      connectionTimeoutMillis: 7000, query_timeout: 10000, max: 2 });
    p.on('error', () => {}); return p;
  }
  const postgres = { primary: leader.node, timeline: leader.timeline,
    systemIdentifier: leader.database_system_identifier, members };
  const pg = pool('postgres');
  try {
    postgres.replication = (await pg.query('SELECT application_name,state,sync_state,pg_wal_lsn_diff(pg_current_wal_lsn(),replay_lsn)::text AS lag_bytes FROM pg_stat_replication')).rows;
    const expected = nodes.filter(n => n !== leader.node).map(n => 'pg-' + n);
    const live = postgres.replication.filter(r => expected.includes(r.application_name));
    assert.equal(live.length, expected.length);
    assert.ok(live.every(r => r.state === 'streaming' && r.lag_bytes !== null && Number(r.lag_bytes) === 0), 'Live standby replay lag must reach zero');
    assert.ok(live.some(r => r.sync_state === 'sync'));
  } finally { await pg.end(); }
  postgres.proxies = await Promise.all(nodes.map(async node => {
    const p = pool('postgres', ip(node), 6432);
    try { const result = (await p.query('SELECT pg_is_in_recovery() AS recovery')).rows[0];
      assert.equal(result.recovery, false); return { node, writable: true }; }
    finally { await p.end(); }
  }));
  const redis = await Promise.all(nodes.map(async node => {
    const options = { host: ip(node), connectTimeout: 5000, commandTimeout: 8000, retryStrategy: null };
    const r = new Redis({ ...options, port: 16379 }), s = new Redis({ ...options, port: 26379 });
    r.on('error', () => {}); s.on('error', () => {});
    try {
      const info = Object.fromEntries((await r.info('replication')).split('\r\n')
        .filter(x => /^(role|master_host|master_link_status|connected_slaves):/.test(x))
        .map(x => { const i = x.indexOf(':'); return [x.slice(0,i), x.slice(i+1)]; }));
      const master = await s.sentinel('get-master-addr-by-name', 'cinema');
      const quorum = await s.sentinel('ckquorum', 'cinema');
      assert.ok(quorum.startsWith('OK '));
      return { node, ...info, master, quorum };
    } finally { r.disconnect(); s.disconnect(); }
  }));
  const redisMaster = redis.filter(r => r.role === 'master');
  assert.equal(redisMaster.length, 1);
  assert.ok(redis.every(r => r.master[0] === ip(redisMaster[0].node)));
  assert.ok(redis.filter(r => r.role !== 'master').every(r => r.master_link_status === 'up'));
  const admin = new Kafka({ clientId: 'cinema-ha-evidence', brokers: nodes.map(n => ip(n)+':29092'),
    connectionTimeout: 5000, requestTimeout: 10000, retry: { retries: 1 }, logLevel: 0 }).admin();
  let kafka;
  try {
    await admin.connect();
    const meta = await admin.fetchTopicMetadata({ topics: ['cinema.notifications'] });
    const conf = await admin.describeConfigs({ resources: [{ type: 2, name: 'cinema.notifications', configNames: ['min.insync.replicas'] }] });
    const minISR = Number(conf.resources[0].configEntries.find(e => e.configName === 'min.insync.replicas').configValue);
    assert.equal(minISR, 2);
    assert.ok(meta.topics[0].partitions.every(p => p.replicas.length === 3 && p.isr.length === nodes.length));
    kafka = { minISR, partitions: meta.topics[0].partitions };
  } finally { await admin.disconnect(); }
  let ack;
  if (process.env.HA_ACK_BOOKING_ID) {
    const pools = Object.fromEntries(['booking','payment','seat','notification'].map(d => [d,pool('cinema_'+d)]));
    try {
      const id = process.env.HA_ACK_BOOKING_ID;
      const booking = (await pools.booking.query('SELECT booking_id,booking_status,payment_status,payment_ref,hold_ids FROM booking.bookings WHERE booking_id=$1',[id])).rows[0];
      assert.ok(booking); assert.equal(booking.booking_status,'CANCELLED'); assert.equal(booking.payment_status,'REFUNDED');
      const payments = (await pools.payment.query('SELECT booking_id,payment_ref,status FROM payment.payments WHERE booking_id=$1 ORDER BY payment_ref',[id])).rows;
      assert.equal(payments.length,1); assert.equal(payments[0].status,'REFUNDED');
      const holds = (await pools.seat.query('SELECT hold_id,status FROM seat.seat_holds WHERE hold_id=ANY($1::text[]) ORDER BY hold_id',[booking.hold_ids])).rows;
      assert.ok(holds.length && holds.every(h => h.status === 'RELEASED'));
      const notifications = (await pools.notification.query('SELECT event_id FROM notification.notifications WHERE booking_id=$1 ORDER BY event_id',[id])).rows;
      assert.ok(notifications.length>=2);
      const state = { booking, payments, holds, notifications };
      ack = { bookingId: id, sha256: crypto.createHash('sha256').update(JSON.stringify(state)).digest('hex'), state };
      if (process.env.HA_EXPECT_ACK_SHA) assert.equal(ack.sha256,process.env.HA_EXPECT_ACK_SHA,'Acknowledged state must survive host loss');
    } finally { await Promise.all(Object.values(pools).map(p=>p.end())); }
  }
  return { checkedAt: new Date().toISOString(), passed: true, nodes, etcd, postgres, redis, kafka, ...(ack?{ack}:{}) };
}
if (require.main === module) inspect().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports = { inspect };
