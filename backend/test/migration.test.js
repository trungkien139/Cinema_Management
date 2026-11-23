const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { migrate } = require('../scripts/migrate');
test('migration serializes concurrent jobs and rolls back the entire SQL file on failure',
  { skip: !process.env.CINEMA_TEST_DATABASE_URL }, async () => {
    const { Pool } = require('pg');
    const admin = new Pool({ connectionString: process.env.CINEMA_TEST_DATABASE_URL });
    const schema = `migration_${crypto.randomUUID().replace(/-/g,'')}`;
    const failed = `${schema}_failed`;
    const folder = fs.mkdtempSync(path.join(os.tmpdir(),'cinema-migration-'));
    try {
      await admin.query(`CREATE SCHEMA ${schema}; CREATE SCHEMA ${failed}`);
      const uri = name => { const u=new URL(process.env.CINEMA_TEST_DATABASE_URL); u.searchParams.set('options',`-c search_path=${name}`); return u.toString(); };
      await Promise.all([1,2].map(() => migrate({ databaseUrl:uri(schema) })));
      const result=await admin.query("SELECT count(*)::int AS count FROM pg_constraint WHERE contype='f' AND connamespace=$1::regnamespace",[schema]);
      assert.equal(result.rows[0].count,22);
      const canonical=fs.readFileSync(path.resolve(__dirname,'../../database/schema.sql'),'utf8');
      const file=path.join(folder,'failure.sql');
      fs.writeFileSync(file,canonical.replace('COMMIT;', 'SELECT 1/0;\nCOMMIT;'));
      await assert.rejects(migrate({databaseUrl:uri(failed),schemaPath:file}), {code:'22012'});
      const rolledBack=await admin.query('SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema=$1',[failed]);
      assert.equal(rolledBack.rows[0].count,0);
    } finally {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; DROP SCHEMA IF EXISTS ${failed} CASCADE`);
      await admin.end(); fs.rmSync(folder,{recursive:true,force:true});
    }
  });
