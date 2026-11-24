const { Kafka, logLevel } = require("kafkajs");
const { recordNotification } = require("./delivery");
const { startWorker } = require("../../../../../shared/outbox");
const NOTIFICATION_TOPIC = "cinema.notifications";
function startNotificationConsumer(env, db) {
  const kafka = new Kafka({
    clientId: "cinema-notification",
    brokers: env.kafkaBrokers,
    logLevel: logLevel.NOTHING,
    retry: { retries: 3 },
    connectionTimeout: 5000,
  });
  let consumer,
    connected = false;
  const stopRetry = startWorker(async () => {
    if (connected) return;
    if (consumer) await consumer.disconnect().catch(() => {});
    consumer = kafka.consumer({ groupId: "cinema-notification-group" });
    await consumer.connect();
    await consumer.subscribe({
      topic: NOTIFICATION_TOPIC,
      fromBeginning: true,
    });
    await consumer.run({
      eachMessage: async ({ topic, partition, message }) => {
        let payload;
        try {
          payload = JSON.parse(message.value.toString());
        } catch {
          payload = null;
        }
        if (
          !payload?.eventId ||
          typeof payload.to !== "string" ||
          !payload.to.includes("@") ||
          !payload.bookingId ||
          !payload.title ||
          !payload.content
        ) {
          await db.query(
            `INSERT INTO notification_errors(source_key,payload,error) VALUES($1,$2,'INVALID_NOTIFICATION_EVENT') ON CONFLICT DO NOTHING`,
            [
              `${topic}:${partition}:${message.offset}`,
              message.value?.toString() || "",
            ],
          );
          return;
        }
        await recordNotification(db, payload);
      },
    });
    connected = true;
    consumer.on(consumer.events.CRASH, () => {
      connected = false;
    });
  }, 5000);
  const stop = async () => {
    await stopRetry();
    await consumer?.disconnect();
    connected=false;
  };
  stop.isConnected=()=>connected;
  return stop;
}
module.exports = { NOTIFICATION_TOPIC, startNotificationConsumer };
