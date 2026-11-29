const { identity, instanceId } = require("../../../shared/identity");
const express = require("express");
const cors = require("cors");
const http = require("http");
const { Server } = require("socket.io");
const { createSeatRouter } = require("./modules/seat/seat.controller");
const { RealtimePublisher } = require("./modules/realtime/realtime.publisher");

function buildApp({ env, redis, startup }) {
  const app = express();
  app.use(identity("seat-management"));
  app.use(cors());
  require("../../../shared/observability").mount(app, "seat-management", {
    db: require("./config/db").pool,
    startup,
    redis: redis.commandClient,
    env,
  });
  app.use(express.json());
  if (require("../../../shared/domains").enabled())
    app.use(
      "/api/seats/internal/domain",
      require("./modules/seat/domain.controller").createDomainRouter(
        env,
        require("./config/db").pool,
      ),
    );

  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: "*" },
  });

  io.on("connection", (socket) => {
    socket.emit("instance.identity", { instanceId });
    socket.on("seat-room:leave", (showtimeId) => socket.leave(showtimeId));
    socket.on("seat-room:join", (showtimeId) => {
      socket.join(showtimeId);
    });
  });

  const realtimePublisher = new RealtimePublisher(
    io,
    redis.pubClient,
    redis.subClient,
  );

  const ctx = { env, redis, realtimePublisher };

  app.use("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/seats", createSeatRouter(ctx));

  return { app, server, realtimePublisher, io };
}

module.exports = { buildApp };
