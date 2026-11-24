// Online, consistent backup of the active HA database. All output stays in ignored, private backups.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Pool } = require("pg");
const live = require("./live-data");
async function backupLive() {
  if (live.config().INDEPENDENT_DATABASES === "true")
    return require("./backup-independent-live").backupIndependent();
  if (!fs.existsSync(path.join(live.root, "infra/live/.active.json")))
    throw new Error("LIVE_NOT_ACTIVE");
  const node = await live.primary();
  if (!node) throw new Error("NO_LIVE_PRIMARY");
  const c = live.config();
  const pool = new Pool({
      connectionString: live.hostUrl(),
      connectionTimeoutMillis: 3000,
    }),
    db = await pool.connect();
  const dir = path.join(
    live.root,
    "database/backups",
    "live-active-" + new Date().toISOString().replaceAll(/[:.]/g, "-"),
  );
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, "database.dump");
  try {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const snapshot = (await db.query("SELECT pg_export_snapshot() id")).rows[0]
      .id;
    const metadata = (
      await db.query(
        "SELECT table_schema,table_name,array_agg(column_name::text ORDER BY ordinal_position) columns FROM information_schema.columns WHERE table_schema=ANY($1) GROUP BY table_schema,table_name ORDER BY table_schema,table_name",
        [
          [
            "catalog",
            "seat",
            "booking",
            "payment",
            "notification",
            "ownership_admin",
          ],
        ],
      )
    ).rows;
    const tables = await live.digests(db, metadata);
    await live.pipeDocker(
      [
        "exec",
        "-i",
        node.container,
        "pg_dump",
        "-h",
        "/tmp",
        "-U",
        "postgres",
        "-d",
        c.LIVE_DATABASE_NAME,
        "-Fc",
        "--no-owner",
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
      createdAt: new Date().toISOString(),
      database: c.LIVE_DATABASE_NAME,
      primary: node.name,
      sha256,
      bytes: fs.statSync(file).size,
      tables,
    };
    fs.writeFileSync(
      path.join(dir, "manifest.json"),
      JSON.stringify(meta, null, 2) + "\n",
      { mode: 0o600 },
    );
    fs.copyFileSync(
      path.join(live.root, "infra/live/.env"),
      path.join(dir, "secrets.env"),
    );
    fs.chmodSync(path.join(dir, "secrets.env"), 0o600);
    return { file, manifest: path.join(dir, "manifest.json"), meta };
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
    await pool.end();
  }
}
module.exports = { backupLive };
if (require.main === module)
  backupLive()
    .then((r) =>
      console.log(
        JSON.stringify(r.directory ? r : {
          file: r.file,
          manifest: r.manifest,
          bytes: r.meta.bytes,
          tables: r.meta.tables.length,
        }),
      ),
    )
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
