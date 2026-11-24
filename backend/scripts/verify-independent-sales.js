const assert=require("node:assert/strict");
const fs=require("node:fs");
const {randomUUID}=require("node:crypto");
const {Pool}=require("pg");
const live=require("./live-data");
const c=live.config(),base=c.FRONTEND_URL;
const report={startedAt:new Date().toISOString(),checks:[]};
let token,userId,showtimeId,roomId;
const pendingBookings=new Set();
async function request(route,body,{internal=false,method=body?"POST":"GET",key}={}){
 const r=await fetch(base+route,{method,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{}),...(internal?{"X-Internal-Service-Secret":c.INTERNAL_SERVICE_SECRET}:{}),...(key?{"Idempotency-Key":key}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});
 return {status:r.status,data:await r.json()};
}
function ok(r){assert.ok(r.status<300,JSON.stringify(r));return r.data;}
const domain=(owner,action,body)=>request(`/api/${owner==="seat"?"seats":owner}/internal/domain/${action}`,body,{internal:true});
async function cancel(id){ok(await request("/api/bookings/"+id,undefined,{method:"DELETE"}));pendingBookings.delete(id);}
async function main(){
 assert.equal(c.INDEPENDENT_DATABASES,"true");assert.ok(process.env.LIVE_SMOKE_ADMIN_PASSWORD);
 const catalog=new Pool({connectionString:live.hostUrl("cinema_catalog"),options:"-c search_path=catalog,public"}), seat=new Pool({connectionString:live.hostUrl("cinema_seat")});
 let journal,operationId;
 try{
  const login=ok(await request("/api/auth/login",{email:"admin",password:process.env.LIVE_SMOKE_ADMIN_PASSWORD}));token=login.accessToken;userId=login.user.id;
  const movie=ok(await request("/api/catalog/movies")).items[0];
  roomId=ok(await request("/api/catalog/admin/rooms",{name:"Kiểm định nhất quán "+Date.now(),cinemaName:"CineMax",seatIds:["A1","A2"]})).roomId;
  const startsAt=new Date(Date.now()+4*86400000).toISOString();
  const show=ok(await request("/api/catalog/admin/showtimes",{movieId:movie.movieId,roomId,startsAt,endsAt:new Date(Date.parse(startsAt)+2*3600000).toISOString(),seatPrice:150000}));showtimeId=show.showtimeId;
  report.showtimeId=showtimeId;report.roomId=roomId;

  operationId=randomUUID();
  await catalog.query("INSERT INTO catalog.sales_operations(operation_id,status,created_at) VALUES($1,'PENDING',NOW()-INTERVAL '2 minutes')",[operationId]);
  journal=await catalog.connect();await journal.query("BEGIN");await journal.query("SELECT operation_id FROM catalog.sales_operations WHERE operation_id=$1 FOR UPDATE",[operationId]);
  ok(await domain("seat","sales-freeze",{operationId}));
  const blocked=await request("/api/bookings/create",{showtimeId,seatIds:["A1"]},{key:randomUUID()});
  assert.equal(blocked.status,409);assert.match(JSON.stringify(blocked.data),/SALES_CHANGE_IN_PROGRESS/);
  const sqlPool={query:(...args)=>catalog.query(...args)};
  await require("../shared/sales-barrier").recoverCatalog(sqlPool);
  assert.equal((await catalog.query("SELECT status FROM catalog.sales_operations WHERE operation_id=$1",[operationId])).rows[0].status,"PENDING");
  assert.equal((await domain("seat","sales-thaw",{operationId})).status,409);
  await journal.query("UPDATE catalog.sales_operations SET status='COMMITTED',finished_at=NOW() WHERE operation_id=$1",[operationId]);await journal.query("COMMIT");journal.release();journal=null;
  ok(await domain("seat","sales-thaw",{operationId}));operationId=null;
  report.checks.push("pending barrier blocks holds; recovery skips an in-flight Catalog transaction; unfreeze requires a terminal journal");

  operationId=randomUUID();await catalog.query("INSERT INTO catalog.sales_operations(operation_id,status,created_at) VALUES($1,'PENDING',NOW()-INTERVAL '2 minutes')",[operationId]);
  ok(await domain("seat","sales-freeze",{operationId}));await require("../shared/sales-barrier").recoverCatalog(sqlPool);
  assert.equal((await catalog.query("SELECT status FROM catalog.sales_operations WHERE operation_id=$1",[operationId])).rows[0].status,"ABORTED");
  ok(await domain("seat","sales-thaw",{operationId}));operationId=null;
  report.checks.push("abandoned Catalog intent is durably aborted before the Seat barrier opens");

  const quote=ok(await domain("catalog","offer",{showtimeId,seatIds:["A1"]}));
  ok(await request("/api/catalog/admin/showtimes/"+showtimeId,{seatPrice:150100},{method:"PATCH"}));
  const stale=await request("/api/seats/hold",{showtimeId,seatId:"A1",userId,priceVersion:quote.priceVersion,quoteExpiresAt:quote.quoteExpiresAt},{internal:true,key:randomUUID()});
  assert.equal(stale.status,409);assert.equal(stale.data.error,"PRICE_VERSION_CHANGED");
  report.checks.push("a quote issued before a committed schedule change cannot create a hold in the separate Seat database");

  const attempts=await Promise.all(Array.from({length:20},()=>request("/api/bookings/create",{showtimeId,seatIds:["A1"]},{key:randomUUID()})));
  const winners=attempts.filter(r=>r.status===201);for(const r of winners)pendingBookings.add(r.data.bookingId);
  assert.equal(winners.length,1);assert.ok(attempts.filter(r=>r.status!==201).every(r=>r.status===409));
  const edit=await request("/api/catalog/admin/showtimes/"+showtimeId,{seatPrice:150200},{method:"PATCH"});assert.match(JSON.stringify(edit.data),/SHOWTIME_HAS_BOOKINGS/);assert.ok(edit.status>=400);
  report.concurrency={clients:20,winners:1,conflicts:19,bookingId:winners[0].data.bookingId};
  await cancel(winners[0].data.bookingId);
  report.checks.push("20 clients compete across the two replicas: one booking; live hold prevents price changes");

  report.races=[];
  for(let i=0;i<3;i++){
   const [booking,change]=await Promise.all([
    request("/api/bookings/create",{showtimeId,seatIds:["A2"]},{key:randomUUID()}),
    request("/api/catalog/admin/showtimes/"+showtimeId,{seatPrice:151000+i},{method:"PATCH"})
   ]);
   if(booking.status===201){
    pendingBookings.add(booking.data.bookingId);
    const current=ok(await domain("catalog","offer",{showtimeId}));assert.equal(booking.data.seatPrice,Number(current.seat_price));await cancel(booking.data.bookingId);
   }else assert.ok(booking.status>=400);
   report.races.push({bookingStatus:booking.status,changeStatus:change.status,priceConsistent:true});
  }
  assert.equal((await seat.query("SELECT operation_id FROM seat.sales_barrier WHERE id=1")).rows[0].operation_id,null);
  report.passed=true;
 }finally{
  if(journal){await journal.query("ROLLBACK").catch(()=>{});journal.release();}
  if(operationId){await catalog.query("UPDATE catalog.sales_operations SET status='ABORTED',finished_at=NOW() WHERE operation_id=$1 AND status='PENDING'",[operationId]).catch(()=>{});await domain("seat","sales-thaw",{operationId}).catch(()=>{});}
  for(const id of pendingBookings)await cancel(id).catch(()=>{});
  if(showtimeId)await request("/api/catalog/admin/showtimes/"+showtimeId,{active:false},{method:"PATCH"}).catch(()=>{});
  if(roomId)await request("/api/catalog/admin/rooms/"+roomId,{name:"Kiểm định nhất quán",cinemaName:"CineMax",active:false},{method:"PATCH"}).catch(()=>{});
  await catalog.end();await seat.end();
 }
}
main().catch(e=>{report.passed=false;report.error=e.stack;process.exitCode=1;}).finally(()=>{report.finishedAt=new Date().toISOString();fs.mkdirSync("docs/verification/availability",{recursive:true});fs.writeFileSync("docs/verification/availability/sales-barrier.json",JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report));});
