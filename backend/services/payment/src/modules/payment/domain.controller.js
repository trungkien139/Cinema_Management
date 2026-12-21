const domains = require("../../../../../shared/domains");
const { transaction } = require("../../../../../shared/transaction");
function createDomainRouter(env, db) {
  return domains.router(env, {
    state: async ({ bookingId, paymentRef }) => ({
      payment:
        (
          await db.query(
            "SELECT payment_ref,booking_id,user_id,provider,amount,status,processing_started_at,updated_at FROM payments WHERE ($1::text IS NOT NULL AND booking_id=$1) OR ($2::text IS NOT NULL AND payment_ref=$2) LIMIT 1",
            [bookingId || null, paymentRef || null],
          )
        ).rows[0] || null,
    }),
    review: async () => ({
      items: (
        await db.query(
          "SELECT payment_ref,booking_id,user_id,provider,amount,status,updated_at FROM payments WHERE status IN ('PROCESSING','REFUND_PENDING','REVIEW') ORDER BY updated_at LIMIT 100",
        )
      ).rows,
    }),
    history: async()=>({items:(await db.query("SELECT payment_ref,booking_id,provider,amount,status,updated_at FROM payments ORDER BY updated_at DESC LIMIT 20")).rows}),
    "verified-refund": async ({ paymentRef, evidence, adminId }) => {
      if (
        typeof evidence !== "string" ||
        evidence.trim().length < 10 ||
        evidence.length > 2000
      )
        throw new Error("REFUND_EVIDENCE_REQUIRED");
      return transaction(db, async (client) => {
        const p = (
          await client.query(
            "SELECT * FROM payments WHERE payment_ref=$1 FOR UPDATE",
            [paymentRef],
          )
        ).rows[0];
        if (!p) throw new Error("PAYMENT_NOT_FOUND");
        if (!["REFUND_PENDING", "REVIEW", "REFUNDED"].includes(p.status))
          throw new Error("PAYMENT_NOT_IN_REVIEW");
        if (p.status !== "REFUNDED") {
          await client.query(
            "UPDATE payments SET status='REFUNDED',refunded_at=NOW(),updated_at=NOW() WHERE payment_ref=$1",
            [paymentRef],
          );
          await client.query(
            "INSERT INTO payment_attempts(payment_ref,outcome,details) VALUES($1,'MANUAL_REFUND_VERIFIED',$2)",
            [paymentRef, { evidence, adminId }],
          );
        }
        return { bookingId: p.booking_id, status: "REFUNDED" };
      });
    },
  });
}
module.exports = { createDomainRouter };
