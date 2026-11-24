// Captures only disposable fixture data; no production session is read or persisted.
const { chromium } = require("../../frontend/web/node_modules/playwright");
const fs = require("node:fs");
const crypto = require("node:crypto");
const base = "http://localhost:34800";
async function api(route, body, token) {
  const r = await fetch(base + route, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(JSON.stringify(d));
  return d;
}
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const session = await api("/api/auth/register", {
      fullName: "CineMax",
      email: `report-${crypto.randomUUID()}@example.test`,
      password: "fixture-password",
      adminSecret: "ownership-admin-fixture",
    });
    const token = session.accessToken;
    const context = await browser.newContext({
      viewport: { width: 1365, height: 900 },
      deviceScaleFactor: 1,
    });
    await context.addInitScript((s) => {
      localStorage.setItem("cinema_user", JSON.stringify(s.user));
      localStorage.setItem("cinema_access_token", s.accessToken);
      localStorage.setItem("cinema_refresh_token", s.refreshToken);
    }, session);
    const page = await context.newPage();
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: "Book now", exact: true })
      .first()
      .waitFor();
    await page.screenshot({ path: "docs/report/assets/ui-home.png" });
    await page.getByRole("button", { name: "Admin", exact: true }).click();
    await page.locator(".admin-shell").first().waitFor();
    await page
      .getByText("Đang tải dữ liệu quản trị…", { exact: true })
      .waitFor({ state: "hidden" });
    if (await page.locator(".admin-notice.error-text").count())
      throw new Error("Admin failed to load");
    await page.screenshot({ path: "docs/report/assets/ui-admin.png" });
    const movie = (await api("/api/catalog/movies")).items[0],
      show = (await api("/api/catalog/showtimes?movieId=" + movie.movieId))
        .items[0];
    const seats = (await api("/api/seats/" + show.showtimeId)).items
      .filter((x) => x.status === "AVAILABLE")
      .slice(0, 2)
      .map((x) => x.seatId);
    const b = await api(
        "/api/bookings/create",
        { showtimeId: show.showtimeId, seatIds: seats },
        token,
      ),
      p = await api("/api/bookings/pay", { bookingId: b.bookingId }, token);
    if (new URL(p.paymentUrl).origin !== base)
      throw new Error("Checkout left the single origin");
    await page.goto(p.paymentUrl, { waitUntil: "domcontentloaded" });
    await page
      .getByRole("heading", { name: "Hoàn tất thanh toán", exact: true })
      .waitFor();
    await page.screenshot({ path: "docs/report/assets/ui-payment.png" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page
      .getByRole("button", { name: "Xác nhận thanh toán", exact: true })
      .click();
    await page.getByText("Tải mã QR", { exact: true }).waitFor();
    await page.screenshot({ path: "docs/report/assets/ui-ticket.png" });
    const status = await api(
      "/api/bookings/status/" + b.bookingId,
      undefined,
      token,
    );
    if (
      status.bookingStatus !== "BOOKED" ||
      status.paymentStatus !== "PAID" ||
      errors.length
    )
      throw new Error("UI checkout failed");
    fs.writeFileSync(
      "docs/report/ui-verification.json",
      JSON.stringify(
        {
          capturedAt: new Date().toISOString(),
          origin: base,
          paidViaUI: true,
          bookingId: b.bookingId,
          bookingStatus: status.bookingStatus,
          paymentStatus: status.paymentStatus,
          pageErrors: errors,
        },
        null,
        2,
      ) + "\n",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
