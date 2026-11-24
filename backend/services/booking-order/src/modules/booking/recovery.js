const crypto = require("node:crypto");
const { pool } = require("../../config/db");
const { withLock, transaction } = require("../../../../../shared/transaction");
const { postInternal } = require("../../../../../shared/http-client");
async function recoverBookings(env, onlyBookingId = null) {
  const { rows } = await pool.query(
    `SELECT b.booking_id, b.user_id, j.updated_at::text AS job_version FROM bookings b
    ${require("../../../../../shared/domains").enabled() ? "" : "LEFT JOIN payments p ON p.booking_id = b.booking_id::text"}
    LEFT JOIN recovery_jobs j ON j.booking_id = b.booking_id::text
    WHERE ($1::text IS NULL OR b.booking_id::text = $1)
    AND (${
      require("../../../../../shared/domains").enabled()
        ? "b.booking_status='CANCELLING' OR (b.booking_status='PENDING_PAYMENT' AND b.hold_expires_at<=NOW()) OR b.booking_status='PAYING' OR (b.booking_status='BOOKED' AND b.payment_sync_pending)"
        : `b.booking_status = 'CANCELLING' OR
      (b.booking_status IN ('PENDING_PAYMENT','PAYING') AND b.hold_expires_at <= NOW()) OR
      (b.booking_status = 'PAYING' AND p.status IN ('PAID','FAILED','REFUNDED')) OR
      (b.booking_status IN ('PAYING','BOOKED') AND p.status = 'PROCESSING' AND p.processing_started_at < NOW() - INTERVAL '30 seconds')`
    })
    AND ($1::text IS NOT NULL OR j.status IS NULL OR j.status = 'DONE' OR (j.status = 'PENDING' AND j.next_attempt_at <= NOW()))
    ORDER BY COALESCE(j.updated_at,b.updated_at) LIMIT 20`,
    [onlyBookingId],
  );
  let claimed = 0;
  for (const row of rows) {
    const owner = crypto.randomUUID();
    const lease = await pool.query(
      `INSERT INTO recovery_jobs(booking_id,lease_owner,lease_until,lease_runs)
      VALUES($1,$2,NOW()+INTERVAL '120 seconds',1)
      ON CONFLICT(booking_id) DO UPDATE SET lease_owner=$2,lease_until=NOW()+INTERVAL '120 seconds',lease_runs=recovery_jobs.lease_runs+1,updated_at=NOW()
      WHERE (recovery_jobs.lease_until IS NULL OR recovery_jobs.lease_until<=NOW())
        AND recovery_jobs.updated_at IS NOT DISTINCT FROM $3::timestamptz RETURNING booking_id`,
      [row.booking_id, owner, row.job_version],
    );
    if (!lease.rowCount) continue;
    claimed++;
    try {
      const b = (
        await pool.query("SELECT * FROM bookings WHERE booking_id = $1", [
          row.booking_id,
        ])
      ).rows[0];
      const ownership = require("../../../../../shared/domains").enabled();
      const state = async () =>
        ownership
          ? (
              await require("../../../../../shared/domains").call(
                "payment",
                "state",
                { bookingId: row.booking_id },
                env,
              )
            ).payment
          : (
              await pool.query("SELECT * FROM payments WHERE booking_id=$1", [
                row.booking_id,
              ])
            ).rows[0];
      const p = await state();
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
        if (
          p.status !== "PROCESSING" ||
          new Date(p.processing_started_at).getTime() < Date.now() - 30000
        )
          await postInternal(
            env,
            `${env.paymentServiceBaseUrl}/api/payments/reconcile`,
            { paymentRef: p.payment_ref },
            { service: "PAYMENT", timeoutMs: 20000 },
          );
      } else if (p && ["REVIEW", "REFUND_PENDING"].includes(p.status))
        throw new Error("PROVIDER_REVIEW_REQUIRED");
      else
        await withLock(pool, `booking:${b.booking_id}`, async () => {
          // Initiation also holds the booking lock. Recheck the Payment owner under that lock before expiry.
          if (
            ownership &&
            ["PROCESSING", "PAID", "REFUND_PENDING", "REVIEW"].includes(
              (await state())?.status,
            )
          )
            return;
          const result = await pool.query(
            `UPDATE bookings SET booking_status = 'FAILED', updated_at = NOW()
          WHERE booking_id = $1 AND booking_status IN ('PENDING_PAYMENT','PAYING') AND hold_expires_at <= NOW()
          ${ownership ? "" : "AND NOT EXISTS(SELECT 1 FROM payments WHERE booking_id = $1::text AND status IN ('PROCESSING','PAID','REFUND_PENDING','REVIEW'))"} RETURNING *`,
            [b.booking_id],
          );
          if (result.rowCount)
            for (const holdId of result.rows[0].hold_ids) {
              await postInternal(
                env,
                `${env.seatServiceBaseUrl}/api/seats/release`,
                { holdId, userId: b.user_id },
                { service: "SEAT" },
              );
            }
        });
      if (
        ownership &&
        ["PAID", "FAILED", "REFUNDED"].includes((await state())?.status)
      )
        await pool.query(
          "UPDATE bookings SET payment_sync_pending=FALSE WHERE booking_id=$1",
          [b.booking_id],
        );
      await pool.query(
        "UPDATE recovery_jobs SET status='DONE',last_error=NULL,lease_owner=NULL,lease_until=NULL,updated_at=NOW() WHERE booking_id=$1 AND lease_owner=$2",
        [b.booking_id, owner],
      );
    } catch (error) {
      const code = error.response?.data?.error || error.message;
      await transaction(pool, async (db) => {
        if (code === "PROVIDER_REVIEW_REQUIRED")
          await db.query(
            `UPDATE bookings SET booking_status='PAYMENT_REVIEW',updated_at=NOW()
          WHERE booking_id=$1 AND booking_status='PAYING' AND payment_status='UNPAID'
          AND EXISTS(SELECT 1 FROM recovery_jobs WHERE booking_id=$1 AND lease_owner=$2)`,
            [row.booking_id, owner],
          );
        await db.query(
          `UPDATE recovery_jobs SET attempts=attempts+1,last_error=$2,updated_at=NOW(),
          status=CASE WHEN attempts>=9 OR $2='PROVIDER_REVIEW_REQUIRED' THEN 'REVIEW' ELSE 'PENDING' END,
          next_attempt_at=NOW()+LEAST(300,POWER(2,attempts+1))*INTERVAL '1 second',
          lease_owner=NULL,lease_until=NULL WHERE booking_id=$1 AND lease_owner=$3`,
          [row.booking_id, code, owner],
        );
      });
    }
  }
  return { checked: rows.length, claimed };
}
module.exports = { recoverBookings };
