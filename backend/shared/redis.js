const Redis = require("ioredis");

function createRedis(redisUri, options = {}) {
  const nodes = process.env.REDIS_SENTINELS;
  const common = { connectTimeout: 3000, maxRetriesPerRequest: 3, ...options };
  if (!nodes) return new Redis(redisUri, common);
  const sentinels = nodes.split(",").map((address) => {
    const [host, port] = address.trim().split(":");
    if (!host || !/^\d+$/.test(port || "")) throw new Error("INVALID_REDIS_SENTINEL");
    return { host, port: Number(port) };
  });
  return new Redis({
    ...common,
    sentinels,
    name: process.env.REDIS_MASTER_NAME || "cinema",
    role: "master",
    sentinelRetryStrategy: (attempt) => Math.min(attempt * 100, 2000),
  });
}

module.exports = { createRedis };
