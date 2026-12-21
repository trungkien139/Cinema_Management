// Requeue one rejected legacy-admin email through the existing outbox/Kafka
// pipeline. Never re-run booking/payment or overwrite delivered notifications.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Pool}=require('pg'),dotenv=require('dotenv');
const {connection}=require('./split-multihost-databases');
const {notificationRecipient,renderBookingEmail}=require('../shared/booking-email');
async function run(){
 const bookingId=process.argv[2];if(!/^[0-9a-f-]{36}$/i.test(bookingId||''))throw Error('BOOKING_ID_REQUIRED');
 const root=path.resolve(__dirname,'../..'),smtp=dotenv.parse(fs.readFileSync(path.join(root,'infra/multihost/secrets/smtp.env')));
 const context=await connection(),url=new URL(context.url),pools=[];
 const report={checkedAt:new Date().toISOString(),bookingId,eventId:bookingId+':BOOKING_PAID',financialStateChanged:false};
 try{
  url.pathname='/cinema_notification';const notifications=new Pool({connectionString:url.toString(),connectionTimeoutMillis:10000});pools.push(notifications);
  const delivered=(await notifications.query('SELECT status FROM notification.notifications WHERE event_id=$1',[report.eventId])).rows[0];
  if(delivered){report.action='existing_notification_not_modified';report.status=delivered.status;return report;}
  url.pathname='/cinema_booking';const pool=new Pool({connectionString:url.toString(),connectionTimeoutMillis:10000});pools.push(pool);const db=await pool.connect();
  try{
   await db.query('BEGIN');
   const row=(await db.query('SELECT o.* FROM booking.outbox o JOIN booking.bookings b ON b.booking_id=o.booking_id WHERE o.event_id=$1 AND b.booking_status=\'BOOKED\' AND b.payment_status=\'PAID\' FOR UPDATE OF o',[report.eventId])).rows[0];
   if(!row)throw Error('PAID_BOOKING_EVENT_REQUIRED');
   const user=(await db.query('SELECT u.email,u.role FROM booking.users u JOIN booking.bookings b ON b.user_id=u.id::text WHERE b.booking_id=$1',[bookingId])).rows[0];
   if(user?.email!=='admin'||user.role!=='ADMIN')throw Error('LEGACY_ADMIN_RECOVERY_ONLY');
   const recipient=notificationRecipient(user,smtp.SMTP_ADMIN_RECIPIENT||smtp.SMTP_USER);
   if(!recipient.includes('@')||row.payload.to!=='admin')throw Error('INVALID_OR_ALREADY_REPAIRED_RECIPIENT');
   const backup=path.join(root,'infra/multihost/secrets','notification-recovery-'+crypto.randomUUID()+'.json');
   fs.writeFileSync(backup,JSON.stringify(row,null,2)+'\n',{mode:0o600,flag:'wx'});
   const payload={...row.payload,to:recipient,bookingDetails:{...row.payload.bookingDetails,customerEmail:recipient}};
   if(payload.bookingDetails.paymentStatus!=='PAID')throw Error('PAID_EMAIL_SNAPSHOT_REQUIRED');
   payload.content=renderBookingEmail(payload.bookingDetails).text;
   await db.query("UPDATE booking.outbox SET payload=$2,status='PENDING',attempts=0,next_attempt_at=NOW(),last_error=NULL,lease_owner=NULL,lease_until=NULL,sent_at=NULL WHERE event_id=$1",[report.eventId,payload]);
   await db.query('COMMIT');report.action='same_event_requeued';report.recipient='configured_admin_mailbox';report.originalBackedUpPrivately=true;
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
  return report;
 }finally{await Promise.all(pools.map(p=>p.end()));context.db.release();await context.pool.end();}
}
run().then(report=>{const directory=path.resolve(__dirname,'../../docs/verification/admin-mail-fix');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(directory,'recovery.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));}).catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
