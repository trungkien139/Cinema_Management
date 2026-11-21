const express = require("express");
const cors = require("cors");
const env = require("./config/env");
const { pool } = require("./config/db");
const { createBookingRouter } = require("./modules/booking/booking.controller");
const { createAuthRouter } = require("./modules/auth.controller");

async function start() {
  await pool.query("SELECT 1");

  const app = express();
  app.use(cors());
  app.use(express.json());

  app.use("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/auth", createAuthRouter());
  app.use("/api/bookings", createBookingRouter(env));

  app.listen(env.port, () => {
    console.log(`booking-order running on ${env.port}`);
  });

  const shutdown = async () => {
    await pool.end();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

start().catch((error) => {
  console.error("booking-order failed to start:", error);
  process.exit(1);
});
