const crypto=require('node:crypto');
const {packNotification,unpackNotification,renderBookingEmail}=require('../../../../../shared/booking-email');
const {log,runContext}=require('../../../../../shared/observability');
const { transaction } = require("../../../../../shared/transaction");
async function recordNotification(db, payload) {
  if (db.connect && !db.release) return transaction(db,client=>recordNotification(client,payload));
  if (
    !payload?.eventId ||
    !payload.bookingId ||
    typeof payload.to !== "string" ||
    !payload.to.includes("@") ||
    !payload.title ||
    !payload.content
  )
    throw new Error("INVALID_NOTIFICATION_EVENT");
  if(payload.aggregateVersion){
    const fresh=await db.query(`INSERT INTO notification_aggregates(booking_id,last_version) VALUES($1,$2)
      ON CONFLICT(booking_id) DO UPDATE SET last_version=$2 WHERE notification_aggregates.last_version<$2 RETURNING booking_id`,[payload.bookingId,payload.aggregateVersion]);
    if(!fresh.rowCount)return {ignored:'duplicate_or_stale'};
  }
  log('notification.received',{eventId:payload.eventId,bookingId:payload.bookingId,correlationId:payload.correlationId,outcome:'persisting'});
  await db.query(
    `INSERT INTO notifications(event_id,booking_id,recipient,subject,content)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(event_id) DO NOTHING`,
    [
      payload.eventId,
      payload.bookingId,
      payload.to,
      payload.title,
      packNotification(payload),
    ],
  );
}
async function deliverNotifications(pool, transport, from, options={}) {
  const owner=crypto.randomUUID();
  const rows=await transaction(pool,async client=>{
    const rows=(await client.query(`SELECT * FROM notifications WHERE status='PENDING' AND next_attempt_at<=NOW()
      AND (delivery_lease_until IS NULL OR delivery_lease_until<=NOW()) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 10`)).rows;
    for(const row of rows)await client.query("UPDATE notifications SET delivery_owner=$2,delivery_lease_until=NOW()+INTERVAL '120 seconds' WHERE event_id=$1",[row.event_id,owner]);
    return rows;
  });
  for(const row of rows){try{
    if(!transport)throw new Error('SMTP_NOT_CONFIGURED');
    const stored=unpackNotification(row.content);
    let mail={text:stored.text};
    if(stored.details){
      const details={...stored.details};
      if(!details.poster&&details.showtimeId){
        const showtime=await (options.getShowtime||require('../../../../../shared/inventory').getShowtime)(pool,details.showtimeId,{sellable:false});
        details.poster=showtime.poster;
      }
      mail=renderBookingEmail(details);
    }
    // Metadata lookup can outlive the batch lease. Recheck ownership before
    // sending so a reclaimed row cannot be mailed by two workers.
    const lease=await pool.query("UPDATE notifications SET delivery_lease_until=NOW()+INTERVAL '120 seconds' WHERE event_id=$1 AND delivery_owner=$2 AND status='PENDING' RETURNING event_id",[row.event_id,owner]);
    if(!lease.rowCount)continue;
    const receipt=await transport.sendMail({from,to:row.recipient,subject:row.subject,...mail,disableFileAccess:true,disableUrlAccess:true,messageId:`<${row.event_id.replace(/[^a-z0-9-]/gi,'-')}@cinema.local>`});
    if(!receipt.accepted?.length)throw new Error('SMTP_RECIPIENT_REJECTED');
    await pool.query("UPDATE notifications SET status='SENT',sent_at=NOW(),last_error=NULL,delivery_owner=NULL,delivery_lease_until=NULL WHERE event_id=$1 AND delivery_owner=$2",[row.event_id,owner]);
  }catch(error){await pool.query(`UPDATE notifications SET attempts=attempts+1,last_error=$2,status=CASE WHEN attempts>=9 THEN 'DEAD' ELSE 'PENDING' END,
    next_attempt_at=NOW()+LEAST(300,POWER(2,attempts+1))*INTERVAL '1 second',delivery_owner=NULL,delivery_lease_until=NULL WHERE event_id=$1 AND delivery_owner=$3`,[row.event_id,error.message,owner]);}}
  return rows.length;
}
function createTransport(env) {
  return require('../../../../../shared/smtp').createSmtpTransport(env);
}
module.exports = { recordNotification, deliverNotifications, createTransport };
