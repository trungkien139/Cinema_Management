const crypto = require("crypto");
const express = require("express");
const net = require("net");
const { pool } = require("../../config/db");
const {
  buildPaymentUrl,
  formatVnPayDate,
  hasValidSignature,
  signParams,
} = require("./vnpay");

function paymentError(code, statusCode = 400, ipnCode = "99") {
  const error = new Error(code);
  error.code = code;
  error.statusCode = statusCode;
  error.ipnCode = ipnCode;
  return error;
}

function safeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer)
  );
}

function normalizeIp(address) {
  const firstAddress = String(address || "").split(",")[0].trim();
  const normalized = firstAddress.startsWith("::ffff:")
    ? firstAddress.slice(7)
    : firstAddress;
  return net.isIP(normalized) ? normalized : "127.0.0.1";
}

function createVnPayUrl(payment, booking, clientIp, env) {
  const params = {
    vnp_Version: "2.1.0",
    vnp_Command: "pay",
    vnp_TmnCode: env.vnPayTmnCode,
    vnp_Amount: String(payment.amount * 100),
    vnp_CurrCode: "VND",
    vnp_TxnRef: payment.provider_txn_ref,
    vnp_OrderInfo: "Cinema ticket booking",
    vnp_OrderType: "other",
    vnp_Locale: "vn",
    vnp_ReturnUrl: env.vnPayReturnUrl,
    vnp_IpAddr: normalizeIp(clientIp),
    vnp_CreateDate: formatVnPayDate(new Date()),
    vnp_ExpireDate: formatVnPayDate(new Date(booking.hold_expires_at)),
  };
  return buildPaymentUrl(params, env.vnPayPaymentUrl, env.vnPayHashSecret);
}

