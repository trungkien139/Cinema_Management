const { connectDb, pool } = require("./config/db");
const { createRedisClients } = require("./config/redis");
const env = require("./config/env");
const { buildApp } = require("./app");
const { releaseExpiredHolds } = require("./modules/hold/hold.service");

async function start() {
  await connectDb();
  const redis = createRedisClients(env.redisUri);
  const { server, realtimePublisher } = buildApp({ env, redis });

  realtimePublisher.init().catch((err) => {
    console.warn("realtimePublisher init warning:", err.message);
  });

  let expirationRunning = false;
  const releaseExpired = async () => {
    if (expirationRunning) return;
    expirationRunning = true;
    try {
      await releaseExpiredHolds({
        lockTtlMs: env.lockTtlMs,
        redisClient: redis.commandClient,
        realtimePublisher,
      });
    } catch (error) {
      console.error("releaseExpiredHolds error:", error.message);
    } finally {
      expirationRunning = false;
    }
  };
  await releaseExpired();
  const expirationTimer = setInterval(releaseExpired, 1_000);
  expirationTimer.unref();

  server.listen(env.port, () => {
    console.log(`seat-management running on ${env.port}`);
  });

  const shutdown = async () => {
    clearInterval(expirationTimer);
    server.close();
    await redis.commandClient.quit();
    await redis.pubClient.quit();
    await redis.subClient.quit();
    await pool.end();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

start().catch((error) => {
  console.error("seat-management failed to start:", error);
  process.exit(1);
});
