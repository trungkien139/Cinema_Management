const { validateSelection } = require("../../../../../shared/inventory");
const { postInternal } = require("../../../../../shared/http-client");
const crypto = require("crypto");
const { transaction, withLock } = require("../../../../../shared/transaction");
const { enqueueBookingEvent } = require("../../../../../shared/outbox");
const { pool } = require("../../config/db");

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
    seatPrice: Number(row.seat_price),
    totalAmount: Number(row.total_amount),
    holdIds: row.hold_ids,
    holdExpiresAt: row.hold_expires_at,
    bookingStatus: row.booking_status,
    paymentStatus: row.payment_status,
    paymentRef: row.payment_ref,
    checkedInAt: row.checked_in_at,
    refundRef: row.refund_ref,
    refundedAt: row.refunded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serviceError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function createBookingUnlocked({
  env,
  userId,
  movieTitle,
  showtimeId,
  showtimeLabel,
  showDate,
  showMonth,
  showYear,
  seatIds,
  requestKey,
  requestHash,
  bookingId: suppliedBookingId,
}) {
  if (
    !Array.isArray(seatIds) ||
    seatIds.length === 0 ||
    seatIds.some((seatId) => typeof seatId !== "string" || !seatId.trim()) ||
    new Set(seatIds).size !== seatIds.length
  ) {
    throw serviceError("SEATS_REQUIRED", 400);
  }
  if (!userId || !showtimeId) {
    throw serviceError("INVALID_BOOKING_REQUEST", 400);
  }
  const showtime = await validateSelection(pool, showtimeId, seatIds);
  movieTitle = showtime.title;
  showtimeLabel = showtime.label;
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "numeric",
    month: "numeric",
    year: "numeric",
  }).formatToParts(new Date(showtime.starts_at));
  const part = (type) => Number(date.find((p) => p.type === type).value);
  showDate = part("day");
  showMonth = part("month");
  showYear = part("year");

  const bookingId = suppliedBookingId || crypto.randomUUID();
  const trace =
    require("../../../../../shared/observability").context.getStore();
  if (trace) trace.bookingId = bookingId;
  const holdIds = [];
  const seatInstances = new Set();
  let holdExpiresAt = null;
  let insertAttempted = false;
  try {
    for (const seatId of seatIds) {
      try {
        const { data: hold, headers } = await postInternal(
          env,
          `${env.seatServiceBaseUrl}/api/seats/hold`,
          {
            showtimeId,
            seatId,
            userId,
            priceVersion: showtime.priceVersion,
            quoteExpiresAt: showtime.quoteExpiresAt,
          },
          {
            service: "SEAT",
            idempotencyKey: `${bookingId}-${seatId}-${userId}`,
            retries: 1,
          },
        );
        if (headers?.["x-instance-id"])
          seatInstances.add(headers["x-instance-id"]);
        const expiresAt = new Date(hold.expiresAt);
        if (!hold.holdId || !Number.isFinite(expiresAt.getTime())) {
          throw serviceError("INVALID_HOLD_RESPONSE", 502);
        }
        holdIds.push(hold.holdId);
        if (!holdExpiresAt || expiresAt < holdExpiresAt)
          holdExpiresAt = expiresAt;
      } catch (error) {
        if (error.response) {
          const failure = serviceError(
            error.response.data?.error || "SEAT_HOLD_FAILED",
            error.response.status,
          );
          failure.seatInstance = error.response.headers?.["x-instance-id"];
          throw failure;
        }
        throw error;
      }
    }

    const seatPrice = Number(showtime.seat_price);
    const totalAmount = seatIds.length * seatPrice;
    if (!Number.isSafeInteger(totalAmount))
      throw serviceError("INVALID_BOOKING_AMOUNT", 400);
    insertAttempted = true;
    const { rows } = await pool.query(
      `INSERT INTO bookings
        (booking_id, user_id, movie_title, showtime_id, showtime_label,
         show_date, show_month, show_year, seat_ids, seat_price, total_amount,
         hold_ids, hold_expires_at, request_key, request_hash${require("../../../../../shared/domains").enabled() ? ",show_starts_at,show_ends_at,snapshot_movie_id,snapshot_room_id,snapshot_room_name,snapshot_cinema_name,price_version" : ""})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15${require("../../../../../shared/domains").enabled() ? ",$16,$17,$18,$19,$20,$21,$22" : ""})
       RETURNING *`,
      [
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
        holdIds,
        holdExpiresAt,
        requestKey || null,
        requestHash || null,
        ...(require("../../../../../shared/domains").enabled()
          ? [
              showtime.starts_at,
              showtime.ends_at,
              showtime.movie_id,
              showtime.room_id,
              showtime.room_name,
              showtime.cinema_name,
              showtime.priceVersion,
            ]
          : []),
      ],
    );
    const result = mapBooking(rows[0]);
    result[Symbol.for("cinema.seatInstances")] = [...seatInstances];
    return result;
  } catch (error) {
    // A broken connection can hide a committed INSERT. Reconcile the stable ID before compensation.
    if (insertAttempted) {
      let committed;
      try {
        committed = await pool.query(
          "SELECT * FROM bookings WHERE booking_id=$1",
          [bookingId],
        );
      } catch {
        throw serviceError("BOOKING_OUTCOME_UNKNOWN_RETRY_SAME_KEY", 503);
      }
      if (committed.rowCount) return mapBooking(committed.rows[0]);
    }
    await Promise.allSettled(
      holdIds.map((holdId) =>
        postInternal(
          env,
          `${env.seatServiceBaseUrl}/api/seats/release`,
          { holdId, userId },
          { service: "SEAT" },
        ),
      ),
    );
    throw error;
  }
}

