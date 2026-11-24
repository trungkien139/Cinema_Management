const fs = require("node:fs");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { Pool } = require("pg");
const { chromium } = require("../../frontend/web/node_modules/playwright");
const live = require("./live-data");
const c = live.config(),
  base = c.FRONTEND_URL;
const evidenceDir=c.INDEPENDENT_DATABASES === "true" ? "docs/verification/availability" : "docs/verification/live";
const report = {
  startedAt: new Date().toISOString(),
  origin: base,
  provider: c.PAYMENT_PROVIDER,
};
async function api(route, body, token, key, method) {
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
  const data = await r.json();
  assert.ok(r.ok, data.error || `HTTP ${r.status}`);
  return { data, instance: r.headers.get("x-instance-id") };
}
(async () => {
  let browser;
  const db = new Pool({
    connectionString: live.hostUrl(c.INDEPENDENT_DATABASES === "true" ? "cinema_payment" : undefined),
    connectionTimeoutMillis: 3000,
  });
  try {
    if (!process.env.LIVE_SMOKE_ADMIN_PASSWORD)
      throw new Error("LIVE_SMOKE_ADMIN_PASSWORD_REQUIRED");
    const session = (
      await api("/api/auth/login", {
        email: "admin",
        password: process.env.LIVE_SMOKE_ADMIN_PASSWORD,
      })
    ).data;
    assert.equal(session.user.role, "ADMIN");
    report.adminLogin = true;
    const token = session.accessToken;
    const movies = (await api("/api/catalog/movies")).data.items;
    assert.ok(movies.length >= 20);
    report.movies = movies.length;
    const shows = (
      await api("/api/catalog/showtimes?movieId=" + movies[0].movieId)
    ).data.items;
    assert.ok(shows.length);
    report.showtimesForFirstMovie = shows.length;
    const show = shows[0],
      available = (
        await api("/api/seats/" + show.showtimeId)
      ).data.items.filter((s) => s.status === "AVAILABLE");
    assert.ok(available.length >= 2);
    const seatIds = available.slice(0, 2).map((s) => s.seatId),
      key = crypto.randomUUID(),
      body = { showtimeId: show.showtimeId, seatIds };
    const created = await api("/api/bookings/create", body, token, key),
      booking = created.data,
      instances = new Set([created.instance]);
    for (let i = 0; i < 8 && instances.size < 2; i++) {
      const replay = await api("/api/bookings/create", body, token, key);
      assert.equal(replay.data.bookingId, booking.bookingId);
      instances.add(replay.instance);
    }
    assert.equal(instances.size, 2);
    report.bookingInstances = [...instances];
    report.bookingId = booking.bookingId;
    assert.equal(
      c.PAYMENT_PROVIDER,
      "mock",
      "Automatic paid smoke is restricted to the existing mock provider",
    );
    const pays = await Promise.all([
      api("/api/bookings/pay", { bookingId: booking.bookingId }, token),
      api("/api/bookings/pay", { bookingId: booking.bookingId }, token),
    ]);
    assert.equal(pays[0].data.paymentRef, pays[1].data.paymentRef);
    const pay = pays[0].data;
    assert.equal(new URL(pay.paymentUrl).origin, base);
    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({
      viewport: { width: 1365, height: 900 },
    });
    await ctx.addInitScript((s) => {
      localStorage.setItem("cinema_user", JSON.stringify(s.user));
      localStorage.setItem("cinema_access_token", s.accessToken);
      localStorage.setItem("cinema_refresh_token", s.refreshToken);
    }, session);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(pay.paymentUrl, { waitUntil: "domcontentloaded" });
    await page
      .getByRole("heading", { name: "Hoàn tất thanh toán", exact: true })
      .waitFor();
    await page.getByRole("button", { name: /Thẻ ngân hàng/ }).click();
    await page.screenshot({ path: evidenceDir + "/ui-checkout.png" });
    await page
      .getByRole("button", { name: "Xác nhận thanh toán", exact: true })
      .click();
    await page.locator(`a[download="ticket-${booking.bookingId}.png"]`).waitFor();
    await page.screenshot({
      path: evidenceDir + "/ui-paid-ticket.png",
    });
    const paid = (
      await api("/api/bookings/status/" + booking.bookingId, undefined, token)
    ).data;
    assert.equal(paid.bookingStatus, "BOOKED");
    assert.equal(paid.paymentStatus, "PAID");
    report.paidViaBrowser = true;
    const canceled = (
      await api(
        "/api/bookings/" + booking.bookingId,
        undefined,
        token,
        undefined,
        "DELETE",
      )
    ).data;
    assert.equal(canceled.bookingStatus, "CANCELLED");
    assert.equal(canceled.paymentStatus, "REFUNDED");
    report.finalBookingStatus = canceled.bookingStatus;
    report.finalPaymentStatus = canceled.paymentStatus;
    assert.equal(errors.length, 0);
    report.pageErrors = errors;
    const counts = (
      await db.query(
        "SELECT count(*)::int count FROM payment.payments WHERE booking_id=$1",
        [booking.bookingId],
      )
    ).rows[0].count;
    assert.equal(counts, 1);
    report.paymentRows = counts;
    const seats = (await api("/api/seats/" + show.showtimeId)).data.items;
    assert.ok(
      seats
        .filter((s) => seatIds.includes(s.seatId))
        .every((s) => s.status === "AVAILABLE"),
    );
    report.seatsReleased = true;
    const owners = {
      catalog: "movies",
      seat: "seats",
      booking: "bookings",
      payment: "payments",
      notification: "notifications",
    };
    let denied = 0;
    for (const owner of Object.keys(owners)) {
      const u = new URL(c["LIVE_" + owner.toUpperCase() + "_DATABASE_URL"]);
      u.hostname = "127.0.0.1";
      u.port = c.LIVE_PG_PORT;
      const p = new Pool({
        connectionString: u.toString(),
        connectionTimeoutMillis: 3000,
      });
      try {
        for (const foreign of Object.keys(owners).filter((x) => x !== owner)) {
          if (c.INDEPENDENT_DATABASES === "true") {
            const foreignUrl = new URL(u);
            foreignUrl.pathname = "/cinema_" + foreign;
            const other = new Pool({ connectionString: foreignUrl.toString(), connectionTimeoutMillis: 3000 });
            try { await assert.rejects(other.query("SELECT 1"), e => e.code === "42501"); denied++; }
            finally { await other.end(); }
            continue;
          }
          for (const sql of [
            `SELECT * FROM ${foreign}.${owners[foreign]} LIMIT 1`,
            `DELETE FROM ${foreign}.${owners[foreign]} WHERE FALSE`,
          ]) {
            await assert.rejects(p.query(sql), (e) => e.code === "42501");
            denied++;
          }
        }
      } finally {
        await p.end();
      }
    }
    report.deniedCrossDomainOperations = denied;
    report.passed = true;
  } catch (e) {
    report.passed = false;
    report.error = e.stack;
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    await db.end();
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(
      c.INDEPENDENT_DATABASES === "true" ? "docs/verification/availability/flow.json" : "docs/verification/live/flow.json",
      JSON.stringify(report, null, 2) + "\n",
    );
    console.log(JSON.stringify(report));
  }
})();
