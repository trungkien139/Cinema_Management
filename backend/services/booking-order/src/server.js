const express = require("express");
const cors = require("cors");
const env = require("./config/env");
const { ensureBookingSchema } = require("./config/migrations");
const { dispatchOutbox, startWorker } = require("../../../shared/outbox");
const { initNotificationProducer, publishNotification, stopNotificationProducer } = require("./config/kafka");
const { pool } = require("./config/db");
const { createBookingRouter } = require("./modules/booking/booking.controller");
const { createAuthRouter } = require("./modules/auth.controller");

async function start() {
  await pool.query("SELECT 1");
  await ensureBookingSchema(pool);
  initNotificationProducer(env.kafkaBrokers);
  const stopOutbox = startWorker(() => dispatchOutbox(pool, publishNotification));
  const stopRecovery = startWorker(() => require("./modules/booking/recovery").recoverBookings(env));

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  app.use("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/auth", createAuthRouter());
  app.use("/api/bookings", createBookingRouter(env));

  app.listen(env.port, () => {
    console.log(`booking-order running on ${env.port}`);
  });

  const shutdown = async () => {
    stopOutbox(); stopRecovery();
    await stopNotificationProducer();
    await require("../../../shared/transaction").closeLocks(pool);
    await pool.end();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

start().catch((error) => {
  console.error("booking-order failed to start:", error);
  process.exit(1);
});
