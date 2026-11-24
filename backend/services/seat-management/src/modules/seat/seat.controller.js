const express = require("express");
const { requireInternal } = require("../../../../../shared/security");
const {
  releaseHeldSeat,
  releaseBookedSeat,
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

  router.use(requireInternal(ctx.env));

  router.post("/hold", async (req, res) => {
    try {
      const { showtimeId, seatId, userId } = req.body;
      const requestKey = req.headers["idempotency-key"];
      const result = await holdSeat({
        showtimeId,
        seatId,
        userId,
        requestKey,
        priceVersion: req.body.priceVersion,
        quoteExpiresAt: req.body.quoteExpiresAt,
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

  router.post("/release", async (req, res) => {
    try {
      const { holdId, userId } = req.body;
      if (!holdId || !userId) {
        return res.status(400).json({ error: "HOLD_ID_AND_USER_ID_REQUIRED" });
      }

      const result = await releaseHeldSeat({
        holdId,
        userId,
        lockTtlMs: ctx.env.lockTtlMs,
        redisClient: ctx.redis.commandClient,
        realtimePublisher: ctx.realtimePublisher,
      });
      return res.json(result);
    } catch (error) {
      return res.status(409).json({ error: error.message });
    }
  });

  router.post("/release-booked", async (req, res) => {
    try {
      const { holdId, userId } = req.body;
      if (!holdId || !userId)
        return res.status(400).json({ error: "HOLD_ID_AND_USER_ID_REQUIRED" });
      const result = await releaseBookedSeat({
        holdId,
        userId,
        lockTtlMs: ctx.env.lockTtlMs,
        redisClient: ctx.redis.commandClient,
        realtimePublisher: ctx.realtimePublisher,
      });
      return res.json(result);
    } catch (error) {
      return res.status(409).json({ error: error.message });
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
