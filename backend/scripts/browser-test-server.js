// Dedicated integration fixture; never point CINEMA_TEST_DATABASE_URL at application data.
const fs = require("node:fs");
const path = require("node:path");
if (!process.env.CINEMA_TEST_DATABASE_URL || !process.env.CINEMA_TEST_REDIS_URL)
  throw new Error("Dedicated test DB and Redis required");
process.env.DATABASE_URL = process.env.CINEMA_TEST_DATABASE_URL;
process.env.REDIS_URI = process.env.CINEMA_TEST_REDIS_URL;
process.env.JWT_SECRET = "browser-test-jwt";
process.env.ADMIN_REG_SECRET = "browser-test-admin";
process.env.SMTP_USER = "";
process.env.SMTP_PASS = "";
const env = {
  ...require("../services/booking-order/src/config/env"),
  internalServiceSecret: "browser-test-internal",
  seatHoldMinutes: 5,
  lockTtlMs: 10000,
  paymentProvider: "mock",
  allowMockPayments: true,
  frontendUrl: "http://127.0.0.1:15173",
  seatServiceBaseUrl: "http://127.0.0.1:18080",
  paymentServiceBaseUrl: "http://127.0.0.1:18080",
  bookingServiceBaseUrl: "http://127.0.0.1:18080",
};
async function start() {
  const { pool } = require("../services/booking-order/src/config/db");
  await pool.query(
    fs.readFileSync(
      path.resolve(__dirname, "../../database/schema.sql"),
      "utf8",
    ),
  );
  await require("../services/booking-order/src/config/migrations").ensureBookingSchema(
    pool,
  );
  await require("../services/payment/src/modules/payment/payment.migrations").ensurePaymentSchema(
    pool,
  );
  await require("../services/catalog/src/config/db").connectDb(
    process.env.DATABASE_URL,
  );
  await require("../services/catalog/src/modules/catalog/catalog.seed").seedCatalog();
  await require("../services/catalog/src/modules/catalog/catalog.recovery").recoverWebCatalog(pool, {withDemoShowtimes:true,allowDemo:true});
  await require("../services/catalog/src/modules/catalog/showtime.seed").seedShowtimes();
  const redis =
    require("../services/seat-management/src/config/redis").createRedisClients(
      process.env.REDIS_URI,
    );
  const { app, server, realtimePublisher } =
    require("../services/seat-management/src/app").buildApp({ env, redis });
  await realtimePublisher.init();
  app.use(
    "/api/auth",
    require("../services/booking-order/src/modules/auth.controller").createAuthRouter(),
  );
  app.use(
    "/api/bookings",
    require("../services/booking-order/src/modules/booking/booking.controller").createBookingRouter(
      env,
    ),
  );
  app.use(
    "/api/payments",
    require("../services/payment/src/modules/payment/payment.controller").createPaymentRouter(
      env,
    ),
  );
  env.catalogCache =
    require("../services/catalog/src/modules/catalog/cache").createCatalogCache(
      process.env.REDIS_URI,
      require("../services/catalog/src/config/db"),
    );
  app.use(
    "/api/catalog",
    require("../services/catalog/src/modules/catalog/catalog.controller").createCatalogRouter(
      env,
    ),
  );
  server.listen(18080, "127.0.0.1", () =>
    console.log("Browser test server ready"),
  );
}
start().catch((err) => {
  console.error(err);
  process.exit(1);
});
