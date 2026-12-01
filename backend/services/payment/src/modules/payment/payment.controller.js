const { postInternal } = require("../../../../../shared/http-client");
const { safeEqual } = require("../../../../../shared/security");
const crypto = require("crypto");
const express = require("express");
const net = require("net");
const { pool } = require("../../config/db");
const {
  buildPaymentUrl,
  formatVnPayDate,
  hasValidSignature,
  signRefundRequest,
  hasValidRefundResponse,
} = require("./vnpay");

async function bookingContext(env, bookingId, userId) {
  if (require("../../../../../shared/domains").enabled()) {
    const { booking } = await require("../../../../../shared/domains").call(
      "booking",
      "booking-context",
      { bookingId, userId },
      env,
    );
    return { rowCount: booking ? 1 : 0, rows: booking ? [booking] : [] };
  }
  return pool.query(
    "SELECT * FROM bookings WHERE booking_id=$1 AND user_id=$2",
    [bookingId, userId],
  );
}

function paymentError(code, statusCode = 400, ipnCode = "99") {
  const error = new Error(code);
  error.code = code;
  error.statusCode = statusCode;
  error.ipnCode = ipnCode;
  return error;
}

function normalizeIp(address) {
  const firstAddress = String(address || "")
    .split(",")[0]
    .trim();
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
    vnp_CreateDate: formatVnPayDate(new Date(payment.created_at)),
    vnp_ExpireDate: formatVnPayDate(new Date(booking.hold_expires_at)),
  };
  return buildPaymentUrl(params, env.vnPayPaymentUrl, env.vnPayHashSecret);
}

async function notifyBooking(env, endpoint, payload) {
  if (!env.internalServiceSecret) {
    throw paymentError("INTERNAL_SERVICE_SECRET_NOT_CONFIGURED", 503);
  }
  try {
    const { data } = await postInternal(
      env,
      `${env.bookingServiceBaseUrl}/api/bookings/internal/${endpoint}`,
      payload,
      { service: "BOOKING", timeoutMs: 10000 },
    );
    return data;
  } catch (error) {
    const status = error.response?.status || error.statusCode || 503;
    throw paymentError(
      error.response?.data?.error || error.message,
      status,
      status >= 500 ? "99" : "00",
    );
  }
}

async function requestVnPayRefund(payment, params, env) {
  if (!params.vnp_TransactionNo || !payment.created_at) {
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
    // Refunds reference the original pay request date, not the bank pay date.
    vnp_TransactionDate: formatVnPayDate(new Date(payment.created_at)),
    vnp_CreateBy: "cinema",
    vnp_CreateDate: formatVnPayDate(new Date()),
    vnp_IpAddr: "127.0.0.1",
  };

  await pool.query(
    `UPDATE payments SET status = 'REFUND_PENDING', refund_request_id = $2,
       processing_started_at = NULL, updated_at = NOW()
     WHERE payment_ref = $1 AND status IN ('PROCESSING', 'REFUND_PENDING')`,
    [payment.payment_ref, requestId],
  );

  const response = await fetch(env.vnPayRefundUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...refundParams,
      vnp_SecureHash: signRefundRequest(refundParams, env.vnPayHashSecret),
    }),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => null);
  if (
    !response.ok ||
    !result ||
    !hasValidRefundResponse(result, env.vnPayHashSecret) ||
    result.vnp_TmnCode !== env.vnPayTmnCode ||
    result.vnp_TxnRef !== payment.provider_txn_ref ||
    result.vnp_Amount !== String(payment.amount * 100) ||
    result.vnp_TransactionType !== '02'
  ) {
    throw paymentError("VNPAY_REFUND_UNVERIFIED", 502);
  }
  if (result.vnp_ResponseCode !== "00") {
    throw paymentError("VNPAY_REFUND_FAILED", 502);
  }
  // Accepted refund requests may still be processing at VNPay/the bank.
  // Preserve REFUND_PENDING for operator reconciliation, never claim money
  // was returned based only on the API acceptance code.
  if (result.vnp_TransactionStatus !== '00') {
    throw paymentError('VNPAY_REFUND_PENDING_REVIEW',409);
  }

  await pool.query(
    `UPDATE payments SET status = 'REFUNDED', refunded_at = NOW(),
       processing_started_at = NULL, updated_at = NOW()
     WHERE payment_ref = $1 AND status = 'REFUND_PENDING'`,
    [payment.payment_ref],
  );
  await notifyBooking(env, "payment-outcome", {
    bookingId: payment.booking_id,
    userId: payment.user_id,
    amount: Number(payment.amount),
    paymentRef: payment.payment_ref,
    outcome: "REFUNDED",
  });
  return "REFUNDED";
}

