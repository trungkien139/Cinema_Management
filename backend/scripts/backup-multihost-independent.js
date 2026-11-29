// Online backups of ACTIVE multihost databases, never the archived shared source.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('pg');
const { connection, pgTool } = require('./split-multihost-databases');
const { domains } = require('./independent-databases');
const { digests } = require('./live-data');
(async () => {
  const ctx = await connection(), root = path.resolve(__dirname, '../..');
  const dir = path.join(root, 'database/backups', 'multihost-active-' + Date.now());
  const report = { startedAt: new Date().toISOString(), passed: false,
    consistency: 'Per-database online snapshots; NOT an atomic snapshot across all five databases. Stop writers for coordinated restore points.', databases: [] };
  try {
    if (ctx.c.INDEPENDENT_DATABASES !== 'true') throw new Error('INDEPENDENT_MULTIHOST_REQUIRED');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.copyFileSync(path.join(root, 'infra/multihost/.env'), path.join(dir, 'before.env'));
    fs.chmodSync(path.join(dir, 'before.env'), 0o600);
    await pgTool(ctx, 'pg_dumpall', ['--globals-only'], { output: path.join(dir, 'globals.sql') });
    for (const domain of domains) {
      const name = 'cinema_' + domain, url = new URL(ctx.url); url.pathname = '/' + name;
      const pool = new Pool({ connectionString: url.toString(), connectionTimeoutMillis: 10000 });
      const db = await pool.connect();
      try {
        await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const snapshot = (await db.query('SELECT pg_export_snapshot() id')).rows[0].id;
        const tables = (await db.query(`SELECT table_schema,table_name,array_agg(column_name::text ORDER BY ordinal_position) columns
          FROM information_schema.columns WHERE table_schema=ANY($1::text[]) GROUP BY table_schema,table_name ORDER BY table_schema,table_name`, [[domain, 'deployment_admin']])).rows;
        const digest = await digests(db, tables), file = path.join(dir, name + '.dump');
        await pgTool(ctx, 'pg_dump', ['-d', name, '-Fc', '--no-owner', '--snapshot=' + snapshot], { output: file });
        await db.query('COMMIT');
        report.databases.push({ database: name, tables: digest, bytes: fs.statSync(file).size,
          sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') });
      } finally { await db.query('ROLLBACK').catch(() => {}); db.release(); await pool.end(); }
    }
    report.passed = true;
  } finally {
    report.completedAt = new Date().toISOString();
    if (fs.existsSync(dir)) fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    ctx.db.release(); await ctx.pool.end();
  }
  console.log(JSON.stringify({ passed: report.passed, backupDirectory: dir,
    databases: report.databases.map(d => d.database), consistency: report.consistency }));
})().catch(error => { console.error(error.message); process.exitCode = 1; });
