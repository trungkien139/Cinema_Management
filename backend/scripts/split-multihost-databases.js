// Multihost-specific migration. Does not import infra/live configuration or replay writes.
// backup/rehearse are online; apply requires the old database to be fenced first.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Pool } = require('pg');
const { domains, ident, migrateDomain } = require('./independent-databases');
const { digests } = require('./live-data');
const root = path.resolve(__dirname, '../..');
const envPath = path.join(root, 'infra/multihost/.env');
const config = () => require('dotenv').parse(fs.readFileSync(envPath));

async function connection() {
  const c = config();
  if (!/^[abc]$/.test(c.NODE)) throw new Error('MULTIHOST_NODE_REQUIRED');
  let leader;
  for (const ip of [c.IP_A, c.IP_B, c.IP_C]) {
    try {
      const response = await fetch(`http://${ip}:18080/cluster`, { signal: AbortSignal.timeout(6000) });
      if (!response.ok) continue;
      const cluster = await response.json();
      if (cluster.scope !== 'cinema-lan') throw new Error('WRONG_PATRONI_SCOPE');
      leader = cluster.members.find(m => m.role === 'leader' && m.state === 'running');
      if (leader) break;
    } catch {}
  }
  if (!leader || ![c.IP_A, c.IP_B, c.IP_C].includes(leader.host)) throw new Error('MULTIHOST_PRIMARY_REQUIRED');
  const url = new URL(`postgresql://${leader.host}:${leader.port}/cinema_management`);
  url.username = 'postgres'; url.password = c.PG_SUPERUSER_PASSWORD;
  const pool = new Pool({ connectionString: url.toString(), connectionTimeoutMillis: 10000 });
  pool.on('error', () => {});
  const db = await pool.connect();
  // A tooling session may stay checked out while API verification runs. pg-pool
  // only handles idle clients; let subsequent queries report connection loss
  // rather than crashing the process before its cleanup/final report.
  db.on('error', () => {});
  if ((await db.query('SELECT pg_is_in_recovery() recovery')).rows[0].recovery) {
    db.release(); await pool.end(); throw new Error('PRIMARY_CHANGED_RETRY_PREFLIGHT');
  }
  return { c, url, pool, db, leader, container: `cinema-lan-${c.NODE}-pg-1` };
}

async function pgTool(ctx, tool, args, { input, output } = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn('docker', ['exec', '-i', '-e', 'PGPASSWORD', ctx.container, tool,
      '-h', ctx.leader.host, '-p', String(ctx.leader.port), '-U', 'postgres', ...args], {
      env: { ...process.env, PGPASSWORD: ctx.c.PG_SUPERUSER_PASSWORD }, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', reject);
    const out = output ? fs.createWriteStream(output, { flags: 'wx', mode: 0o600 }) : null;
    const source = input ? fs.createReadStream(input) : null;
    if (out) { out.on('error', error => { child.kill(); reject(error); }); child.stdout.pipe(out); }
    else child.stdout.resume();
    child.stdin.on('error', error => { if (error.code !== 'EPIPE') reject(error); });
    if (source) { source.on('error', error => { child.kill(); reject(error); }); source.pipe(child.stdin); }
    else child.stdin.end();
    child.on('close', code => {
      if (code !== 0) return reject(new Error(`${tool} failed: ${stderr.slice(-2000)}`));
      if (out && !out.closed) out.once('close', resolve); else resolve();
    });
  });
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
}

async function requireFence(db) {
  const privileges = (await db.query(`SELECT r.rolname,has_database_privilege(r.oid,current_database(),'CONNECT') allowed
    FROM pg_roles r WHERE r.rolname=ANY($1::text[])`, [domains.map(d => 'cinema_' + d)])).rows;
  if (privileges.length !== 5 || privileges.some(r => r.allowed)) throw new Error('SOURCE_CONNECT_MUST_BE_REVOKED_FROM_ALL_FIVE_RUNTIME_ROLES');
  const sessions = (await db.query(`SELECT usename FROM pg_stat_activity WHERE datname=current_database()
    AND pid<>pg_backend_pid() AND backend_type='client backend'`)).rows;
  if (sessions.length) throw new Error('SOURCE_SESSIONS_MUST_BE_DRAINED: ' + sessions.map(r => r.usename).join(','));
}