async function loadVerifiedVnPayPayment(params, env) {
  if (!hasValidSignature(params, env.vnPayHashSecret)) {
    throw paymentError("VNPAY_SIGNATURE_INVALID", 400, "97");
  }
  if (params.vnp_TmnCode !== env.vnPayTmnCode) {
    throw paymentError("VNPAY_MERCHANT_MISMATCH", 400, "97");
  }

  const paymentResult = await pool.query(
    `SELECT payment_ref, booking_id, user_id, amount, status,
       provider_txn_ref, provider_transaction_no, provider_paid_at,
       refund_request_id, created_at
     FROM payments WHERE provider = 'VNPAY' AND provider_txn_ref = $1`,
    [params.vnp_TxnRef],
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
  return payment;
}

async function processVnPayResult(params, env) {
  const payment=await loadVerifiedVnPayPayment(params,env);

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
      [payment.payment_ref],
    );
    await notifyBooking(env, "payment-outcome", {
      bookingId: payment.booking_id,
      userId: payment.user_id,
      amount: Number(payment.amount),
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
        [payment.payment_ref],
      );
      await notifyBooking(env, "payment-outcome", {
        bookingId: payment.booking_id,
        userId: payment.user_id,
        amount: Number(payment.amount),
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
      amount: Number(payment.amount),
      paymentRef: payment.payment_ref,
      outcome: "REFUNDED",
    });
    return { bookingId: payment.booking_id, state: "REFUNDED" };
  }
  if (payment.status === "REVIEW") {
    await notifyBooking(env, "payment-outcome", {
      bookingId: payment.booking_id,
      userId: payment.user_id,
      amount: Number(payment.amount),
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
       provider_paid_at = TO_TIMESTAMP($3 || '+07:00', 'YYYYMMDDHH24MISSTZH:TZM'),
       provider_payload = $4, updated_at = NOW()
     WHERE payment_ref = $1 AND (
       status IN ('PENDING', 'FAILED')
       OR (status = 'PROCESSING' AND processing_started_at < NOW() - INTERVAL '30 seconds')
     )
     RETURNING payment_ref`,
    [
      payment.payment_ref,
      params.vnp_TransactionNo || null,
      params.vnp_PayDate || null,
      params,
    ],
  );
  if (!claimed.rowCount) {
    const latest = await pool.query(
      "SELECT status FROM payments WHERE payment_ref = $1",
      [payment.payment_ref],
    );
    return {
      bookingId: payment.booking_id,
      state: latest.rows[0]?.status || "PROCESSING",
    };
  }

  const currentPayment = {
    ...payment,
    provider_transaction_no: params.vnp_TransactionNo,
  };
  try {
    await notifyBooking(env, "payment-confirm", {
      bookingId: payment.booking_id,
      userId: payment.user_id,
      amount: Number(payment.amount),
      paymentRef: payment.payment_ref,
    });
    await pool.query(
      `UPDATE payments SET status = 'PAID', processing_started_at = NULL,
         updated_at = NOW()
       WHERE payment_ref = $1 AND status = 'PROCESSING'`,
      [payment.payment_ref],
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
        [payment.payment_ref],
      );
      await notifyBooking(env, "payment-outcome", {
        bookingId: payment.booking_id,
        userId: payment.user_id,
        amount: Number(payment.amount),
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

async function completeMockPayment(
  { bookingId, userId, paymentRef, outcome },
  env,
) {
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
    `SELECT payment_ref, booking_id, user_id, amount, status, requested_outcome
     FROM payments
     WHERE booking_id = $1 AND payment_ref = $2 AND user_id = $3
       AND provider = 'MOCK'`,
    [bookingId, paymentRef, userId],
  );
  if (!paymentResult.rowCount) throw paymentError("PAYMENT_NOT_FOUND", 404);
  const payment = paymentResult.rows[0];
  if (payment.status === "PAID") return { status: "PAID" };
  if (payment.status === "FAILED") return { status: "FAILED" };
  if (!["PENDING", "PROCESSING"].includes(payment.status)) {
    throw paymentError("PAYMENT_NOT_RETRYABLE", 409);
  }

  if (payment.requested_outcome && payment.requested_outcome !== outcome)
    throw paymentError("PAYMENT_OUTCOME_ALREADY_CLAIMED", 409);
  const claimed = await pool.query(
    `UPDATE payments SET status = 'PROCESSING', requested_outcome = COALESCE(requested_outcome, $2), processing_started_at = NOW(), updated_at = NOW()
     WHERE payment_ref = $1 AND (status = 'PENDING' OR
       (status = 'PROCESSING' AND processing_started_at < NOW() - INTERVAL '30 seconds'))
     RETURNING payment_ref`,
    [paymentRef, outcome],
  );
  if (!claimed.rowCount) throw paymentError("PAYMENT_PROCESSING", 409);
  if (outcome !== "SUCCESS") {
    await notifyBooking(env, "payment-outcome", {
      bookingId,
      userId,
      amount: Number(payment.amount),
      paymentRef,
      outcome: "FAILED",
    });
    await pool.query(
      `UPDATE payments SET status = 'FAILED', processing_started_at = NULL,
      updated_at = NOW() WHERE payment_ref = $1 AND status = 'PROCESSING'`,
      [paymentRef],
    );
    return { status: "FAILED" };
  }

  const bookingResult = await bookingContext(env, bookingId, userId);
  if (
    !bookingResult.rowCount ||
    !(
      (bookingResult.rows[0].booking_status === "BOOKED" &&
        bookingResult.rows[0].payment_status === "PAID" &&
        bookingResult.rows[0].payment_ref === paymentRef) ||
      bookingResult.rows[0].booking_status === "PAYING"
    )
  ) {
    await pool.query(
      `UPDATE payments SET status = 'FAILED', processing_started_at = NULL,
         updated_at = NOW()
       WHERE payment_ref = $1 AND status IN ('PENDING', 'PROCESSING')`,
      [paymentRef],
    );
    await notifyBooking(env, "payment-outcome", {
      bookingId,
      userId,
      amount: Number(payment.amount),
      paymentRef,
      outcome: "FAILED",
    });
    return { status: "FAILED", reason: "HOLD_EXPIRED" };
  }

  try {
    await notifyBooking(env, "payment-confirm", {
      bookingId,
      userId,
      amount: Number(payment.amount),
      paymentRef,
    });
  } catch (error) {
    if (error.statusCode !== 409) throw error;
    await pool.query(
      `UPDATE payments SET status = 'FAILED', processing_started_at = NULL,
         updated_at = NOW()
       WHERE payment_ref = $1 AND status = 'PROCESSING'`,
      [paymentRef],
    );
    await notifyBooking(env, "payment-outcome", {
      bookingId,
      userId,
      amount: Number(payment.amount),
      paymentRef,
      outcome: "FAILED",
    });
    return { status: "FAILED", reason: error.code || "SEAT_CONFIRM_FAILED" };
  }

  await pool.query(
    `UPDATE payments SET status = 'PAID', processing_started_at = NULL,
       updated_at = NOW()
     WHERE payment_ref = $1 AND status = 'PROCESSING'`,
    [paymentRef],
  );
  return { status: "PAID" };
}

async function reconcilePayment(paymentRef, env) {
  const { rows } = await pool.query(
    "SELECT *,processing_started_at::text AS processing_version FROM payments WHERE payment_ref = $1",
    [paymentRef],
  );
  const p = rows[0];
  if (!p) throw paymentError("PAYMENT_NOT_FOUND", 404);
  const payload = {
    bookingId: p.booking_id,
    userId: p.user_id,
    amount: Number(p.amount),
    paymentRef,
  };
  if (p.status === "PAID")
    return notifyBooking(env, "payment-confirm", payload);
  if (p.status === "REFUNDED")
    return notifyBooking(env, "payment-outcome", {
      ...payload,
      outcome: "REFUNDED",
    });
  if (p.status === "FAILED")
    return notifyBooking(env, "payment-outcome", {
      ...payload,
      outcome: "FAILED",
    });
  if (p.status === "PROCESSING") {
    if (p.provider === "MOCK" && p.requested_outcome)
      return completeMockPayment(
        { ...payload, outcome: p.requested_outcome },
        env,
      );
    if (p.provider === "VNPAY" && p.provider_payload)
      return processVnPayResult(p.provider_payload, env);
  }
  if (
    p.status === "PROCESSING" &&
    new Date(p.processing_started_at).getTime() < Date.now() - 30000
  ) {
    // No durable provider result/intent exists: repeated polling cannot decide money safely.
    const reviewed = await pool.query(
      `UPDATE payments SET status='REVIEW',updated_at=NOW()
      WHERE payment_ref=$1 AND status='PROCESSING' AND processing_started_at IS NOT DISTINCT FROM $2::timestamptz RETURNING payment_ref`,
      [paymentRef, p.processing_version],
    );
    if (reviewed.rowCount) throw paymentError("PROVIDER_REVIEW_REQUIRED", 409);
  }
  if (["REVIEW", "REFUND_PENDING"].includes(p.status))
    throw paymentError("PROVIDER_REVIEW_REQUIRED", 409);
  return { status: p.status };
}

function createPaymentRouter(env) {
  const router = express.Router();

  router.post(
    "/reconcile",
    require("../../../../../shared/security").requireInternal(env),
    async (req, res) => {
      try {
        res.json(await reconcilePayment(req.body?.paymentRef, env));
      } catch (error) {
        res
          .status(error.statusCode || 503)
          .json({ error: error.code || error.message });
      }
    },
  );

  router.post("/refund", async (req, res) => {
    try {
      if (
        !env.internalServiceSecret ||
        !safeEqual(
          req.get("X-Internal-Service-Secret"),
          env.internalServiceSecret,
        )
      ) {
        return res.status(401).json({ error: "UNAUTHORIZED" });
      }
      const { bookingId, userId, paymentRef } = req.body || {};
      const ownership = require("../../../../../shared/domains").enabled();
      if (
        ownership &&
        (await bookingContext(env, bookingId, userId)).rows[0]
          ?.booking_status !== "CANCELLING"
      )
        throw paymentError("BOOKING_NOT_CANCELLING", 409);
      const result = ownership
        ? await pool.query(
            "SELECT * FROM payments WHERE booking_id=$1 AND user_id=$2 AND payment_ref=$3",
            [bookingId, userId, paymentRef],
          )
        : await pool.query(
            `SELECT p.* FROM payments p JOIN bookings b ON b.booking_id::text = p.booking_id::text
        WHERE p.booking_id = $1 AND p.user_id = $2 AND p.payment_ref = $3 AND b.booking_status = 'CANCELLING'`,
            [bookingId, userId, paymentRef],
          );
      if (!result.rowCount) throw paymentError("PAYMENT_NOT_FOUND", 404);
      const payment = result.rows[0];
      if (payment.status === "REFUNDED")
        return res.json({
          status: "REFUNDED",
          refundRef: payment.refund_request_id,
        });
      if (payment.status !== "PAID")
        throw paymentError("REFUND_REQUIRES_REVIEW", 409);
      if (payment.provider === "MOCK") {
        if (!env.allowMockPayments)
          throw paymentError("MOCK_PAYMENTS_DISABLED", 403);
        const refund = await pool.query(
          `UPDATE payments SET status = 'REFUNDED',
          refund_request_id = COALESCE(refund_request_id, $2), refunded_at = NOW(), updated_at = NOW()
          WHERE payment_ref = $1 AND status IN ('PAID', 'REFUNDED') RETURNING refund_request_id`,
          [paymentRef, crypto.randomUUID()],
        );
        if (!refund.rowCount) throw paymentError("REFUND_REQUIRES_REVIEW", 409);
        return res.json({
          status: "REFUNDED",
          refundRef: refund.rows[0].refund_request_id,
        });
      }
      // A provider refund is claimed once; an ambiguous result requires reconciliation.
      const refundId = crypto.randomUUID().replace(/-/g, "");
      const claim = await pool.query(
        `UPDATE payments SET status = 'REFUND_PENDING', refund_request_id = $2,
        updated_at = NOW() WHERE payment_ref = $1 AND status = 'PAID' RETURNING payment_ref`,
        [paymentRef, refundId],
      );
      if (!claim.rowCount) throw paymentError("REFUND_REQUIRES_REVIEW", 409);
      if (!payment.provider_paid_at)
        throw paymentError("VNPAY_REFUND_DETAILS_MISSING", 409);
      await requestVnPayRefund(
        { ...payment, refund_request_id: refundId },
        {
          vnp_TransactionNo: payment.provider_transaction_no,
          vnp_PayDate: formatVnPayDate(new Date(payment.provider_paid_at)),
        },
        env,
      );
      return res.json({ status: "REFUNDED", refundRef: refundId });
    } catch (error) {
      return res
        .status(error.statusCode || 503)
        .json({ error: error.code || "REFUND_FAILED" });
    }
  });

  router.post("/initiate", async (req, res) => {
    try {
      if (!env.internalServiceSecret) {
        return res
          .status(503)
          .json({ error: "INTERNAL_SERVICE_SECRET_NOT_CONFIGURED" });
      }
      if (
        !safeEqual(
          req.get("X-Internal-Service-Secret"),
          env.internalServiceSecret,
        )
      ) {
        return res.status(401).json({ error: "UNAUTHORIZED" });
      }
      if (!["mock", "vnpay"].includes(env.paymentProvider)) {
        return res
          .status(503)
          .json({ error: "PAYMENT_PROVIDER_NOT_SUPPORTED" });
      }
      if (env.paymentProvider === "mock" && !env.allowMockPayments) {
        return res.status(403).json({ error: "MOCK_PAYMENTS_DISABLED" });
      }
      if (
        env.paymentProvider === "vnpay" &&
        require('../../../../../shared/payment-provider-config').vnpayConfigurationIssues(env).length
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

      const bookingResult = await bookingContext(env, bookingId, userId);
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
      if (Number(booking.total_amount) !== amount) {
        return res.status(409).json({ error: "PAYMENT_AMOUNT_MISMATCH" });
      }

      let paymentResult = await pool.query(
        `SELECT payment_ref, booking_id, user_id, amount, status,
           provider, provider_txn_ref, expires_at, created_at
         FROM payments WHERE booking_id = $1`,
        [bookingId],
      );
      let created = false;
      if (paymentResult.rowCount) {
        const existing = paymentResult.rows[0];
        if (
          existing.user_id !== userId ||
          Number(existing.amount) !== amount ||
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
             provider, provider_txn_ref, expires_at, created_at`,
          [
            paymentRef,
            bookingId,
            userId,
            amount,
            env.paymentProvider.toUpperCase(),
            paymentRef,
            booking.hold_expires_at,
          ],
        );
        created = paymentResult.rowCount > 0;
        if (!created) {
          paymentResult = await pool.query(
            `SELECT payment_ref, booking_id, user_id, amount, status,
               provider, provider_txn_ref, expires_at, created_at
             FROM payments WHERE booking_id = $1`,
            [bookingId],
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
        amount: Number(payment.amount),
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
        return res
          .status(503)
          .json({ error: "INTERNAL_SERVICE_SECRET_NOT_CONFIGURED" });
      }
      if (
        !safeEqual(
          req.get("X-Internal-Service-Secret"),
          env.internalServiceSecret,
        )
      ) {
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
      const stillProcessing = ["PROCESSING", "REFUND_PENDING"].includes(
        result.state,
      );
      return res.json({
        RspCode: stillProcessing ? "99" : "00",
        Message: result.state,
      });
    } catch (error) {
      console.error(
        "VNPay IPN processing failed:",
        error.code || error.message,
      );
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
      // Browser Return is display/navigation only. The signed server IPN
      // remains the authoritative path that commits the payment result.
      const payment = await loadVerifiedVnPayPayment(req.query, env);
      destination.searchParams.set("bookingId", payment.booking_id);
    } catch (error) {
      console.error(
        "VNPay return processing failed:",
        error.code || error.message,
      );
      destination.searchParams.set("paymentReturn", "unverified");
    }
    return res.redirect(destination.toString());
  });

  return router;
}

module.exports = { createPaymentRouter, reconcilePayment };
