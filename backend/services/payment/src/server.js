const { identity } = require("../../../shared/identity");
const express = require("express");
const cors = require("cors");
const env = require("./config/env");
const { pool } = require("./config/db");
const { createPaymentRouter } = require("./modules/payment/payment.controller");
const { installShutdown } = require("../../../shared/lifecycle");

const startup = require("../../../shared/startup").createStartup("payment");
const app = express();
app.use(identity("payment"));
app.use(cors());
require("../../../shared/observability").mount(app, "payment", {
  db: pool,
  env,
  startup: startup.state,
});
app.use(express.json());
if (require("../../../shared/domains").enabled())
  app.use(
    "/api/payments/internal/domain",
    require("./modules/payment/domain.controller").createDomainRouter(
      env,
      require("./config/db").pool,
    ),
  );

app.use("/health", (_req, res) => res.json({ status: "ok" }));
app.use("/api/payments", createPaymentRouter(env));

async function start() {
  const server = app.listen(env.port, () => {
    console.log(`payment service running on ${env.port}`);
  });
  installShutdown({ server, stop: [startup.stop], close: [() => pool.end()] });
  startup.run(() => require("../../../shared/database").checkDatabase(pool));
}

start().catch((error) => {
  console.error("payment service failed to start:", error);
  process.exit(1);
});
