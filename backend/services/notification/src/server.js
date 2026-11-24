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
  await db.query("SELECT 1");
  const stopConsumer = startNotificationConsumer(env, db);
  const transport = createTransport(env);
  const stopDelivery = startWorker(() =>
    deliverNotifications(db, transport, env.smtpFrom),
  );
  const app = express();
  app.use(identity("notification"));
  app.use(express.json());
  if (require("../../../shared/domains").enabled())
    app.use(
      "/api/notifications/internal/domain",
      require("../../../shared/domains").router(env, {
        list: async () => ({
          items: (
            await db.query(
              "SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100",
            )
          ).rows,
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
  require("../../../shared/observability").mount(app, "notification", {
    db: db,
    env,
    kafkaStatus: stopConsumer.isConnected,
  });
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
    stop: [stopDelivery, stopConsumer],
    close: [() => transport?.close(), () => db.end()],
  });
}
start().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
