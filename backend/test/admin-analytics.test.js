const test=require('node:test'),assert=require('node:assert/strict');
const {dateRange,getAnalytics}=require('../shared/admin-analytics');
test('analytics rejects invalid, reversed, and unbounded date ranges',()=>{
 for(const query of [{from:'2026-02-31',to:'2026-03-01'},{to:'bad'},{from:'2026-02-02',to:'2026-02-01'},{from:'2020-01-01',to:'2026-01-01'}])assert.throws(()=>dateRange(query),e=>e.statusCode===400);
 assert.deepEqual(dateRange({from:'2026-11-01',to:'2026-11-30'}),{from:'2026-11-01',to:'2026-11-30'});
});
test('public booking requests cannot hide revenue with reserved sample request keys',async()=>{
 const {createBooking}=require('../services/booking-order/src/modules/booking/booking.service');
 await assert.rejects(createBooking({requestKey:'admin-sample-abuse',seatIds:['A1']}),/RESERVED_IDEMPOTENCY_PREFIX/);
 const {createSamples}=require('../services/booking-order/src/modules/booking/sample-bookings');
 await assert.rejects(createSamples({paymentProvider:'vnpay'},{}),/SAMPLES_REQUIRE_MOCK_PAYMENT/);
});
test('analytics uses Vietnam booking dates, distinct customers, valid paid tickets, sample exclusion and zero days',
 {skip:!process.env.CINEMA_TEST_DATABASE_URL},async()=>{
 const {Pool}=require('pg'),{migrate}=require('../scripts/migrate');const schema='analytics_'+require('node:crypto').randomUUID().replace(/-/g,'');
 const admin=new Pool({connectionString:process.env.CINEMA_TEST_DATABASE_URL});await admin.query(`CREATE SCHEMA ${schema}`);const url=new URL(process.env.CINEMA_TEST_DATABASE_URL);url.searchParams.set('options',`-c search_path=${schema}`);const db=new Pool({connectionString:url.toString()});
 try{
  await migrate({databaseUrl:url.toString()});
  await db.query("INSERT INTO users(id,full_name,email,password_hash) VALUES('u1','Fixture 1','one@example.test','hash'),('u2','Fixture 2','two@example.test','hash')");
  await db.query("INSERT INTO movies(movie_id,title,genre,rating,poster,showtime_key) VALUES('m','Film A','Drama','8','poster','m')");
  await db.query("INSERT INTO showtimes(showtime_id,movie_id,movie_title,showtime_key,label,starts_at,seat_price) VALUES('s','m','Film A','m','19:30',NOW()+INTERVAL '1 day',120000)");
  const records=[['one','u1','Film A','BOOKED','PAID',240000,['A1','A2'],'2026-11-01T17:30:00Z',null],['two','u1','Film B','BOOKED','PAID',120000,['B1'],'2026-11-02T06:00:00Z',null],['three','u2','Film A','CANCELLED','REFUNDED',120000,['C1'],'2026-11-02T07:00:00Z',null],['four','u2','Film A','PENDING_PAYMENT','UNPAID',120000,['D1'],'2026-11-02T08:00:00Z',null],['sample','u2','Film C','BOOKED','PAID',999000,['E1'],'2026-11-02T09:00:00Z','admin-sample-fixture']];
  for(const [id,user,title,status,payment,amount,seats,created,key] of records)await db.query(`INSERT INTO bookings(booking_id,user_id,movie_title,showtime_id,showtime_label,show_date,show_month,show_year,seat_ids,seat_price,total_amount,hold_expires_at,booking_status,payment_status,created_at,request_key) VALUES($1,$2,$3,'s','19:30',2,11,2026,$4,120000,$5,NOW()+INTERVAL '1 day',$6,$7,$8,$9)`,[id,user,title,seats,amount,status,payment,created,key]);
  const data=await getAnalytics(db,{from:'2026-11-02',to:'2026-11-03'});
  assert.equal(data.totals.bookings,4);assert.equal(data.totals.paidBookings,2);assert.equal(data.totals.customers,1);assert.equal(data.totals.soldSeats,3);assert.equal(data.totals.revenue,360000);assert.equal(data.totals.refunded,120000);assert.equal(data.totals.cancelled,1);
  assert.equal(data.daily.length,2);assert.equal(data.daily[0].revenue,360000);assert.equal(data.daily[1].revenue,0);assert.equal(data.movies.length,2);
  const withSamples=await getAnalytics(db,{from:'2026-11-02',to:'2026-11-03',includeSamples:'true'});assert.equal(withSamples.totals.revenue,1359000);
  const empty=await getAnalytics(db,{from:'2026-11-10',to:'2026-11-11'});assert.equal(empty.totals.revenue,0);assert.deepEqual(empty.movies,[]);
 }finally{await db.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();}
});
