const assert = require('node:assert/strict');
const fs = require('node:fs');const path = require('node:path');const crypto = require('node:crypto');
// Opt-in mock acceptance. Creates one fixture, then cancels/refunds and disables it.
const root=path.resolve(__dirname,'../..');
const c=require(root+'/backend/node_modules/dotenv').parse(fs.readFileSync(root+'/infra/multihost/.env'));
const {Pool}=require(root+'/backend/node_modules/pg');
const report={startedAt:new Date().toISOString(),passed:false,provider:'mock',origin:process.env.MULTIHOST_SMOKE_ORIGIN||'https://cinemax.tail411db8.ts.net',paymentHostPortC:Number(c.PAYMENT_PORT_C||14004),steps:[]};
let ctx,db,user,token,bookingId;const key='kb23-'+crypto.randomUUID();
async function api(route,body,method) {
 const r=await fetch(report.origin+route,{method:method||(body?'POST':'GET'),signal:AbortSignal.timeout(60000),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(route==='/api/bookings/create'?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const data=await r.json();report.steps.push({route,method:method||(body?'POST':'GET'),status:r.status,instance:r.headers.get('x-instance-id')});
 if(!r.ok)throw Error(route+': HTTP '+r.status+' '+(data.error||''));return data;
}
(async()=>{
 try {
  assert.equal(process.env.MULTIHOST_SMOKE_FIXTURE_ACCOUNT,'true','Explicitly enable a disposable fixture account');
  const origin=new URL(report.origin);
  assert.ok([`http://${c.IP_A}:5174`,`http://${c.IP_B}:5174`,`http://${c.IP_C}:5174`,'https://cinemax.tail411db8.ts.net'].includes(origin.origin)&&origin.pathname==='/'&&!origin.username&&!origin.password&&!origin.search&&!origin.hash,'Use a configured CineMax origin');
  assert.equal(c.PAYMENT_PROVIDER,'mock');assert.equal(c.ALLOW_MOCK_PAYMENTS,'true');
  const routing=JSON.parse(fs.readFileSync(root+'/docs/verification/demo-manual/payment-routing-latest.json'));
  assert.equal(routing.passed,true);assert.ok(Date.now()-Date.parse(routing.completedAt)<180000,'Need fresh routing proof');
  ctx=await require(root+'/backend/scripts/split-multihost-databases').connection();ctx.db.release();ctx.db=null;
  const u=new URL(ctx.url);u.pathname='/cinema_booking';db=new Pool({connectionString:u.toString(),connectionTimeoutMillis:10000,query_timeout:15000});db.on('error',()=>{});
  const email='kb23-payment-'+crypto.randomUUID()+'@example.invalid',password=crypto.randomBytes(24).toString('base64url');
  user=(await api('/api/auth/register',{fullName:'KB2.3 Payment HA verification',email,password})).user;
  token=(await api('/api/auth/login',{email,password})).accessToken;
  const shows=(await api('/api/catalog/showtimes')).items;let selected,seat;
  for(const show of shows.slice(0,10)){
   const seats=(await api('/api/seats/'+encodeURIComponent(show.showtimeId))).items;
   seat=seats.find(s=>s.status==='AVAILABLE');if(seat){selected=show;break}
  }
  assert.ok(selected&&seat,'Need existing available seats');
  const booking=await api('/api/bookings/create',{showtimeId:selected.showtimeId,seatIds:[seat.seatId]});bookingId=booking.bookingId;report.bookingId=bookingId;
  assert.equal(booking.bookingStatus,'PENDING_PAYMENT');
  const pay=await api('/api/bookings/pay',{bookingId});assert.ok(pay.paymentRef);report.paymentRef=pay.paymentRef;
  await api('/api/bookings/mock-payment',{bookingId,outcome:'SUCCESS'});
  const state=await api('/api/bookings/status/'+bookingId);
  assert.equal(state.bookingStatus,'BOOKED');assert.equal(state.paymentStatus,'PAID');report.paid=true;
  const purl=new URL(ctx.url);purl.pathname='/cinema_payment';const paymentDb=new Pool({connectionString:purl.toString(),connectionTimeoutMillis:10000});
  try{const rows=(await paymentDb.query('SELECT status,provider FROM payment.payments WHERE booking_id=$1',[bookingId])).rows;assert.equal(rows.length,1);assert.equal(rows[0].status,'PAID');report.providerStored=rows[0].provider;assert.equal(rows[0].provider.toLowerCase(),'mock');report.singleMockPayment=true;}finally{await paymentDb.end()}
  report.passed=true;
 }catch(e){report.error=e.message}
 finally{
  const errors=[];
  if(db&&user){
   try {
    const rows=(await db.query('SELECT booking_id FROM booking.bookings WHERE user_id::text=$1 AND request_key=$2',[String(user.id),key])).rows;
    for(const row of rows){await api('/api/bookings/'+row.booking_id,undefined,'DELETE');const state=(await db.query('SELECT booking_status,payment_status FROM booking.bookings WHERE booking_id=$1',[row.booking_id])).rows[0];assert.equal(state.booking_status,'CANCELLED');if(report.paid)assert.equal(state.payment_status,'REFUNDED');report.fixtureCancelled=true;report.fixtureRefunded=state.payment_status==='REFUNDED';}
   }catch(e){errors.push(e.message)}
   try {await db.query('UPDATE booking.users SET active=false,token_version=token_version+1 WHERE id::text=$1',[String(user.id)]);await db.query('UPDATE booking.refresh_tokens SET revoked=true WHERE user_id=$1',[user.id]);report.fixtureAccountDisabled=true;}catch(e){errors.push(e.message)}
  }
  if(db)await db.end();if(ctx)await ctx.pool.end();
  if(errors.length){report.cleanupErrors=errors;report.passed=false}
  report.completedAt=new Date().toISOString();const directory=path.join(root,'docs/verification/demo-manual');fs.mkdirSync(directory,{recursive:true});const content=JSON.stringify(report,null,2)+'\n';fs.writeFileSync(path.join(directory,'payment-c-ha-latest.json'),content);fs.writeFileSync(path.join(directory,'kb23-flow-'+crypto.randomUUID()+'.json'),content,{flag:'wx'});console.log(JSON.stringify(report,null,2));if(!report.passed)process.exitCode=1;
 }
})().catch(e=>{console.error(e.message);process.exitCode=1});
