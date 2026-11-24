const { Kafka, logLevel } = require("kafkajs");

const NOTIFICATION_TOPIC = "cinema.notifications";
let kafka = null;
let producer = null;
let connected = false;
let connectingPromise = null;
let brokerList = ["127.0.0.1:9092"];

async function ensureConnected() {
  if (producer && connected) return true;
  if (connectingPromise) return connectingPromise;

  connectingPromise = (async () => {
    try {
      if (!kafka) {
        kafka = new Kafka({
          clientId: "cinema-booking-order",
          brokers: brokerList,
          logLevel: logLevel.NOTHING,
          connectionTimeout: 10000,
          requestTimeout: 15000,
          retry: {
            initialRetryTime: 300,
            retries: 3,
          },
        });
      }

      producer = kafka.producer({ allowAutoTopicCreation: true });
      await producer.connect();
      connected = true;
      console.log(`[booking-order] Kafka producer connected (${NOTIFICATION_TOPIC})`);
      return true;
    } catch (_err) {
      connected = false;
      return false;
    } finally {
      connectingPromise = null;
    }
  })();

  return connectingPromise;
}

function initNotificationProducer(brokers) {
  if (Array.isArray(brokers) && brokers.length) {
    brokerList = brokers;
  }
  ensureConnected().catch(() => {});
}

async function publishNotification(payload) {
  const ready = await ensureConnected();
  if (!ready) return false;
  try {
    await producer.send({
      topic: NOTIFICATION_TOPIC,
      acks: -1,
      messages: [
        {
          key: String(payload.bookingId || payload.to || "event"),
          headers:{"x-correlation-id":payload.correlationId||""},
          value: JSON.stringify({ ...payload, timestamp: new Date().toISOString() }),
        },
      ],
    });
    return true;
  } catch (_err) {
    connected = false;
    return false;
  }
}

module.exports = {
  NOTIFICATION_TOPIC,
  initNotificationProducer,
  publishNotification,
};

module.exports.stopNotificationProducer = async () => {
  if (producer) await producer.disconnect();
  connected = false;
};

module.exports.isConnected=()=>connected;
