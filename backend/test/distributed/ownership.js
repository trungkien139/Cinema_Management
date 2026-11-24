const assert = require("node:assert/strict");
const fs = require("node:fs");
const output=require("node:path").resolve(process.argv[2]||"docs/verification/phase5");
const crypto = require("node:crypto");
const { Pool } = require("pg");
const base = "http://127.0.0.1:34800",
  secret = "ownership-internal-fixture";
const report = {
  startedAt: new Date().toISOString(),
  tests: [],
  scope:
    "Five runtime roles on one PostgreSQL; real HTTP workflows; mock payment only.",
};
const db = new Pool({
  connectionString:
    "postgresql://postgres:ownership-fixture@127.0.0.1:35432/cinema_owned",
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(route, body, token, method, key) {
  const r = await fetch(base + route, {
    method: method || (body ? "POST" : "GET"),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  return {
    status: r.status,
    data: await r.json().catch(() => ({ error: "NON_JSON" })),
    instance: r.headers.get("x-instance-id"),
    seat: r.headers.get("x-seat-instances"),
  };
}
function ok(r) {
  assert.ok(r.status >= 200 && r.status < 300, JSON.stringify(r));
  return r.data;
}
async function internal(domain, action, body = {}) {
  const prefix = {
    catalog: "catalog",
    booking: "bookings",
    seat: "seats",
    payment: "payments",
  }[domain];
  const r = await fetch(base + `/api/${prefix}/internal/domain/${action}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Internal-Service-Secret": secret,
    },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  assert.ok(r.ok, JSON.stringify(data));
  return data;
}
async function poll(fn, ms = 60000) {
  const end = Date.now() + ms;
  let e;
  while (Date.now() < end) {
    try {
      const r = await fn();
      if (r) return r;
    } catch (err) {
      e = err;
    }
    await sleep(250);
  }
  throw e || new Error("timeout");
}
async function test(name, work) {
  const at = Date.now();
  report.tests.push({
    name,
    passed: true,
    ...(await work()),
    durationMs: Date.now() - at,
  });
  console.log("PASS", name);
}
(async () => {
  try {
    await poll(async () => ok(await api("/api/catalog/movies")).items.length);
    for (const port of [34601, 34611, 34603, 34613, 34604])
      await poll(
        async () => (await fetch(`http://127.0.0.1:${port}/ready`)).ok,
      );
    const suffix = crypto.randomUUID(),
      admin = ok(
        await api("/api/auth/register", {
          fullName: "Ownership acceptance",
          email: `owned-${suffix}@example.test`,
          password: "fixture-password",
          adminSecret: "ownership-admin-fixture",
        }),
      ),
      token = admin.accessToken;
    const movie = ok(await api("/api/catalog/movies")).items[0];
    const room = ok(
      await api(
        "/api/catalog/admin/rooms",
        {
          name: `Owner ${suffix}`,
          cinemaName: "CineMax",
          seatIds: ["A1", "A2", "A3", "A4", "A5", "A6"],
        },
        token,
      ),
    );
    const show = ok(
      await api(
        "/api/catalog/admin/showtimes",
        {
          movieId: movie.movieId,
          roomId: room.roomId,
          label: "Owner contract",
          startsAt: new Date(Date.now() + 1800000).toISOString(),
          endsAt: new Date(Date.now() + 7200000).toISOString(),
          seatPrice: 120000,
        },
        token,
      ),
    );
    const create = async (seat, key = crypto.randomUUID()) =>
      ok(
        await api(
          "/api/bookings/create",
          { showtimeId: show.showtimeId, seatIds: [seat] },
          token,
          undefined,
          key,
        ),
      );
    const pay = async (b) => {
      const initiated=ok(await api("/api/bookings/pay", { bookingId: b.bookingId }, token));
      assert.equal(new URL(initiated.paymentUrl).origin,'http://localhost:34800');
      ok(
        await api(
          "/api/bookings/mock-payment",
          { bookingId: b.bookingId, outcome: "SUCCESS" },
          token,
        ),
      );
      return ok(
        await api(`/api/bookings/status/${b.bookingId}`, undefined, token),
      );
    };
    await test("all twenty cross-domain role pairs deny SELECT and DELETE", async () => {
      const tables = {
        catalog: "movies",
        seat: "seats",
        booking: "bookings",
        payment: "payments",
        notification: "notifications",
      };
      let denied = 0;
      for (const own of Object.keys(tables)) {
        const p = new Pool({
          connectionString: `postgresql://cinema_${own}:ownership-runtime-fixture@127.0.0.1:35432/cinema_owned`,
        });
        try {
          await p.query(`SELECT 1 FROM ${tables[own]} LIMIT 1`);
          for (const other of Object.keys(tables).filter((x) => x !== own))
            for (const q of [
              `SELECT * FROM ${other}.${tables[other]} LIMIT 1`,
              `DELETE FROM ${other}.${tables[other]} WHERE FALSE`,
            ]) {
              await assert.rejects(p.query(q), (e) => e.code === "42501");
              denied++;
            }
        } finally {
          await p.end();
        }
      }
      return { deniedOperations: denied };
    });
    let refunded, paid;
    await test("create, replay, pay, refund, cancel keep API contracts under restricted roles", async () => {
      const key = crypto.randomUUID(),
        b = await create("A1", key);
      assert.equal((await create("A1", key)).bookingId, b.bookingId);
      await pay(b);
      const canceled = ok(
        await api(`/api/bookings/${b.bookingId}`, undefined, token, "DELETE"),
      );
      assert.equal(canceled.bookingStatus, "CANCELLED");
      assert.equal(canceled.paymentStatus, "REFUNDED");
      refunded = b;
      const p = (await internal("payment", "state", { bookingId: b.bookingId }))
        .payment;
      assert.equal(p.status, "REFUNDED");
      const snapshot = (
        await db.query(
          "SELECT show_starts_at,price_version,snapshot_room_id FROM booking.bookings WHERE booking_id=$1",
          [b.bookingId],
        )
      ).rows[0];
      assert.equal(snapshot.snapshot_room_id, room.roomId);
      assert.ok(snapshot.price_version);
      return {
        bookingId: b.bookingId,
        bookingStatus: canceled.bookingStatus,
        paymentStatus: p.status,
        snapshotSaved: true,
      };
    });
    await test("an active hold blocks schedule and room-layout edits; stale quote is rejected", async () => {
      const b = await create("A2");
      const edit = await api(
        `/api/catalog/admin/showtimes/${show.showtimeId}`,
        { seatPrice: 125000 },
        token,
        "PATCH",
      );
      assert.equal(edit.status, 400);
      assert.equal(edit.data.error, "SHOWTIME_HAS_BOOKINGS");
      const roomEdit = await api(
        `/api/catalog/admin/rooms/${room.roomId}`,
        { name: "Owner room", cinemaName: "CineMax", seatIds: ["A1", "A2"] },
        token,
        "PATCH",
      );
      assert.equal(roomEdit.status, 409);
      const offer = await internal("catalog", "offer", {
        showtimeId: show.showtimeId,
        seatIds: ["A3"],
      });
      const response = await fetch(base + "/api/seats/hold", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Internal-Service-Secret": secret,
        },
        body: JSON.stringify({
          showtimeId: show.showtimeId,
          seatId: "A3",
          userId: admin.user.id,
          priceVersion: "outdated-version",
          quoteExpiresAt: offer.quoteExpiresAt,
        }),
      });
      const data = await response.json();
      assert.equal(response.status, 409);
      assert.equal(data.error, "PRICE_VERSION_CHANGED");
      ok(await api(`/api/bookings/${b.bookingId}`, undefined, token, "DELETE"));
      return {
        scheduleEdit: edit.status,
        roomEdit: roomEdit.status,
        staleQuote: response.status,
      };
    });
    await test("hold committed before a Booking row still fences Catalog edits; expired quote fails", async () => {
      const offer = await internal("catalog", "offer", {
        showtimeId: show.showtimeId,
        seatIds: ["A5"],
      });
      const request = async (path, body) => {
        const r = await fetch(base + "/api/seats/" + path, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Internal-Service-Secret": secret,
          },
          body: JSON.stringify(body),
        });
        return { status: r.status, data: await r.json() };
      };
      const held = ok(
        await request("hold", {
          showtimeId: show.showtimeId,
          seatId: "A5",
          userId: admin.user.id,
          priceVersion: offer.priceVersion,
          quoteExpiresAt: offer.quoteExpiresAt,
        }),
      );
      const guard = await internal("booking", "sales-guard", {
        showtimeIds: [show.showtimeId],
      });
      assert.equal(guard.blocked, false);
      const edit = await api(
        `/api/catalog/admin/showtimes/${show.showtimeId}`,
        { seatPrice: 130000 },
        token,
        "PATCH",
      );
      assert.equal(edit.data.error, "SHOWTIME_HAS_BOOKINGS");
      const expired = await request("hold", {
        showtimeId: show.showtimeId,
        seatId: "A6",
        userId: admin.user.id,
        priceVersion: offer.priceVersion,
        quoteExpiresAt: "2000-01-01T00:00:00Z",
      });
      assert.equal(expired.data.error, "QUOTE_EXPIRED");
      ok(
        await request("release", {
          holdId: held.holdId,
          userId: admin.user.id,
        }),
      );
      return {
        bookingRowAbsent: true,
        editRejected: true,
        expiredQuoteRejected: true,
      };
    });
    await test("twenty concurrent clients traverse both replicas under ownership roles", async () => {
      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          api(
            "/api/bookings/create",
            { showtimeId: show.showtimeId, seatIds: ["A3"] },
            token,
            undefined,
            crypto.randomUUID(),
          ),
        ),
      );
      const winners = results.filter((r) => r.status === 201);
      assert.equal(winners.length, 1);
      assert.equal(results.filter((r) => r.status === 409).length, 19);
      const bookingInstances = [...new Set(results.map((r) => r.instance))],
        seatInstances = [
          ...new Set(
            results.flatMap((r) => (r.seat || "").split(",").filter(Boolean)),
          ),
        ];
      assert.equal(bookingInstances.length, 2);
      assert.equal(seatInstances.length, 2);
      ok(
        await api(
          `/api/bookings/${winners[0].data.bookingId}`,
          undefined,
          token,
          "DELETE",
        ),
      );
      return {
        requests: 20,
        winners: 1,
        conflicts: 19,
        bookingInstances,
        seatInstances,
      };
    });
    await test("changing a room layout invalidates the old quote before a hold exists", async () => {
      const otherRoom = ok(
        await api(
          "/api/catalog/admin/rooms",
          {
            name: `Quote ${suffix}`,
            cinemaName: "CineMax",
            seatIds: ["A1", "A2"],
          },
          token,
        ),
      );
      const otherShow = ok(
        await api(
          "/api/catalog/admin/showtimes",
          {
            movieId: movie.movieId,
            roomId: otherRoom.roomId,
            label: "Quote version",
            startsAt: new Date(Date.now() + 86400000).toISOString(),
            seatPrice: 120000,
          },
          token,
        ),
      );
      const offer = await internal("catalog", "offer", {
        showtimeId: otherShow.showtimeId,
        seatIds: ["A1"],
      });
      ok(
        await api(
          `/api/catalog/admin/rooms/${otherRoom.roomId}`,
          {
            name: "Quote room",
            cinemaName: "CineMax",
            seatIds: ["A1", "A2", "A3"],
          },
          token,
          "PATCH",
        ),
      );
      const changed = await internal("catalog", "offer", {
        showtimeId: otherShow.showtimeId,
        seatIds: ["A1"],
      });
      assert.notEqual(changed.priceVersion, offer.priceVersion);
      const r = await fetch(base + "/api/seats/hold", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Internal-Service-Secret": secret,
        },
        body: JSON.stringify({
          showtimeId: otherShow.showtimeId,
          seatId: "A1",
          userId: admin.user.id,
          priceVersion: offer.priceVersion,
          quoteExpiresAt: offer.quoteExpiresAt,
        }),
      });
      assert.equal(r.status, 409);
      assert.equal((await r.json()).error, "PRICE_VERSION_CHANGED");
      return { versionChanged: true, staleQuoteRejected: true };
    });
    await test("paid ticket checks in once using Booking-owned time snapshot", async () => {
      paid = await pay(await create("A4"));
      const first = await api(
          "/api/bookings/admin/check-in",
          { bookingId: paid.bookingId },
          token,
        ),
        again = await api(
          "/api/bookings/admin/check-in",
          { bookingId: paid.bookingId },
          token,
        );
      assert.equal(first.status, 200);
      assert.equal(again.status, 409);
      assert.equal(again.data.error, "TICKET_ALREADY_USED");
      return { bookingId: paid.bookingId, accepted: 1, rejectedReplay: 1 };
    });
    await test("report projection catches up; duplicate/stale events and full replay preserve source totals", async () => {
      await internal("booking", "projection-sync");
      const before = ok(
        await api("/api/bookings/admin/reports", undefined, token),
      );
      assert.ok(before.projection.watermark);
      const row = before.items.find((x) => x.showtimeId === show.showtimeId);
      assert.equal(row.revenue, 120000);
      assert.equal(row.refunded, 120000);
      const payload = (
        await db.query(
          "SELECT event_id::text,showtime_id,payload FROM catalog.catalog_events ORDER BY event_id DESC LIMIT 1",
        )
      ).rows[0];
      const owned = new Pool({
        connectionString:
          "postgresql://cinema_booking:ownership-runtime-fixture@127.0.0.1:35432/cinema_owned",
      });
      try {
        await require("../../services/booking-order/src/modules/booking/reporting.projection").applyEvents(
          owned,
          [
            payload,
            payload,
            {
              ...payload,
              event_id: String(BigInt(payload.event_id) - 1n),
              payload: { ...payload.payload, capacity: 99999 },
            },
          ],
        );
      } finally {
        await owned.end();
      }
      const duplicate = ok(
        await api("/api/bookings/admin/reports", undefined, token),
      );
      assert.deepEqual(duplicate.items, before.items);
      await internal("booking", "projection-replay");
      const after = ok(
        await api("/api/bookings/admin/reports", undefined, token),
      );
      assert.deepEqual(after.items, before.items);
      assert.deepEqual(after.totals, before.totals);
      const source = (
        await db.query(
          "SELECT COALESCE(sum(total_amount) FILTER(WHERE booking_status='BOOKED' AND payment_status='PAID'),0)::float revenue FROM booking.bookings",
        )
      ).rows[0];
      assert.equal(after.totals.revenue, source.revenue);
      return {
        watermark: after.projection.watermark,
        revenue: row.revenue,
        refunded: row.refunded,
        sourceRevenue: source.revenue,
        replayMatches: true,
      };
    });
    await test("two Booking workers reconcile a lost Payment acknowledgement via the Payment owner", async () => {
      const b = await create("A6"),
        p = ok(
          await api("/api/bookings/pay", { bookingId: b.bookingId }, token),
        );
      await db.query(
        "UPDATE payment.payments SET status='PROCESSING',requested_outcome='SUCCESS',processing_started_at=NOW()-INTERVAL '31 seconds' WHERE payment_ref=$1",
        [p.paymentRef],
      );
      const invoke = async (port,bookingId=b.bookingId) => {
        const r = await fetch(
          `http://127.0.0.1:${port}/api/bookings/internal/recover`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Internal-Service-Secret": secret,
            },
            body: JSON.stringify({ bookingId }),
          },
        );
        assert.equal(r.status, 200);
        return r.json();
      };
      const results = await Promise.all([invoke(34603), invoke(34613)]);
      assert.equal(
        results.reduce((n, r) => n + r.claimed, 0),
        1,
      );
      const final = ok(
        await api(`/api/bookings/status/${b.bookingId}`, undefined, token),
      );
      assert.equal(final.bookingStatus, "BOOKED");
      const payment = (
        await internal("payment", "state", { bookingId: b.bookingId })
      ).payment;
      assert.equal(payment.status, "PAID");
      const unknown=await create('A5'),unknownPayment=ok(await api('/api/bookings/pay',{bookingId:unknown.bookingId},token));
      await db.query("UPDATE payment.payments SET status='PROCESSING',requested_outcome=NULL,provider_payload=NULL,processing_started_at=NOW()-INTERVAL '31 seconds' WHERE payment_ref=$1",[unknownPayment.paymentRef]);
      await invoke(34603,unknown.bookingId);
      const unresolved=ok(await api(`/api/bookings/status/${unknown.bookingId}`,undefined,token));
      assert.equal(unresolved.bookingStatus,'PAYMENT_REVIEW');assert.equal(unresolved.paymentStatus,'UNPAID');
      assert.equal((await internal('payment','state',{bookingId:unknown.bookingId})).payment.status,'REVIEW');
      return {
        unknownPaymentStatus:'REVIEW',unknownBookingStatus:unresolved.bookingStatus,unknownPaymentConfirmed:false,
        bookingId: b.bookingId,
        results,
        bookingStatus: final.bookingStatus,
        paymentStatus: payment.status,
      };
    });
    await test("admin review composes owner APIs and Catalog immediately rejects a revoked session", async () => {
      const review = ok(
        await api("/api/bookings/admin/review", undefined, token),
      );
      assert.ok(
        Array.isArray(review.notifications) && Array.isArray(review.payments),
      );
      await db.query(
        "UPDATE booking.users SET token_version=token_version+1 WHERE id=$1",
        [admin.user.id],
      );
      const revoked = await api(
        "/api/catalog/admin/showtimes",
        undefined,
        token,
      );
      assert.equal(revoked.status, 401);
      return { reviewAvailable: true, revokedSessionStatus: revoked.status };
    });
    report.passed = true;
  } catch (e) {
    report.passed = false;
    report.error = e.stack;
    process.exitCode = 1;
  } finally {
    await db.end();
    report.finishedAt = new Date().toISOString();
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(
      require("node:path").join(output,"result.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
    console.log(JSON.stringify(report, null, 2));
  }
})();
