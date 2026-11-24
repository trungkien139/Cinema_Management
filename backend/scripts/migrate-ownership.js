const { Pool } = require("pg");
const fs = require("node:fs");
const path = require("node:path");
const tables = {
  catalog: [
    "movies",
    "events",
    "rooms",
    "room_seats",
    "showtimes",
    "catalog_revision",
    "catalog_imports",
    "catalog_events",
  ],
  seat: ["seats", "seat_holds", "holds"],
  booking: [
    "users",
    "refresh_tokens",
    "bookings",
    "outbox",
    "recovery_jobs",
    "ticket_scans",
    "reporting_sessions",
    "projection_offsets",
  ],
  payment: ["payments", "payment_attempts"],
  notification: [
    "notifications",
    "notification_aggregates",
    "notification_errors",
  ],
};
const ident = (s) => '"' + s.replaceAll('"', '""') + '"',
  literal = (s) => "'" + s.replaceAll("'", "''") + "'";
async function migrate({ url, action, domain, password }) {
  if (!url) throw new Error("MIGRATION_DATABASE_URL_REQUIRED");
  if (
    !["prepare", "up", "down"].includes(action) ||
    (action !== "prepare" && !tables[domain])
  )
    throw new Error("Use prepare | up DOMAIN | down DOMAIN");
  const pool = new Pool({
    connectionString: url,
    connectionTimeoutMillis: 3000,
  });
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('ownership:migrate',0))",
    );
    await db.query("CREATE SCHEMA IF NOT EXISTS ownership_admin");
    await db.query(
      "CREATE TABLE IF NOT EXISTS ownership_admin.moves(domain TEXT PRIMARY KEY,moved_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    );
    await db.query(
      "CREATE TABLE IF NOT EXISTS ownership_admin.foreign_keys(child_name TEXT NOT NULL,constraint_name TEXT NOT NULL,definition TEXT NOT NULL,PRIMARY KEY(child_name,constraint_name))",
    );
    if (action === "prepare") {
      if ((await db.query("SELECT 1 FROM ownership_admin.moves")).rowCount)
        throw new Error("ROLL_BACK_ALL_DOMAINS_BEFORE_PREPARE");
      // prepare.sql owns its transaction; this migration lock is held by this session until commit.
      const sql = fs
        .readFileSync(
          process.env.OWNERSHIP_SCHEMA_PATH ||
            path.resolve(__dirname, "../../infra/ownership/prepare.sql"),
          "utf8",
        )
        .replace(/^BEGIN;\s*/, "")
        .replace(/COMMIT;\s*$/, "");
      await db.query(sql);
    } else if (action === "up") {
      if (!password) throw new Error("OWNERSHIP_ROLE_PASSWORD_REQUIRED");
      const exists = (
        await db.query("SELECT 1 FROM ownership_admin.moves WHERE domain=$1", [
          domain,
        ])
      ).rowCount;
      if (!exists) {
        if (
          !(await db.query("SELECT to_regclass('public.catalog_events') AS t"))
            .rows[0].t &&
          !(await db.query("SELECT to_regclass('catalog.catalog_events') AS t"))
            .rows[0].t
        )
          throw new Error("PREPARE_REQUIRED");
        const all = Object.fromEntries(
          Object.entries(tables).flatMap(([owner, ts]) =>
            ts.map((t) => [t, owner]),
          ),
        );
        const foreign = (
          await db.query(
            "SELECT c.conname,t.relname child,p.relname parent,n.nspname child_schema,pg_get_constraintdef(c.oid) definition FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_class p ON p.oid=c.confrelid WHERE c.contype='f' AND n.nspname IN ('public','catalog','seat','booking','payment','notification')",
          )
        ).rows;
        for (const f of foreign)
          if (all[f.child] && all[f.parent] && all[f.child] !== all[f.parent]) {
            await db.query(
              "INSERT INTO ownership_admin.foreign_keys VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
              [f.child, f.conname, f.definition],
            );
            await db.query(
              `ALTER TABLE ${ident(f.child_schema)}.${ident(f.child)} DROP CONSTRAINT ${ident(f.conname)}`,
            );
          }
        await db.query(`CREATE SCHEMA IF NOT EXISTS ${ident(domain)}`);
        const role = `cinema_${domain}`;
        if (
          !(await db.query("SELECT 1 FROM pg_roles WHERE rolname=$1", [role]))
            .rowCount
        )
          await db.query(
            `CREATE ROLE ${ident(role)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD ${literal(password)}`,
          );
        await db.query(
          `ALTER ROLE ${ident(role)} SET search_path TO ${ident(domain)},public`,
        );
        await db.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
        for (const table of tables[domain])
          if (
            (await db.query("SELECT to_regclass($1) t", [`public.${table}`]))
              .rows[0].t
          )
            await db.query(
              `ALTER TABLE public.${ident(table)} SET SCHEMA ${ident(domain)}`,
            );
        await db.query(
          `GRANT USAGE ON SCHEMA ${ident(domain)} TO ${ident(role)}`,
        );
        await db.query(
          `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA ${ident(domain)} TO ${ident(role)}`,
        );
        await db.query(
          `GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA ${ident(domain)} TO ${ident(role)}`,
        );
        await db.query("INSERT INTO ownership_admin.moves(domain) VALUES($1)", [
          domain,
        ]);
      }
    } else {
      for (const table of tables[domain])
        if (
          (await db.query("SELECT to_regclass($1) t", [`${domain}.${table}`]))
            .rows[0].t
        )
          await db.query(
            `ALTER TABLE ${ident(domain)}.${ident(table)} SET SCHEMA public`,
          );
      await db.query(
        `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${ident("cinema_" + domain)}`,
      );
      await db.query("DELETE FROM ownership_admin.moves WHERE domain=$1", [
        domain,
      ]);
      if (!(await db.query("SELECT 1 FROM ownership_admin.moves")).rowCount) {
        for (const f of (
          await db.query("SELECT * FROM ownership_admin.foreign_keys")
        ).rows)
          await db.query(
            `ALTER TABLE public.${ident(f.child_name)} ADD CONSTRAINT ${ident(f.constraint_name)} ${f.definition}`,
          );
        await db.query("DELETE FROM ownership_admin.foreign_keys");
      }
    }
    await db.query("COMMIT");
    return { action, domain: domain || null };
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
    await pool.end();
  }
}
if (require.main === module)
  migrate({
    url: process.env.MIGRATION_DATABASE_URL,
    action: process.argv[2],
    domain: process.argv[3],
    password: process.env.OWNERSHIP_ROLE_PASSWORD,
  })
    .then(console.log)
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
module.exports = { migrate, tables };
