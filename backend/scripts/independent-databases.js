const { Pool } = require("pg");
const domains = ["catalog", "seat", "booking", "payment", "notification"];
const ident = (s) => '"' + s.replaceAll('"', '""') + '"';

async function migrateDomain(url, domain) {
  if (!domains.includes(domain)) throw new Error("INVALID_DOMAIN");
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 3000 });
  try {
    const { rows } = await pool.query("SELECT domain FROM deployment_admin.import_state");
    if (rows.length !== 1 || rows[0].domain !== domain) throw new Error("VERIFIED_DOMAIN_IMPORT_REQUIRED");
    await pool.query("BEGIN");
    await pool.query("SELECT pg_advisory_xact_lock(hashtextextended('independent:migrate',0))");
    if (domain === "catalog") await pool.query(`CREATE TABLE IF NOT EXISTS catalog.sales_operations(
      operation_id UUID PRIMARY KEY,status TEXT NOT NULL CHECK(status IN ('PENDING','COMMITTED','ABORTED')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),finished_at TIMESTAMPTZ)`);
    if (domain === "seat") await pool.query(`CREATE TABLE IF NOT EXISTS seat.sales_barrier(
      id INTEGER PRIMARY KEY CHECK(id=1),operation_id UUID,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      INSERT INTO seat.sales_barrier(id) VALUES(1) ON CONFLICT DO NOTHING`);
    await pool.query(`GRANT USAGE ON SCHEMA ${ident(domain)} TO ${ident("cinema_" + domain)};
      GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA ${ident(domain)} TO ${ident("cinema_" + domain)};
      GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA ${ident(domain)} TO ${ident("cinema_" + domain)}`);
    await pool.query("COMMIT");
  } catch (e) { await pool.query("ROLLBACK").catch(() => {}); throw e; }
  finally { await pool.end(); }
}

module.exports = { domains, migrateDomain, ident };
