const express = require("express");
const cors = require("cors");
const env = require("./config/env");
const { connectDb } = require("./config/db");
const { createAuthRouter } = require("./modules/auth/auth.controller");
const { ensureAdmin } = require("./modules/auth/auth.service");

async function start() {
  await connectDb(env.databaseUrl);
  await ensureAdmin(env);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));
  app.use("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/auth", createAuthRouter(env));

  app.listen(env.port, () => {
    console.log(`auth service running on ${env.port}`);
  });
}

start().catch((error) => {
  console.error("auth service failed to start:", error);
  process.exit(1);
});
