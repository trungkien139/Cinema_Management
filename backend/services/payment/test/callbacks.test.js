const test=require('node:test');const assert=require('node:assert/strict');
process.env.DATA_OWNERSHIP='false';process.env.INDEPENDENT_DATABASES='false';
const express=require('express');
const {pool}=require('../src/config/db');
const {createPaymentRouter}=require('../src/modules/payment/payment.controller');
const {signParams}=require('../src/modules/payment/vnpay');
test('browser return cannot commit payment, invalid IPN cannot query DB, and retry preserves pay creation date',async t=>{
 const original=pool.query;const queries=[];
 const payment={payment_ref:'payment-1',booking_id:'booking-1',user_id:'user-1',amount:120000,status:'PENDING',
  provider:'VNPAY',provider_txn_ref:'txn-1',expires_at:'2030-01-01T00:00:00Z',created_at:'2026-11-29T18:00:00Z'};
 pool.query=async(sql)=>{queries.push(sql);assert.match(sql.trim(),/^SELECT/);
  return {rowCount:1,rows:[sql.includes('FROM bookings')?{booking_status:'PAYING',hold_expires_at:'2030-01-01T00:00:00Z',total_amount:120000}:payment]};};
 const env={paymentProvider:'vnpay',vnPayEnvironment:'sandbox',vnPayTmnCode:'MERCHANT',vnPayHashSecret:'fixture-secret',
  vnPayPaymentUrl:'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',vnPayRefundUrl:'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction',
  vnPayReturnUrl:'https://callbacks.merchant.test/api/payments/vnpay/return',vnPayIpnUrl:'https://callbacks.merchant.test/api/payments/vnpay/ipn',
  frontendUrl:'https://cinemax.tail411db8.ts.net',internalServiceSecret:'fixture-internal'};
 const app=express();app.use(express.json());app.use('/api/payments',createPaymentRouter(env));
 const server=app.listen(0,'127.0.0.1');await require('node:events').once(server,'listening');
 t.after(async()=>{pool.query=original;server.closeAllConnections();await new Promise(r=>server.close(r));await pool.end();});
 const base='http://127.0.0.1:'+server.address().port;
 const params={vnp_TmnCode:'MERCHANT',vnp_TxnRef:'txn-1',vnp_Amount:'12000000',vnp_OrderInfo:'Cinema ticket booking',
  vnp_ResponseCode:'00',vnp_TransactionStatus:'00',vnp_TransactionNo:'12345',vnp_PayDate:'20261130010020'};
 const signed={...params,vnp_SecureHash:signParams(params,env.vnPayHashSecret)};
 const returned=await fetch(base+'/api/payments/vnpay/return?'+new URLSearchParams(signed),{redirect:'manual'});
 assert.equal(returned.status,302);assert.equal(new URL(returned.headers.get('location')).searchParams.get('bookingId'),'booking-1');
 assert.equal(queries.length,1);assert.match(queries[0],/^\s*SELECT/);
 queries.length=0;
 const invalid=await fetch(base+'/api/payments/vnpay/ipn?'+new URLSearchParams({...signed,vnp_SecureHash:signed.vnp_SecureHash+'zz'}));
 assert.equal((await invalid.json()).RspCode,'97');assert.equal(queries.length,0);
 for(let i=0;i<2;i++){
  const response=await fetch(base+'/api/payments/initiate',{method:'POST',headers:{'Content-Type':'application/json','X-Internal-Service-Secret':'fixture-internal'},
   body:JSON.stringify({bookingId:'booking-1',userId:'user-1',amount:120000,clientIp:'127.0.0.1'})});
  assert.equal(response.status,200);const data=await response.json();
  assert.equal(new URL(data.paymentUrl).searchParams.get('vnp_CreateDate'),'20261130010000');
 }
});
