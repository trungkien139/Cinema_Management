const express = require("express");
const cors = require("cors");
const env = require("./config/env");
const { connectDb } = require("./config/db");
const { createCatalogRouter } = require("./modules/catalog/catalog.controller");
const { seedCatalog } = require("./modules/catalog/catalog.seed");
const { seedShowtimes } = require("./modules/catalog/showtime.seed");

async function start() {
  await connectDb(env.databaseUrl);
  await seedCatalog();
  await seedShowtimes();

  env.catalogCache = require('./modules/catalog/cache').createCatalogCache(env.redisUri, require('./config/db'));
  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/catalog", createCatalogRouter(env));

  app.listen(env.port, () => {
    console.log(`catalog service running on ${env.port}`);
  });
}

start().catch((error) => {
  console.error("catalog service failed to start:", error);
  process.exit(1);
});
