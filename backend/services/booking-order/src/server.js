const { identity } = require("../../../shared/identity");
const express = require("express");
const cors = require("cors");
const env = require("./config/env");
const { installShutdown } = require("../../../shared/lifecycle");
const { dispatchOutbox, startWorker } = require("../../../shared/outbox");
const {
  initNotificationProducer,
  publishNotification,
  stopNotificationProducer,
} = require("./config/kafka");
const { pool } = require("./config/db");
const { createBookingRouter } = require("./modules/booking/booking.controller");
const { createAuthRouter } = require("./modules/auth.controller");

async function start() {
  const startup = require("../../../shared/startup").createStartup("booking-order");
  let stopOutbox = () => {}, stopRecovery = () => {}, stopProjection = () => {};

  const app = express();
  app.use(identity("booking-order"));
  app.use(cors());
  require("../../../shared/observability").mount(app, "booking-order", {
    db: pool,
    env,
    startup: startup.state,
    kafkaStatus: require("./config/kafka").isConnected,
  });
    app.use(express.json({ limit: "1mb" }));
  if (require("../../../shared/domains").enabled())
    app.use(
      "/api/bookings/internal/domain",
      require("./modules/booking/domain.controller").createDomainRouter(
        env,
        pool,
      ),
    );

  app.use("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/auth", createAuthRouter());
  app.use("/api/bookings", createBookingRouter(env));

  const server = app.listen(env.port, () => {
    console.log(`booking-order running on ${env.port}`);
  });

  installShutdown({
    server,
    stop: [startup.stop, () => stopOutbox(), () => stopRecovery(), () => stopProjection()],
    close: [
      stopNotificationProducer,
      () => require("../../../shared/transaction").closeLocks(pool),
      () => pool.end(),
    ],
  });
  startup.run(() => require("../../../shared/database").checkDatabase(pool), () => {
    initNotificationProducer(env.kafkaBrokers);
    stopOutbox = startWorker(() =>
      dispatchOutbox(pool, publishNotification),
    );
    stopRecovery =
      process.env.RECOVERY_AUTOSTART === "false"
        ? async () => {}
        : startWorker(() =>
            require("./modules/booking/recovery").recoverBookings(env),
          );
    stopProjection = require("../../../shared/domains").enabled()
      ? startWorker(() =>
          require("./modules/booking/reporting.projection").syncProjection(
            pool,
            env,
          ),
        )
      : async () => {};

  });
}

start().catch((error) => {
  console.error("booking-order failed to start:", error);
  process.exit(1);
});
