// Fixed, disposable HA fixture endpoint only. Does not read or change the application DATABASE_URL.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({connectionString:'postgresql://postgres:ha-fixture-password@127.0.0.1:26432/postgres',connectionTimeoutMillis:3000,query_timeout:5000});
  try {
    if (!(await db.query("SELECT 1 FROM pg_database WHERE datname='cinema_ha'")).rowCount) {
      try { await db.query('CREATE DATABASE cinema_ha'); }
      catch (error) { if(error.code!=='42P04')throw error; }
    }
    console.log('Disposable database cinema_ha is ready on the HA fixture endpoint.');
  } finally { await db.end(); }
})().catch(error=>{console.error(error.message);process.exitCode=1;});
