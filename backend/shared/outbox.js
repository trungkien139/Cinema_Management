const crypto=require('node:crypto');
const {context,log,runContext}=require('./observability');
// Enqueue in the SAME transaction that commits the business state.
async function enqueueBookingEvent(client, event, booking) {
  const user = await client.query(
    "SELECT email, full_name, phone, role FROM users WHERE id::text = $1",
    [booking.user_id],
  );
  const recipient=require('./booking-email').notificationRecipient(user.rows[0],process.env.SMTP_ADMIN_RECIPIENT||process.env.SMTP_USER);
  const version=(await client.query("UPDATE bookings SET event_version=event_version+1 WHERE booking_id=$1 RETURNING event_version",[booking.booking_id])).rows[0].event_version;
  const bookingDetails={bookingId:booking.booking_id,customerName:user.rows[0]?.full_name,
    customerPhone:user.rows[0]?.phone,customerEmail:recipient,
    movieTitle:booking.movie_title,showtimeId:booking.showtime_id,showtimeLabel:booking.showtime_label,
    startsAt:booking.show_starts_at,showDate:booking.show_date,showMonth:booking.show_month,showYear:booking.show_year,
    seatIds:booking.seat_ids,totalAmount:Number(booking.total_amount),paymentStatus:booking.payment_status,
    bookingStatus:booking.booking_status,isSample:(booking.request_key||'').startsWith('admin-sample-'),event};
  const payload = {
    eventType:event,aggregateId:booking.booking_id,aggregateVersion:version,schemaVersion:1,
    correlationId:context.getStore()?.correlationId||crypto.randomUUID(),causationId:context.getStore()?.correlationId||booking.booking_id,
    eventId: `${booking.booking_id}:${event}`,
    event,
    bookingId: booking.booking_id,
    to: recipient,
    title: (bookingDetails.isSample?'[Dữ liệu mẫu] ':'')+(
      event === "BOOKING_PAID"
        ? `Vé đã xác nhận: ${booking.movie_title}`
        : `Đã hủy vé: ${booking.movie_title}`),
    content: require('./booking-email').renderBookingEmail(bookingDetails).text,
    bookingDetails,
  };
  await client.query(
    `INSERT INTO outbox(event_id,booking_id,event_type,payload)
    VALUES($1,$2,$3,$4) ON CONFLICT(event_id) DO NOTHING`,
    [payload.eventId, booking.booking_id, event, payload],
  );
}
async function dispatchOutbox(pool, publish) {
  const owner=crypto.randomUUID(),client=await pool.connect();let rows;
  try {
    await client.query("BEGIN");
    rows=(await client.query(`SELECT * FROM outbox WHERE status='PENDING' AND next_attempt_at<=NOW()
      AND (lease_until IS NULL OR lease_until<=NOW()) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 20`)).rows;
    for(const row of rows)await client.query("UPDATE outbox SET lease_owner=$2,lease_until=NOW()+INTERVAL '120 seconds' WHERE event_id=$1",[row.event_id,owner]);
    await client.query("COMMIT");
  } catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  // Publish outside the claim transaction. A crash may replay the event; inbox dedup is required.
  for(const row of rows)await runContext({correlationId:row.payload.correlationId,bookingId:row.booking_id},async()=>{
    try {
      if(!(await publish(row.payload)))throw new Error('KAFKA_UNAVAILABLE');
      await pool.query("UPDATE outbox SET status='SENT',sent_at=NOW(),last_error=NULL,lease_owner=NULL,lease_until=NULL WHERE event_id=$1 AND lease_owner=$2",[row.event_id,owner]);
      log('outbox.published',{eventId:row.event_id,bookingId:row.booking_id,outcome:'SENT'});
    }catch(error){await pool.query(`UPDATE outbox SET attempts=attempts+1,last_error=$2,status=CASE WHEN attempts>=9 THEN 'DEAD' ELSE 'PENDING' END,
      next_attempt_at=NOW()+LEAST(300,POWER(2,attempts+1))*INTERVAL '1 second',lease_owner=NULL,lease_until=NULL WHERE event_id=$1 AND lease_owner=$3`,[row.event_id,error.message,owner]);}
  });
  return rows.length;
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
