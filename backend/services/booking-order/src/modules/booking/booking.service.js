const crypto = require("crypto");
const axios = require("axios");
const { pool } = require("../../config/db");

const STANDARD_SEAT_PRICE_VND = 120000;

function mapBooking(row) {
  return {
    bookingId: row.booking_id,
    userId: row.user_id,
    movieTitle: row.movie_title,
    showtimeId: row.showtime_id,
    showtimeLabel: row.showtime_label,
    showDate: row.show_date,
    showMonth: row.show_month,
    showYear: row.show_year,
    seatIds: row.seat_ids,
    seatPrice: row.seat_price,
    totalAmount: row.total_amount,
    holdIds: row.hold_ids,
    holdExpiresAt: row.hold_expires_at,
    bookingStatus: row.booking_status,
    paymentStatus: row.payment_status,
    paymentRef: row.payment_ref,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serviceError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function createBooking({
  env,
  userId,
  movieTitle,
  showtimeId,
  showtimeLabel,
  showDate,
  showMonth,
  showYear,
  seatIds,
}) {
  if (
    !Array.isArray(seatIds) ||
    seatIds.length === 0 ||
    seatIds.some((seatId) => typeof seatId !== "string" || !seatId.trim()) ||
    new Set(seatIds).size !== seatIds.length
  ) {
    throw serviceError("SEATS_REQUIRED", 400);
  }
  if (!userId || !movieTitle || !showtimeId || !showtimeLabel) {
    throw serviceError("INVALID_BOOKING_REQUEST", 400);
  }
  if (![showDate, showMonth, showYear].every(Number.isInteger)) {
    throw serviceError("INVALID_SHOW_DATE", 400);
  }

  const bookingId = crypto.randomUUID();
  const holdIds = [];
  let holdExpiresAt = null;
  for (const seatId of seatIds) {
    try {
      const { data: hold } = await axios.post(
        `${env.seatServiceBaseUrl}/api/seats/hold`,
        { showtimeId, seatId, userId },
        { headers: { "Idempotency-Key": `${bookingId}-${seatId}-${userId}` } }
      );
      const expiresAt = new Date(hold.expiresAt);
      if (!hold.holdId || !Number.isFinite(expiresAt.getTime())) {
        throw serviceError("INVALID_HOLD_RESPONSE", 502);
      }
      holdIds.push(hold.holdId);
      if (!holdExpiresAt || expiresAt < holdExpiresAt) holdExpiresAt = expiresAt;
    } catch (error) {
      if (error.response) {
        throw serviceError(
          error.response.data?.error || "SEAT_HOLD_FAILED",
          error.response.status
        );
      }
      throw error;
    }
  }

  const seatPrice = STANDARD_SEAT_PRICE_VND;
  const totalAmount = seatIds.length * seatPrice;
  if (!Number.isSafeInteger(totalAmount)) throw serviceError("INVALID_BOOKING_AMOUNT", 400);
  const { rows } = await pool.query(
    `INSERT INTO bookings
      (booking_id, user_id, movie_title, showtime_id, showtime_label,
       show_date, show_month, show_year, seat_ids, seat_price, total_amount,
       hold_ids, hold_expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING *`,
    [
      bookingId, userId, movieTitle, showtimeId, showtimeLabel,
      showDate, showMonth, showYear, seatIds, seatPrice, totalAmount,
      holdIds, holdExpiresAt,
    ]
  );
  return mapBooking(rows[0]);
}

async function payBooking({ env, bookingId, userId, clientIp }) {
  if (!bookingId || !userId) throw serviceError("INVALID_PAYMENT_REQUEST", 400);
  if (!env.internalServiceSecret) {
    throw serviceError("INTERNAL_SERVICE_SECRET_NOT_CONFIGURED", 503);
  }

  const claim = await pool.query(
    `UPDATE bookings SET booking_status = 'PAYING', updated_at = NOW()
     WHERE booking_id = $1 AND user_id = $2 AND booking_status = 'PENDING_PAYMENT'
       AND hold_expires_at > NOW()
     RETURNING *`,
    [bookingId, userId]
  );
  const existing = claim.rowCount
    ? claim
    : await pool.query(
        "SELECT * FROM bookings WHERE booking_id = $1 AND user_id = $2",
        [bookingId, userId]
      );
  if (!existing.rowCount) throw serviceError("BOOKING_NOT_FOUND", 404);

  const current = existing.rows[0];
  if (current.booking_status === "BOOKED" && current.payment_status === "PAID") {
    return mapBooking(current);
  }
  if (current.booking_status === "PAYMENT_REVIEW") {
    throw serviceError("PAYMENT_REVIEW_REQUIRED", 409);
  }
  if (
    current.booking_status !== "PAYING" &&
    current.booking_status !== "PENDING_PAYMENT"
  ) {
    throw serviceError("BOOKING_NOT_PAYABLE", 409);
  }
  if (new Date(current.hold_expires_at) <= new Date()) {
    await pool.query(
      `UPDATE bookings SET booking_status = 'FAILED', updated_at = NOW()
       WHERE booking_id = $1 AND booking_status IN ('PENDING_PAYMENT', 'PAYING')`,
      [bookingId]
    );
    throw serviceError("HOLD_EXPIRED", 409);
  }

  try {
    const { data } = await axios.post(
      `${env.paymentServiceBaseUrl}/api/payments/initiate`,
      {
        bookingId,
        amount: current.total_amount,
        userId,
        clientIp,
      },
      {
        headers: {
          "X-Internal-Service-Secret": env.internalServiceSecret,
          "Idempotency-Key": `booking-${bookingId}`,
        },
      }
    );
    if (data.status !== "PENDING" || !data.paymentRef || !data.paymentUrl) {
      throw serviceError("PAYMENT_FAILED", 502);
    }
    const updated = await pool.query(
      `UPDATE bookings SET payment_ref = $2, updated_at = NOW()
       WHERE booking_id = $1 AND booking_status = 'PAYING'
       RETURNING *`,
      [bookingId, data.paymentRef]
    );
    return {
      ...mapBooking(updated.rows[0] || current),
      paymentStatus: "PENDING",
      paymentRef: data.paymentRef,
      paymentUrl: data.paymentUrl,
      paymentProvider: data.provider,
    };
  } catch (error) {
    const providerError = error.response?.data?.error;
    if (
      providerError === "VNPAY_NOT_CONFIGURED" ||
      providerError === "INTERNAL_SERVICE_SECRET_NOT_CONFIGURED"
    ) {
      await pool.query(
        `UPDATE bookings SET booking_status = 'PENDING_PAYMENT', updated_at = NOW()
         WHERE booking_id = $1 AND booking_status = 'PAYING'`,
        [bookingId]
      );
    }
    if (error.response) {
      throw serviceError(error.response.data?.error || "PAYMENT_FAILED", error.response.status);
    }
    throw error;
  }
}

async function simulateBookingPayment({ env, bookingId, userId, outcome }) {
  if (!bookingId || !userId) throw serviceError("INVALID_PAYMENT_REQUEST", 400);
  if (!env.internalServiceSecret) {
    throw serviceError("INTERNAL_SERVICE_SECRET_NOT_CONFIGURED", 503);
  }
  if (!["SUCCESS", "FAILED", "CANCELLED"].includes(outcome)) {
    throw serviceError("INVALID_SIMULATED_PAYMENT_OUTCOME", 400);
  }

  const result = await pool.query(
    `SELECT payment_ref, booking_status FROM bookings
     WHERE booking_id = $1 AND user_id = $2`,
    [bookingId, userId]
  );
  if (!result.rowCount) throw serviceError("BOOKING_NOT_FOUND", 404);
  if (result.rows[0].booking_status !== "PAYING" || !result.rows[0].payment_ref) {
    throw serviceError("BOOKING_NOT_PAYABLE", 409);
  }

  try {
    const { data } = await axios.post(
      `${env.paymentServiceBaseUrl}/api/payments/mock/complete`,
      {
        bookingId,
        userId,
        paymentRef: result.rows[0].payment_ref,
        outcome,
      },
      {
        headers: {
          "X-Internal-Service-Secret": env.internalServiceSecret,
        },
        timeout: 20000,
      }
    );
    return data;
  } catch (error) {
    if (error.response) {
      throw serviceError(
        error.response.data?.error || "SIMULATED_PAYMENT_FAILED",
        error.response.status
      );
    }
    throw serviceError("PAYMENT_SERVICE_UNAVAILABLE", 503);
  }
}

async function completeBookingPayment({ env, bookingId, userId, amount, paymentRef }) {
  if (!bookingId || !userId || !paymentRef || !Number.isSafeInteger(amount)) {
    throw serviceError("INVALID_PAYMENT_NOTIFICATION", 400);
  }

  const result = await pool.query(
    `SELECT * FROM bookings WHERE booking_id = $1 AND user_id = $2`,
    [bookingId, userId]
  );
  if (!result.rowCount) throw serviceError("BOOKING_NOT_FOUND", 404);
  const booking = result.rows[0];
  if (booking.total_amount !== amount) {
    throw serviceError("PAYMENT_AMOUNT_MISMATCH", 409);
  }
  if (
    booking.booking_status === "BOOKED" &&
    booking.payment_status === "PAID" &&
    booking.payment_ref === paymentRef
  ) {
    return mapBooking(booking);
  }
  if (booking.booking_status !== "PAYING") {
    throw serviceError("BOOKING_NOT_PAYABLE", 409);
  }
  if (new Date(booking.hold_expires_at) <= new Date()) {
    throw serviceError("HOLD_EXPIRED", 409);
  }

  try {
    await axios.post(`${env.seatServiceBaseUrl}/api/seats/confirm`, {
      holdIds: booking.hold_ids,
      userId,
    }, { timeout: 8000 });
  } catch (error) {
    if (error.response) {
      throw serviceError(
        error.response.data?.error || "SEAT_CONFIRM_FAILED",
        409
      );
    }
    throw serviceError("SEAT_SERVICE_UNAVAILABLE", 503);
  }

  const updated = await pool.query(
    `UPDATE bookings SET booking_status = 'BOOKED', payment_status = 'PAID',
       payment_ref = $2, updated_at = NOW()
     WHERE booking_id = $1 AND booking_status = 'PAYING'
     RETURNING *`,
    [bookingId, paymentRef]
  );
  if (updated.rowCount) return mapBooking(updated.rows[0]);

  const finalized = await pool.query(
    "SELECT * FROM bookings WHERE booking_id = $1 AND user_id = $2",
    [bookingId, userId]
  );
  if (
    finalized.rowCount &&
    finalized.rows[0].booking_status === "BOOKED" &&
    finalized.rows[0].payment_ref === paymentRef
  ) {
    return mapBooking(finalized.rows[0]);
  }
  throw serviceError("BOOKING_FINALIZATION_FAILED", 503);
}

async function recordPaymentOutcome({
  bookingId,
  userId,
  amount,
  paymentRef,
  outcome,
}) {
  if (!bookingId || !userId || !paymentRef) {
    throw serviceError("INVALID_PAYMENT_NOTIFICATION", 400);
  }
  const result = await pool.query(
    `SELECT booking_id, user_id, total_amount, booking_status, payment_status,
       payment_ref
     FROM bookings WHERE booking_id = $1 AND user_id = $2`,
    [bookingId, userId]
  );
  if (!result.rowCount) throw serviceError("BOOKING_NOT_FOUND", 404);
  const booking = result.rows[0];
  if (booking.total_amount !== amount) {
    throw serviceError("PAYMENT_AMOUNT_MISMATCH", 409);
  }
  if (booking.booking_status === "BOOKED" && booking.payment_status === "PAID") {
    return { status: "BOOKED" };
  }

  if (outcome === "REFUNDED") {
    await pool.query(
      `UPDATE bookings SET booking_status = 'FAILED', payment_status = 'REFUNDED',
         payment_ref = $2, updated_at = NOW()
       WHERE booking_id = $1 AND booking_status <> 'BOOKED'`,
      [bookingId, paymentRef]
    );
    return { status: "REFUNDED" };
  }
  if (outcome === "REVIEW") {
    await pool.query(
      `UPDATE bookings SET booking_status = 'PAYMENT_REVIEW',
         payment_status = 'PAID', payment_ref = $2, updated_at = NOW()
       WHERE booking_id = $1 AND booking_status <> 'BOOKED'`,
      [bookingId, paymentRef]
    );
    return { status: "PAYMENT_REVIEW" };
  }
  if (outcome === "FAILED") {
    await pool.query(
      `UPDATE bookings SET booking_status = 'FAILED', updated_at = NOW()
       WHERE booking_id = $1 AND booking_status = 'PAYING'`,
      [bookingId]
    );
    return { status: "FAILED" };
  }
  throw serviceError("INVALID_PAYMENT_OUTCOME", 400);
}

async function getBookingStatus({ bookingId, userId }) {
  const result = await pool.query(
    `SELECT * FROM bookings WHERE booking_id = $1 AND user_id = $2`,
    [bookingId, userId]
  );
  if (!result.rowCount) throw serviceError("BOOKING_NOT_FOUND", 404);
  let booking = result.rows[0];
  if (
    booking.booking_status === "PAYING" &&
    new Date(booking.hold_expires_at) <= new Date()
  ) {
    const expired = await pool.query(
      `UPDATE bookings SET booking_status = 'FAILED', updated_at = NOW()
       WHERE booking_id = $1 AND booking_status = 'PAYING'
       RETURNING *`,
      [bookingId]
    );
    if (expired.rowCount) booking = expired.rows[0];
  }
  return mapBooking(booking);
}

async function listBookings({ userId }) {
  await pool.query(
    `UPDATE bookings SET booking_status = 'FAILED', updated_at = NOW()
     WHERE user_id = $1 AND booking_status = 'PAYING' AND hold_expires_at <= NOW()`,
    [userId]
  );
  const { rows } = await pool.query(
    "SELECT * FROM bookings WHERE user_id = $1 ORDER BY created_at DESC",
    [userId]
  );
  return rows.map(mapBooking);
}

module.exports = {
  completeBookingPayment,
  createBooking,
  getBookingStatus,
  listBookings,
  payBooking,
  recordPaymentOutcome,
  simulateBookingPayment,
};
