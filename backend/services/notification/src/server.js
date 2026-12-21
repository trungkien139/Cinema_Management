const { identity } = require("../../../shared/identity");
const express = require("express");
const { createPool } = require("../../../shared/database");
const env = require("./config/env");
const {
  startNotificationConsumer,
} = require("./modules/notification/notification.consumer");
const {
  deliverNotifications,
  createTransport,
} = require("./modules/notification/delivery");
const { installShutdown } = require("../../../shared/lifecycle");
const { startWorker } = require("../../../shared/outbox");
async function start() {
  const db = createPool(env.databaseUrl);
  const startup = require("../../../shared/startup").createStartup("notification");
  const transport = createTransport(env);
  let stopConsumer = () => {}, stopDelivery = () => {};
  const app = express();
  app.use(identity("notification"));
  app.use(express.json());
  require("../../../shared/observability").mount(app, "notification", {
    db: db,
    env,
    startup: startup.state,
    kafkaStatus: () => stopConsumer.isConnected?.() || false,
  });
  if (require("../../../shared/domains").enabled())
    app.use(
      "/api/notifications/internal/domain",
      require("../../../shared/domains").router(env, {
        list: async () => ({
          items: (
            await db.query(
              "SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100",
            )
          ).rows.map(require('../../../shared/booking-email').publicNotification),
        }),
        retry: async ({ notificationId }) => {
          await db.query(
            "UPDATE notifications SET status='PENDING',attempts=0,next_attempt_at=NOW() WHERE event_id=$1 AND status<>'SENT'",
            [notificationId],
          );
          return { ok: true };
        },
      }),
    );
  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use(
    "/api/notifications",
    require("./modules/notification/notification.controller").createNotificationRouter(
      env,
      db,
    ),
  );
  const server = app.listen(env.port);
  installShutdown({
    server,
    stop: [startup.stop, () => stopDelivery(), () => stopConsumer()],
    close: [() => transport?.close(), () => db.end()],
  });
  startup.run(() => require("../../../shared/database").checkDatabase(db), () => {
    stopConsumer = startNotificationConsumer(env, db);
    stopDelivery = startWorker(() => deliverNotifications(db, transport, env.smtpFrom));
  });
}
start().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
