const Redis = require("ioredis");

function createClient(redisUri) {
  const client = new Redis(redisUri, {
    connectTimeout: 5000,
    maxRetriesPerRequest: 3,
  });
  client.on("error", (err) => {
    console.warn("[seat-management] Redis error:", err.message);
  });
  return client;
}

function createRedisClients(redisUri) {
  const commandClient = createClient(redisUri);
  const pubClient = createClient(redisUri);
  const subClient = createClient(redisUri);

  return { commandClient, pubClient, subClient };
}

module.exports = { createRedisClients };
