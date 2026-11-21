const express = require("express");
const {
  holdSeat,
  confirmHeldSeats,
  releaseExpiredHolds,
} = require("../hold/hold.service");
const { listSeats } = require("./seat.repository");

function createSeatRouter(ctx) {
  const router = express.Router();

  router.get("/:showtimeId", async (req, res) => {
    try {
      const seats = await listSeats(req.params.showtimeId);
      res.json({ items: seats });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  router.post("/hold", async (req, res) => {
    try {
      const { showtimeId, seatId, userId } = req.body;
      const requestKey = req.headers["idempotency-key"];
      const result = await holdSeat({
        showtimeId,
        seatId,
        userId,
        requestKey,
        holdMinutes: ctx.env.seatHoldMinutes,
        lockTtlMs: ctx.env.lockTtlMs,
        redisClient: ctx.redis.commandClient,
        realtimePublisher: ctx.realtimePublisher,
      });
      res.status(201).json(result);
    } catch (error) {
      res.status(409).json({ error: error.message });
    }
  });

  router.post("/confirm", async (req, res) => {
    try {
      const { holdId, userId } = req.body;
      const result = await confirmHeldSeats({
        holdIds: Array.isArray(req.body.holdIds) ? req.body.holdIds : [holdId],
        userId,
        lockTtlMs: ctx.env.lockTtlMs,
        redisClient: ctx.redis.commandClient,
        realtimePublisher: ctx.realtimePublisher,
      });
      res.json(result);
    } catch (error) {
      res.status(409).json({ error: error.message });
    }
  });

  router.post("/release-expired", async (_req, res) => {
    try {
      const released = await releaseExpiredHolds({
        lockTtlMs: ctx.env.lockTtlMs,
        redisClient: ctx.redis.commandClient,
        realtimePublisher: ctx.realtimePublisher,
      });
      res.json({ status: "ok", released });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  return router;
}

module.exports = { createSeatRouter };
