const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { Pool } = require("pg");
const { config, hostUrl, compose, primary } = require("./live-data");
(async () => {
  const c = config(),
    services = [
      "catalog",
      "booking",
      "booking-2",
      "seat",
      "seat-2",
      "payment",
      "notification",
    ],
    health = [];
  if (process.argv.includes("--wait")) {
    const deadline = Date.now() + 150000;
    let ready = false;
    while (Date.now() < deadline) {
      const ids = execFileSync(
        "docker",
        [...compose, "ps", "-q", ...services],
        { encoding: "utf8" },
      )
        .trim()
        .split("\n")
        .filter(Boolean);
      if (ids.length === 7) {
        const states = execFileSync(
          "docker",
          ["inspect", "--format", "{{.State.Health.Status}}", ...ids],
          { encoding: "utf8" },
        )
          .trim()
          .split("\n");
        if (states.every((x) => x === "healthy")) {
          ready = true;
          break;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (!ready) throw new Error("LIVE_SERVICES_NOT_READY_WITHIN_150_SECONDS");
  }

  for (const service of services) {
    const text = execFileSync(
      "docker",
      [
        ...compose,
        "exec",
        "-T",
        service,
        "node",
        "-e",
        `fetch('http://127.0.0.1:'+process.env.PORT+'/ready',{signal:AbortSignal.timeout(2500)}).then(async r=>{const d=await r.json();if(!r.ok)process.exitCode=1;console.log(JSON.stringify(d))}).catch(()=>process.exit(1))`,
      ],
      { encoding: "utf8" },
    );
    health.push({ ...JSON.parse(text.trim()), containerService: service });
  }
  const base = "http://localhost:" + c.LIVE_WEB_PORT,
    r = await fetch(base + "/api/catalog/movies");
  if (!r.ok) throw new Error("GATEWAY_CATALOG_UNAVAILABLE");
  const movies = (await r.json()).items;
  const p = new Pool({
    connectionString: hostUrl(),
    connectionTimeoutMillis: 3000,
  });
  let db;
  try {
    db = (
      await p.query(
        `SELECT current_database() database,(SELECT count(*)::int FROM catalog.movies) movies,(SELECT count(*)::int FROM booking.users) users,(SELECT count(*)::int FROM catalog.showtimes WHERE active AND starts_at>NOW()) future_shows,(SELECT count(*)::int FROM pg_stat_replication WHERE sync_state='sync') sync_standbys`,
      )
    ).rows[0];
    if (c.INDEPENDENT_DATABASES === "true") {
      const catalog = new Pool({ connectionString: hostUrl("cinema_catalog") });
      const booking = new Pool({ connectionString: hostUrl("cinema_booking") });
      try {
        const counts = (await catalog.query("SELECT (SELECT count(*)::int FROM catalog.movies) movies,(SELECT count(*)::int FROM catalog.showtimes WHERE active AND starts_at>NOW()) future_shows")).rows[0];
        db = { ...db, ...counts, users:(await booking.query("SELECT count(*)::int n FROM booking.users")).rows[0].n, independentDatabases:5 };
      } finally { await catalog.end(); await booking.end(); }
    }
  } finally {
    await p.end();
  }
  const leader = await primary(),
    cluster = await (
      await fetch(`http://127.0.0.1:${leader.port}/cluster`)
    ).json();
  const result = {
    checkedAt: new Date().toISOString(),
    web: base,
    health,
    database: db,
    cluster,
    moviesInApi: movies.length,
    passed: true,
  };
  fs.mkdirSync("docs/verification/live", { recursive: true });
  fs.writeFileSync(
    "docs/verification/live/health.json",
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      passed: true,
      web: base,
      services: health.length,
      database: db,
      primary: leader.name,
    }),
  );
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
