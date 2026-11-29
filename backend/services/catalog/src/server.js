const { identity } = require("../../../shared/identity");
const express = require("express");
const cors = require("cors");
const env = require("./config/env");
const { connectDb, initPool, getPool } = require("./config/db");
const { installShutdown } = require("../../../shared/lifecycle");
const { withLock } = require("../../../shared/transaction");
const { createCatalogRouter } = require("./modules/catalog/catalog.controller");
const { seedCatalog } = require("./modules/catalog/catalog.seed");
const { seedShowtimes } = require("./modules/catalog/showtime.seed");

async function start() {
  initPool(env.databaseUrl);
  const startup = require("../../../shared/startup").createStartup("catalog");
  let stopSalesRecovery = () => {};
  env.catalogCache = require("./modules/catalog/cache").createCatalogCache(
    env.redisUri,
    require("./config/db"),
  );
  const app = express();
  app.use(identity("catalog"));
  app.use(cors());
  require("../../../shared/observability").mount(app, "catalog", {
    db: getPool(),
    env,
    startup: startup.state,
  });
    app.use(express.json());
  if (require("../../../shared/domains").enabled())
    app.use(
      "/api/catalog/internal/domain",
      require("./modules/catalog/domain.controller").createDomainRouter(
        env,
        getPool(),
      ),
    );
  app.use("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/catalog", createCatalogRouter(env));

  const server = app.listen(env.port, () => {
    console.log(`catalog service running on ${env.port}`);
  });
  installShutdown({
    server,
    stop: [startup.stop, () => stopSalesRecovery()],
    close: [() => env.catalogCache.close(), () => getPool().end()],
  });
  startup.run(async () => {
    await connectDb(env.databaseUrl);
    // Catalog replicas on A/B/C may boot together on an empty database.
    // Both would see "no showtimes" and generate the schedule twice, so seed under one
    // cluster-wide advisory lock. If another instance holds it, that instance is seeding.
    try {
      await withLock(getPool(), "catalog:seed", async () => {
        await seedCatalog();
        await seedShowtimes();
      });
    } catch (error) {
      if (error.message !== "OPERATION_IN_PROGRESS") throw error;
      console.log("catalog seed skipped: another instance is seeding");
    }

  }, () => {
    stopSalesRecovery = require("../../../shared/sales-barrier").independent()
      ? require("../../../shared/outbox").startWorker(() => require("../../../shared/sales-barrier").recoverCatalog(getPool()), 10000)
      : () => {};
  });
}

start().catch((error) => {
  console.error("catalog service failed to start:", error);
  process.exit(1);
});
