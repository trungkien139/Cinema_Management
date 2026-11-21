const { Kafka, logLevel } = require("kafkajs");

const NOTIFICATION_TOPIC = "cinema.notifications";
const processedNotifications = [];

function recordNotification(item) {
  processedNotifications.unshift({
    ...item,
    processedAt: new Date().toISOString(),
  });
  if (processedNotifications.length > 200) {
    processedNotifications.length = 200;
  }
}

function getProcessedNotifications() {
  return processedNotifications;
}

function startNotificationConsumer(brokers) {
  const brokerList = Array.isArray(brokers) && brokers.length ? brokers : ["127.0.0.1:9092"];

  async function connectWithRetry() {
    try {
      const kafka = new Kafka({
        clientId: "cinema-notification",
        brokers: brokerList,
        logLevel: logLevel.NOTHING,
        connectionTimeout: 10000,
        requestTimeout: 15000,
        retry: {
          initialRetryTime: 300,
          retries: 3,
        },
      });

      const consumer = kafka.consumer({
        groupId: "cinema-notification-group",
        sessionTimeout: 10000,
        heartbeatInterval: 2000,
        allowAutoTopicCreation: true,
      });
      await consumer.connect();
      await consumer.subscribe({ topic: NOTIFICATION_TOPIC, fromBeginning: true });

      const disconnectCleanly = () => {
        consumer.disconnect().finally(() => process.exit(0));
      };
      process.once("SIGTERM", disconnectCleanly);
      process.once("SIGINT", disconnectCleanly);

      console.log(`[notification] Listening on Kafka topic '${NOTIFICATION_TOPIC}'`);

      await consumer.run({
        eachMessage: async ({ message }) => {
          if (!message || !message.value) return;
          try {
            const payload = JSON.parse(message.value.toString());
            console.log(
              `[notification] Processed Kafka event '${payload.event || "MESSAGE"}' for user=${payload.to} booking=${payload.bookingId || "N/A"}`
            );
            recordNotification({
              status: "SENT",
              source: "KAFKA",
              ...payload,
            });
          } catch (err) {
            console.error("[notification] Failed to parse Kafka message:", err.message);
          }
        },
      });
    } catch (_err) {
      setTimeout(connectWithRetry, 5000);
    }
  }

  connectWithRetry();
}

module.exports = {
  NOTIFICATION_TOPIC,
  recordNotification,
  getProcessedNotifications,
  startNotificationConsumer,
};
