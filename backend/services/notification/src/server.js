const express = require('express');
const { Pool } = require('pg');
const env = require('./config/env');
const { startNotificationConsumer } = require('./modules/notification/notification.consumer');
const { deliverNotifications, createTransport } = require('./modules/notification/delivery');
const { startWorker } = require('../../../shared/outbox');
async function start() {
  const db = new Pool({ connectionString: env.databaseUrl }); await db.query('SELECT 1');
  const stopConsumer = startNotificationConsumer(env, db);
  const transport = createTransport(env);
  const stopDelivery = startWorker(() => deliverNotifications(db, transport, env.smtpFrom));
  const app = express();
  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.use('/api/notifications', require('./modules/notification/notification.controller').createNotificationRouter(env, db));
  const server = app.listen(env.port);
  const stop = async () => { stopDelivery(); await stopConsumer(); transport?.close(); server.close(); await db.end(); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
}
start().catch(err => { console.error(err.message); process.exit(1); });