async function run(mode) {
  if (!['backup', 'rehearse', 'apply'].includes(mode)) throw new Error('Use backup | rehearse | apply');
  if (config().INDEPENDENT_DATABASES === 'true')
    throw new Error('ALREADY_SPLIT: cinema_management is now an archive, not the active source. Back up the five active databases instead.');
  const ctx = await connection();
  const { db, pool } = ctx;
  const stamp = Date.now();
  const dir = path.join(root, 'database/backups', `multihost-${mode}-${stamp}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const report = { mode, startedAt: new Date().toISOString(), sourceDatabase: 'cinema_management',
    primary: ctx.leader.name, backupDirectory: dir, domains: [], createdDatabases: [], passed: false };
  const sourceLock = 'multihost:database-split';
  let locked = false;
  try {
    locked = (await db.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) ok', [sourceLock])).rows[0].ok;
    if (!locked) throw new Error('ANOTHER_MULTIHOST_MIGRATION_IS_RUNNING');
    if (mode === 'apply') {
      await requireFence(db);
      for (const domain of domains) {
        if ((await db.query('SELECT 1 FROM pg_database WHERE datname=$1', ['cinema_' + domain])).rowCount)
          throw new Error('TARGET_EXISTS_DO_NOT_OVERWRITE: cinema_' + domain);
      }
    }
    fs.copyFileSync(envPath, path.join(dir, 'before.env'));
    fs.chmodSync(path.join(dir, 'before.env'), 0o600);
    fs.copyFileSync(path.join(root, 'infra/multihost/compose.yml'), path.join(dir, 'before-compose.yml'));
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    const tables = (await db.query(`SELECT table_schema,table_name,array_agg(column_name::text ORDER BY ordinal_position) columns
      FROM information_schema.columns WHERE table_schema=ANY($1::text[]) GROUP BY table_schema,table_name ORDER BY table_schema,table_name`, [domains])).rows;
    if (domains.some(domain => !tables.some(t => t.table_schema === domain))) throw new Error('SOURCE_OWNER_SCHEMA_MISSING');
    if (mode === 'apply') {
      // Locks prevent an unexpected administrative writer during the final snapshot.
      await db.query("SET LOCAL lock_timeout='10s'");
      await db.query('LOCK TABLE ' + tables.map(t => ident(t.table_schema) + '.' + ident(t.table_name)).join(',') + ' IN SHARE MODE');
    }
    const snapshot = (await db.query('SELECT pg_export_snapshot() id')).rows[0].id;
    const functions = (await db.query(`SELECT pg_get_functiondef(p.oid) definition FROM pg_proc p
      JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' ORDER BY p.oid`)).rows;
    report.sourceDigests = await digests(db, tables);
    report.systemIdentifier = (await db.query('SELECT system_identifier::text id FROM pg_control_system()')).rows[0].id;
    await pgTool(ctx, 'pg_dump', ['-d', 'cinema_management', '-Fc', '--no-owner', '--snapshot=' + snapshot], { output: path.join(dir, 'source.dump') });
    await pgTool(ctx, 'pg_dumpall', ['--globals-only'], { output: path.join(dir, 'globals.sql') });
    for (const domain of domains) {
      await pgTool(ctx, 'pg_dump', ['-d', 'cinema_management', '-Fc', '--no-owner', '--no-acl', '--schema=' + domain, '--snapshot=' + snapshot],
        { output: path.join(dir, domain + '.dump') });
    }
    // No source mutations are replayed. apply remains fenced by its committed CONNECT ACL.
    await db.query('COMMIT');
    report.dumpFiles = ['source.dump', 'globals.sql', ...domains.map(d => d + '.dump')].map(file => ({
      file, bytes: fs.statSync(path.join(dir, file)).size,
      sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex'),
    }));
    if (mode !== 'backup') for (const domain of domains) {
      const name = mode === 'rehearse' ? `cinema_rehearsal_${stamp}_${domain}` : 'cinema_' + domain;
      await db.query(`CREATE DATABASE ${ident(name)} OWNER postgres`);
      report.createdDatabases.push(name); writeJson(path.join(dir, 'manifest.json'), report);
      const url = new URL(ctx.url); url.pathname = '/' + name;
      const target = new Pool({ connectionString: url.toString(), connectionTimeoutMillis: 10000 });
      try {
        if (domain === 'catalog') for (const f of functions) await target.query(f.definition);
        await pgTool(ctx, 'pg_restore', ['-d', name, '--single-transaction', '--exit-on-error', '--no-owner', '--no-acl'], { input: path.join(dir, domain + '.dump') });
        const expected = report.sourceDigests.filter(t => t.table_schema === domain);
        const actual = await digests(target, tables.filter(t => t.table_schema === domain));
        if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error('DATA_DIGEST_MISMATCH: ' + domain);
        await target.query(`CREATE SCHEMA deployment_admin;
          CREATE TABLE deployment_admin.import_state(domain TEXT PRIMARY KEY,source_database TEXT NOT NULL,verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
          REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
        await target.query('INSERT INTO deployment_admin.import_state(domain,source_database) VALUES($1,$2)', [domain, 'cinema_management']);
        await db.query([
          'BEGIN', `REVOKE ALL ON DATABASE ${ident(name)} FROM PUBLIC`,
          ...domains.map(other => `REVOKE ALL ON DATABASE ${ident(name)} FROM ${ident('cinema_' + other)}`),
          `GRANT CONNECT ON DATABASE ${ident(name)} TO ${ident('cinema_' + domain)}`,
          `ALTER ROLE ${ident('cinema_' + domain)} IN DATABASE ${ident(name)} SET search_path TO ${ident(domain)},public`, 'COMMIT',
        ].join(';'));
        await migrateDomain(url.toString(), domain);
        report.domains.push({ domain, database: name, hashesMatched: true, tables: expected.length,
          rows: expected.reduce((sum, t) => sum + t.rows, 0) });
        // Verify effective privileges, including inherited grants, not only explicit ACL entries.
        const acl = (await db.query(`SELECT r.rolname,has_database_privilege(r.oid,$1,'CONNECT') allowed
          FROM pg_roles r WHERE r.rolname=ANY($2::text[])`, [name, domains.map(d => 'cinema_' + d)])).rows;
        if (acl.some(r => r.allowed !== (r.rolname === 'cinema_' + domain))) throw new Error('DATABASE_CONNECT_ACL_MISMATCH: ' + domain);
        const runtimeUrl = new URL(url); runtimeUrl.username = 'cinema_' + domain; runtimeUrl.password = ctx.c.OWNERSHIP_ROLE_PASSWORD;
        const runtime = new Pool({ connectionString: runtimeUrl.toString(), connectionTimeoutMillis: 10000 });
        try {
          const own = (await runtime.query('SELECT current_database() database,current_schema() schema')).rows[0];
          if (own.database !== name || own.schema !== domain) throw new Error('RUNTIME_SEARCH_PATH_MISMATCH: ' + domain);
          await runtime.query(`SELECT * FROM ${ident(expected[0].table_name)} LIMIT 1`);
          if (domain === 'catalog') {
            const client = await runtime.connect();
            try {
              await client.query('BEGIN');
              // Exercise restored public trigger functions; discard ALL resulting changes.
              await client.query('UPDATE movies SET title=title WHERE movie_id=(SELECT movie_id FROM movies LIMIT 1)');
            } finally { await client.query('ROLLBACK'); client.release(); }
          }
        } finally { await runtime.end(); }
      } finally { await target.end(); }
      writeJson(path.join(dir, 'manifest.json'), report);
    }
    if (mode !== 'backup') {
      report.crossDatabaseConnectionsDenied = 0;
      for (const owner of report.domains) for (const foreign of report.domains) {
        if (owner.domain === foreign.domain) continue;
        const url = new URL(ctx.url); url.pathname = '/' + foreign.database;
        url.username = 'cinema_' + owner.domain; url.password = ctx.c.OWNERSHIP_ROLE_PASSWORD;
        const runtime = new Pool({ connectionString: url.toString(), connectionTimeoutMillis: 10000 });
        try {
          await runtime.query('SELECT 1');
          throw new Error('CROSS_DATABASE_CONNECTION_WAS_ALLOWED: ' + owner.domain + ' -> ' + foreign.domain);
        } catch (error) {
          if (error.code !== '42501') throw error;
          report.crossDatabaseConnectionsDenied++;
        } finally { await runtime.end(); }
      }
      if (report.crossDatabaseConnectionsDenied !== 20) throw new Error('CROSS_DATABASE_ACL_MATRIX_INCOMPLETE');
    }
    report.passed = true; report.completedAt = new Date().toISOString();
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    report.error = error.message;
    throw error;
  } finally {
    // Only disposable rehearsal databases created by THIS invocation may be removed.
    if (mode === 'rehearse') for (const name of report.createdDatabases) {
      if (!name.startsWith(`cinema_rehearsal_${stamp}_`)) throw new Error('UNSAFE_REHEARSAL_CLEANUP');
      await db.query(`DROP DATABASE ${ident(name)}`).catch(error => { report.cleanupError = error.message; });
    }
    writeJson(path.join(dir, 'manifest.json'), report);
    if (locked) await db.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [sourceLock]).catch(() => {});
    db.release(); await pool.end();
  }
  console.log(JSON.stringify({ mode, passed: report.passed, backupDirectory: dir, domains: report.domains }));
  return report;
}
if (require.main === module) run(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { run, connection, requireFence, pgTool };
