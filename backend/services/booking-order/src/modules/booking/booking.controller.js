const express = require("express");
const crypto = require("crypto");
const { verifyToken } = require("../auth.service");
const {
  completeBookingPayment,
  createBooking,
  getBookingStatus,
  payBooking,
  recordPaymentOutcome,
  listBookings,
  simulateBookingPayment,
} = require("./booking.service");

function safeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer)
  );
}

function getAuthenticatedUserId(req) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) return null;

  try {
    const payload = verifyToken(token);
    return payload.sub || null;
  } catch (_error) {
    return null;
  }
}

function createBookingRouter(env) {
  const router = express.Router();

  router.post("/internal/payment-confirm", async (req, res) => {
    if (
      !env.internalServiceSecret ||
      !safeEqual(req.get("X-Internal-Service-Secret"), env.internalServiceSecret)
    ) {
      return res.status(401).json({ error: "UNAUTHORIZED" });
    }
    try {
      const result = await completeBookingPayment({ ...(req.body || {}), env });
      return res.json(result);
    } catch (error) {
      return res.status(error.statusCode || 500).json({ error: error.message });
    }
  });

  router.post("/internal/payment-outcome", async (req, res) => {
    if (
      !env.internalServiceSecret ||
      !safeEqual(req.get("X-Internal-Service-Secret"), env.internalServiceSecret)
    ) {
      return res.status(401).json({ error: "UNAUTHORIZED" });
    }
    try {
      const result = await recordPaymentOutcome(req.body || {});
      return res.json(result);
    } catch (error) {
      return res.status(error.statusCode || 500).json({ error: error.message });
    }
  });

  router.post("/create", async (req, res) => {
    try {
      const authUserId = getAuthenticatedUserId(req);
      const {
        movieTitle,
        showtimeId,
        showtimeLabel,
        showDate,
        showMonth,
        showYear,
        seatIds,
      } = req.body;

      if (!authUserId) {
        return res.status(401).json({ error: "Unauthorized." });
      }

      const result = await createBooking({
        env,
        userId: authUserId,
        movieTitle,
        showtimeId,
        showtimeLabel,
        showDate,
        showMonth,
        showYear,
        seatIds,
      });

      res.status(201).json(result);
    } catch (error) {
      const status = error.response?.status || error.statusCode || 500;
      res.status(status).json({ error: error.response?.data || error.message });
    }
  });

  router.post("/pay", async (req, res) => {
    try {
      const authUserId = getAuthenticatedUserId(req);
      const { bookingId } = req.body || {};

      if (!authUserId) {
        return res.status(401).json({ error: "Unauthorized." });
      }

      const result = await payBooking({
        env,
        bookingId,
        userId: authUserId,
        clientIp: req.ip,
      });
      return res.json(result);
    } catch (error) {
      const status = error.response?.status || error.statusCode || 500;
      return res.status(status).json({ error: error.response?.data?.error || error.message });
    }
  });

  router.post("/mock-payment", async (req, res) => {
    try {
      const authUserId = getAuthenticatedUserId(req);
      if (!authUserId) return res.status(401).json({ error: "Unauthorized." });
      const result = await simulateBookingPayment({
        env,
        bookingId: req.body?.bookingId,
        userId: authUserId,
        outcome: req.body?.outcome,
      });
      return res.json(result);
    } catch (error) {
      return res
        .status(error.statusCode || 500)
        .json({ error: error.message });
    }
  });

  router.get("/status/:bookingId", async (req, res) => {
    try {
      const authUserId = getAuthenticatedUserId(req);
      if (!authUserId) return res.status(401).json({ error: "Unauthorized." });
      const result = await getBookingStatus({
        bookingId: req.params.bookingId,
        userId: authUserId,
      });
      return res.json(result);
    } catch (error) {
      return res.status(error.statusCode || 500).json({ error: error.message });
    }
  });

  router.get("/", async (req, res) => {
    try {
      const authUserId = getAuthenticatedUserId(req);

      if (!authUserId) {
        return res.status(401).json({ error: "Unauthorized." });
      }

      const items = await listBookings({ userId: authUserId });
      return res.json({ items });
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });

  return router;
}

module.exports = { createBookingRouter };
