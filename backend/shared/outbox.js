// Enqueue in the SAME transaction that commits the business state.
async function enqueueBookingEvent(client, event, booking) {
  const user = await client.query(
    "SELECT email FROM users WHERE id::text = $1",
    [booking.user_id],
  );
  const payload = {
    eventId: `${booking.booking_id}:${event}`,
    event,
    bookingId: booking.booking_id,
    to: user.rows[0]?.email,
    title:
      event === "BOOKING_PAID"
        ? `Vé đã xác nhận: ${booking.movie_title}`
        : `Đã hủy vé: ${booking.movie_title}`,
    content: `${booking.movie_title} · ${booking.showtime_label} · Ghế ${booking.seat_ids.join(", ")} · ${Number(booking.total_amount)} VND`,
  };
  await client.query(
    `INSERT INTO outbox(event_id,booking_id,event_type,payload)
    VALUES($1,$2,$3,$4) ON CONFLICT(event_id) DO NOTHING`,
    [payload.eventId, booking.booking_id, event, payload],
  );
}
async function dispatchOutbox(pool, publish) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } =
      await client.query(`SELECT * FROM outbox WHERE status = 'PENDING' AND next_attempt_at <= NOW()
      ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 20`);
    for (const row of rows) {
      try {
        if (!(await publish(row.payload))) throw new Error("KAFKA_UNAVAILABLE");
        await client.query(
          "UPDATE outbox SET status = 'SENT', sent_at = NOW(), last_error = NULL WHERE event_id = $1",
          [row.event_id],
        );
      } catch (error) {
        await client.query(
          `UPDATE outbox SET attempts = attempts + 1, last_error = $2,
          status = CASE WHEN attempts >= 9 THEN 'DEAD' ELSE 'PENDING' END,
          next_attempt_at = NOW() + LEAST(300, POWER(2, attempts + 1)) * INTERVAL '1 second' WHERE event_id = $1`,
          [row.event_id, error.message],
        );
      }
    }
    await client.query("COMMIT");
    return rows.length;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
function startWorker(work, interval = 5000) {
  let active = null, stopped = false;
  const tick = () => {
    if (active || stopped) return;
    active = Promise.resolve().then(work).catch(error => {
      console.error("worker:", error.message);
    }).finally(() => { active = null; });
  };
  const timer = setInterval(tick, interval);
  timer.unref();
  tick();
  return () => {
    stopped = true;
    clearInterval(timer);
    return active || Promise.resolve();
  };
}
module.exports = { enqueueBookingEvent, dispatchOutbox, startWorker };
