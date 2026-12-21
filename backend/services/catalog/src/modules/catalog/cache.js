const { createRedis } = require("../../../../../shared/redis");

// Catalog reads are cached in two layers:
//  - L1: in-process, valid for L1_TTL_MS after the last durable revision check.
//  - L2: Redis, keyed by the durable catalog revision.
// The durable revision (bumped by a DB trigger on every catalog change) is still
// re-read at least every L1_TTL_MS, so a changed catalog is served stale for at most
// that window. This removes the PostgreSQL + Redis round trips (each can cross a
// Tailscale relay, ~100+ ms) from the hot path.
const L1_TTL_MS = Number(process.env.CATALOG_L1_TTL_MS ?? 2000);
const L1_MAX_KEYS = 200;

function createCatalogCache(redisUri, db) {
  const redis = createRedis(redisUri, {
    connectTimeout: 1000,
    maxRetriesPerRequest: 1,
    retryStrategy: (attempt) => Math.min(attempt * 100, 2000),
    enableOfflineQueue: false,
  });
  redis.on("error", () => {});
  const metrics = { hits: 0, misses: 0, fallbacks: 0, l1Hits: 0 };
  const local = new Map(); // key -> { revision, value, checkedAt }
  const inflight = new Map(); // `${revision}:${key}` -> Promise

  function remember(key, revision, value) {
    if (L1_TTL_MS <= 0) return;
    if (local.size >= L1_MAX_KEYS && !local.has(key)) local.delete(local.keys().next().value);
    local.set(key, { revision, value, checkedAt: Date.now() });
  }

  async function fromRedisOrLoad(cacheKey, key, revision, load) {
    try {
      const cached = await redis.get(cacheKey);
      if (cached) {
        metrics.hits++;
        const value = JSON.parse(cached);
        remember(key, revision, value);
        return value;
      }
    } catch {
      metrics.fallbacks++;
    }
    metrics.misses++;
    const value = await load();
    remember(key, revision, value);
    try {
      await redis.set(cacheKey, JSON.stringify(value), "EX", 30);
    } catch {}
    return value;
  }

  return {
    metrics,
    async get(key, load) {
      const entry = local.get(key);
      if (entry && Date.now() - entry.checkedAt < L1_TTL_MS) {
        metrics.hits++;
        metrics.l1Hits++;
        return entry.value;
      }
      // A durable revision read prevents serving stale catalog after a failed Redis invalidation or restart.
      const revision = (
        await db.query("SELECT version FROM catalog_revision WHERE id=1")
      ).rows[0].version;
      if (entry && entry.revision === revision) {
        entry.checkedAt = Date.now();
        metrics.hits++;
        return entry.value;
      }
      const cacheKey = `catalog:${revision}:${key}`;
      // Concurrent misses for one key share a single Redis/PostgreSQL load.
      if (!inflight.has(cacheKey)) {
        inflight.set(
          cacheKey,
          fromRedisOrLoad(cacheKey, key, revision, load).finally(() => inflight.delete(cacheKey)),
        );
      }
      return inflight.get(cacheKey);
    },
    close: () => redis.disconnect(),
  };
}
module.exports = { createCatalogCache };
