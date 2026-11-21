// Run ONLY against test/compose.smoke.yml. Uses isolated sample accounts and mock payments.
const assert = require("node:assert/strict");
const booking = "http://127.0.0.1:14603/api/bookings",
  auth = "http://127.0.0.1:14603/api/auth",
  catalog = "http://127.0.0.1:14606/api/catalog";
async function request(
  url,
  body,
  token,
  method = body ? "POST" : "GET",
  extra = {},
) {
  const response = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extra,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  assert.ok(response.ok, `${method} ${url}: ${JSON.stringify(data)}`);
  return data;
}
async function poll(work) {
  let last;
  for (let i = 0; i < 60; i++) {
    try {
      const value = await work();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw last || new Error("Timed out");
}
(async () => {
  await poll(() => request("http://127.0.0.1:14603/health"));
  const admin = await request(`${auth}/register`, {
    fullName: "Smoke Admin",
    email: `smoke-${crypto.randomUUID()}@example.test`,
    password: "secret123",
    adminSecret: "smoke-test-admin",
  });
  const token = admin.accessToken;
  assert.equal(admin.user.role, "ADMIN");
  const movie = await poll(async () => {
    const result = await request(`${catalog}/movies`);
    return result.items[0];
  });
  const show = (await request(`${catalog}/showtimes?movieId=${movie.movieId}`))
    .items[0];
  assert.ok(show);
  const denied = await fetch("http://127.0.0.1:14601/api/seats/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(denied.status, 401);
  const key = crypto.randomUUID(),
    body = { showtimeId: show.showtimeId, seatIds: ["A1"] };
  const b = await request(`${booking}/create`, body, token, "POST", {
    "Idempotency-Key": key,
  });
  assert.equal(b.totalAmount, show.seatPrice);
  await request(`${booking}/pay`, { bookingId: b.bookingId }, token);
  const paid = await request(
    `${booking}/mock-payment`,
    { bookingId: b.bookingId, outcome: "SUCCESS" },
    token,
  );
  assert.equal(paid.status, "PAID");
  assert.equal(
    (await request(`${booking}/status/${b.bookingId}`, null, token))
      .bookingStatus,
    "BOOKED",
  );
  assert.equal(
    (
      await request(`${booking}/create`, body, token, "POST", {
        "Idempotency-Key": key,
      })
    ).bookingId,
    b.bookingId,
  );
  const notification = await poll(async () => {
    const result = await request(`${booking}/admin/review`, null, token);
    return result.notifications.find((n) => n.booking_id === b.bookingId);
  });
  assert.notEqual(notification.status, "SENT"); // SMTP is deliberately unconfigured in the fixture.
  await request(`${booking}/${b.bookingId}`, null, token, "DELETE");
  const cancelled = await request(
    `${booking}/status/${b.bookingId}`,
    null,
    token,
  );
  assert.equal(cancelled.bookingStatus, "CANCELLED");
  assert.equal(cancelled.paymentStatus, "REFUNDED");
  console.log(
    "PASS: Docker boot/migration, Catalog, protected Seat API, idempotent booking, mock payment, Kafka→persistent notification, refund.",
  );
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
