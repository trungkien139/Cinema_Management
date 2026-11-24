// Run only during a controlled maintenance window. Never overwrite a target DB.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { Pool } = require("pg");
const live = require("./live-data");
const { domains, migrateDomain, ident } = require("./independent-databases");

async function split() {
  if (!process.argv.includes("--apply")) throw new Error("Use --apply during maintenance; all seven application containers must be stopped.");
  const c = live.config();
  if (c.INDEPENDENT_DATABASES === "true") throw new Error("ALREADY_SPLIT_DO_NOT_REIMPORT_OLD_DATA");
  for (const service of ["catalog", "booking", "booking-2", "seat", "seat-2", "payment", "notification"]) {
    const ids = execFileSync("docker", [...live.compose, "ps", "-q", service], { encoding: "utf8" }).trim();
    if (ids) throw new Error("STOP_APPLICATION_WRITERS_FIRST: " + service);
  }
  const primary = await live.primary();
  if (!primary) throw new Error("PRIMARY_REQUIRED");
  const source = new Pool({ connectionString: live.hostUrl(), connectionTimeoutMillis: 3000 });
  const dir = path.join(live.root, "database/backups", "independent-import-" + Date.now());
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const evidence = { startedAt: new Date().toISOString(), sourceDatabase: c.LIVE_DATABASE_NAME, domains: [] };
  try {
    const functions = (await source.query("SELECT pg_get_functiondef(p.oid) definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f'")).rows;
    for (const domain of domains) {
      const name = "cinema_" + domain;
      if ((await source.query("SELECT 1 FROM pg_database WHERE datname=$1", [name])).rowCount) throw new Error("TARGET_ALREADY_EXISTS: " + name);
      const tables = (await source.query("SELECT table_schema,table_name,array_agg(column_name::text ORDER BY ordinal_position) columns FROM information_schema.columns WHERE table_schema=$1 GROUP BY table_schema,table_name ORDER BY table_name", [domain])).rows;
      if (!tables.length) throw new Error("SOURCE_DOMAIN_EMPTY: " + domain);
      const before = await live.digests(source, tables), dump = path.join(dir, domain + ".dump");
      await live.pipeDocker(["exec", "-i", primary.container, "pg_dump", "-h", "/tmp", "-U", "postgres", "-d", c.LIVE_DATABASE_NAME, "-Fc", "--no-owner", "--schema=" + domain], { output: dump });
      await source.query(`CREATE DATABASE ${ident(name)} OWNER postgres`);
      const adminUrl = live.hostUrl(name), target = new Pool({ connectionString: adminUrl });
      try {
        if (domain === "catalog") for (const f of functions) await target.query(f.definition);
        await live.pipeDocker(["exec", "-i", primary.container, "pg_restore", "-h", "/tmp", "-U", "postgres", "-d", name, "--exit-on-error", "--no-owner"], { input: dump });
        const after = await live.digests(target, tables);
        if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("DOMAIN_HASH_MISMATCH: " + domain);
        await target.query(`CREATE SCHEMA deployment_admin;
          CREATE TABLE deployment_admin.import_state(domain TEXT PRIMARY KEY,source_database TEXT NOT NULL,verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
          REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
        await target.query("INSERT INTO deployment_admin.import_state(domain,source_database) VALUES($1,$2)", [domain, c.LIVE_DATABASE_NAME]);
        await source.query(`REVOKE ALL ON DATABASE ${ident(name)} FROM PUBLIC; GRANT CONNECT ON DATABASE ${ident(name)} TO ${ident(name)}`);
        for (const other of domains.filter(x => x !== domain)) await source.query(`REVOKE ALL ON DATABASE ${ident(name)} FROM ${ident("cinema_" + other)}`);
        await source.query(`ALTER ROLE ${ident(name)} IN DATABASE ${ident(name)} SET search_path TO ${ident(domain)},public`);
        await migrateDomain(adminUrl, domain);
        evidence.domains.push({ domain, database: name, tables: before.length, rows: before.reduce((n,t) => n+t.rows,0), hashesMatched: true, digest: before });
      } finally { await target.end(); }
    }
    // Write URLs only after ALL five imports and their hashes have passed.
    const envPath = path.join(live.root, "infra/live/.env");
    fs.copyFileSync(envPath, path.join(dir, "before.env"));
    fs.chmodSync(path.join(dir, "before.env"), 0o600);
    let text = fs.readFileSync(envPath, "utf8");
    for (const domain of domains) {
      const key = "LIVE_" + domain.toUpperCase() + "_DATABASE_URL", url = new URL(c[key]);
      url.pathname = "/cinema_" + domain;
      text = text.replace(new RegExp("^" + key + "=.*$", "m"), key + "=" + url.toString());
    }
    text += "\nINDEPENDENT_DATABASES=true\n";
    fs.writeFileSync(envPath + ".tmp", text, { mode: 0o600 });
    fs.renameSync(envPath + ".tmp", envPath);
    evidence.completedAt = new Date().toISOString(); evidence.passed = true;
    fs.mkdirSync("docs/verification/availability", { recursive: true });
    fs.writeFileSync("docs/verification/availability/database-import.json", JSON.stringify(evidence, null, 2) + "\n");
    console.log(JSON.stringify({ passed: true, domains: evidence.domains.map(({domain,database,tables,rows,hashesMatched}) => ({domain,database,tables,rows,hashesMatched})) }));
  } finally { await source.end(); }
}
split().catch(error => { console.error(error.message); process.exitCode = 1; });
