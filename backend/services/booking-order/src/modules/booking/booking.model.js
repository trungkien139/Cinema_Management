const { query } = require("../../config/db");

function mapBookingRow(row) {
  if (!row) return null;
  return {
    bookingId: row.booking_id,
    userId: row.user_id,
    movieTitle: row.movie_title,
    showtimeId: row.showtime_id,
    showtimeLabel: row.showtime_label,
    showDate: Number(row.show_date),
    showMonth: Number(row.show_month),
    showYear: Number(row.show_year),
    seatIds: row.seat_ids || [],
    seatPrice: Number(row.seat_price),
    totalAmount: Number(row.total_amount),
    holdIds: row.hold_ids || [],
    holdExpiresAt: row.hold_expires_at ? new Date(row.hold_expires_at) : null,
    bookingStatus: row.booking_status,
    paymentStatus: row.payment_status,
    paymentRef: row.payment_ref || null,
    paymentMethod: row.payment_method || null,
    refundRef: row.refund_ref || null,
    refundedAt: row.refunded_at ? new Date(row.refunded_at) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const Booking = {
  async create({
    bookingId,
    userId,
    movieTitle,
    showtimeId,
    showtimeLabel,
    showDate,
    showMonth,
    showYear,
    seatIds,
    seatPrice,
    totalAmount,
    holdIds = [],
    holdExpiresAt = null,
    bookingStatus = "PENDING_PAYMENT",
    paymentStatus = "UNPAID",
  }) {
    const res = await query(
      `INSERT INTO bookings (
        booking_id, user_id, movie_title, showtime_id, showtime_label,
        show_date, show_month, show_year, seat_ids, seat_price,
        total_amount, hold_ids, hold_expires_at, booking_status, payment_status
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      RETURNING *`,
      [
        bookingId,
        String(userId),
        movieTitle,
        showtimeId,
        showtimeLabel,
        Number(showDate),
        Number(showMonth),
        Number(showYear),
        seatIds,
        Number(seatPrice),
        Number(totalAmount),
        holdIds,
        holdExpiresAt,
        bookingStatus,
        paymentStatus,
      ]
    );
    return mapBookingRow(res.rows[0]);
  },

  async findOne({ bookingId, userId }) {
    const res = await query(
      "SELECT * FROM bookings WHERE booking_id = $1 AND user_id = $2 LIMIT 1",
      [bookingId, String(userId)]
    );
    return mapBookingRow(res.rows[0]);
  },

  async findByUser(userId) {
    const res = await query(
      "SELECT * FROM bookings WHERE user_id = $1 ORDER BY created_at DESC",
      [String(userId)]
    );
    return res.rows.map(mapBookingRow);
  },

  async update(bookingId, patch) {
    const columnMap = {
      bookingStatus: "booking_status",
      paymentStatus: "payment_status",
      paymentRef: "payment_ref",
      paymentMethod: "payment_method",
      refundRef: "refund_ref",
      refundedAt: "refunded_at",
      holdIds: "hold_ids",
      holdExpiresAt: "hold_expires_at",
    };

    const setClauses = ["updated_at = NOW()"];
    const values = [bookingId];
    let idx = 2;

    for (const [key, col] of Object.entries(columnMap)) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) {
        setClauses.push(`${col} = $${idx}`);
        values.push(patch[key]);
        idx += 1;
      }
    }

    const res = await query(
      `UPDATE bookings
       SET ${setClauses.join(", ")}
       WHERE booking_id = $1
       RETURNING *`,
      values
    );
    return mapBookingRow(res.rows[0]);
  },

  async getAdminStats() {
    const res = await query(`
      SELECT
        COUNT(*)::int AS "totalBookings",
        COUNT(*) FILTER (WHERE payment_status = 'PAID')::int AS "paidBookings",
        COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'PAID'), 0)::float AS "revenue"
      FROM bookings
    `);
    return res.rows[0] || { totalBookings: 0, paidBookings: 0, revenue: 0 };
  },
};

module.exports = Booking;
