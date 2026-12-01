const test=require('node:test');const assert=require('node:assert/strict');
const {renderBookingEmail,packNotification,unpackNotification,publicNotification}=require('../shared/booking-email');
const details={bookingId:'BOOK-EMAIL-001',customerName:'Nguyễn Văn An',customerPhone:'0900000000',customerEmail:'fixture@example.test',movieTitle:'Dune: Part Two',startsAt:'2026-12-01T12:30:00Z',seatIds:['E1','E2'],totalAmount:240000,paymentStatus:'PAID',poster:'https://image.tmdb.org/t/p/w500/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg'};
test('only the legacy admin username uses its configured notification mailbox',()=>{
 const {notificationRecipient}=require('../shared/booking-email');
 assert.equal(notificationRecipient({email:'admin',role:'ADMIN'},'owner@example.test'),'owner@example.test');
 for(const address of ['',undefined,'admin','bad\r\nBcc:x@example.test'])assert.equal(notificationRecipient({email:'admin',role:'ADMIN'},address),'admin');
 assert.equal(notificationRecipient({email:'customer@example.test',role:'CUSTOMER'},'owner@example.test'),'customer@example.test');
 assert.equal(notificationRecipient({email:'admin',role:'CUSTOMER'},'owner@example.test'),'admin');
 assert.equal(notificationRecipient({email:'other-admin@example.test',role:'ADMIN'},'owner@example.test'),'other-admin@example.test');
});
test('paid outbox uses the resolved admin recipient in both envelope and email snapshot',async()=>{
 const previous=process.env.SMTP_ADMIN_RECIPIENT;process.env.SMTP_ADMIN_RECIPIENT='owner@example.test';let payload;
 try{
  await require('../shared/outbox').enqueueBookingEvent({query:async(sql,args)=>{
   if(sql.startsWith('SELECT email'))return{rows:[{email:'admin',role:'ADMIN',full_name:'Operator',phone:''}]};
   if(sql.startsWith('UPDATE bookings'))return{rows:[{event_version:1}]};
   payload=args[3];return{rowCount:1};
  }},'BOOKING_PAID',{booking_id:'b',user_id:'u',movie_title:'Film',seat_ids:['A1'],total_amount:120000,payment_status:'PAID',booking_status:'BOOKED'});
  assert.equal(payload.to,'owner@example.test');assert.equal(payload.bookingDetails.customerEmail,payload.to);assert.match(payload.content,/owner@example.test/);assert.match(payload.content,/ĐÃ THANH TOÁN/);
 }finally{if(previous===undefined)delete process.env.SMTP_ADMIN_RECIPIENT;else process.env.SMTP_ADMIN_RECIPIENT=previous;}
});
test('booking email includes customer, dated showtime, seats, total, ID, poster and explicit payment state',()=>{
 const mail=renderBookingEmail(details);
 for(const value of ['Nguyễn Văn An','0900000000','fixture@example.test','Dune: Part Two','E1, E2','240.000','BOOK-EMAIL-001','19:30','01/12/2026','ĐÃ THANH TOÁN'])assert.ok(mail.text.includes(value),value);
 assert.match(mail.text,/Số lượng ghế: 2/);assert.match(mail.html,/<img src="https:\/\/image.tmdb.org/);assert.match(mail.html,/font-size:25px/);
 assert.match(renderBookingEmail({...details,paymentStatus:'UNPAID'}).html,/CHƯA THANH TOÁN/);
 assert.match(renderBookingEmail({...details,paymentStatus:'REFUNDED'}).html,/ĐÃ HOÀN TIỀN/);
 assert.match(renderBookingEmail({...details,paymentStatus:undefined}).html,/CHƯA XÁC NHẬN THANH TOÁN/);
});
test('email escapes untrusted fields, rejects unsafe/private image URLs and preserves legacy notification text',()=>{
 for(const poster of ['javascript:alert(1)','http://localhost/a.jpg','https://127.0.0.1/a','https://host.tail411db8.ts.net/a']){
  const mail=renderBookingEmail({...details,customerName:'<script>alert(1)</script>',movieTitle:'" onerror="x',poster});
  assert.doesNotMatch(mail.html,/<script|<img /);assert.match(mail.html,/&lt;script&gt;/);
 }
 const payload={content:'Plain email',bookingDetails:details};const encoded=packNotification(payload);
 assert.deepEqual(unpackNotification(encoded).details,details);assert.equal(publicNotification({content:encoded}).content,'Plain email');
 assert.deepEqual(unpackNotification('Old notification'),{text:'Old notification',details:null});
});
test('outbox snapshot survives inbox dedup, renders HTML outside DB locks, and keeps plain legacy delivery',
 {skip:!process.env.CINEMA_TEST_DATABASE_URL},async()=>{
 const {Pool}=require('pg');const {migrate}=require('../scripts/migrate');const {transaction}=require('../shared/transaction');
 const {enqueueBookingEvent}=require('../shared/outbox');const {recordNotification,deliverNotifications}=require('../services/notification/src/modules/notification/delivery');
 const admin=new Pool({connectionString:process.env.CINEMA_TEST_DATABASE_URL});const schema='mail_'+require('node:crypto').randomUUID().replace(/-/g,'');
 await admin.query(`CREATE SCHEMA ${schema}`);const url=new URL(process.env.CINEMA_TEST_DATABASE_URL);url.searchParams.set('options',`-c search_path=${schema}`);const pool=new Pool({connectionString:url.toString()});
 try{
  await migrate({databaseUrl:url.toString()});
  await pool.query("INSERT INTO users(id,full_name,email,phone,password_hash) VALUES('u','Nguyễn Văn An','fixture@example.test','0900000000','hash')");
  await pool.query("INSERT INTO movies(movie_id,title,genre,rating,poster,showtime_key) VALUES('m','Dune: Part Two','Drama','8','https://image.tmdb.org/poster.jpg','m')");
  await pool.query("INSERT INTO showtimes(showtime_id,movie_id,movie_title,showtime_key,label,starts_at,seat_price) VALUES('show','m','Dune: Part Two','m','19:30',NOW()+INTERVAL '1 day',120000)");
  await pool.query("INSERT INTO bookings(booking_id,user_id,movie_title,showtime_id,showtime_label,show_date,show_month,show_year,seat_ids,seat_price,total_amount,hold_expires_at,booking_status,payment_status) VALUES('b','u','Dune: Part Two','show','19:30',1,12,2026,ARRAY['E1','E2'],120000,240000,NOW()+INTERVAL '1 day','BOOKED','PAID')");
  await transaction(pool,async c=>enqueueBookingEvent(c,'BOOKING_PAID',(await c.query("SELECT * FROM bookings WHERE booking_id='b'")).rows[0]));
  const payload=(await pool.query('SELECT payload FROM outbox')).rows[0].payload;
  assert.equal(payload.bookingDetails.customerPhone,'0900000000');assert.equal(payload.bookingDetails.paymentStatus,'PAID');
  await recordNotification(pool,payload);await recordNotification(pool,payload);assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM notifications')).rows[0].n,1);
  let sent=0,lookups=0;
  const unlocked=async()=>{const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT * FROM notifications FOR UPDATE NOWAIT');await c.query('ROLLBACK');}finally{c.release();}};
  const transport={sendMail:async mail=>{await unlocked();sent++;assert.match(mail.html,/ĐÃ THANH TOÁN/);assert.match(mail.html,/https:\/\/image.tmdb.org/);assert.match(mail.text,/0900000000/);return{accepted:['fixture@example.test']};}};
  await Promise.all([1,2].map(()=>deliverNotifications(pool,transport,'cinema@example.test',{getShowtime:async(db,id,opts)=>{await unlocked();assert.equal(opts.sellable,false);lookups++;return{poster:details.poster};}})));
  assert.equal(sent,1);assert.equal(lookups,1);assert.equal((await pool.query('SELECT status FROM notifications')).rows[0].status,'SENT');
  await recordNotification(pool,{eventId:'legacy',bookingId:'b',to:'fixture@example.test',title:'Legacy',content:'Legacy text'});
  await deliverNotifications(pool,{sendMail:async mail=>{assert.equal(mail.text,'Legacy text');assert.equal(mail.html,undefined);return{accepted:['fixture@example.test']};}},'cinema@example.test');
  await recordNotification(pool,{...payload,eventId:'reclaimed',aggregateVersion:undefined});
  let duplicateSend=false;
  await deliverNotifications(pool,{sendMail:async()=>{duplicateSend=true;return{accepted:['fixture@example.test']};}},'cinema@example.test',{getShowtime:async()=>{await pool.query("UPDATE notifications SET delivery_owner='replacement-owner' WHERE event_id='reclaimed'");return{poster:details.poster};}});
  assert.equal(duplicateSend,false,'worker that lost its lease must not send');

 }finally{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();}
});
