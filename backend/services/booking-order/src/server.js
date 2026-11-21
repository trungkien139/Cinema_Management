const express = require("express");
const cors = require("cors");
const env = require("./config/env");
const { connectDb } = require("./config/db");
const { initNotificationProducer } = require("./config/kafka");
const { createBookingRouter } = require("./modules/booking/booking.controller");
const { createAuthRouter } = require("./modules/auth.controller");

async function start() {
  await connectDb(env.databaseUrl);
  initNotificationProducer(env.kafkaBrokers);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  app.use("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/auth", createAuthRouter());
  app.use("/api/bookings", createBookingRouter(env));

  app.listen(env.port, () => {
    console.log(`booking-order running on ${env.port}`);
  });
}

start().catch((error) => {
  console.error("booking-order failed to start:", error);
  process.exit(1);
});
