const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Pool } = require("pg");
const { spawn, execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "../..");
const config = () =>
  require("dotenv").parse(fs.readFileSync(path.join(root, "infra/live/.env")));
const identifier = (value) => '"' + value.replaceAll('"', '""') + '"';
function hostUrl(db, port) {
  const c = config(),
    u = new URL(c.LIVE_ADMIN_DATABASE_URL);
  u.hostname = "127.0.0.1";
  u.port = String(port || c.LIVE_PG_PORT);
  u.pathname = "/" + (db || c.LIVE_DATABASE_NAME);
  return u.toString();
}
async function digests(db, tables) {
  await db.query("SET TIME ZONE 'UTC'");
  if (!tables) {
    tables = (
      await db.query(
        "SELECT table_schema,table_name,array_agg(column_name::text ORDER BY ordinal_position) columns FROM information_schema.columns WHERE table_schema='public' GROUP BY table_schema,table_name ORDER BY table_name",
      )
    ).rows;
  }
  const result = [];
  for (const t of tables) {
    const sql = `SELECT count(*)::int rows,md5(COALESCE(string_agg(row_to_json(x)::text,E'\\n' ORDER BY row_to_json(x)::text),'')) hash FROM (SELECT ${t.columns.map(identifier).join(",")} FROM ${identifier(t.table_schema)}.${identifier(t.table_name)}) x`;
    result.push({ ...t, ...(await db.query(sql)).rows[0] });
  }
  return result;
}
async function pipeDocker(args, { input, output } = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
    let error = "";
    child.stderr.on("data", (chunk) => {
      error += chunk.toString().slice(0, 2000);
    });
    child.on("error", reject);
    const out = output
      ? fs.createWriteStream(output, { mode: 0o600, flags: "wx" })
      : null;
    if (out) child.stdout.pipe(out);
    else child.stdout.resume();
    if (input) fs.createReadStream(input).pipe(child.stdin);
    else child.stdin.end();
    child.on("close", (code) => {
      if (code !== 0)
        return reject(
          new Error("Docker data operation failed: " + error.slice(-2500)),
        );
      if (out && !out.closed) out.on("close", resolve);
      else resolve();
    });
  });
}
async function backup(tag) {
  if (fs.existsSync(path.join(root, "infra/live/.active.json")))
    throw new Error(
      "LEGACY_BACKUP_DISABLED_AFTER_CUTOVER_USE_BACKUP_LIVE_SCRIPT",
    );
  const c = config(),
    pool = new Pool({
      connectionString: c.LIVE_SOURCE_DATABASE_URL,
      connectionTimeoutMillis: 5000,
    }),
    db = await pool.connect();
  const dir = path.join(
    root,
    "database/backups",
    `live-${tag}-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`,
  );
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, "database.dump");
  try {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const snapshot = (await db.query("SELECT pg_export_snapshot() id")).rows[0]
      .id;
    const tables = await digests(db);
    await pipeDocker(
      [
        "exec",
        "-i",
        "cinema-postgres",
        "pg_dump",
        "-U",
        "postgres",
        "-d",
        c.LIVE_DATABASE_NAME,
        "--format=custom",
        "--no-owner",
        "--no-acl",
        "--snapshot=" + snapshot,
      ],
      { output: file + ".partial" },
    );
    fs.renameSync(file + ".partial", file);
    await db.query("COMMIT");
    const sha256 = crypto
      .createHash("sha256")
      .update(fs.readFileSync(file))
      .digest("hex");
    const meta = {
      at: new Date().toISOString(),
      tag,
      database: c.LIVE_DATABASE_NAME,
      sha256,
      bytes: fs.statSync(file).size,
      tables,
    };
    fs.writeFileSync(
      path.join(dir, "manifest.json"),
      JSON.stringify(meta, null, 2) + "\n",
      { mode: 0o600 },
    );
    return { file, meta, manifest: path.join(dir, "manifest.json") };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
    await pool.end();
  }
}
const compose = [
  "compose",
  "--env-file",
  path.join(root, "infra/live/.env"),
  "-f",
  path.join(root, "infra/live/compose.yml"),
];
async function primary() {
  for (const [name, port] of [
    ["pg-a", 18008],
    ["pg-b", 18009],
  ]) {
    try {
      if (
        (
          await fetch(`http://127.0.0.1:${port}/primary`, {
            signal: AbortSignal.timeout(1200),
          })
        ).ok
      )
        return {
          name,
          port,
          container: execFileSync("docker", [...compose, "ps", "-q", name], {
            encoding: "utf8",
          }).trim(),
        };
    } catch {}
  }
  return null;
}
async function restore(backupData, name) {
  const node = await primary();
  if (!node) throw new Error("NO_LIVE_PRIMARY");
  const db = new Pool({
    connectionString: hostUrl("postgres"),
    connectionTimeoutMillis: 3000,
  });
  try {
    if (
      (await db.query("SELECT 1 FROM pg_database WHERE datname=$1", [name]))
        .rowCount
    )
      throw new Error("RESTORE_TARGET_EXISTS_REFUSING_OVERWRITE");
    await db.query("CREATE DATABASE " + identifier(name));
  } finally {
    await db.end();
  }
  await pipeDocker(
    [
      "exec",
      "-i",
      node.container,
      "pg_restore",
      "-h",
      "/tmp",
      "-U",
      "postgres",
      "-d",
      name,
      "--no-owner",
      "--no-acl",
      "--exit-on-error",
    ],
    { input: backupData.file },
  );
  const target = new Pool({
    connectionString: hostUrl(name),
    connectionTimeoutMillis: 3000,
  });
  try {
    const rows = await digests(target, backupData.meta.tables);
    const mismatches = rows
      .filter(
        (x, i) =>
          x.hash !== backupData.meta.tables[i].hash ||
          x.rows !== backupData.meta.tables[i].rows,
      )
      .map((x) => x.table_name);
    if (mismatches.length)
      throw new Error("RESTORE_DIGEST_MISMATCH: " + mismatches.join(","));
    return {
      database: name,
      tables: rows.length,
      matched: true,
      sourceSha256: backupData.meta.sha256,
    };
  } finally {
    await target.end();
  }
}
module.exports = {
  config,
  hostUrl,
  identifier,
  digests,
  backup,
  restore,
  primary,
  compose,
  root,
  pipeDocker,
};
if (require.main === module) {
  const action = process.argv[2];
  (async () => {
    if (action === "backup") {
      const b = await backup(process.argv[3] || "snapshot");
      console.log(
        JSON.stringify({
          file: b.file,
          manifest: b.manifest,
          tables: b.meta.tables.length,
          bytes: b.meta.bytes,
        }),
      );
    } else throw new Error("Use backup TAG");
  })().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
