const axios = require("axios");
const { pool } = require("../../config/db");
const { withLock } = require("../../../../../shared/transaction");
const { internalConfig } = require("../../../../../shared/security");
async function recoverBookings(env, onlyBookingId = null) {
  const { rows } = await pool.query(
    `SELECT b.booking_id, b.user_id FROM bookings b
    LEFT JOIN payments p ON p.booking_id = b.booking_id::text
    LEFT JOIN recovery_jobs j ON j.booking_id = b.booking_id::text
    WHERE ($1::text IS NULL OR b.booking_id::text = $1)
    AND (b.booking_status = 'CANCELLING' OR
      (b.booking_status IN ('PENDING_PAYMENT','PAYING') AND b.hold_expires_at <= NOW()) OR
      (b.booking_status = 'PAYING' AND p.status IN ('PAID','FAILED','REFUNDED')) OR
      (b.booking_status IN ('PAYING','BOOKED') AND p.status = 'PROCESSING' AND p.processing_started_at < NOW() - INTERVAL '30 seconds'))
    AND ($1::text IS NOT NULL OR j.status IS NULL OR j.status = 'DONE' OR (j.status = 'PENDING' AND j.next_attempt_at <= NOW()))
    ORDER BY b.updated_at LIMIT 20`,
    [onlyBookingId],
  );
  for (const row of rows) {
    try {
      const b = (
        await pool.query("SELECT * FROM bookings WHERE booking_id = $1", [
          row.booking_id,
        ])
      ).rows[0];
      const p = (
        await pool.query("SELECT * FROM payments WHERE booking_id = $1", [
          row.booking_id,
        ])
      ).rows[0];
      if (b.booking_status === "CANCELLING")
        await require("./booking.service").cancelBooking({
          env,
          bookingId: b.booking_id,
          userId: b.user_id,
        });
      else if (
        p &&
        ["PROCESSING", "PAID", "FAILED", "REFUNDED"].includes(p.status)
      ) {
        await axios.post(
          `${env.paymentServiceBaseUrl}/api/payments/reconcile`,
          { paymentRef: p.payment_ref },
          { ...internalConfig(env), timeout: 20000 },
        );
      } else if (p && ["REVIEW", "REFUND_PENDING"].includes(p.status))
        throw new Error("PROVIDER_REVIEW_REQUIRED");
      else
        await withLock(pool, `booking:${b.booking_id}`, async () => {
          // A payment request can be racing this worker. Recheck the DB while holding the booking lock.
          const result = await pool.query(
            `UPDATE bookings SET booking_status = 'FAILED', updated_at = NOW()
          WHERE booking_id = $1 AND booking_status IN ('PENDING_PAYMENT','PAYING') AND hold_expires_at <= NOW()
          AND NOT EXISTS(SELECT 1 FROM payments WHERE booking_id = $1::text AND status IN ('PROCESSING','PAID','REFUND_PENDING','REVIEW')) RETURNING *`,
            [b.booking_id],
          );
          if (result.rowCount)
            for (const holdId of result.rows[0].hold_ids) {
              await axios.post(
                `${env.seatServiceBaseUrl}/api/seats/release`,
                { holdId, userId: b.user_id },
                internalConfig(env),
              );
            }
        });
      await pool.query(
        `INSERT INTO recovery_jobs(booking_id,status) VALUES($1,'DONE')
        ON CONFLICT(booking_id) DO UPDATE SET status = 'DONE', last_error = NULL, updated_at = NOW()`,
        [b.booking_id],
      );
    } catch (error) {
      await pool.query(
        `INSERT INTO recovery_jobs(booking_id,attempts,last_error,next_attempt_at)
        VALUES($1,1,$2,NOW()+INTERVAL '5 seconds') ON CONFLICT(booking_id) DO UPDATE SET
        attempts = recovery_jobs.attempts + 1, last_error = $2, updated_at = NOW(),
        status = CASE WHEN recovery_jobs.attempts >= 9 OR $2 = 'PROVIDER_REVIEW_REQUIRED' THEN 'REVIEW' ELSE 'PENDING' END,
        next_attempt_at = NOW() + LEAST(300, POWER(2,recovery_jobs.attempts + 1)) * INTERVAL '1 second'`,
        [row.booking_id, error.response?.data?.error || error.message],
      );
    }
  }
  return { checked: rows.length };
}
module.exports = { recoverBookings };
