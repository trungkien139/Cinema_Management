const assert=require('node:assert/strict');const fs=require('node:fs');const crypto=require('node:crypto');const {execFileSync}=require('node:child_process');
const base='http://127.0.0.1:24800',trace=`trace-${crypto.randomUUID()}`,rows=[];
async function api(route,body,token){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Correlation-Id':trace,...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));assert.equal(r.headers.get('x-correlation-id'),trace);return data;}
(async()=>{
 const s=await api('/api/auth/register',{fullName:'Trace Fixture',email:`trace-${crypto.randomUUID()}@example.test`,password:'fixture-password'}),token=s.accessToken;
 const movie=(await api('/api/catalog/movies')).items[0],shows=(await api(`/api/catalog/showtimes?movieId=${movie.movieId}`)).items;
 const show=shows.find(x=>new Date(x.startsAt)>new Date());assert.ok(show);const seats=(await api(`/api/seats/${show.showtimeId}`)).items;
 const seat=seats.find(x=>x.status==='AVAILABLE');assert.ok(seat);
 const b=await api('/api/bookings/create',{showtimeId:show.showtimeId,seatIds:[seat.seatId]},token);
 await api('/api/bookings/pay',{bookingId:b.bookingId},token);await api('/api/bookings/mock-payment',{bookingId:b.bookingId,outcome:'SUCCESS'},token);
 for(let i=0;i<60;i++){
  const text=execFileSync('docker',['logs','--since','3m','cinema-phase1-notification-1'],{encoding:'utf8',stdio:['ignore','pipe','ignore']});
  if(text.includes(trace))break;await new Promise(r=>setTimeout(r,500));
 }
 for(const service of ['booking-order','booking-order-2','seat-management','seat-management-2','payment','notification']){
  const text=execFileSync('docker',['logs','--since','5m',`cinema-phase1-${service}-1`],{encoding:'utf8',stdio:['ignore','pipe','ignore']});
  for(const line of text.split('\n'))try{const row=JSON.parse(line);if(row.correlationId===trace)rows.push(row);}catch{}
 }
 const services=[...new Set(rows.map(r=>r.service))];for(const name of ['booking-order','seat-management','payment','notification'])assert.ok(services.includes(name),JSON.stringify(services));
 for(const port of [24603,24601,24604,24606]){const r=await fetch(`http://127.0.0.1:${port}/ready`);assert.equal(r.status,200);}
 const metrics=await(await fetch('http://127.0.0.1:24603/metrics')).text();assert.ok(metrics.includes('cinema_http_requests_total'));assert.ok(!metrics.includes(b.bookingId));
 fs.mkdirSync('docs/verification/phase3',{recursive:true});fs.writeFileSync('docs/verification/phase3/result.json',JSON.stringify({passed:true,correlationId:trace,bookingId:b.bookingId,services,logCount:rows.length,metrics,logs:rows},null,2)+'\n');console.log({passed:true,trace,bookingId:b.bookingId,services,logCount:rows.length});
})().catch(e=>{console.error(e);process.exitCode=1;});
