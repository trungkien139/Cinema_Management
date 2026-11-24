const domains = require("../../../../../shared/domains");
function createDomainRouter(env, db) {
  return domains.router(env, {
    "booking-context": async ({ bookingId, userId }) => {
      const b = (
        await db.query(
          "SELECT booking_id,user_id,total_amount,booking_status,payment_status,payment_ref,hold_expires_at FROM bookings WHERE booking_id::text=$1 AND user_id=$2",
          [bookingId, userId],
        )
      ).rows[0];
      return { booking: b || null };
    },
    introspect: async ({ sub }) => ({
      user:
        (
          await db.query(
            "SELECT id,role,active,token_version FROM users WHERE id::text=$1",
            [sub],
          )
        ).rows[0] || null,
    }),
    "sales-guard": async ({ showtimeIds, history = false }) => ({
      blocked:
        (
          await db.query(
            `SELECT 1 FROM bookings WHERE showtime_id=ANY($1::text[]) ${history ? "" : "AND booking_status NOT IN ('CANCELLED','FAILED')"} LIMIT 1`,
            [showtimeIds],
          )
        ).rowCount > 0,
    }),
    "projection-sync": async () =>
      require("./reporting.projection").syncProjection(db, env),
    "projection-replay": async () =>
      require("./reporting.projection").replayProjection(db, env),
  });
}
module.exports = { createDomainRouter };
