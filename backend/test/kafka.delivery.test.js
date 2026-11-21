const test = require("node:test");
const assert = require("node:assert/strict");
test(
  "Kafka delivers an acknowledged notification to the consumer group",
  { skip: !process.env.CINEMA_TEST_KAFKA_BROKERS, timeout: 30000 },
  async () => {
    const { Kafka, logLevel } = require("kafkajs");
    const id = require("node:crypto").randomUUID();
    const kafka = new Kafka({
      clientId: "delivery-test",
      brokers: process.env.CINEMA_TEST_KAFKA_BROKERS.split(","),
      logLevel: logLevel.NOTHING,
      retry: { retries: 2 },
    });
    const admin = kafka.admin(),
      producer = kafka.producer(),
      consumer = kafka.consumer({ groupId: `test-${id}` });
    const topic = `cinema.test.${id}`;
    let timeout;
    try {
      await admin.connect();
      await admin.createTopics({
        topics: [{ topic, numPartitions: 1, replicationFactor: 1 }],
        waitForLeaders: true,
      });
      await consumer.connect();
      await consumer.subscribe({ topic, fromBeginning: true });
      const received = new Promise((resolve, reject) => {
        timeout = setTimeout(
          () => reject(new Error("Notification not received")),
          15000,
        );
        consumer
          .run({
            eachMessage: async ({ message }) =>
              resolve(JSON.parse(message.value.toString())),
          })
          .catch(reject);
      });
      await producer.connect();
      await producer.send({
        topic,
        messages: [
          {
            key: id,
            value: JSON.stringify({ event: "BOOKING_PAID", bookingId: id }),
          },
        ],
      });
      assert.deepEqual(await received, {
        event: "BOOKING_PAID",
        bookingId: id,
      });
    } finally {
      clearTimeout(timeout);
      await consumer.disconnect();
      await producer.disconnect();
      await admin.deleteTopics({ topics: [topic] }).catch(() => {});
      await admin.disconnect();
    }
  },
);
