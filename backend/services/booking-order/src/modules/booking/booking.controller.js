const { safeEqual } = require("../../../../../shared/security");
const express = require("express");
const { requireAuth, requireAdmin } = require("../../middleware/auth");
const {
  cancelBooking,
  getAdminStats,
  completeBookingPayment,
  createBooking,
  getBookingStatus,
  payBooking,
  recordPaymentOutcome,
  listBookings,
  simulateBookingPayment,
} = require("./booking.service");


function createBookingRouter(env) {
  const router = express.Router();

  router.post("/internal/recover", require("../../../../../shared/security").requireInternal(env), async (req,res) => {
    try {res.json(await require("./recovery").recoverBookings(env,req.body?.bookingId));}
    catch(error){res.status(error.statusCode||503).json({error:error.message});}
  });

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

  router.use(requireAuth(env));

  router.use("/admin", requireAdmin(env), require("./operations.controller").createOperationsRouter(env));
  router.use("/admin/review", requireAdmin(env), require("./review.controller").createReviewRouter(env));

  router.post("/create", async (req, res) => {
    try {
      const {
        movieTitle,
        showtimeId,
        showtimeLabel,
        showDate,
        showMonth,
        showYear,
        seatIds,
      } = req.body;

      const result = await createBooking({
        env,
        userId: req.user.sub,
        requestKey: req.get("Idempotency-Key"),
        movieTitle,
        showtimeId,
        showtimeLabel,
        showDate,
        showMonth,
        showYear,
        seatIds,
      });

      if (result[Symbol.for("cinema.seatInstances")]?.length) res.setHeader("X-Seat-Instances",result[Symbol.for("cinema.seatInstances")].join(","));
      res.status(201).json(result);
    } catch (error) {
      if (error.seatInstance) res.setHeader("X-Seat-Instances",error.seatInstance);
      const status = error.response?.status || error.statusCode || 500;
      res.status(status).json({ error: error.response?.data || error.message });
    }
  });

  router.post("/pay", async (req, res) => {
    try {
      const { bookingId } = req.body || {};

      const result = await payBooking({
        env,
        bookingId,
        userId: req.user.sub,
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
      const result = await simulateBookingPayment({
        env,
        bookingId: req.body?.bookingId,
        userId: req.user.sub,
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
      const result = await getBookingStatus({
        bookingId: req.params.bookingId,
        userId: req.user.sub,
      });
      return res.json(result);
    } catch (error) {
      return res.status(error.statusCode || 500).json({ error: error.message });
    }
  });

  router.get("/", async (req, res) => {
    try {

      const items = await listBookings({ userId: req.user.sub });
      return res.json({ items });
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });

  router.delete("/:bookingId", async (req, res) => {
    try {
      const booking = await cancelBooking({ env, bookingId: req.params.bookingId, userId: req.user.sub });
      return res.json(booking);
    } catch (error) {
      const status = error.message === "BOOKING_NOT_FOUND" ? 404 : error.message === "PAYMENT_REFERENCE_MISSING" ? 409 : error.statusCode || error.response?.status || 500;
      return res.status(status).json({ error: error.message });
    }
  });

  router.get("/admin/stats", requireAdmin(env), async (_req, res) => {
    try {
      res.json(await getAdminStats());
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  return router;
}

module.exports = { createBookingRouter };