async function payBookingUnlocked({ env, bookingId, userId, clientIp }) {
  if (!bookingId || !userId) throw serviceError("INVALID_PAYMENT_REQUEST", 400);
  if (!env.internalServiceSecret) {
    throw serviceError("INTERNAL_SERVICE_SECRET_NOT_CONFIGURED", 503);
  }

  const claim = await pool.query(
    `UPDATE bookings SET booking_status = 'PAYING', updated_at = NOW()
     WHERE booking_id = $1 AND user_id = $2 AND booking_status = 'PENDING_PAYMENT'
       AND hold_expires_at > NOW()
     RETURNING *`,
    [bookingId, userId],
  );
  const existing = claim.rowCount
    ? claim
    : await pool.query(
        "SELECT * FROM bookings WHERE booking_id = $1 AND user_id = $2",
        [bookingId, userId],
      );
  if (!existing.rowCount) throw serviceError("BOOKING_NOT_FOUND", 404);

  const current = existing.rows[0];
  if (
    current.booking_status === "BOOKED" &&
    current.payment_status === "PAID"
  ) {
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
      [bookingId],
    );
    throw serviceError("HOLD_EXPIRED", 409);
  }

  try {
    const { data } = await postInternal(
      env,
      `${env.paymentServiceBaseUrl}/api/payments/initiate`,
      {
        bookingId,
        amount: Number(current.total_amount),
        userId,
        clientIp,
      },
      {
        service: "PAYMENT",
        idempotencyKey: `booking-${bookingId}`,
        retries: 1,
        timeoutMs: 10000,
        attemptTimeoutMs: 5000,
      },
    );
    if (data.status !== "PENDING" || !data.paymentRef || !data.paymentUrl) {
      throw serviceError("PAYMENT_FAILED", 502);
    }
    const updated = await pool.query(
      `UPDATE bookings SET payment_ref = $2, updated_at = NOW()
       WHERE booking_id = $1 AND booking_status = 'PAYING'
       RETURNING *`,
      [bookingId, data.paymentRef],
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
        [bookingId],
      );
    }
    if (error.response) {
      throw serviceError(
        error.response.data?.error || "PAYMENT_FAILED",
        error.response.status,
      );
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
    [bookingId, userId],
  );
  if (!result.rowCount) throw serviceError("BOOKING_NOT_FOUND", 404);
  if (
    result.rows[0].booking_status !== "PAYING" ||
    !result.rows[0].payment_ref
  ) {
    throw serviceError("BOOKING_NOT_PAYABLE", 409);
  }

  try {
    const { data } = await postInternal(
      env,
      `${env.paymentServiceBaseUrl}/api/payments/mock/complete`,
      {
        bookingId,
        userId,
        paymentRef: result.rows[0].payment_ref,
        outcome,
      },
      {
        service: "PAYMENT",
        timeoutMs: 20000,
      },
    );
    return data;
  } catch (error) {
    if (error.response) {
      throw serviceError(
        error.response.data?.error || "SIMULATED_PAYMENT_FAILED",
        error.response.status,
      );
    }
    throw serviceError("PAYMENT_SERVICE_UNAVAILABLE", 503);
  }
}