async function notifyBooking(env, endpoint, payload) {
  if (!env.internalServiceSecret) {
    throw paymentError("INTERNAL_SERVICE_SECRET_NOT_CONFIGURED", 503);
  }
  const response = await fetch(
    `${env.bookingServiceBaseUrl}/api/bookings/internal/${endpoint}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Service-Secret": env.internalServiceSecret,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    }
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw paymentError(
      result.error || `BOOKING_SERVICE_${response.status}`,
      response.status,
      response.status >= 500 ? "99" : "00"
    );
  }
  return result;
}

async function requestVnPayRefund(payment, params, env) {
  if (!params.vnp_TransactionNo || !params.vnp_PayDate) {
    throw paymentError("VNPAY_REFUND_DETAILS_MISSING", 409);
  }
  const requestId =
    payment.refund_request_id || crypto.randomUUID().replace(/-/g, "");
  const refundParams = {
    vnp_RequestId: requestId,
    vnp_Version: "2.1.0",
    vnp_Command: "refund",
    vnp_TmnCode: env.vnPayTmnCode,
    vnp_TransactionType: "02",
    vnp_TxnRef: payment.provider_txn_ref,
    vnp_Amount: String(payment.amount * 100),
    vnp_OrderInfo: "Refund expired cinema ticket booking",
    vnp_TransactionNo: params.vnp_TransactionNo,
    vnp_TransactionDate: params.vnp_PayDate,
    vnp_CreateBy: "cinema",
    vnp_CreateDate: formatVnPayDate(new Date()),
    vnp_IpAddr: "127.0.0.1",
  };

  await pool.query(
    `UPDATE payments SET status = 'REFUND_PENDING', refund_request_id = $2,
       processing_started_at = NULL, updated_at = NOW()
     WHERE payment_ref = $1 AND status IN ('PROCESSING', 'REFUND_PENDING')`,
    [payment.payment_ref, requestId]
  );

  const response = await fetch(env.vnPayRefundUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...refundParams,
      vnp_SecureHash: signParams(refundParams, env.vnPayHashSecret),
    }),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || !hasValidSignature(result, env.vnPayHashSecret)) {
    throw paymentError("VNPAY_REFUND_UNVERIFIED", 502);
  }
  if (result.vnp_ResponseCode !== "00") {
    throw paymentError("VNPAY_REFUND_FAILED", 502);
  }

  await pool.query(
    `UPDATE payments SET status = 'REFUNDED', refunded_at = NOW(),
       processing_started_at = NULL, updated_at = NOW()
     WHERE payment_ref = $1 AND status = 'REFUND_PENDING'`,
    [payment.payment_ref]
  );
  await notifyBooking(env, "payment-outcome", {
    bookingId: payment.booking_id,
    userId: payment.user_id,
    amount: payment.amount,
    paymentRef: payment.payment_ref,
    outcome: "REFUNDED",
  });
  return "REFUNDED";
}

async function processVnPayResult(params, env) {
  if (!hasValidSignature(params, env.vnPayHashSecret)) {
    throw paymentError("VNPAY_SIGNATURE_INVALID", 400, "97");
  }
  if (params.vnp_TmnCode !== env.vnPayTmnCode) {
    throw paymentError("VNPAY_MERCHANT_MISMATCH", 400, "97");
  }

  const paymentResult = await pool.query(
    `SELECT payment_ref, booking_id, user_id, amount, status,
       provider_txn_ref, provider_transaction_no, provider_paid_at,
       refund_request_id
     FROM payments WHERE provider = 'VNPAY' AND provider_txn_ref = $1`,
    [params.vnp_TxnRef]
  );
  if (!paymentResult.rowCount) {
    throw paymentError("PAYMENT_NOT_FOUND", 404, "01");
  }
  const payment = paymentResult.rows[0];
  if (
    params.vnp_Amount !== String(payment.amount * 100) ||
    params.vnp_OrderInfo !== "Cinema ticket booking"
  ) {
    throw paymentError("VNPAY_AMOUNT_OR_ORDER_MISMATCH", 409, "04");
  }

  const isPaid =
    params.vnp_ResponseCode === "00" && params.vnp_TransactionStatus === "00";

  if (
    isPaid &&
    (!/^\d+$/.test(params.vnp_TransactionNo || "") ||
      !/^\d{14}$/.test(params.vnp_PayDate || ""))
  ) {
    await pool.query(
      `UPDATE payments SET status = 'REVIEW', processing_started_at = NULL,
         updated_at = NOW()
       WHERE payment_ref = $1 AND status IN ('PENDING', 'PROCESSING')`,
      [payment.payment_ref]
    );
    await notifyBooking(env, "payment-outcome", {
      bookingId: payment.booking_id,
      userId: payment.user_id,
      amount: payment.amount,
      paymentRef: payment.payment_ref,
      outcome: "REVIEW",
    });
    return { bookingId: payment.booking_id, state: "REVIEW" };
  }

  if (!isPaid) {
    if (payment.status === "PENDING" || payment.status === "FAILED") {
      await pool.query(
        `UPDATE payments SET status = 'FAILED', updated_at = NOW()
         WHERE payment_ref = $1 AND status IN ('PENDING', 'FAILED')`,
        [payment.payment_ref]
      );
      await notifyBooking(env, "payment-outcome", {
        bookingId: payment.booking_id,
        userId: payment.user_id,
        amount: payment.amount,
        paymentRef: payment.payment_ref,
        outcome: "FAILED",
      });
      return { bookingId: payment.booking_id, state: "FAILED" };
    }
    return { bookingId: payment.booking_id, state: payment.status };
  }

  if (payment.status === "REFUNDED") {
    await notifyBooking(env, "payment-outcome", {
      bookingId: payment.booking_id,
      userId: payment.user_id,
      amount: payment.amount,
      paymentRef: payment.payment_ref,
      outcome: "REFUNDED",
    });
    return { bookingId: payment.booking_id, state: "REFUNDED" };
  }
  if (payment.status === "REVIEW") {
    await notifyBooking(env, "payment-outcome", {
      bookingId: payment.booking_id,
      userId: payment.user_id,
      amount: payment.amount,
      paymentRef: payment.payment_ref,
      outcome: "REVIEW",
    });
    return { bookingId: payment.booking_id, state: "REVIEW" };
  }
  if (payment.status === "REFUND_PENDING") {
    return { bookingId: payment.booking_id, state: "REFUND_PENDING" };
  }
  if (payment.status === "PAID") {
    return { bookingId: payment.booking_id, state: "PAID" };
  }

  const claimed = await pool.query(
    `UPDATE payments SET status = 'PROCESSING', processing_started_at = NOW(),
       provider_transaction_no = $2,
       provider_paid_at = TO_TIMESTAMP($3, 'YYYYMMDDHH24MISS'),
       updated_at = NOW()
     WHERE payment_ref = $1 AND (
       status IN ('PENDING', 'FAILED')
       OR (status = 'PROCESSING' AND processing_started_at < NOW() - INTERVAL '30 seconds')
     )
     RETURNING payment_ref`,
    [payment.payment_ref, params.vnp_TransactionNo || null, params.vnp_PayDate || null]
  );
  if (!claimed.rowCount) {
    const latest = await pool.query(
      "SELECT status FROM payments WHERE payment_ref = $1",
      [payment.payment_ref]
    );
    return {
      bookingId: payment.booking_id,
      state: latest.rows[0]?.status || "PROCESSING",
    };
  }

  const currentPayment = { ...payment, provider_transaction_no: params.vnp_TransactionNo };
  try {
    await notifyBooking(env, "payment-confirm", {
      bookingId: payment.booking_id,
      userId: payment.user_id,
      amount: payment.amount,
      paymentRef: payment.payment_ref,
    });
    await pool.query(
      `UPDATE payments SET status = 'PAID', processing_started_at = NULL,
         updated_at = NOW()
       WHERE payment_ref = $1 AND status = 'PROCESSING'`,
      [payment.payment_ref]
    );
    return { bookingId: payment.booking_id, state: "PAID" };
  } catch (error) {
    if (error.statusCode !== 409) throw error;

    try {
      const state = await requestVnPayRefund(currentPayment, params, env);
      return { bookingId: payment.booking_id, state };
    } catch (refundError) {
      await pool.query(
        `UPDATE payments SET status = 'REVIEW', processing_started_at = NULL,
           updated_at = NOW()
         WHERE payment_ref = $1 AND status IN ('PROCESSING', 'REFUND_PENDING')`,
        [payment.payment_ref]
      );
      await notifyBooking(env, "payment-outcome", {
        bookingId: payment.booking_id,
        userId: payment.user_id,
        amount: payment.amount,
        paymentRef: payment.payment_ref,
        outcome: "REVIEW",
      });
      return {
        bookingId: payment.booking_id,
        state: "REVIEW",
        refundError: refundError.code || "VNPAY_REFUND_FAILED",
      };
    }
  }
}

async function completeMockPayment({ bookingId, userId, paymentRef, outcome }, env) {
  if (env.paymentProvider !== "mock" || !env.allowMockPayments) {
    throw paymentError("MOCK_PAYMENTS_DISABLED", 403);
  }
  if (
    typeof bookingId !== "string" ||
    typeof userId !== "string" ||
    typeof paymentRef !== "string" ||
    !["SUCCESS", "FAILED", "CANCELLED"].includes(outcome)
  ) {
    throw paymentError("INVALID_SIMULATED_PAYMENT_REQUEST", 400);
  }

  const paymentResult = await pool.query(
    `SELECT payment_ref, booking_id, user_id, amount, status
     FROM payments
     WHERE booking_id = $1 AND payment_ref = $2 AND user_id = $3
       AND provider = 'MOCK'`,
    [bookingId, paymentRef, userId]
  );
  if (!paymentResult.rowCount) throw paymentError("PAYMENT_NOT_FOUND", 404);
  const payment = paymentResult.rows[0];
  if (payment.status === "PAID") return { status: "PAID" };
  if (payment.status === "FAILED") return { status: "FAILED" };
  if (!["PENDING", "PROCESSING"].includes(payment.status)) {
    throw paymentError("PAYMENT_NOT_RETRYABLE", 409);
  }

  if (outcome !== "SUCCESS") {
    await pool.query(
      `UPDATE payments SET status = 'FAILED', processing_started_at = NULL,
         updated_at = NOW()
       WHERE payment_ref = $1 AND status = 'PENDING'`,
      [paymentRef]
    );
    await notifyBooking(env, "payment-outcome", {
      bookingId,
      userId,
      amount: payment.amount,
      paymentRef,
      outcome: "FAILED",
    });
    return { status: "FAILED" };
  }

  const bookingResult = await pool.query(
    `SELECT booking_status, hold_expires_at
     FROM bookings WHERE booking_id = $1 AND user_id = $2`,
    [bookingId, userId]
  );
  if (
    !bookingResult.rowCount ||
    bookingResult.rows[0].booking_status !== "PAYING" ||
    new Date(bookingResult.rows[0].hold_expires_at) <= new Date()
  ) {
    await pool.query(
      `UPDATE payments SET status = 'FAILED', processing_started_at = NULL,
         updated_at = NOW()
       WHERE payment_ref = $1 AND status IN ('PENDING', 'PROCESSING')`,
      [paymentRef]
    );
    await notifyBooking(env, "payment-outcome", {
      bookingId,
      userId,
      amount: payment.amount,
      paymentRef,
      outcome: "FAILED",
    });
    return { status: "FAILED", reason: "HOLD_EXPIRED" };
  }

  await pool.query(
    `UPDATE payments SET status = 'PROCESSING', processing_started_at = NOW(),
       updated_at = NOW()
     WHERE payment_ref = $1 AND status IN ('PENDING', 'PROCESSING')`,
    [paymentRef]
  );
  try {
    await notifyBooking(env, "payment-confirm", {
      bookingId,
      userId,
      amount: payment.amount,
      paymentRef,
    });
  } catch (error) {
    if (error.statusCode !== 409) throw error;
    await pool.query(
      `UPDATE payments SET status = 'FAILED', processing_started_at = NULL,
         updated_at = NOW()
       WHERE payment_ref = $1 AND status = 'PROCESSING'`,
      [paymentRef]
    );
    await notifyBooking(env, "payment-outcome", {
      bookingId,
      userId,
      amount: payment.amount,
      paymentRef,
      outcome: "FAILED",
    });
    return { status: "FAILED", reason: error.code || "SEAT_CONFIRM_FAILED" };
  }

  await pool.query(
    `UPDATE payments SET status = 'PAID', processing_started_at = NULL,
       updated_at = NOW()
     WHERE payment_ref = $1 AND status = 'PROCESSING'`,
    [paymentRef]
  );
  return { status: "PAID" };
}

function createPaymentRouter(env) {
  const router = express.Router();

  router.post("/initiate", async (req, res) => {
    try {
      if (!env.internalServiceSecret) {
        return res.status(503).json({ error: "INTERNAL_SERVICE_SECRET_NOT_CONFIGURED" });
      }
      if (!safeEqual(req.get("X-Internal-Service-Secret"), env.internalServiceSecret)) {
        return res.status(401).json({ error: "UNAUTHORIZED" });
      }
      if (!["mock", "vnpay"].includes(env.paymentProvider)) {
        return res.status(503).json({ error: "PAYMENT_PROVIDER_NOT_SUPPORTED" });
      }
      if (env.paymentProvider === "mock" && !env.allowMockPayments) {
        return res.status(403).json({ error: "MOCK_PAYMENTS_DISABLED" });
      }
      if (
        env.paymentProvider === "vnpay" &&
        (!env.vnPayTmnCode || !env.vnPayHashSecret || !env.vnPayReturnUrl)
      ) {
        return res.status(503).json({ error: "VNPAY_NOT_CONFIGURED" });
      }

      const { bookingId, userId, amount, clientIp } = req.body || {};
      if (
        typeof bookingId !== "string" ||
        typeof userId !== "string" ||
        !Number.isSafeInteger(amount) ||
        amount <= 0
      ) {
        return res.status(400).json({ error: "INVALID_PAYMENT_REQUEST" });
      }

      const bookingResult = await pool.query(
        `SELECT booking_id, user_id, total_amount, booking_status, hold_expires_at
         FROM bookings WHERE booking_id = $1 AND user_id = $2`,
        [bookingId, userId]
      );
      if (!bookingResult.rowCount) {
        return res.status(404).json({ error: "BOOKING_NOT_FOUND" });
      }
      const booking = bookingResult.rows[0];
      if (
        booking.booking_status !== "PAYING" ||
        new Date(booking.hold_expires_at) <= new Date()
      ) {
        return res.status(409).json({ error: "BOOKING_NOT_PAYABLE" });
      }
      if (booking.total_amount !== amount) {
        return res.status(409).json({ error: "PAYMENT_AMOUNT_MISMATCH" });
      }

      let paymentResult = await pool.query(
        `SELECT payment_ref, booking_id, user_id, amount, status,
           provider, provider_txn_ref, expires_at
         FROM payments WHERE booking_id = $1`,
        [bookingId]
      );
      let created = false;
      if (paymentResult.rowCount) {
        const existing = paymentResult.rows[0];
        if (
          existing.user_id !== userId ||
          existing.amount !== amount ||
          existing.provider !== env.paymentProvider.toUpperCase() ||
          existing.status !== "PENDING" ||
          new Date(existing.expires_at) <= new Date()
        ) {
          return res.status(409).json({ error: "PAYMENT_NOT_RETRYABLE" });
        }
      } else {
        const paymentRef = crypto.randomUUID().replace(/-/g, "");
        paymentResult = await pool.query(
          `INSERT INTO payments
            (payment_ref, booking_id, user_id, amount, provider,
             provider_txn_ref, status, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'PENDING', $7)
           ON CONFLICT (booking_id) DO NOTHING
           RETURNING payment_ref, booking_id, user_id, amount, status,
             provider, provider_txn_ref, expires_at`,
          [
            paymentRef,
            bookingId,
            userId,
            amount,
            env.paymentProvider.toUpperCase(),
            paymentRef,
            booking.hold_expires_at,
          ]
        );
        created = paymentResult.rowCount > 0;
        if (!created) {
          paymentResult = await pool.query(
            `SELECT payment_ref, booking_id, user_id, amount, status,
               provider, provider_txn_ref, expires_at
             FROM payments WHERE booking_id = $1`,
            [bookingId]
          );
        }
      }

      const payment = paymentResult.rows[0];
      if (
        payment.provider !== env.paymentProvider.toUpperCase() ||
        payment.status !== "PENDING" ||
        new Date(payment.expires_at) <= new Date()
      ) {
        return res.status(409).json({ error: "PAYMENT_NOT_RETRYABLE" });
      }

      let paymentUrl;
      if (env.paymentProvider === "mock") {
        const checkoutUrl = new URL("/mock-payment", env.frontendUrl);
        checkoutUrl.searchParams.set("bookingId", bookingId);
        checkoutUrl.searchParams.set("paymentRef", payment.payment_ref);
        paymentUrl = checkoutUrl.toString();
      } else {
        paymentUrl = createVnPayUrl(payment, booking, clientIp, env);
      }

      return res.status(created ? 201 : 200).json({
        bookingId,
        paymentRef: payment.payment_ref,
        amount: payment.amount,
        status: payment.status,
        provider: payment.provider,
        paymentUrl,
      });
    } catch (error) {
      console.error("Payment initiation failed:", error.message);
      return res.status(error.statusCode || 500).json({
        error: error.code || "PAYMENT_INITIATION_FAILED",
      });
    }
  });

  router.post("/mock/complete", async (req, res) => {
    try {
      if (!env.internalServiceSecret) {
        return res.status(503).json({ error: "INTERNAL_SERVICE_SECRET_NOT_CONFIGURED" });
      }
      if (!safeEqual(req.get("X-Internal-Service-Secret"), env.internalServiceSecret)) {
        return res.status(401).json({ error: "UNAUTHORIZED" });
      }
      const result = await completeMockPayment(req.body || {}, env);
      return res.json(result);
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        error: error.code || "SIMULATED_PAYMENT_FAILED",
      });
    }
  });

  router.get("/vnpay/ipn", async (req, res) => {
    try {
      const result = await processVnPayResult(req.query, env);
      const stillProcessing = ["PROCESSING", "REFUND_PENDING"].includes(result.state);
      return res.json({
        RspCode: stillProcessing ? "99" : "00",
        Message: result.state,
      });
    } catch (error) {
      console.error("VNPay IPN processing failed:", error.code || error.message);
      return res.status(200).json({
        RspCode: error.ipnCode || "99",
        Message: error.code || "Processing failed",
      });
    }
  });

  router.get("/vnpay/return", async (req, res) => {
    const destination = new URL("/", env.frontendUrl);
    destination.searchParams.set("paymentReturn", "1");
    try {
      const result = await processVnPayResult(req.query, env);
      destination.searchParams.set("bookingId", result.bookingId);
    } catch (error) {
      console.error("VNPay return processing failed:", error.code || error.message);
      destination.searchParams.set("paymentReturn", "unverified");
    }
    return res.redirect(destination.toString());
  });

  return router;
}

module.exports = { createPaymentRouter };
