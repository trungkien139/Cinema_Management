const domains = require("../../../../../shared/domains");
const express = require("express");
const { pool } = require("../../config/db");
const { transaction, withLock } = require("../../../../../shared/transaction");
function createReviewRouter(env) {
  const router = express.Router();
  router.get("/", async (_req, res) => {
    try {
      const [payments, jobs, events, notifications, history] = await Promise.all([
        domains.enabled()
          ? domains
              .call("payment", "review", {}, env)
              .then((r) => ({ rows: r.items }))
          : pool.query(
              "SELECT payment_ref,booking_id,user_id,provider,amount,status,updated_at FROM payments WHERE status IN ('PROCESSING','REFUND_PENDING','REVIEW') ORDER BY updated_at LIMIT 100",
            ),
        pool.query(
          "SELECT * FROM recovery_jobs WHERE status <> 'DONE' ORDER BY updated_at DESC LIMIT 100",
        ),
        pool.query(
          "SELECT event_id,booking_id,status,attempts,last_error FROM outbox WHERE status <> 'SENT' ORDER BY created_at LIMIT 100",
        ),
        domains.enabled()
          ? domains
              .call("notification", "list", {}, env)
              .then((r) => ({ rows: r.items }))
          : pool.query(
              "SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100",
            ),
        domains.enabled()?domains.call('payment','history',{},env).then(r=>({rows:r.items})):pool.query("SELECT payment_ref,booking_id,provider,amount,status,updated_at FROM payments ORDER BY updated_at DESC LIMIT 20"),
      ]);
      res.json({
        payments: payments.rows,
        history: history.rows,
        jobs: jobs.rows,
        outbox: events.rows,
        notifications: notifications.rows,
      });
    } catch {
      res.status(503).json({ error: "REVIEW_UNAVAILABLE" });
    }
  });
  router.post("/retry", async (req, res) => {
    try {
      const { bookingId, eventId, notificationId } = req.body || {};
      if (eventId)
        await pool.query(
          "UPDATE outbox SET status='PENDING',attempts=0,next_attempt_at=NOW() WHERE event_id=$1 AND status <> 'SENT'",
          [eventId],
        );
      if (notificationId && domains.enabled())
        await domains.call("notification", "retry", { notificationId }, env);
      if (notificationId && !domains.enabled())
        await pool.query(
          "UPDATE notifications SET status='PENDING',attempts=0,next_attempt_at=NOW() WHERE event_id=$1 AND status <> 'SENT'",
          [notificationId],
        );
      if (bookingId) {
        await pool.query("DELETE FROM recovery_jobs WHERE booking_id=$1", [
          bookingId,
        ]);
        await require("./recovery").recoverBookings(env, bookingId);
      }
      res.json({ ok: true });
    } catch (error) {
      res.status(503).json({ error: error.message });
    }
  });
  router.post("/verified-refund", async (req, res) => {
    const { paymentRef, evidence } = req.body || {};
    if (
      typeof evidence !== "string" ||
      evidence.trim().length < 10 ||
      evidence.length > 2000
    )
      return res.status(400).json({ error: "REFUND_EVIDENCE_REQUIRED" });
    try {
      if (domains.enabled()) {
        const result = await domains.call(
          "payment",
          "verified-refund",
          { paymentRef, evidence, adminId: req.user.sub },
          env,
        );
        await withLock(pool, `booking:${result.bookingId}`, () =>
          transaction(pool, async (db) => {
            await db.query(
              "UPDATE bookings SET booking_status='CANCELLING',payment_status='REFUNDED',updated_at=NOW() WHERE booking_id::text=$1",
              [result.bookingId],
            );
            await db.query("DELETE FROM recovery_jobs WHERE booking_id=$1", [
              result.bookingId,
            ]);
          }),
        );
        await require("./recovery").recoverBookings(env, result.bookingId);
        return res.json({ ok: true });
      }
      const initial = (
        await pool.query(
          "SELECT booking_id FROM payments WHERE payment_ref=$1",
          [paymentRef],
        )
      ).rows[0];
      if (!initial) return res.status(404).json({ error: "PAYMENT_NOT_FOUND" });
      await withLock(pool, `booking:${initial.booking_id}`, () =>
        transaction(pool, async (client) => {
          const updated = await client.query(
            `UPDATE payments SET status='REFUNDED',refunded_at=NOW(),updated_at=NOW()
          WHERE payment_ref=$1 AND status IN ('REFUND_PENDING','REVIEW') RETURNING *`,
            [paymentRef],
          );
          if (!updated.rowCount) throw new Error("PAYMENT_NOT_IN_REVIEW");
          await client.query(
            `INSERT INTO payment_attempts(payment_ref,outcome,details) VALUES($1,'MANUAL_REFUND_VERIFIED',$2)`,
            [paymentRef, { evidence, adminId: req.user.sub }],
          );
          await client.query(
            "UPDATE bookings SET booking_status='CANCELLING',payment_status='REFUNDED',updated_at=NOW() WHERE booking_id::text=$1",
            [initial.booking_id],
          );
          await client.query("DELETE FROM recovery_jobs WHERE booking_id=$1", [
            initial.booking_id,
          ]);
        }),
      );
      await require("./recovery").recoverBookings(env, initial.booking_id);
      res.json({ ok: true });
    } catch (error) {
      res.status(409).json({ error: error.message });
    }
  });
  return router;
}
module.exports = { createReviewRouter };