async function completeBookingPaymentUnlocked({
  env,
  bookingId,
  userId,
  amount,
  paymentRef,
}) {
  if (!bookingId || !userId || !paymentRef || !Number.isSafeInteger(amount)) {
    throw serviceError("INVALID_PAYMENT_NOTIFICATION", 400);
  }

  const result = await pool.query(
    `SELECT * FROM bookings WHERE booking_id = $1 AND user_id = $2`,
    [bookingId, userId],
  );
  if (!result.rowCount) throw serviceError("BOOKING_NOT_FOUND", 404);
  const booking = result.rows[0];
  if (Number(booking.total_amount) !== amount) {
    throw serviceError("PAYMENT_AMOUNT_MISMATCH", 409);
  }
  if (
    booking.booking_status === "BOOKED" &&
    booking.payment_status === "PAID" &&
    booking.payment_ref === paymentRef
  ) {
    return mapBooking(booking);
  }
  if (booking.payment_ref && booking.payment_ref !== paymentRef) {
    throw serviceError("PAYMENT_REFERENCE_MISMATCH", 409);
  }
  if (booking.booking_status !== "PAYING") {
    throw serviceError("BOOKING_NOT_PAYABLE", 409);
  }

  try {
    await postInternal(
      env,
      `${env.seatServiceBaseUrl}/api/seats/confirm`,
      {
        holdIds: booking.hold_ids,
        userId,
      },
      { service: "SEAT" },
    );
  } catch (error) {
    if (error.response) {
      throw serviceError(
        error.response.data?.error || "SEAT_CONFIRM_FAILED",
        error.response.status >= 500 ? 503 : 409,
      );
    }
    throw serviceError("SEAT_SERVICE_UNAVAILABLE", 503);
  }

  const updated = await transaction(pool, async (client) => {
    const result = await client.query(
      `UPDATE bookings SET booking_status = 'BOOKED', payment_status = 'PAID',
      payment_ref = $2, updated_at = NOW() ${require("../../../../../shared/domains").enabled() ? ",payment_sync_pending=TRUE" : ""} WHERE booking_id = $1 AND booking_status = 'PAYING' RETURNING *`,
      [bookingId, paymentRef],
    );
    if (result.rowCount)
      await enqueueBookingEvent(client, "BOOKING_PAID", result.rows[0]);
    return result;
  });
  if (updated.rowCount) return mapBooking(updated.rows[0]);

  const finalized = await pool.query(
    "SELECT * FROM bookings WHERE booking_id = $1 AND user_id = $2",
    [bookingId, userId],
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

async function recordPaymentOutcomeUnlocked({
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
    [bookingId, userId],
  );
  if (!result.rowCount) throw serviceError("BOOKING_NOT_FOUND", 404);
  const booking = result.rows[0];
  if (Number(booking.total_amount) !== amount) {
    throw serviceError("PAYMENT_AMOUNT_MISMATCH", 409);
  }
  if (booking.payment_ref && booking.payment_ref !== paymentRef) {
    throw serviceError("PAYMENT_REFERENCE_MISMATCH", 409);
  }
  if (["CANCELLING", "CANCELLED"].includes(booking.booking_status)) {
    return { status: booking.booking_status };
  }
  if (
    booking.booking_status === "BOOKED" &&
    booking.payment_status === "PAID"
  ) {
    return { status: "BOOKED" };
  }

  if (outcome === "REFUNDED") {
    await pool.query(
      `UPDATE bookings SET booking_status = 'FAILED', payment_status = 'REFUNDED',
         payment_ref = $2, updated_at = NOW()
       WHERE booking_id = $1 AND booking_status <> 'BOOKED'`,
      [bookingId, paymentRef],
    );
    return { status: "REFUNDED" };
  }
  if (outcome === "REVIEW") {
    await pool.query(
      `UPDATE bookings SET booking_status = 'PAYMENT_REVIEW',
         payment_status = 'PAID', payment_ref = $2, updated_at = NOW()
       WHERE booking_id = $1 AND booking_status <> 'BOOKED'`,
      [bookingId, paymentRef],
    );
    return { status: "PAYMENT_REVIEW" };
  }
  if (outcome === "FAILED") {
    await pool.query(
      `UPDATE bookings SET booking_status = 'FAILED', updated_at = NOW()
       WHERE booking_id = $1 AND booking_status = 'PAYING'`,
      [bookingId],
    );
    return { status: "FAILED" };
  }
  throw serviceError("INVALID_PAYMENT_OUTCOME", 400);
}

async function getBookingStatus({ bookingId, userId }) {
  const result = await pool.query(
    `SELECT * FROM bookings WHERE booking_id = $1 AND user_id = $2`,
    [bookingId, userId],
  );
  if (!result.rowCount) throw serviceError("BOOKING_NOT_FOUND", 404);
  return mapBooking(result.rows[0]);
}

async function listBookings({ userId }) {
  const { rows } = await pool.query(
    "SELECT * FROM bookings WHERE user_id = $1 ORDER BY created_at DESC",
    [userId],
  );
  return rows.map(mapBooking);
}

async function getAdminStats() {
  const { rows } = await pool.query(`SELECT COUNT(*)::int AS "totalBookings",
    COUNT(*) FILTER (WHERE booking_status = 'BOOKED' AND payment_status = 'PAID')::int AS "paidBookings",
    COALESCE(SUM(total_amount) FILTER (WHERE booking_status = 'BOOKED' AND payment_status = 'PAID'), 0)::float AS revenue
    FROM bookings WHERE COALESCE(request_key,'') NOT LIKE 'admin-sample-%'`);
  return rows[0];
}

async function cancelBookingUnlocked({ env, bookingId, userId }) {
  // Claim cancellation once. Retrying CANCELLING resumes idempotent refund/release steps.
  const booking = await withLock(pool, `booking:${bookingId}`, async () => {
    const claim = await pool.query(
      `UPDATE bookings SET booking_status = 'CANCELLING', updated_at = NOW()
      WHERE booking_id = $1 AND user_id = $2
        AND booking_status IN ('PENDING_PAYMENT', 'BOOKED') AND checked_in_at IS NULL
        AND (booking_status <> 'BOOKED' OR ${require("../../../../../shared/domains").enabled() ? "show_starts_at>NOW()" : "EXISTS(SELECT 1 FROM showtimes s WHERE s.showtime_id=bookings.showtime_id AND s.starts_at>NOW())"}) RETURNING *`,
      [bookingId, userId],
    );
    const result = claim.rowCount
      ? claim
      : await pool.query(
          "SELECT * FROM bookings WHERE booking_id = $1 AND user_id = $2",
          [bookingId, userId],
        );
    if (!result.rowCount) throw serviceError("BOOKING_NOT_FOUND", 404);
    const current = result.rows[0];
    if (!["CANCELLING", "CANCELLED"].includes(current.booking_status))
      throw serviceError("BOOKING_NOT_CANCELLABLE", 409);
    return current;
  });
  if (booking.booking_status === "CANCELLED") return mapBooking(booking);
  // No booking lock is held across HTTP. Payment may callback into Booking before replying.
  if (booking.payment_status === "PAID") {
    const { data } = await postInternal(
      env,
      `${env.paymentServiceBaseUrl}/api/payments/refund`,
      {
        bookingId,
        userId,
        paymentRef: booking.payment_ref,
      },
      { service: "PAYMENT", timeoutMs: 20000 },
    );
    if (data.status !== "REFUNDED")
      throw serviceError("REFUND_NOT_CONFIRMED", 409);
    await pool.query(
      `UPDATE bookings SET payment_status = 'REFUNDED', refund_ref = $2,
      refunded_at = NOW(), updated_at = NOW() WHERE booking_id = $1 AND booking_status = 'CANCELLING'`,
      [bookingId, data.refundRef],
    );
  }
  const releasePath = ["PAID", "REFUNDED"].includes(booking.payment_status)
    ? "release-booked"
    : "release";
  for (const holdId of booking.hold_ids) {
    await postInternal(
      env,
      `${env.seatServiceBaseUrl}/api/seats/${releasePath}`,
      { holdId, userId },
      { service: "SEAT" },
    );
  }
  const updated = await transaction(pool, async (client) => {
    const result = await client.query(
      `UPDATE bookings SET booking_status = 'CANCELLED', updated_at = NOW()
      WHERE booking_id = $1 AND booking_status = 'CANCELLING' RETURNING *`,
      [bookingId],
    );
    if (result.rowCount)
      await enqueueBookingEvent(client, "BOOKING_CANCELLED", result.rows[0]);
    return result;
  });
  if (updated.rowCount) return mapBooking(updated.rows[0]);
  const latest = await pool.query(
    "SELECT * FROM bookings WHERE booking_id = $1 AND user_id = $2",
    [bookingId, userId],
  );
  return mapBooking(latest.rows[0]);
}

async function createBooking(args) {
  if(typeof args.requestKey==='string'&&args.requestKey.startsWith('admin-sample-')&&!args.operationalSample)throw serviceError('RESERVED_IDEMPOTENCY_PREFIX',400);
  if (
    !Array.isArray(args.seatIds) ||
    !args.seatIds.length ||
    args.seatIds.some((id) => typeof id !== "string")
  )
    throw serviceError("INVALID_SEAT_SELECTION", 400);
  if (!args.requestKey) return createBookingUnlocked(args);
  if (typeof args.requestKey !== "string" || args.requestKey.length > 128)
    throw serviceError("INVALID_IDEMPOTENCY_KEY", 400);
  const requestHash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        showtimeId: args.showtimeId,
        seats: [...(args.seatIds || [])].sort(),
      }),
    )
    .digest("hex");
  return withLock(
    pool,
    `create:${args.userId}:${args.requestKey}`,
    async () => {
      const existing = await pool.query(
        "SELECT * FROM bookings WHERE user_id = $1 AND request_key = $2",
        [args.userId, args.requestKey],
      );
      if (existing.rowCount) {
        if (existing.rows[0].request_hash !== requestHash)
          throw serviceError("IDEMPOTENCY_KEY_REUSED", 409);
        return mapBooking(existing.rows[0]);
      }
      const digest = crypto
        .createHash("sha256")
        .update(`${args.userId}:${args.requestKey}`)
        .digest("hex")
        .slice(0, 32);
      const bookingId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20)}`;
      return createBookingUnlocked({ ...args, requestHash, bookingId });
    },
  );
}
const payBooking = (args) =>
  withLock(pool, `booking:${args.bookingId}`, () => payBookingUnlocked(args));
const completeBookingPayment = (args) =>
  withLock(pool, `booking:${args.bookingId}`, () =>
    completeBookingPaymentUnlocked(args),
  );
const recordPaymentOutcome = (args) =>
  withLock(pool, `booking:${args.bookingId}`, () =>
    recordPaymentOutcomeUnlocked(args),
  );
const cancelBooking = (args) => cancelBookingUnlocked(args);

module.exports = {
  cancelBooking,
  getAdminStats,
  completeBookingPayment,
  createBooking,
  getBookingStatus,
  listBookings,
  payBooking,
  recordPaymentOutcome,
  simulateBookingPayment,
};
