const { installShutdown } = require("../../../shared/lifecycle");
const { startWorker } = require("../../../shared/outbox");
const { connectDb, pool } = require("./config/db");
const { createRedisClients } = require("./config/redis");
const env = require("./config/env");
const { buildApp } = require("./app");
const { releaseExpiredHolds } = require("./modules/hold/hold.service");

async function start() {
  await connectDb();
  const redis = createRedisClients(env.redisUri);
  const { server, realtimePublisher, io } = buildApp({ env, redis });

  realtimePublisher.init().catch((err) => {
    console.warn("realtimePublisher init warning:", err.message);
  });

  const stopExpiration = startWorker(() => releaseExpiredHolds({
    lockTtlMs: env.lockTtlMs, redisClient: redis.commandClient, realtimePublisher,
  }), 1000);
  const stopSalesRecovery = require("../../../shared/sales-barrier").independent()
    ? startWorker(() => require("../../../shared/sales-barrier").recoverSeat(pool), 10000)
    : () => {};

  server.listen(env.port, () => {
    console.log(`seat-management running on ${env.port}`);
  });

  installShutdown({ server, stop: [stopExpiration, stopSalesRecovery, () => new Promise(resolve => io.close(resolve))], close: [
    () => redis.commandClient.quit(), () => redis.pubClient.quit(),
    () => redis.subClient.quit(), () => pool.end(),
  ] });
}

start().catch((error) => {
  console.error("seat-management failed to start:", error);
  process.exit(1);
});
