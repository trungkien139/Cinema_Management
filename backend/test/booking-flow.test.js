const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

// Run only against a dedicated test database and Redis instance.
const enabled = Boolean(
  process.env.CINEMA_TEST_DATABASE_URL && process.env.CINEMA_TEST_REDIS_URL,
);
test(
  "merged account, booking, payment and seat flows",
  { skip: !enabled },
  async (t) => {
    process.env.DATABASE_URL = process.env.CINEMA_TEST_DATABASE_URL;
    process.env.REDIS_URI = process.env.CINEMA_TEST_REDIS_URL;
    const express = require("express");
    const Redis = require("ioredis");
    const { pool } = require("../services/booking-order/src/config/db");
    const catalogDb = require("../services/catalog/src/config/db");
    await catalogDb.connectDb(process.env.DATABASE_URL);
    const seatPool = require("../services/seat-management/src/config/db").pool;
    const paymentPool = require("../services/payment/src/config/db").pool;
    const redis = new Redis(process.env.CINEMA_TEST_REDIS_URL);
    const servers = [];
    t.after(async () => {
      await Promise.all(
        servers.map(
          (server) => new Promise((resolve) => server.close(resolve)),
        ),
      );
      await redis.quit();
      await require("../shared/transaction").closeLocks(pool);
      await Promise.all([
        pool.end(),
        seatPool.end(),
        paymentPool.end(),
        catalogDb.getPool().end(),
      ]);
    });
    await require("../services/booking-order/src/config/migrations").ensureBookingSchema(
      pool,
    );
    await require("../services/payment/src/modules/payment/payment.migrations").ensurePaymentSchema(
      paymentPool,
    );
    const env = {
      ...require("../services/booking-order/src/config/env"),
      internalServiceSecret: crypto.randomUUID(),
      paymentProvider: "mock",
      allowMockPayments: true,
      frontendUrl: "http://localhost:5173",
      seatHoldMinutes: 5,
      lockTtlMs: 10000,
    };
    async function listen(path, router) {
      const app = express();
      app.use(express.json());
      app.use(path, router);
      const server = await new Promise((resolve) => {
        const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
      });
      servers.push(server);
      return `http://127.0.0.1:${server.address().port}`;
    }
    const broadcast = [];
    const seatContext = {
      env,
      redis: { commandClient: redis },
      realtimePublisher: { broadcast: async (event) => broadcast.push(event) },
    };
    env.seatServiceBaseUrl = await listen(
      "/api/seats",
      require("../services/seat-management/src/modules/seat/seat.controller").createSeatRouter(
        seatContext,
      ),
    );
    env.paymentServiceBaseUrl = await listen(
      "/api/payments",
      require("../services/payment/src/modules/payment/payment.controller").createPaymentRouter(
        env,
      ),
    );
    env.bookingServiceBaseUrl = await listen(
      "/api/bookings",
      require("../services/booking-order/src/modules/booking/booking.controller").createBookingRouter(
        env,
      ),
    );
    const catalogUrl = await listen(
      "/api/catalog",
      require("../services/catalog/src/modules/catalog/catalog.controller").createCatalogRouter(
        env,
      ),
    );
    const authUrl = await listen(
      "/api/auth",
      require("../services/booking-order/src/modules/auth.controller").createAuthRouter(),
    );
    const auth = require("../services/booking-order/src/modules/auth.service");
    const booking = require("../services/booking-order/src/modules/booking/booking.service");
    let session;
    async function request(base, path, body, method = "POST", headers = {}) {
      if (base === env.seatServiceBaseUrl && method !== "GET")
        headers = {
          ...headers,
          "X-Internal-Service-Secret": env.internalServiceSecret,
        };
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, data: await response.json() };
    }
    const runId = crypto.randomUUID();
    await pool.query(
      "INSERT INTO movies(movie_id,title,genre,rating,poster,showtime_key) VALUES($1,'Regression','Drama','8','poster',$1)",
      [runId],
    );
    await pool.query(
      "INSERT INTO showtimes(showtime_id,movie_id,movie_title,showtime_key,label,starts_at,seat_price) VALUES($1,$1,'Regression',$1,'20:00',NOW()+INTERVAL '1 day',150000)",
      [runId],
    );
    const details = (seatIds) => ({
      env,
      userId: session.user.id,
      movieTitle: "Conflict regression",
      showtimeId: runId,
      showtimeLabel: "20:00",
      showDate: 21,
      showMonth: 11,
      showYear: 2026,
      seatIds,
    });
    const bearer = () => ({ Authorization: `Bearer ${session.accessToken}` });
    let paid;

    await t.test(
      "register once, retain profile and rotate refresh tokens once",
      async () => {
        session = await auth.registerUser({
          fullName: "Merge Test",
          email: `${runId}@example.test`,
          password: "secret123",
        });
        const count = await pool.query(
          "SELECT count(*)::int AS count FROM users WHERE id = $1",
          [session.user.id],
        );
        assert.equal(count.rows[0].count, 1);
        await assert.rejects(
          auth.loginUser({ email: session.user.email, password: "wrong" }),
          /Invalid email/,
        );
        await auth.updateProfile({
          userId: session.user.id,
          fullName: "Updated Test",
          phone: "0901234567",
        });
        const me = await request(
          authUrl,
          "/api/auth/me",
          undefined,
          "GET",
          bearer(),
        );
        assert.equal(me.data.user.fullName, "Updated Test");
        assert.equal(me.data.user.active, true);
        const refreshes = await Promise.allSettled(
          Array.from({ length: 20 }, () =>
            auth.refreshTokens({ refreshToken: session.refreshToken }),
          ),
        );
        assert.equal(
          refreshes.filter((result) => result.status === "fulfilled").length,
          1,
        );
      },
    );

    await t.test(
      "internal callbacks use service authentication; public routes require JWT",
      async () => {
        assert.equal(
          (
            await request(
              env.bookingServiceBaseUrl,
              "/api/bookings/",
              undefined,
              "GET",
            )
          ).status,
          401,
        );
        assert.equal(
          (
            await request(
              env.bookingServiceBaseUrl,
              "/api/bookings/internal/payment-confirm",
              {},
            )
          ).status,
          401,
        );
        assert.equal(
          (
            await request(
              env.bookingServiceBaseUrl,
              "/api/bookings/internal/payment-confirm",
              {},
              "POST",
              { "X-Internal-Service-Secret": env.internalServiceSecret },
            )
          ).status,
          400,
        );
      },
    );

    await t.test(
      "seat writes require internal credentials and validate the catalog",
      async () => {
        const denied = await fetch(`${env.seatServiceBaseUrl}/api/seats/hold`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            showtimeId: runId,
            seatId: "A1",
            userId: session.user.id,
          }),
        });
        assert.equal(denied.status, 401);
        await assert.rejects(
          booking.createBooking(details(["Z99"])),
          /SEAT_OUTSIDE_ROOM/,
        );
        await assert.rejects(
          booking.createBooking({
            ...details(["A1"]),
            showtimeId: crypto.randomUUID(),
          }),
          /SHOWTIME_NOT_AVAILABLE/,
        );
        await pool.query(
          "UPDATE showtimes SET active = FALSE WHERE showtime_id = $1",
          [runId],
        );
        await assert.rejects(
          booking.createBooking(details(["E2"])),
          /SHOWTIME_NOT_AVAILABLE/,
        );
        await pool.query(
          "UPDATE showtimes SET active = TRUE, starts_at = NOW() - INTERVAL '1 day' WHERE showtime_id = $1",
          [runId],
        );
        await assert.rejects(
          booking.createBooking(details(["E2"])),
          /SHOWTIME_NOT_AVAILABLE/,
        );
        await pool.query(
          "UPDATE showtimes SET starts_at = NOW() + INTERVAL '1 day' WHERE showtime_id = $1",
          [runId],
        );
        const priced = await booking.createBooking({
          ...details(["E2"]),
          seatPrice: 1,
          movieTitle: "Forged",
        });
        assert.equal(priced.totalAmount, 150000);
        assert.equal(priced.movieTitle, "Regression");
        await booking.cancelBooking({
          env,
          bookingId: priced.bookingId,
          userId: session.user.id,
        });
      },
    );

    await t.test(
      "partial booking failure releases the holds already acquired",
      async () => {
        const occupied = await booking.createBooking(details(["C1"]));
        await assert.rejects(
          booking.createBooking(details(["C2", "C1"])),
          /SEAT_UNAVAILABLE/,
        );
        const seat = await pool.query(
          "SELECT status FROM seats WHERE showtime_id = $1 AND seat_id = 'C2'",
          [runId],
        );
        assert.equal(seat.rows[0].status, "AVAILABLE");
        await booking.cancelBooking({
          env,
          bookingId: occupied.bookingId,
          userId: session.user.id,
        });
      },
    );

    await t.test(
      "concurrent initiation creates one payment; terminal callbacks are idempotent",
      async () => {
        paid = await booking.createBooking(details(["A1", "A2"]));
        const results = await Promise.all(
          [1, 2].map(() =>
            booking.payBooking({
              env,
              bookingId: paid.bookingId,
              userId: session.user.id,
            }),
          ),
        );
        assert.equal(results[0].paymentRef, results[1].paymentRef);
        const payment = await request(
          env.bookingServiceBaseUrl,
          "/api/bookings/mock-payment",
          { bookingId: paid.bookingId, outcome: "SUCCESS" },
          "POST",
          bearer(),
        );
        assert.equal(payment.status, 200, JSON.stringify(payment.data));
        assert.equal(payment.data.status, "PAID");
        paid = await booking.getBookingStatus({
          bookingId: paid.bookingId,
          userId: session.user.id,
        });
        assert.equal(paid.bookingStatus, "BOOKED");
        const outcomes = await Promise.all(
          ["SUCCESS", "CANCELLED"].map((outcome) =>
            request(
              env.paymentServiceBaseUrl,
              "/api/payments/mock/complete",
              {
                bookingId: paid.bookingId,
                userId: session.user.id,
                paymentRef: paid.paymentRef,
                outcome,
              },
              "POST",
              { "X-Internal-Service-Secret": env.internalServiceSecret },
            ),
          ),
        );
        assert.ok(outcomes.every((result) => result.data.status === "PAID"));
        assert.equal(
          (
            await pool.query(
              "SELECT * FROM outbox WHERE event_type='BOOKING_PAID' AND booking_id=$1",
              [paid.bookingId],
            )
          ).rowCount,
          1,
        );
      },
    );

    await t.test(
      "simultaneous success/cancel attempts produce one consistent outcome",
      async () => {
        const pending = await booking.createBooking(details(["D1"]));
        const initiated = await booking.payBooking({
          env,
          bookingId: pending.bookingId,
          userId: session.user.id,
        });
        const outcomes = await Promise.all(
          ["SUCCESS", "CANCELLED"].map((outcome) =>
            request(
              env.paymentServiceBaseUrl,
              "/api/payments/mock/complete",
              {
                bookingId: pending.bookingId,
                userId: session.user.id,
                paymentRef: initiated.paymentRef,
                outcome,
              },
              "POST",
              { "X-Internal-Service-Secret": env.internalServiceSecret },
            ),
          ),
        );
        assert.ok(outcomes.some((result) => result.status === 200));
        const payment = await pool.query(
          "SELECT status FROM payments WHERE booking_id = $1",
          [pending.bookingId],
        );
        const current = await booking.getBookingStatus({
          bookingId: pending.bookingId,
          userId: session.user.id,
        });
        assert.ok(["PAID", "FAILED"].includes(payment.rows[0].status));
        assert.equal(
          current.bookingStatus,
          payment.rows[0].status === "PAID" ? "BOOKED" : "FAILED",
        );
        assert.equal(
          (
            await pool.query(
              "SELECT * FROM outbox WHERE event_type='BOOKING_PAID' AND booking_id=$1",
              [pending.bookingId],
            )
          ).rowCount,
          payment.rows[0].status === "PAID" ? 1 : 0,
        );
      },
    );

    await t.test(
      "cancel/refund retries do not release a seat belonging to a newer booking",
      async () => {
        const args = {
          env,
          bookingId: paid.bookingId,
          userId: session.user.id,
        };
        const cancelled = await booking.cancelBooking(args);
        assert.equal(cancelled.bookingStatus, "CANCELLED");
        assert.equal(cancelled.paymentStatus, "REFUNDED");
        const newer = await booking.createBooking(details(["A1", "A2"]));
        await booking.payBooking({
          env,
          bookingId: newer.bookingId,
          userId: session.user.id,
        });
        assert.equal(
          (
            await booking.simulateBookingPayment({
              env,
              bookingId: newer.bookingId,
              userId: session.user.id,
              outcome: "SUCCESS",
            })
          ).status,
          "PAID",
        );
        assert.equal(
          (await booking.cancelBooking(args)).bookingStatus,
          "CANCELLED",
        );
        const replay = await request(
          env.seatServiceBaseUrl,
          "/api/seats/release-booked",
          { holdId: paid.holdIds[0], userId: session.user.id },
        );
        assert.equal(replay.status, 200);
        const seats = await pool.query(
          "SELECT status FROM seats WHERE showtime_id = $1 AND seat_id IN ('A1','A2')",
          [runId],
        );
        assert.ok(seats.rows.every((seat) => seat.status === "BOOKED"));
      },
    );

    await t.test(
      "refund callback can re-enter Booking before Payment replies without waiting on its lock",
      async () => {
        const b = await booking.createBooking(details(["D5"]));
        await booking.payBooking({
          env,
          bookingId: b.bookingId,
          userId: session.user.id,
        });
        await booking.simulateBookingPayment({
          env,
          bookingId: b.bookingId,
          userId: session.user.id,
          outcome: "SUCCESS",
        });
        const axios = require("axios"),
          original = axios.post;
        let called = false;
        axios.post = async (...args) => {
          const response = await original(...args);
          if (!called && args[0].endsWith("/api/payments/refund")) {
            called = true;
            const callback = await fetch(
              `${env.bookingServiceBaseUrl}/api/bookings/internal/payment-outcome`,
              {
                method: "POST",
                signal: AbortSignal.timeout(1500),
                headers: {
                  "Content-Type": "application/json",
                  "X-Internal-Service-Secret": env.internalServiceSecret,
                },
                body: JSON.stringify({
                  bookingId: b.bookingId,
                  userId: session.user.id,
                  paymentRef: b.paymentRef || response.data.paymentRef,
                  amount: b.totalAmount,
                  outcome: "REFUNDED",
                }),
              },
            );
            assert.equal(
              callback.status,
              200,
              JSON.stringify(await callback.json()),
            );
          }
          return response;
        };
        // createBooking snapshot predates initiate; use the persisted payment identity.
        b.paymentRef = (
          await booking.getBookingStatus({
            bookingId: b.bookingId,
            userId: session.user.id,
          })
        ).paymentRef;
        try {
          const cancelled = await booking.cancelBooking({
            env,
            bookingId: b.bookingId,
            userId: session.user.id,
          });
          assert.equal(cancelled.bookingStatus, "CANCELLED");
          assert.equal(cancelled.paymentStatus, "REFUNDED");
          assert.ok(called);
        } finally {
          axios.post = original;
        }
      },
    );

    await t.test(
      "batch confirmation rolls back when any hold is expired",
      async () => {
        const pending = await booking.createBooking(details(["B1", "B2"]));
        await pool.query(
          "UPDATE seat_holds SET expires_at = NOW() - INTERVAL '1 second' WHERE hold_id = $1",
          [pending.holdIds[1]],
        );
        const result = await request(
          env.seatServiceBaseUrl,
          "/api/seats/confirm",
          { holdIds: pending.holdIds, userId: session.user.id },
        );
        assert.equal(result.status, 409);
        const seats = await pool.query(
          "SELECT status FROM seats WHERE showtime_id = $1 AND seat_id IN ('B1','B2')",
          [runId],
        );
        assert.ok(seats.rows.every((seat) => seat.status === "HELD"));
      },
    );

    await t.test(
      "expiration and release retries emit one release; stale idempotency keys cannot revive a hold",
      async () => {
        const holds = require("../services/seat-management/src/modules/hold/hold.service");
        const args = {
          ...seatContext,
          redisClient: redis,
          lockTtlMs: env.lockTtlMs,
        };
        const pending = await booking.createBooking(details(["E1"]));
        await pool.query(
          "UPDATE seat_holds SET expires_at = NOW() - INTERVAL '1 second' WHERE hold_id = $1",
          [pending.holdIds[0]],
        );
        await pool.query(
          "UPDATE seats SET hold_expires_at = NOW() - INTERVAL '1 second' WHERE hold_id = $1",
          [pending.holdIds[0]],
        );
        await holds.releaseExpiredHolds(args);
        await holds.releaseExpiredHolds(args);
        await holds.releaseHeldSeat({
          ...args,
          holdId: pending.holdIds[0],
          userId: session.user.id,
        });
        assert.equal(
          broadcast.filter(
            (event) =>
              event.action === "RELEASED" &&
              event.showtimeId === runId &&
              event.seatId === "E1",
          ).length,
          1,
        );
        await assert.rejects(
          holds.holdSeat({
            ...args,
            holdMinutes: 5,
            showtimeId: runId,
            seatId: "E1",
            userId: session.user.id,
            requestKey: `${pending.bookingId}-E1-${session.user.id}`,
          }),
          /HOLD_NO_LONGER_ACTIVE/,
        );
      },
    );

    await t.test(
      "refund recovery resumes after the provider committed but its response was lost",
      async () => {
        const b = await booking.createBooking(details(["D5"]));
        await booking.payBooking({
          env,
          bookingId: b.bookingId,
          userId: session.user.id,
        });
        await booking.simulateBookingPayment({
          env,
          bookingId: b.bookingId,
          userId: session.user.id,
          outcome: "SUCCESS",
        });
        const axios = require("axios"),
          original = axios.post;
        let lost = false;
        axios.post = async (...args) => {
          const result = await original(...args);
          if (!lost && args[0].endsWith("/api/payments/refund")) {
            lost = true;
            throw new Error("LOST_REFUND_REPLY");
          }
          return result;
        };
        try {
          await assert.rejects(
            booking.cancelBooking({
              env,
              bookingId: b.bookingId,
              userId: session.user.id,
            }),
          );
        } finally {
          axios.post = original;
        }
        const reference = (
          await pool.query(
            "SELECT refund_request_id FROM payments WHERE booking_id=$1",
            [b.bookingId],
          )
        ).rows[0].refund_request_id;
        await require("../services/booking-order/src/modules/booking/recovery").recoverBookings(
          env,
          b.bookingId,
        );
        const current = await booking.getBookingStatus({
          bookingId: b.bookingId,
          userId: session.user.id,
        });
        assert.equal(current.bookingStatus, "CANCELLED");
        assert.equal(current.paymentStatus, "REFUNDED");
        assert.equal(
          (
            await pool.query(
              "SELECT refund_request_id FROM payments WHERE booking_id=$1",
              [b.bookingId],
            )
          ).rows[0].refund_request_id,
          reference,
        );
      },
    );

    await t.test(
      "booking idempotency rejects payload reuse and survives concurrent retries",
      async () => {
        const args = { ...details(["D2"]), requestKey: crypto.randomUUID() };
        const [a, b] = await Promise.all([
          booking.createBooking(args),
          booking.createBooking(args),
        ]);
        assert.equal(a.bookingId, b.bookingId);
        assert.equal(
          (
            await pool.query(
              "SELECT * FROM bookings WHERE user_id=$1 AND request_key=$2",
              [session.user.id, args.requestKey],
            )
          ).rowCount,
          1,
        );
        await assert.rejects(
          booking.createBooking({ ...args, seatIds: ["D3"] }),
          /IDEMPOTENCY_KEY_REUSED/,
        );
      },
    );
    await t.test(
      "outbox failure survives and notification consumption/delivery is deduplicated",
      async () => {
        const { dispatchOutbox } = require("../shared/outbox");
        const {
          recordNotification,
          deliverNotifications,
        } = require("../services/notification/src/modules/notification/delivery");
        await dispatchOutbox(pool, async () => false);
        assert.ok(
          (
            await pool.query(
              "SELECT * FROM outbox WHERE attempts > 0 AND status='PENDING' AND booking_id IN (SELECT booking_id::text FROM bookings WHERE showtime_id=$1)",
              [runId],
            )
          ).rowCount > 0,
        );
        await pool.query(
          "UPDATE outbox SET next_attempt_at=NOW() WHERE status='PENDING'",
        );
        await dispatchOutbox(pool, async (payload) => {
          await recordNotification(pool, payload);
          await recordNotification(pool, payload);
          return true;
        });
        const seen = new Set();
        await deliverNotifications(
          pool,
          {
            sendMail: async (message) => {
              assert.ok(!seen.has(message.messageId));
              seen.add(message.messageId);
              return { accepted: [message.to] };
            },
          },
          "test@example.test",
        );
        assert.ok(seen.size > 0);
        await deliverNotifications(
          pool,
          {
            sendMail: async () => {
              throw new Error("duplicate");
            },
          },
          "test@example.test",
        );
        assert.equal(
          (
            await pool.query(
              "SELECT * FROM notifications WHERE status='SENT' AND attempts > 0 AND booking_id IN (SELECT booking_id::text FROM bookings WHERE showtime_id=$1)",
              [runId],
            )
          ).rowCount,
          0,
        );
      },
    );
    await t.test(
      "recovery completes a payment after Seat committed but the HTTP reply was lost",
      async () => {
        const b = await booking.createBooking(details(["D4"]));
        await booking.payBooking({
          env,
          bookingId: b.bookingId,
          userId: session.user.id,
        });
        const axios = require("axios");
        const original = axios.post;
        let lost = false;
        axios.post = async (...args) => {
          const result = await original(...args);
          if (!lost && args[0].endsWith("/api/seats/confirm")) {
            lost = true;
            throw new Error("LOST_REPLY");
          }
          return result;
        };
        try {
          await assert.rejects(
            booking.simulateBookingPayment({
              env,
              bookingId: b.bookingId,
              userId: session.user.id,
              outcome: "SUCCESS",
            }),
          );
        } finally {
          axios.post = original;
        }
        assert.equal(lost, true);
        await pool.query(
          "UPDATE payments SET processing_started_at=NOW()-INTERVAL '31 seconds' WHERE booking_id=$1",
          [b.bookingId],
        );
        await pool.query(
          "UPDATE bookings SET hold_expires_at=NOW()-INTERVAL '1 second' WHERE booking_id=$1",
          [b.bookingId],
        );
        await require("../services/booking-order/src/modules/booking/recovery").recoverBookings(
          env,
          b.bookingId,
        );
        assert.equal(
          (
            await booking.getBookingStatus({
              bookingId: b.bookingId,
              userId: session.user.id,
            })
          ).bookingStatus,
          "BOOKED",
        );
        assert.equal(
          (
            await pool.query(
              "SELECT status FROM payments WHERE booking_id=$1",
              [b.bookingId],
            )
          ).rows[0].status,
          "PAID",
        );
        // Simulate loss after Booking committed but before Payment recorded PAID.
        await pool.query(
          "UPDATE payments SET status='PROCESSING',processing_started_at=NOW()-INTERVAL '31 seconds' WHERE booking_id=$1",
          [b.bookingId],
        );
        await require("../services/booking-order/src/modules/booking/recovery").recoverBookings(
          env,
          b.bookingId,
        );
        assert.equal(
          (
            await pool.query(
              "SELECT status FROM payments WHERE booking_id=$1",
              [b.bookingId],
            )
          ).rows[0].status,
          "PAID",
        );
        await booking.cancelBooking({
          env,
          bookingId: b.bookingId,
          userId: session.user.id,
        });
      },
    );

    await t.test(
      "single-web admin manages rooms and rejects overlapping or already-sold showtime edits",
      async () => {
        const admin = await auth.registerUser({
          fullName: "Admin Test",
          email: `admin-${runId}@example.test`,
          password: "secret123",
        });
        await pool.query("UPDATE users SET role='ADMIN' WHERE id=$1", [
          admin.user.id,
        ]);
        const adminHeaders = { Authorization: `Bearer ${admin.accessToken}` };
        assert.equal(
          (
            await request(
              catalogUrl,
              "/api/catalog/admin/rooms",
              undefined,
              "GET",
              bearer(),
            )
          ).status,
          403,
        );
        const room = await request(
          catalogUrl,
          "/api/catalog/admin/rooms",
          {
            name: "Test Room",
            cinemaName: "Test Cinema",
            seatIds: ["A1", "A2"],
          },
          "POST",
          adminHeaders,
        );
        assert.equal(room.status, 201);
        const args = {
          movieId: runId,
          roomId: room.data.roomId,
          label: "Admin Test",
          startsAt: new Date(Date.now() + 7 * 86400000).toISOString(),
          endsAt: new Date(
            Date.now() + 7 * 86400000 + 2 * 3600000,
          ).toISOString(),
          seatPrice: 180000,
        };
        const scheduled = await Promise.all(
          [1, 2].map(() =>
            request(
              catalogUrl,
              "/api/catalog/admin/showtimes",
              args,
              "POST",
              adminHeaders,
            ),
          ),
        );
        assert.deepEqual(scheduled.map((s) => s.status).sort(), [201, 400]);
        const show = scheduled.find((s) => s.status === 201).data;
        const b = await booking.createBooking({
          ...details(["A1"]),
          showtimeId: show.showtimeId,
        });
        assert.equal(b.totalAmount, 180000);
        await booking.payBooking({
          env,
          bookingId: b.bookingId,
          userId: session.user.id,
        });
        await booking.simulateBookingPayment({
          env,
          bookingId: b.bookingId,
          userId: session.user.id,
          outcome: "SUCCESS",
        });
        const edit = await request(
          catalogUrl,
          `/api/catalog/admin/showtimes/${show.showtimeId}`,
          { seatPrice: 190000 },
          "PATCH",
          adminHeaders,
        );
        assert.equal(edit.data.error, "SHOWTIME_HAS_BOOKINGS");
        const early = await request(
          env.bookingServiceBaseUrl,
          "/api/bookings/admin/check-in",
          { bookingId: b.bookingId },
          "POST",
          adminHeaders,
        );
        assert.equal(early.data.error, "OUTSIDE_CHECK_IN_WINDOW");
        await pool.query(
          "UPDATE showtimes SET starts_at=NOW()+INTERVAL '15 minutes',ends_at=NOW()+INTERVAL '3 hours' WHERE showtime_id=$1",
          [show.showtimeId],
        );
        const checks = await Promise.all(
          [1, 2].map(() =>
            request(
              env.bookingServiceBaseUrl,
              "/api/bookings/admin/check-in",
              { bookingId: b.bookingId },
              "POST",
              adminHeaders,
            ),
          ),
        );
        assert.deepEqual(checks.map((c) => c.status).sort(), [200, 409]);
        await assert.rejects(
          booking.cancelBooking({
            env,
            bookingId: b.bookingId,
            userId: session.user.id,
          }),
          /BOOKING_NOT_CANCELLABLE/,
        );
        const reports = await request(
          env.bookingServiceBaseUrl,
          `/api/bookings/admin/reports?roomId=${room.data.roomId}`,
          undefined,
          "GET",
          adminHeaders,
        );
        assert.equal(reports.status, 200, JSON.stringify(reports.data));
        assert.equal(reports.data.totals.revenue, 180000);
        assert.equal(reports.data.totals.soldSeats, 1);
        assert.equal(reports.data.items[0].capacity, 2);
        await request(
          catalogUrl,
          `/api/catalog/admin/rooms/${room.data.roomId}`,
          { name: "Test Room", cinemaName: "Test Cinema", active: false },
          "PATCH",
          adminHeaders,
        );
        const publicShows = await request(
          catalogUrl,
          `/api/catalog/showtimes?movieId=${runId}`,
          undefined,
          "GET",
        );
        assert.ok(
          publicShows.data.items.every(
            (item) => item.showtimeId !== show.showtimeId,
          ),
        );
      },
    );
    await t.test(
      "catalog cache reduces repeated full reads and invalidates after a DB mutation",
      async () => {
        const cache =
          require("../services/catalog/src/modules/catalog/cache").createCatalogCache(
            process.env.REDIS_URI,
            pool,
          );
        await new Promise((resolve) => setTimeout(resolve, 100));
        let reads = 0;
        try {
          const load = async () => {
            reads++;
            return (
              await pool.query("SELECT title FROM movies WHERE movie_id=$1", [
                runId,
              ])
            ).rows;
          };
          for (let i = 0; i < 10; i++) await cache.get(`test:${runId}`, load);
          assert.equal(reads, 1);
          assert.equal(cache.metrics.hits, 9);
          await pool.query(
            "UPDATE movies SET title='Changed Catalog' WHERE movie_id=$1",
            [runId],
          );
          assert.equal(
            (await cache.get(`test:${runId}`, load))[0].title,
            "Changed Catalog",
          );
          assert.equal(reads, 2);
        } finally {
          cache.close();
        }
      },
    );

    await t.test(
      "password changes revoke old sessions and return a refreshable replacement",
      async () => {
        const other = await auth.registerUser({
          fullName: "Password Test",
          email: `password-${runId}@example.test`,
          password: "secret123",
        });
        const changed = await auth.changePassword({
          userId: other.user.id,
          currentPassword: "secret123",
          newPassword: "secret456",
        });
        assert.ok(changed.refreshToken);
        assert.equal(
          (
            await request(
              env.bookingServiceBaseUrl,
              "/api/bookings/",
              undefined,
              "GET",
              { Authorization: `Bearer ${other.accessToken}` },
            )
          ).status,
          401,
        );
        await assert.rejects(
          auth.refreshTokens({ refreshToken: other.refreshToken }),
          /DISABLED/,
        );
        assert.ok(
          (await auth.refreshTokens({ refreshToken: changed.refreshToken }))
            .accessToken,
        );
      },
    );

    await t.test(
      "lost INSERT acknowledgement reconciles booking before releasing its holds",
      async () => {
        const original = pool.query.bind(pool);
        let injected = false;
        pool.query = async (...args) => {
          const result = await original(...args);
          if (
            !injected &&
            typeof args[0] === "string" &&
            args[0].includes("INSERT INTO bookings")
          ) {
            injected = true;
            throw Object.assign(new Error("ACK_LOST"), { code: "08006" });
          }
          return result;
        };
        let created;
        try {
          created = await booking.createBooking({
            ...details(["E8"]),
            requestKey: crypto.randomUUID(),
          });
        } finally {
          pool.query = original;
        }
        assert.equal(injected, true);
        const hold = (
          await original("SELECT status FROM seat_holds WHERE hold_id=$1", [
            created.holdIds[0],
          ])
        ).rows[0];
        assert.equal(hold.status, "ACTIVE");
        await booking.cancelBooking({
          env,
          bookingId: created.bookingId,
          userId: session.user.id,
        });
      },
    );

    await t.test(
      "recovery stops at REVIEW when a stale payment has no durable provider outcome",
      async () => {
        const b = await booking.createBooking(details(["E9"]));
        const p = await booking.payBooking({
          env,
          bookingId: b.bookingId,
          userId: session.user.id,
        });
        await paymentPool.query(
          "UPDATE payments SET status='PROCESSING',requested_outcome=NULL,provider_payload=NULL,processing_started_at=NOW()-INTERVAL '31 seconds' WHERE payment_ref=$1",
          [p.paymentRef],
        );
        await require("../services/booking-order/src/modules/booking/recovery").recoverBookings(
          env,
          b.bookingId,
        );
        assert.equal(
          (
            await paymentPool.query(
              "SELECT status FROM payments WHERE payment_ref=$1",
              [p.paymentRef],
            )
          ).rows[0].status,
          "REVIEW",
        );
        assert.equal(
          (
            await pool.query(
              "SELECT status FROM recovery_jobs WHERE booking_id=$1",
              [b.bookingId],
            )
          ).rows[0].status,
          "REVIEW",
        );
        const result = await booking.getBookingStatus({
          bookingId: b.bookingId,
          userId: session.user.id,
        });
        assert.equal(result.paymentStatus, "UNPAID");
        assert.equal(result.bookingStatus, "PAYMENT_REVIEW");
      },
    );

    await t.test("disabled accounts cannot log in or refresh", async () => {
      const login = await auth.loginUser({
        email: session.user.email,
        password: "secret123",
      });
      await auth.setCustomerStatus({ userId: session.user.id, active: false });
      await assert.rejects(
        auth.loginUser({ email: session.user.email, password: "secret123" }),
        /ACCOUNT_DISABLED/,
      );
      assert.equal(
        (
          await request(
            env.bookingServiceBaseUrl,
            "/api/bookings/",
            undefined,
            "GET",
            bearer(),
          )
        ).status,
        401,
      );
      await assert.rejects(
        auth.refreshTokens({ refreshToken: login.refreshToken }),
        /DISABLED/,
      );
    });
  },
);
