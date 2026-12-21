const { installShutdown } = require("../../../shared/lifecycle");
const { startWorker } = require("../../../shared/outbox");
const { connectDb, pool } = require("./config/db");
const { createRedisClients } = require("./config/redis");
const env = require("./config/env");
const { buildApp } = require("./app");
const { releaseExpiredHolds } = require("./modules/hold/hold.service");

async function start() {
  const startup = require("../../../shared/startup").createStartup("seat-management");
  let stopExpiration = () => {}, stopSalesRecovery = () => {};
  const redis = createRedisClients(env.redisUri);
  const { server, realtimePublisher, io } = buildApp({ env, redis, startup: startup.state });

  server.listen(env.port, () => {
    console.log(`seat-management running on ${env.port}`);
  });

  installShutdown({ server, stop: [startup.stop, () => stopExpiration(), () => stopSalesRecovery(), () => new Promise(resolve => io.close(resolve))], close: [
    () => redis.commandClient.quit(), () => redis.pubClient.quit(),
    () => redis.subClient.quit(), () => pool.end(),
  ] });
  startup.run(async () => { await connectDb(); await redis.commandClient.ping(); }, () => {
    realtimePublisher.init().catch((err) => {
      console.warn("realtimePublisher init warning:", err.message);
  });

  stopExpiration = startWorker(() => releaseExpiredHolds({
    lockTtlMs: env.lockTtlMs, redisClient: redis.commandClient, realtimePublisher,
  }), 1000);
  stopSalesRecovery = require("../../../shared/sales-barrier").independent()
    ? startWorker(() => require("../../../shared/sales-barrier").recoverSeat(pool), 10000)
    : () => {};

  });
}

start().catch((error) => {
  console.error("seat-management failed to start:", error);
  process.exit(1);
});
