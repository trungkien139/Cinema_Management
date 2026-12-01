const test=require('node:test');const assert=require('node:assert/strict');const crypto=require('node:crypto');
const {sanitize,runContext}=require('../shared/observability');
const {postInternal,closeHttpClients}=require('../shared/http-client');
test('metrics remains bounded with a hung database and does not queue probes or invent zero backlog',async t=>{
 const express=require('express');const {mount}=require('../shared/observability');let queries=0;
 const app=express();mount(app,'booking-order',{db:{query:()=>{queries++;return new Promise(()=>{});}}});
 const server=app.listen(0,'127.0.0.1');await require('node:events').once(server,'listening');
 t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
 const url=`http://127.0.0.1:${server.address().port}/metrics`;
 const responses=await Promise.all(Array.from({length:8},()=>fetch(url,{signal:AbortSignal.timeout(2000)}).then(r=>r.text())));
 assert.equal(queries,1);
 for(const body of responses){assert.match(body,/cinema_async_stats_available\{service="booking-order"\} 0/);assert.doesNotMatch(body,/cinema_async_pending|cinema_recovery_pending/);}
 await fetch(url,{signal:AbortSignal.timeout(1000)});assert.equal(queries,1);
});
test('structured fields redact secrets and nested personal data',()=>{
 const text=JSON.stringify(sanitize({password:'sensitive-pw',token:'sensitive-jwt',user:{email:'private@example.test'},bookingId:'booking-1'}));
 assert.ok(!text.includes('sensitive-'));assert.ok(!text.includes('private@'));assert.ok(text.includes('booking-1'));
});
test('correlation propagates through the internal HTTP client',async t=>{
 const server=require('node:http').createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({correlation:req.headers['x-correlation-id']}));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>{closeHttpClients();server.closeAllConnections();return new Promise(r=>server.close(r));});
 const result=await runContext({correlationId:'trace-fixture-1'},()=>postInternal({internalServiceSecret:'fixture'},`http://127.0.0.1:${server.address().port}`,{}));
 assert.equal(result.data.correlation,'trace-fixture-1');
});
test('versioned inbox ignores duplicates/old events and workers do not hold DB row locks across network calls',
 {skip:!process.env.CINEMA_TEST_DATABASE_URL},async()=>{
 const {Pool}=require('pg');const {migrate}=require('../scripts/migrate');
 const admin=new Pool({connectionString:process.env.CINEMA_TEST_DATABASE_URL});const schema=`events_${crypto.randomUUID().replace(/-/g,'')}`;
 await admin.query(`CREATE SCHEMA ${schema}`);const url=new URL(process.env.CINEMA_TEST_DATABASE_URL);url.searchParams.set('options',`-c search_path=${schema}`);
 const pool=new Pool({connectionString:url.toString()});
 try{
  await migrate({databaseUrl:url.toString()});
  await pool.query("INSERT INTO users(id,full_name,email,password_hash) VALUES('u','Fixture','fixture@example.test','hash')");
  await pool.query("INSERT INTO movies(movie_id,title,genre,rating,poster,showtime_key) VALUES('m','Film','Drama','8','poster','m')");
  await pool.query("INSERT INTO showtimes(showtime_id,movie_id,movie_title,showtime_key,label,starts_at,seat_price) VALUES('s','m','Film','m','20:00',NOW()+INTERVAL '1 day',120000)");
  await pool.query("INSERT INTO bookings(booking_id,user_id,movie_title,showtime_id,showtime_label,show_date,show_month,show_year,seat_ids,seat_price,total_amount,hold_expires_at) VALUES('b','u','Film','s','20:00',1,1,2026,ARRAY['A1'],120000,120000,NOW()+INTERVAL '1 day')");
  const {recordNotification,deliverNotifications}=require('../services/notification/src/modules/notification/delivery');
  const payload={bookingId:'b',to:'fixture@example.test',title:'Fixture',content:'Fixture',correlationId:'trace-events'};
  await recordNotification(pool,{...payload,eventId:'b:CANCELLED',aggregateVersion:2});
  await recordNotification(pool,{...payload,eventId:'b:PAID',aggregateVersion:1});
  await recordNotification(pool,{...payload,eventId:'b:CANCELLED',aggregateVersion:2});
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM notifications')).rows[0].n,1);
  const checkUnlocked=async table=>{const c=await pool.connect();try{await c.query('BEGIN');await c.query(`SELECT * FROM ${table} FOR UPDATE NOWAIT`);await c.query('ROLLBACK');}finally{c.release();}};
  await deliverNotifications(pool,{sendMail:async()=>{await checkUnlocked('notifications');return{accepted:['fixture@example.test']};}},'fixture@example.test');
  const {enqueueBookingEvent,dispatchOutbox}=require('../shared/outbox');const {transaction}=require('../shared/transaction');
  await runContext({correlationId:'trace-outbox'},()=>transaction(pool,async c=>enqueueBookingEvent(c,'BOOKING_PAID',(await c.query("SELECT * FROM bookings WHERE booking_id='b'")).rows[0])));
  let published=0;
  const results=await Promise.all([1,2].map(()=>dispatchOutbox(pool,async event=>{published++;await checkUnlocked('outbox');assert.equal(event.correlationId,'trace-outbox');assert.equal(event.schemaVersion,1);return true;})));
  assert.equal(published,1);assert.equal(results.reduce((a,b)=>a+b,0),1);
 }finally{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();}
});
test('readiness keeps Booking available when Kafka degrades but rejects a missing Seat dependency',async t=>{
 const express=require('express');const {mount}=require('../shared/observability');
 async function serve(service,options){const app=express();mount(app,service,options);const server=app.listen(0,'127.0.0.1');await require('node:events').once(server,'listening');t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));return`http://127.0.0.1:${server.address().port}`;}
 const booking=await serve('booking-order',{db:{query:async()=>{}},kafkaStatus:()=>false});
 const ready=await fetch(booking+'/ready');assert.equal(ready.status,200);assert.equal((await ready.json()).dependencies.kafka,'degraded_async_delivery');
 const seat=await serve('seat-management',{db:{query:async()=>{}},redis:{ping:async()=>{throw new Error('down');}}});
 assert.equal((await fetch(seat+'/live')).status,200);assert.equal((await fetch(seat+'/ready')).status,503);
});
