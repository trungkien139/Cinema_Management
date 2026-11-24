// Controlled interruption of ONLY the active cinema-live primary. Always restores the stopped node.
const fs = require("node:fs");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { execFile } = require("node:child_process");
const run = require("node:util").promisify(execFile);
const live = require("./live-data");
const db = new Pool({
  connectionString: live.hostUrl(),
  max: 2,
  connectionTimeoutMillis: 1500,
  query_timeout: 3000,
});
db.on("error", () => {});
const report = {
  startedAt: new Date().toISOString(),
  failureModel:
    "Stop live PostgreSQL primary on the same Docker host; strict synchronous mode; restore old node immediately after promotion.",
  samples: [],
};
let stopped = null,
  finished = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(fn, ms = 90000) {
  let last;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fn();
      if (r) return r;
    } catch (e) {
      last = e;
    }
    await sleep(250);
  }
  throw last || new Error("FAILOVER_TIMEOUT");
}
async function docker(args) {
  return (await run("docker", args, { maxBuffer: 1024 * 1024 })).stdout;
}
async function identities() {
  const ids = (
    await docker([
      ...live.compose,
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
  return (
    await docker([
      "inspect",
      "--format",
      "{{.Id}}|{{.State.StartedAt}}|{{.RestartCount}}",
      ...ids,
    ])
  )
    .trim()
    .split("\n")
    .sort();
}
(async () => {
  const atStart = await identities(),
    ids = [];
  let sampler;
  try {
    const old = await live.primary();
    assert.ok(old);
    assert.equal(
      (
        await docker([
          "inspect",
          "--format",
          '{{index .Config.Labels "com.docker.compose.project"}}',
          old.container,
        ])
      ).trim(),
      "cinema-live",
    );
    assert.ok(
      Number(
        (
          await db.query(
            "SELECT count(*) n FROM pg_stat_replication WHERE sync_state='sync'",
          )
        ).rows[0].n,
      ),
    );
    await db.query(
      "CREATE TABLE IF NOT EXISTS ownership_admin.live_checks(id TEXT PRIMARY KEY,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    );
    for (let i = 0; i < 5; i++) {
      const id = crypto.randomUUID();
      await db.query("INSERT INTO ownership_admin.live_checks(id) VALUES($1)", [
        id,
      ]);
      ids.push(id);
    }
    sampler = (async () => {
      while (!finished) {
        const at = Date.now();
        try {
          const r = await fetch(
            live.config().FRONTEND_URL + "/api/catalog/movies",
            { signal: AbortSignal.timeout(2500) },
          );
          report.samples.push({
            at: new Date(at).toISOString(),
            status: r.status,
            ms: Date.now() - at,
          });
          await r.arrayBuffer();
        } catch {
          report.samples.push({
            at: new Date(at).toISOString(),
            status: 0,
            ms: Date.now() - at,
          });
        }
        await sleep(250);
      }
    })();
    const failureAt = Date.now();
    await docker([...live.compose, "stop", "-t", "0", old.name]);
    stopped = old.name;
    const promoted = await poll(async () => {
      const p = await live.primary();
      return p && p.name !== old.name ? p : null;
    });
    report.promotionMs = Date.now() - failureAt;
    await docker([...live.compose, "start", old.name]);
    stopped = null;
    await poll(
      async () =>
        Number(
          (
            await db.query(
              "SELECT count(*) n FROM pg_stat_replication WHERE sync_state='sync'",
            )
          ).rows[0].n,
        ) > 0,
      120000,
    );
    const remaining = (
      await db.query(
        "SELECT id FROM ownership_admin.live_checks WHERE id=ANY($1::text[])",
        [ids],
      )
    ).rows.map((x) => x.id);
    assert.equal(remaining.length, ids.length);
    const writeId = crypto.randomUUID();
    await poll(async () => {
      await db.query(
        "INSERT INTO ownership_admin.live_checks(id) VALUES($1) ON CONFLICT DO NOTHING",
        [writeId],
      );
      return true;
    });
    report.rtoConfirmedWriteMs = Date.now() - failureAt;
    assert.deepEqual(await identities(), atStart);
    report.applicationInstancesUnchanged = true;
    report.acknowledged = ids.length;
    report.acknowledgedIds = ids;
    report.confirmedWriteId = writeId;
    report.missingAcknowledged = ids.filter((x) => !remaining.includes(x));
    report.oldPrimary = old.name;
    report.newPrimary = promoted.name;
    report.passed = true;
  } catch (e) {
    report.passed = false;
    report.error = e.stack;
    process.exitCode = 1;
  } finally {
    if (stopped)
      await docker([...live.compose, "start", stopped]).catch(() => {});
    finished = true;
    if (sampler) await sampler;
    await db.end();
    report.finishedAt = new Date().toISOString();
    report.httpSummary = {
      requests: report.samples.length,
      success: report.samples.filter((x) => x.status === 200).length,
      unavailable: report.samples.filter((x) => x.status !== 200).length,
    };
    fs.writeFileSync(
      "docs/verification/live/failover.json",
      JSON.stringify(report, null, 2) + "\n",
    );
    console.log(JSON.stringify({ ...report, samples: undefined }));
  }
})();
