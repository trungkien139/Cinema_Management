// Creates the application database on a fresh Patroni cluster (run once, on B).
// Schema, owner schemas and runtime roles are then applied by scripts/bootstrap-ownership.js.
const { Pool } = require("pg");

(async () => {
  const admin = new URL(process.env.PG_ADMIN_URL);
  if (process.env.INDEPENDENT_DATABASES === 'true') {
    // Verify imported targets; never seed a new shared database after cutover.
    const { domains, migrateDomain } = require('/app/scripts/independent-databases');
    for (const domain of domains) {
      const target = new URL(admin);
      target.pathname = '/cinema_' + domain;
      await migrateDomain(target.toString(), domain);
    }
    console.log('Five verified independent databases ready; no legacy data imported or seeded.');
    return;
  }
  const name = process.env.APP_DATABASE_NAME || "cinema_management";
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error("INVALID_DATABASE_NAME");
  const pool = new Pool({ connectionString: admin.toString(), connectionTimeoutMillis: 10000 });
  pool.on("error", () => {});
  const deadline = Date.now() + 180000;
  try {
    for (;;) {
      try {
        await pool.query("SELECT 1");
        break;
      } catch (error) {
        if (Date.now() > deadline) throw new Error("PRIMARY_NOT_REACHABLE: " + error.message);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
    const { rowCount } = await pool.query("SELECT 1 FROM pg_database WHERE datname=$1", [name]);
    if (rowCount) console.log(`Database ${name} already exists.`);
    else {
      await pool.query(`CREATE DATABASE ${name} OWNER postgres`);
      console.log(`Database ${name} created.`);
    }
  } finally {
    await pool.end();
  }
  // Legacy fresh-install path, retained until a controlled split is performed.
  require('/app/scripts/bootstrap-ownership');
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
