const { createRedis } = require("../../../../../shared/redis");
function createCatalogCache(redisUri, db) {
  const redis = createRedis(redisUri, {
    connectTimeout: 1000,
    maxRetriesPerRequest: 1,
    retryStrategy: (attempt) => Math.min(attempt * 100, 2000),
    enableOfflineQueue: false,
  });
  redis.on("error", () => {});
  const metrics = { hits: 0, misses: 0, fallbacks: 0 };
  return {
    metrics,
    async get(key, load) {
      // A durable revision read prevents serving stale catalog after a failed Redis invalidation or restart.
      const revision = (
        await db.query("SELECT version FROM catalog_revision WHERE id=1")
      ).rows[0].version;
      const cacheKey = `catalog:${revision}:${key}`;
      try {
        const cached = await redis.get(cacheKey);
        if (cached) {
          metrics.hits++;
          return JSON.parse(cached);
        }
      } catch {
        metrics.fallbacks++;
      }
      metrics.misses++;
      const value = await load();
      try {
        await redis.set(cacheKey, JSON.stringify(value), "EX", 30);
      } catch {}
      return value;
    },
    close: () => redis.disconnect(),
  };
}
module.exports = { createCatalogCache };
