const { transaction } = require("../../../../../shared/transaction");
async function recordNotification(db, payload) {
  if (
    !payload?.eventId ||
    !payload.bookingId ||
    typeof payload.to !== "string" ||
    !payload.to.includes("@") ||
    !payload.title ||
    !payload.content
  )
    throw new Error("INVALID_NOTIFICATION_EVENT");
  await db.query(
    `INSERT INTO notifications(event_id,booking_id,recipient,subject,content)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(event_id) DO NOTHING`,
    [
      payload.eventId,
      payload.bookingId,
      payload.to,
      payload.title,
      payload.content,
    ],
  );
}
async function deliverNotifications(pool, transport, from) {
  return transaction(pool, async (client) => {
    const { rows } =
      await client.query(`SELECT * FROM notifications WHERE status = 'PENDING' AND next_attempt_at <= NOW()
      ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 10`);
    for (const row of rows) {
      try {
        if (!transport) throw new Error("SMTP_NOT_CONFIGURED");
        const receipt = await transport.sendMail({
          from,
          to: row.recipient,
          subject: row.subject,
          text: row.content,
          messageId: `<${row.event_id.replace(/[^a-z0-9-]/gi, "-")}@cinema.local>`,
        });
        if (!receipt.accepted?.length)
          throw new Error("SMTP_RECIPIENT_REJECTED");
        await client.query(
          "UPDATE notifications SET status = 'SENT', sent_at = NOW(), last_error = NULL WHERE event_id = $1",
          [row.event_id],
        );
      } catch (error) {
        await client.query(
          `UPDATE notifications SET attempts = attempts + 1, last_error = $2,
          status = CASE WHEN attempts >= 9 THEN 'DEAD' ELSE 'PENDING' END,
          next_attempt_at = NOW() + LEAST(300, POWER(2, attempts + 1)) * INTERVAL '1 second' WHERE event_id = $1`,
          [row.event_id, error.message],
        );
      }
    }
    return rows.length;
  });
}
function createTransport(env) {
  if (!env.smtpHost || !env.smtpFrom) return null;
  return require("nodemailer").createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: env.smtpPort === 465,
    connectionTimeout: 5000,
    socketTimeout: 10000,
    ...(env.smtpUser
      ? { auth: { user: env.smtpUser, pass: env.smtpPass } }
      : {}),
  });
}
module.exports = { recordNotification, deliverNotifications, createTransport };
