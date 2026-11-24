const { Pool } = require("pg");
const { migrate } = require("./migrate-ownership");
(async () => {
  if (process.env.INDEPENDENT_DATABASES === "true") {
    const { domains, migrateDomain } = require("./independent-databases");
    const admin = new URL(process.env.DATABASE_URL);
    for (const domain of domains) {
      admin.pathname = "/cinema_" + domain;
      await migrateDomain(admin.toString(), domain);
    }
    console.log("Five independent databases verified; domain migrations ready.");
    return;
  }
  const url = process.env.DATABASE_URL,
    p = new Pool({
      connectionString: url,
      connectionTimeoutMillis: 3000,
      query_timeout: 3000,
    });
  let started;
  p.on("error", () => {});
  const deadline = Date.now() + 120000;
  let connected = false;
  while (Date.now() < deadline) {
    try {
      await p.query("SELECT 1");
      connected = true;
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (!connected) {
    await p.end();
    throw new Error("LIVE_DATABASE_NOT_READY_WITHIN_120_SECONDS");
  }
  try {
    const marker = (
      await p.query("SELECT to_regclass('ownership_admin.live_deployment') t")
    ).rows[0].t;
    if (
      !marker ||
      !(await p.query("SELECT 1 FROM ownership_admin.live_deployment")).rowCount
    )
      throw new Error(
        "LIVE_IMPORT_MARKER_REQUIRED_DO_NOT_INITIALIZE_EMPTY_DATABASE",
      );
    started =
      !!(await p.query("SELECT to_regclass('ownership_admin.moves') t")).rows[0]
        .t && !!(await p.query("SELECT 1 FROM ownership_admin.moves")).rowCount;
  } finally {
    await p.end();
  }
  if (!started) {
    await require("./migrate").migrate({ databaseUrl: url });
    await migrate({ url, action: "prepare" });
  }
  for (const domain of [
    "catalog",
    "seat",
    "booking",
    "payment",
    "notification",
  ]) {
    const runtime = new URL(
      process.env["LIVE_" + domain.toUpperCase() + "_DATABASE_URL"],
    );
    await migrate({
      url,
      action: "up",
      domain,
      password: decodeURIComponent(runtime.password),
    });
  }
  console.log("Imported live database migrated; five owner schemas ready.");
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
