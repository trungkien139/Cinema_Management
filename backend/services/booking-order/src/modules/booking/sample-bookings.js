const crypto=require('node:crypto');
const {withLock}=require('../../../../../shared/transaction');
const {createBooking,payBooking,simulateBookingPayment}=require('./booking.service');
const User=require('../user.model');
function failure(code){return Object.assign(new Error(code),{code,statusCode:409});}
async function get(url){const r=await fetch(url,{signal:AbortSignal.timeout(8000)});if(!r.ok)throw failure('SAMPLE_DEPENDENCY_UNAVAILABLE');return r.json();}
async function createSamples(env,db){
 if(env.paymentProvider!=='mock'||process.env.ALLOW_MOCK_PAYMENTS!=='true')throw failure('SAMPLES_REQUIRE_MOCK_PAYMENT');
 if(!/^[^@]+@(gmail\.com|googlemail\.com)$/i.test(env.smtpUser||''))throw failure('SAMPLES_REQUIRE_OWNED_GMAIL_SMTP');
 // Gmail +tag routes to the already configured/owned sender, never to arbitrary customers.
 const [local,domain]=env.smtpUser.split('@'),email=local.split('+')[0]+'+cinemax-samples@'+domain;
 const user=await withLock(db,'admin:operational-samples:account',async()=>{
  let user=await User.findOne({email});
  if(!user){const hash=await require('bcryptjs').hash(crypto.randomBytes(32).toString('hex'),12);user=await User.create({fullName:'Khách hàng mẫu CineMax',email,phone:'0900000000',passwordHash:hash,role:'CUSTOMER'});}
  if(!user.active)throw failure('SAMPLE_ACCOUNT_INACTIVE');
  return user;
 });
  const day=require('../../../../../shared/admin-analytics').dateRange().to,prefix='admin-sample-'+day+'-';
  const catalog=process.env.CATALOG_SERVICE_BASE_URL||'http://localhost:4006';
  const shows=(await get(catalog+'/api/catalog/showtimes')).items.filter(s=>new Date(s.startsAt)>new Date()).sort((a,b)=>new Date(a.startsAt)-new Date(b.startsAt));
  const items=[];
  for(let index=1;index<=3;index++){
   const requestKey=prefix+index;
   // Serialize seat selection and payment per stable sample key, rather than
   // keeping an idle SQL advisory lock across all three network workflows.
   const item=await withLock(db,'admin:operational-sample:'+requestKey,async()=>{
   let booking=(await db.query('SELECT * FROM bookings WHERE user_id=$1 AND request_key=$2',[user.id,requestKey])).rows[0];
   if(!booking){
    let choice;
    for(const show of shows){const seats=(await get(env.seatServiceBaseUrl+'/api/seats/'+encodeURIComponent(show.showtimeId))).items;const seat=seats.find(s=>s.status==='AVAILABLE');if(seat){choice={show,seat};break;}}
    if(!choice)throw failure('SAMPLE_REQUIRES_FUTURE_SHOW_AND_AVAILABLE_SEAT');
    const created=await createBooking({env,userId:user.id,showtimeId:choice.show.showtimeId,seatIds:[choice.seat.seatId],requestKey,operationalSample:true});
    booking=(await db.query('SELECT * FROM bookings WHERE booking_id=$1',[created.bookingId])).rows[0];
   }
   if(booking.payment_status!=='PAID'){
    if(!['PENDING_PAYMENT','PAYING'].includes(booking.booking_status))throw failure('SAMPLE_PREVIOUS_ATTEMPT_REQUIRES_REVIEW');
    await payBooking({env,bookingId:booking.booking_id,userId:user.id,clientIp:'127.0.0.1'});
    await simulateBookingPayment({env,bookingId:booking.booking_id,userId:user.id,outcome:'SUCCESS'});
   }
   return {bookingId:booking.booking_id,isSample:true};
   });
   items.push(item);
  }
  return {items,excludedFromRevenue:true,paymentProvider:'mock',recipient:'SMTP_USER via owned Gmail +tag'};
}
module.exports={createSamples};
