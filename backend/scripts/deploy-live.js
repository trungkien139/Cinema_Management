// One-time cutover from the verified legacy deployment. Restart uses infra/live/start.sh.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile, execFileSync, spawn } = require("node:child_process");
const run = require("node:util").promisify(execFile);
const { Pool } = require("pg");
const live = require("./live-data");
const { tables } = require("./migrate-ownership");
const stateFile = path.join(live.root, "infra/live/.deployment-state.json"),
  activeFile = path.join(live.root, "infra/live/.active.json");
const state = {
  startedAt: new Date().toISOString(),
  phase: "preflight",
  trafficMayHaveStarted: false,
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const save = () =>
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + "\n", {
    mode: 0o600,
  });
async function docker(args) {
  return (await run("docker", args, { maxBuffer: 2 * 1024 * 1024 })).stdout;
}
async function compose(args) {
  return docker([...live.compose, ...args]);
}
async function poll(fn, ms = 150000) {
  let last;
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (e) {
      last = e;
    }
    await sleep(500);
  }
  throw last || new Error("LIVE_READINESS_TIMEOUT");
}
function portConfig(port) {
  const file = path.join(live.root, "infra/live/.env");
  let text = fs.readFileSync(file, "utf8");
  text = text.replace(/^LIVE_PG_PORT=.*$/m, `LIVE_PG_PORT='${port}'`);
  fs.writeFileSync(file, text, { mode: 0o600 });
}
async function rollbackBeforeTraffic() {
  await compose([
    "stop",
    "catalog",
    "booking",
    "booking-2",
    "seat",
    "seat-2",
    "payment",
    "notification",
    "gateway",
    "db-primary",
  ]).catch(() => {});
  await docker(["start", "cinema-postgres"]);
  await docker(["start", "cinema-backend"]);
  const log = fs.openSync("/tmp/cinema-legacy-web-rollback.log", "a");
  const child = spawn(
    process.execPath,
    [
      path.join(live.root, "frontend/web/node_modules/vite/bin/vite.js"),
      "--host",
      "127.0.0.1",
      "--port",
      live.config().LIVE_WEB_PORT,
      "--strictPort",
    ],
    {
      cwd: path.join(live.root, "frontend/web"),
      stdio: ["ignore", log, log],
      detached: true,
    },
  );
  child.unref();
  state.rolledBackToLegacy = true;
}
(async () => {
  if (fs.existsSync(activeFile))
    throw new Error("LIVE_ALREADY_ACTIVE_USE_START_SCRIPT");
  const rehearsal = JSON.parse(
    fs.readFileSync(
      path.join(live.root, "docs/verification/live/restore-rehearsal.json"),
    ),
  );
  if (!rehearsal.matched || rehearsal.tables !== 19)
    throw new Error("VERIFIED_RESTORE_REQUIRED");
  for (const name of ["cinema-backend", "cinema-postgres"]) {
    if (
      (
        await docker(["inspect", "--format", "{{.State.Running}}", name])
      ).trim() !== "true"
    )
      throw new Error(
        "LEGACY_STACK_NOT_RUNNING_USE_LIVE_START_OR_RESTORE_ACTIVATION_MARKER",
      );
    const owner = await docker([
      "inspect",
      "--format",
      '{{index .Config.Labels "com.docker.compose.project.working_dir"}}',
      name,
    ]);
    if (owner.trim() !== path.join(live.root, "database"))
      throw new Error("LEGACY_OWNER_MISMATCH");
  }
  await poll(async () => {
    const p = await live.primary();
    if (!p) return false;
    const cluster = await (
      await fetch(`http://127.0.0.1:${p.port}/cluster`)
    ).json();
    return (
      cluster.members.filter((x) => ["running", "streaming"].includes(x.state))
        .length === 2
    );
  });
  const frontendPids = [];
  try {
    const listeners = execFileSync(
      "lsof",
      ["-t", "-nP", "-iTCP:" + live.config().LIVE_WEB_PORT, "-sTCP:LISTEN"],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .filter(Boolean);
    for (const id of listeners) {
      const cwd = execFileSync("lsof", ["-a", "-p", id, "-d", "cwd", "-Fn"], {
          encoding: "utf8",
        }),
        command = execFileSync("ps", ["-p", id, "-o", "command="], {
          encoding: "utf8",
        });
      if (
        !cwd.includes(path.join(live.root, "frontend/web")) ||
        !command.includes("vite")
      )
        throw new Error("FRONTEND_PORT_OWNED_BY_ANOTHER_PROCESS");
      frontendPids.push(Number(id));
    }
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  state.phase = "freeze";
  save();
  console.log(
    "Freezing the legacy API and project Vite; retaining all volumes.",
  );
  await docker(["stop", "--time", "40", "cinema-backend"]);
  state.legacyStopped = true;
  save();
  for (const pid of frontendPids) {
    try {
      process.kill(pid, "SIGTERM");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
  state.phase = "final-backup";
  save();
  const b = await live.backup("cutover");
  state.backup = b.file;
  state.backupManifest = b.manifest;
  state.sourceSha256 = b.meta.sha256;
  save();
  state.phase = "restore";
  save();
  state.restore = await live.restore(b, live.config().LIVE_DATABASE_NAME);
  save();
  let db = new Pool({
    connectionString: live.hostUrl(),
    connectionTimeoutMillis: 5000,
  });
  try {
    await db.query("CREATE SCHEMA IF NOT EXISTS ownership_admin");
    await db.query(
      "CREATE TABLE ownership_admin.live_deployment(id INTEGER PRIMARY KEY CHECK(id=1),source_sha256 TEXT NOT NULL,imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    );
    await db.query(
      "INSERT INTO ownership_admin.live_deployment(id,source_sha256) VALUES(1,$1)",
      [b.meta.sha256],
    );
  } finally {
    await db.end();
  }
  state.phase = "migrate-owners";
  save();
  await compose(["up", "-d", "migrate"]);
  await poll(async () => {
    const id = (await compose(["ps", "-a", "-q", "migrate"])).trim();
    const exit = JSON.parse(
      await docker(["inspect", "--format", "{{json .State}}", id]),
    );
    if (exit.Status === "exited") {
      if (exit.ExitCode !== 0)
        throw new Error(
          "LIVE_MIGRATION_FAILED: " +
            (await compose(["logs", "--tail", "12", "migrate"])),
        );
      return true;
    }
    return false;
  }, 90000);
  const ownerMap = Object.fromEntries(
    Object.entries(tables).flatMap(([owner, ts]) => ts.map((t) => [t, owner])),
  );
  db = new Pool({
    connectionString: live.hostUrl(),
    connectionTimeoutMillis: 5000,
  });
  try {
    const expected = b.meta.tables.map((t) => ({
      ...t,
      table_schema: ownerMap[t.table_name] || t.table_schema,
    }));
    const actual = await live.digests(db, expected);
    const mismatches = actual
      .filter(
        (t, i) =>
          t.table_name !== "catalog_revision" &&
          (t.rows !== b.meta.tables[i].rows ||
            t.hash !== b.meta.tables[i].hash),
      )
      .map((t) => t.table_name);
    state.preservation = {
      checkedTables: actual.length,
      matchedOriginalColumns: mismatches.length === 0,
      excludedCounters: ["catalog_revision"],
      mismatches,
      originalCounts: b.meta.tables.map((t) => ({
        table: t.table_name,
        rows: t.rows,
      })),
    };
    save();
    if (mismatches.length)
      throw new Error("POST_MIGRATION_DATA_MISMATCH: " + mismatches.join(","));
    const p = await live.primary();
    const r = await fetch(`http://127.0.0.1:${p.port}/config`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        synchronous_mode: true,
        synchronous_mode_strict: true,
        synchronous_node_count: 1,
      }),
    });
    if (!r.ok) throw new Error("SYNC_CONFIG_REJECTED");
    await poll(
      async () =>
        Number(
          (
            await db.query(
              "SELECT count(*) n FROM pg_stat_replication WHERE sync_state='sync'",
            )
          ).rows[0].n,
        ) > 0,
    );
    await poll(async () => {
      const value = await compose([
        "exec",
        "-T",
        "etcd1",
        "etcdctl",
        "get",
        "/cinema-live/cinema-live/sync",
        "--print-value-only",
      ]);
      const sync = JSON.parse(value || "{}");
      return sync.sync_standby;
    });
  } finally {
    await db.end();
  }
  state.phase = "switch-endpoint";
  save();
  await docker(["stop", "--time", "30", "cinema-postgres"]);
  portConfig(55432);
  await compose(["up", "-d", "--no-deps", "db-primary"]);
  await poll(async () => {
    const p = new Pool({
      connectionString: live.hostUrl(),
      connectionTimeoutMillis: 1500,
    });
    try {
      await p.query("SELECT 1");
      return true;
    } finally {
      await p.end();
    }
  });
  state.phase = "start-live-services";
  state.trafficMayHaveStarted = true;
  save();
  await compose([
    "up",
    "-d",
    "catalog",
    "booking",
    "booking-2",
    "seat",
    "seat-2",
    "payment",
    "notification",
    "gateway",
  ]);
  await poll(async () => {
    const ids = (
      await compose([
        "ps",
        "-q",
        "catalog",
        "booking",
        "booking-2",
        "seat",
        "seat-2",
        "payment",
        "notification",
      ])
    )
      .trim()
      .split("\n");
    if (ids.length !== 7) return false;
    const all = JSON.parse(
      await docker([
        "inspect",
        "--format",
        "{{json .State.Health.Status}}",
        ...ids,
      ]).then((x) => "[" + x.trim().split("\n").join(",") + "]"),
    );
    return all.every((x) => x === "healthy");
  });
  state.phase = "provision-access";
  save();
  db = new Pool({
    connectionString: live.hostUrl(),
    connectionTimeoutMillis: 3000,
  });
  try {
    const existing = (
      await db.query("SELECT id,role FROM booking.users WHERE email='admin'")
    ).rows[0];
    if (!existing) {
      if (!process.env.LIVE_INITIAL_ADMIN_PASSWORD)
        throw new Error("INITIAL_ADMIN_PASSWORD_REQUIRED");
      const hash = await require("bcryptjs").hash(
        process.env.LIVE_INITIAL_ADMIN_PASSWORD,
        12,
      );
      await db.query(
        "INSERT INTO booking.users(id,full_name,email,password_hash,role) VALUES($1,'CineMax Administrator','admin',$2,'ADMIN')",
        [crypto.randomUUID(), hash],
      );
      state.adminProvisioned = true;
    } else if (existing.role !== "ADMIN")
      throw new Error("ADMIN_IDENTIFIER_OWNED_BY_NON_ADMIN");
    state.futureShowsBeforeProvision = Number(
      (
        await db.query(
          "SELECT count(*) n FROM catalog.showtimes WHERE active AND starts_at>NOW()",
        )
      ).rows[0].n,
    );
  } finally {
    await db.end();
  }
  if (state.futureShowsBeforeProvision === 0) {
    state.scheduleProvision = JSON.parse(
      await compose([
        "exec",
        "-T",
        "catalog",
        "node",
        "scripts/seed-showtimes.js",
        "--min-future",
        "3",
      ]),
    );
  }
  await docker([
    ...live.compose,
    "exec",
    "-T",
    "booking",
    "node",
    "-e",
    "require('./services/booking-order/src/modules/booking/reporting.projection').syncProjection(require('./services/booking-order/src/config/db').pool,require('./services/booking-order/src/config/env')).then(()=>process.exit(0)).catch(e=>{console.error(e.message);process.exit(1)})",
  ]);
  await run(process.execPath, ["backend/scripts/check-live.js"], {
    cwd: live.root,
    maxBuffer: 1024 * 1024,
  });
  state.phase = "active";
  state.completedAt = new Date().toISOString();
  state.web = "http://localhost:5174";
  save();
  fs.writeFileSync(activeFile, JSON.stringify(state, null, 2) + "\n", {
    mode: 0o600,
  });
  fs.writeFileSync(
    path.join(live.root, "docs/verification/live/cutover.json"),
    JSON.stringify(state, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      phase: state.phase,
      web: state.web,
      restore: state.restore,
      preservation: state.preservation,
      adminProvisioned: state.adminProvisioned,
      scheduleProvision: state.scheduleProvision,
    }),
  );
})().catch(async (error) => {
  state.error = error.message;
  save();
  console.error(error.message);
  if (state.legacyStopped && !state.trafficMayHaveStarted) {
    await rollbackBeforeTraffic().catch((e) => {
      state.rollbackError = e.message;
    });
    save();
  } else if (state.trafficMayHaveStarted)
    console.error(
      "Live database retained; repair forward to preserve any new writes.",
    );
  process.exitCode = 1;
});
