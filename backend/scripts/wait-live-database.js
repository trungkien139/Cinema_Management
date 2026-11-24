const { Pool } = require("pg");
const live = require("./live-data");
(async () => {
  const db = new Pool({
    connectionString: live.hostUrl(),
    max: 1,
    connectionTimeoutMillis: 2000,
    query_timeout: 3000,
  });
  db.on("error", () => {});
  const end = Date.now() + 150000;
  try {
    while (Date.now() < end) {
      try {
        const p = await live.primary();
        if (p) {
          const cluster = await (
            await fetch(`http://127.0.0.1:${p.port}/cluster`, {
              signal: AbortSignal.timeout(1200),
            })
          ).json();
          const sync = Number(
            (
              await db.query(
                "SELECT count(*) n FROM pg_stat_replication WHERE sync_state='sync'",
              )
            ).rows[0].n,
          );
          if (
            sync > 0 &&
            cluster.members.filter((x) =>
              ["running", "streaming"].includes(x.state),
            ).length === 2
          ) {
            console.log(
              "Live PostgreSQL primary and synchronous standby are ready.",
            );
            return;
          }
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("LIVE_DATABASE_AND_STANDBY_NOT_READY");
  } finally {
    await db.end();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
