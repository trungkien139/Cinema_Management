const { call } = require("../../../../../shared/domains");
const { transaction, withLock } = require("../../../../../shared/transaction");
async function applyEvents(db, events) {
  for (const e of events) {
    await db.query(
      `INSERT INTO reporting_sessions(showtime_id,event_version,payload,deleted) VALUES($1,$2,$3,$4)
 ON CONFLICT(showtime_id) DO UPDATE SET event_version=EXCLUDED.event_version,payload=EXCLUDED.payload,deleted=EXCLUDED.deleted WHERE reporting_sessions.event_version<EXCLUDED.event_version`,
      [e.showtime_id, e.event_id, e.payload, !!e.payload.deleted],
    );
  }
}
async function syncUnlocked(pool, env) {
  let pages = 0,
    applied = 0;
  while (pages++ < 100) {
    const last =
      (
        await pool.query(
          "SELECT last_version::text FROM projection_offsets WHERE name='catalog.sessions'",
        )
      ).rows[0]?.last_version || "0";
    const { items } = await call("catalog", "events", { after: last }, env);
    if (!items.length) {
      await pool.query(
        "INSERT INTO projection_offsets(name,last_version,synced_at) VALUES('catalog.sessions',$1,NOW()) ON CONFLICT(name) DO UPDATE SET synced_at=NOW()",
        [last],
      );
      break;
    }
    await transaction(pool, async (db) => {
      await applyEvents(db, items);
      await db.query(
        "INSERT INTO projection_offsets(name,last_version,synced_at) VALUES('catalog.sessions',$1,NOW()) ON CONFLICT(name) DO UPDATE SET last_version=GREATEST(projection_offsets.last_version,EXCLUDED.last_version),synced_at=NOW()",
        [items.at(-1).event_id],
      );
    });
    applied += items.length;
    if (items.length < 200) break;
  }
  return {
    applied,
    watermark: (
      await pool.query(
        "SELECT last_version::text,synced_at FROM projection_offsets WHERE name='catalog.sessions'",
      )
    ).rows[0],
  };
}
const syncProjection = (pool, env) =>
  withLock(pool, "projection:catalog.sessions", () => syncUnlocked(pool, env));
const replayProjection = (pool, env) =>
  withLock(pool, "projection:catalog.sessions", async () => {
    // Build a stable replacement before changing the read model. A failed fetch preserves the old report.
    const events = [];
    let cursor = "0",
      complete = false;
    for (let page = 0; page < 100; page++) {
      const { items } = await call("catalog", "events", { after: cursor }, env);
      events.push(...items);
      if (items.length) cursor = items.at(-1).event_id;
      if (items.length < 200) {
        complete = true;
        break;
      }
    }
    if (!complete)
      throw new Error("REPLAY_LIMIT_REACHED_OLD_PROJECTION_PRESERVED");
    await transaction(pool, async (db) => {
      await db.query("DELETE FROM reporting_sessions");
      await applyEvents(db, events);
      await db.query(
        "INSERT INTO projection_offsets(name,last_version,synced_at) VALUES('catalog.sessions',$1,NOW()) ON CONFLICT(name) DO UPDATE SET last_version=EXCLUDED.last_version,synced_at=NOW()",
        [cursor],
      );
    });
    return { applied: events.length, watermark: { last_version: cursor } };
  });
module.exports = { applyEvents, syncProjection, replayProjection };
