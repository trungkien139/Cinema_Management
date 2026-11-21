const crypto = require("crypto");
const axios = require("axios");
const Booking = require("./booking.model");
const { publishNotification } = require("../../config/kafka");

function buildIdempotencyKey({ bookingId, seatId, userId }) {
  return `${bookingId}-${seatId}-${userId}-${crypto.randomUUID()}`;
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
  seatPrice,
}) {
  if (!userId || !movieTitle || !showtimeId || !showtimeLabel) {
    throw new Error("BOOKING_DETAILS_REQUIRED");
  }

  if (!Array.isArray(seatIds) || seatIds.length === 0) {
    throw new Error("SEATS_REQUIRED");
  }

  if (new Set(seatIds).size !== seatIds.length) {
    throw new Error("DUPLICATE_SEATS");
  }

  if (!Number.isFinite(seatPrice) || seatPrice <= 0) {
    throw new Error("INVALID_SEAT_PRICE");
  }

  const bookingId = crypto.randomUUID();
  const holdIds = [];
  let holdExpiresAt = null;

  try {
    for (const seatId of seatIds) {
      const hold = await axios.post(
        `${env.seatServiceBaseUrl}/api/seats/hold`,
        { showtimeId, seatId, userId },
        {
          headers: {
            "Idempotency-Key": buildIdempotencyKey({ bookingId, seatId, userId }),
          },
        }
      );

      holdIds.push(hold.data.holdId);
      if (!holdExpiresAt || new Date(hold.data.expiresAt) < holdExpiresAt) {
        holdExpiresAt = new Date(hold.data.expiresAt);
      }
    }

    const booking = await Booking.create({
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
      totalAmount: seatIds.length * seatPrice,
      holdIds,
      holdExpiresAt,
      bookingStatus: "PENDING_PAYMENT",
      paymentStatus: "UNPAID",
    });

    return booking;
  } catch (error) {
    await Promise.allSettled(
      holdIds.map((holdId) =>
        axios.post(`${env.seatServiceBaseUrl}/api/seats/release`, { holdId, userId })
      )
    );
    throw error;
  }
}

async function payBooking({ env, bookingId, userId, paymentMethod }) {
  const booking = await Booking.findOne({ bookingId, userId });
  if (!booking) {
    throw new Error("BOOKING_NOT_FOUND");
  }

  if (booking.paymentStatus === "PAID") {
    return booking;
  }

  try {
    const payment = await axios.post(`${env.paymentServiceBaseUrl}/api/payments/charge`, {
      bookingId,
      amount: booking.totalAmount,
      userId,
      paymentMethod,
    });

    for (const holdId of booking.holdIds) {
      await axios.post(`${env.seatServiceBaseUrl}/api/seats/confirm`, {
        holdId,
        userId,
      });
    }

    const updated = await Booking.update(bookingId, {
      bookingStatus: "BOOKED",
      paymentStatus: "PAID",
      paymentRef: payment.data.paymentRef,
      paymentMethod: payment.data.paymentMethod,
    });

    publishNotification({
      event: "BOOKING_PAID",
      channel: "EMAIL",
      to: userId,
      bookingId: updated.bookingId,
      movieTitle: updated.movieTitle,
      showtimeId: updated.showtimeId,
      showtimeLabel: updated.showtimeLabel,
      seatIds: updated.seatIds,
      totalAmount: updated.totalAmount,
      paymentRef: updated.paymentRef,
      title: `Booking Confirmed: ${updated.movieTitle}`,
      content: `Seats ${updated.seatIds.join(", ")} for ${updated.movieTitle} (${updated.showtimeLabel}) have been booked.`,
    }).catch(() => {});

    return updated;
  } catch (error) {
    await Booking.update(bookingId, { bookingStatus: "FAILED" });
    throw error;
  }
}

async function listBookings({ userId }) {
  return Booking.findByUser(userId);
}

async function cancelBooking({ env, bookingId, userId }) {
  const booking = await Booking.findOne({ bookingId, userId });
  if (!booking) throw new Error("BOOKING_NOT_FOUND");
  if (booking.bookingStatus === "CANCELLED") return booking;

  const patch = {
    bookingStatus: "CANCELLED",
    holdIds: [],
    holdExpiresAt: null,
  };

  if (booking.paymentStatus === "PAID") {
    if (!booking.paymentRef) throw new Error("PAYMENT_REFERENCE_MISSING");
    const refund = await axios.post(`${env.paymentServiceBaseUrl}/api/payments/refund`, {
      bookingId,
      paymentRef: booking.paymentRef,
      amount: booking.totalAmount,
    });
    patch.paymentStatus = "REFUNDED";
    patch.refundRef = refund.data.refundRef;
    patch.refundedAt = refund.data.refundedAt;
  }

  if (patch.paymentStatus === "REFUNDED") {
    await Promise.all(
      booking.seatIds.map((seatId) =>
        axios.post(`${env.seatServiceBaseUrl}/api/seats/release-booked`, {
          showtimeId: booking.showtimeId,
          seatId,
          userId,
        })
      )
    );
  } else {
    await Promise.all(
      booking.holdIds.map((holdId) =>
        axios.post(`${env.seatServiceBaseUrl}/api/seats/release`, { holdId, userId })
      )
    );
  }

  const updated = await Booking.update(bookingId, patch);

  publishNotification({
    event: "BOOKING_CANCELLED",
    channel: "EMAIL",
    to: userId,
    bookingId: updated.bookingId,
    movieTitle: updated.movieTitle,
    showtimeId: updated.showtimeId,
    seatIds: updated.seatIds,
    refundRef: updated.refundRef,
    title: `Booking Cancelled: ${updated.movieTitle}`,
    content: `Booking ${updated.bookingId} for ${updated.movieTitle} has been cancelled.`,
  }).catch(() => {});

  return updated;
}

async function getAdminStats() {
  return Booking.getAdminStats();
}

module.exports = { createBooking, payBooking, listBookings, cancelBooking, getAdminStats };
