const { identity } = require("../../../shared/identity");
const express = require("express");
const cors = require("cors");
const env = require("./config/env");
const { connectDb, getPool } = require("./config/db");
const { installShutdown } = require("../../../shared/lifecycle");
const { createCatalogRouter } = require("./modules/catalog/catalog.controller");
const { seedCatalog } = require("./modules/catalog/catalog.seed");
const { seedShowtimes } = require("./modules/catalog/showtime.seed");

async function start() {
  await connectDb(env.databaseUrl);
  await seedCatalog();
  await seedShowtimes();

  env.catalogCache = require("./modules/catalog/cache").createCatalogCache(
    env.redisUri,
    require("./config/db"),
  );
  const app = express();
  app.use(identity("catalog"));
  require("../../../shared/observability").mount(app, "catalog", {
    db: getPool(),
    env,
  });
  app.use(cors());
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
  const stopSalesRecovery = require("../../../shared/sales-barrier").independent()
    ? require("../../../shared/outbox").startWorker(() => require("../../../shared/sales-barrier").recoverCatalog(getPool()), 10000)
    : () => {};
  installShutdown({
    server,
    stop: [stopSalesRecovery],
    close: [() => env.catalogCache.close(), () => getPool().end()],
  });
}

start().catch((error) => {
  console.error("catalog service failed to start:", error);
  process.exit(1);
});
