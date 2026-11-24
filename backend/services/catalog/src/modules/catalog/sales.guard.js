const { call, enabled } = require("../../../../../shared/domains");
async function blocked(db, showtimeIds, history = false) {
  if (enabled()) {
    const [booking, seat] = await Promise.all([
      call("booking", "sales-guard", { showtimeIds, history }),
      call("seat", "sales-guard", { showtimeIds, history }),
    ]);
    return booking.blocked || seat.blocked;
  }
  return (
    (
      await db.query(
        `SELECT 1 FROM bookings WHERE showtime_id=ANY($1::text[]) ${history ? "" : "AND booking_status NOT IN ('CANCELLED','FAILED')"} LIMIT 1`,
        [showtimeIds],
      )
    ).rowCount > 0
  );
}
module.exports = { blocked };
