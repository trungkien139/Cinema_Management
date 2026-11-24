const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');
const {execFile}=require('node:child_process');const {promisify}=require('node:util');const run=promisify(execFile);
const {io}=require('../../../frontend/web/node_modules/socket.io-client');
const base='http://127.0.0.1:24800',b1='http://127.0.0.1:24603',b2='http://127.0.0.1:24613';
const compose=['compose','--env-file','backend/test/phase1.env.example','-p','cinema-phase1','-f','infra/proxy/compose.yml'];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const report={startedAt:new Date().toISOString(),tests:[],limitations:'Single Docker host; SQL state injection for recovery. No HA claim.'};
const output=path.resolve(process.argv[2]||'docs/verification/phase2');fs.mkdirSync(output,{recursive:true});
async function api(url,route,body,token,key){const start=performance.now();const r=await fetch(url+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`} : {}),...(key?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});return{status:r.status,data:await r.json().catch(()=>({error:'NON_JSON_UPSTREAM_RESPONSE'})),instance:r.headers.get('x-instance-id'),seat:r.headers.get('x-seat-instances'),ms:performance.now()-start};}
const ok=r=>{assert.ok(r.status>=200&&r.status<300,JSON.stringify(r));return r.data;};
const docker=async args=>(await run('docker',args,{maxBuffer:1024*1024})).stdout.trim();
async function sql(query){return docker([...compose,'exec','-T','postgres','psql','-U','postgres','-d','cinema_phase1','-Atc',query]);}
async function poll(work,ms=30000){const end=Date.now()+ms;let last;while(Date.now()<end){try{const x=await work();if(x)return x;}catch(e){last=e;}await sleep(100);}throw last||new Error('Timed out');}
async function test(name,fn){const start=Date.now();const result=await fn();report.tests.push({name,passed:true,durationMs:Date.now()-start,...result});console.log('PASS',name);}
(async()=>{let killed=false;const sockets=[];
try{
 await poll(async()=>ok(await api(base,'/api/catalog/movies')).items.length);
 const suffix=crypto.randomUUID();const sessions=await Promise.all(Array.from({length:20},(_,i)=>api(base,'/api/auth/register',{fullName:`Client ${i}`,email:`multi-${i}-${suffix}@example.test`,password:'fixture-password',...(i===0?{adminSecret:'phase1-test-admin'}:{})}).then(ok)));
 const admin=sessions[0],token=admin.accessToken,movie=ok(await api(base,'/api/catalog/movies')).items[0];
 const room=ok(await api(base,'/api/catalog/admin/rooms',{name:`Distributed ${suffix}`,cinemaName:'CineMax',seatIds:['A1','A2','A3','A4','A5','B1','B2','B3']},token));
 const show=ok(await api(base,'/api/catalog/admin/showtimes',{movieId:movie.movieId,roomId:room.roomId,label:'Distributed',startsAt:new Date(Date.now()+86400000).toISOString(),endsAt:new Date(Date.now()+97200000).toISOString(),seatPrice:120000},token));
 report.fixtures={showtimeId:show.showtimeId};const create=(url,seat,session=admin,key=crypto.randomUUID())=>api(url,'/api/bookings/create',{showtimeId:show.showtimeId,seatIds:[seat]},session.accessToken,key);
 let winner;
 await test('20 clients traverse two Booking and two Seat instances; exactly one wins',async()=>{
  const keys=sessions.map(()=>crypto.randomUUID());const results=await Promise.all(sessions.map((s,i)=>create(base,'A1',s,keys[i])));
  const winners=results.map((r,i)=>({r,i})).filter(x=>x.r.status===201);assert.equal(winners.length,1);assert.ok(results.filter(r=>r.status!==201).every(r=>r.status===409));
  assert.equal(new Set(results.map(r=>r.instance)).size,2);assert.equal(new Set(results.flatMap(r=>(r.seat||'').split(',').filter(Boolean))).size,2);
  winner={...winners[0],session:sessions[winners[0].i],key:keys[winners[0].i]};
  return{requests:20,winners:1,conflicts:19,instances:[...new Set(results.map(r=>r.instance))],seatInstances:[...new Set(results.map(r=>r.seat))],raw:results};
 });
 await test('replay through the other Booking returns the same booking; concurrent pay creates one payment',async()=>{
  const other=winner.r.instance==='booking-1'?b2:b1;
  const replay=ok(await create(other,'A1',winner.session,winner.key));assert.equal(replay.bookingId,winner.r.data.bookingId);
  const initiated=await Promise.all([b1,b2].map(url=>api(url,'/api/bookings/pay',{bookingId:replay.bookingId},winner.session.accessToken).then(ok)));
  assert.equal(initiated[0].paymentRef,initiated[1].paymentRef);
  ok(await api(base,'/api/bookings/mock-payment',{bookingId:replay.bookingId,outcome:'SUCCESS'},winner.session.accessToken));
  return{bookingId:replay.bookingId,paymentRef:initiated[0].paymentRef,paymentRows:Number(await sql(`SELECT COUNT(*) FROM payments WHERE booking_id='${replay.bookingId}'`))};
 });
 const received=[[],[]],identities=[];
 for(let i=0;i<2;i++){
  const socket=io(base,{transports:['websocket'],forceNew:true});sockets.push(socket);
  socket.on('instance.identity',x=>{identities[i]=x.instanceId;socket.emit('seat-room:join',show.showtimeId);});
  socket.on('seat.updated',x=>received[i].push({...x,seenAt:Date.now()}));
  await poll(()=>identities[i]);
 }
 await test('WebSocket clients on different instances receive the same committed seat event',async()=>{
  // Round robin may have advanced due HTTP; use a direct second socket if the two pooled connects land together.
  if(identities[0]===identities[1]){
   sockets[1].disconnect();const target=identities[0]==='seat-1'?'http://127.0.0.1:24611':'http://127.0.0.1:24601';
   const socket=io(target,{transports:['websocket'],forceNew:true});sockets.push(socket);identities[1]=null;
   socket.on('instance.identity',x=>{identities[1]=x.instanceId;socket.emit('seat-room:join',show.showtimeId);});socket.on('seat.updated',x=>received[1].push({...x,seenAt:Date.now()}));await poll(()=>identities[1]);
  }
  assert.notEqual(identities[0],identities[1]);await sleep(100);
  const started=Date.now();const b=ok(await create(base,'A2'));await poll(()=>received.every(rows=>rows.some(x=>x.seatId==='A2'&&x.status==='HELD')));
  const times=received.map(rows=>rows.find(x=>x.seatId==='A2'&&x.status==='HELD').seenAt);
  return{socketInstances:[...identities],latencyMs:times.map(t=>t-started),interClientSkewMs:Math.abs(times[0]-times[1]),bookingId:b.bookingId};
 });
 await test('kill after commit, retry same key on survivor, then restore',async()=>{
  const key=crypto.randomUUID(),created=ok(await create(b1,'A3',admin,key));
  const at=Date.now();await docker([...compose,'kill','-s','SIGKILL','booking-order']);killed=true;
  const replay=ok(await create(b2,'A3',admin,key));assert.equal(replay.bookingId,created.bookingId);
  await poll(async()=> (await api(base,'/api/bookings/',undefined,token)).status===200);
  const recoveryMs=Date.now()-at;
  await docker([...compose,'start','booking-order']);killed=false;await poll(async()=> (await api(b1,'/api/bookings/',undefined,token)).status===200);
  return{recoveryMs,bookingId:created.bookingId,rows:Number(await sql(`SELECT COUNT(*) FROM bookings WHERE booking_id::text='${created.bookingId}'`)),scope:'Kill after observed commit; in-flight pre-commit disconnect covered separately by persisted intent/retry tests.'};
 });
 await test('kill while Booking INSERT is blocked, retry same key without duplicating holds or booking',async()=>{
  const {Pool}=require('pg'),db=new Pool({connectionString:'postgresql://postgres:phase1_test@127.0.0.1:25432/cinema_phase1'}),client=await db.connect();
  const key=crypto.randomUUID();let locked=false,pending;
  try{
   await client.query('BEGIN');await client.query('LOCK TABLE bookings IN SHARE MODE');locked=true;
   pending=create(b1,'A5',admin,key).catch(e=>({status:0,data:{error:e.message}}));
   await poll(async()=>Number((await db.query("SELECT count(*) n FROM seat_holds WHERE showtime_id=$1 AND seat_id='A5' AND user_id=$2 AND status='ACTIVE'",[show.showtimeId,admin.user.id])).rows[0].n)>0);
   await poll(async()=>Number((await db.query("SELECT count(*) n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%INSERT INTO bookings%' AND pid<>pg_backend_pid()")).rows[0].n)>0);
   await docker([...compose,'kill','-s','SIGKILL','booking-order']);killed=true;
   await client.query('COMMIT');locked=false;
   const interrupted=await pending,retry=ok(await create(b2,'A5',admin,key));
   const bookings=Number((await db.query('SELECT count(*) n FROM bookings WHERE user_id=$1 AND request_key=$2',[admin.user.id,key])).rows[0].n);
   const holds=Number((await db.query("SELECT count(*) n FROM seat_holds WHERE showtime_id=$1 AND seat_id='A5' AND user_id=$2",[show.showtimeId,admin.user.id])).rows[0].n);
   assert.equal(bookings,1);assert.equal(holds,1);
   await docker([...compose,'start','booking-order']);killed=false;await poll(async()=> (await api(b1,'/api/bookings/',undefined,token)).status===200);
   return{bookingId:retry.bookingId,bookings,holds,interruptedHttp:interrupted.status,scope:'Killed app while INSERT waited on table lock; server-side commit outcome is deliberately treated as unknown, then reconciled by stable ID.'};
  }finally{if(locked)await client.query('ROLLBACK').catch(()=>{});client.release();if(pending)await pending;await db.end();}
 });
 await test('two recovery workers claim one persisted processing payment',async()=>{
  const b=ok(await create(base,'A4'));const p=ok(await api(base,'/api/bookings/pay',{bookingId:b.bookingId},token));
  await sql(`UPDATE payments SET status='PROCESSING',requested_outcome='SUCCESS',processing_started_at=NOW()-INTERVAL '31 seconds' WHERE payment_ref='${p.paymentRef}'`);
  const invoke=async url=>{const r=await fetch(url+'/api/bookings/internal/recover',{method:'POST',headers:{'Content-Type':'application/json','X-Internal-Service-Secret':'phase1-test-internal'},body:JSON.stringify({bookingId:b.bookingId})});assert.equal(r.status,200);return r.json();};
  const results=await Promise.all([invoke(b1),invoke(b2)]);assert.equal(results.reduce((n,r)=>n+r.claimed,0),1);
  const final=ok(await api(base,`/api/bookings/status/${b.bookingId}`,undefined,token));assert.equal(final.bookingStatus,'BOOKED');assert.equal(final.paymentStatus,'PAID');
  return{results,bookingId:b.bookingId,leaseRuns:Number(await sql(`SELECT lease_runs FROM recovery_jobs WHERE booking_id='${b.bookingId}'`))};
 });
 async function workload(label){const latencies=[],instances=new Set();const started=Date.now();await Promise.all(Array.from({length:40},async()=>{
  const r=await api(base,'/api/bookings/',undefined,token);assert.equal(r.status,200);latencies.push(r.ms);instances.add(r.instance);
 }));latencies.sort((a,b)=>a-b);return{label,requests:40,throughputRps:40/((Date.now()-started)/1000),p95Ms:latencies[Math.ceil(latencies.length*.95)-1],instances:[...instances],poolSnapshot:await sql("SELECT json_build_object('sessions',count(*),'active',count(*) FILTER(WHERE state='active'),'waiting',count(*) FILTER(WHERE wait_event_type='Lock')) FROM pg_stat_activity WHERE datname='cinema_phase1'")};}
 await test('same workload on one and two Booking instances',async()=>{
  await sleep(1500);
  const two=await workload('two');assert.equal(two.instances.length,2,'The two-instance workload must actually traverse both replicas');await docker([...compose,'stop','booking-order-2','seat-management-2']);await sleep(6500);
  const one=await workload('one');await docker([...compose,'start','booking-order-2','seat-management-2']);return{one,two,note:'Small local workload; throughput improvement is not guaranteed. Snapshot is not a complete saturation time series.'};
 });
 const duplicates=Number(await sql(`SELECT count(*) FROM (SELECT s,COUNT(*) FROM bookings b CROSS JOIN LATERAL unnest(b.seat_ids)s WHERE b.showtime_id='${show.showtimeId}' AND booking_status='BOOKED' AND payment_status='PAID' GROUP BY s HAVING COUNT(*)>1)d`));assert.equal(duplicates,0);report.duplicateSoldSeats=duplicates;report.passed=true;
}catch(error){report.passed=false;report.error=error.stack;process.exitCode=1;}
finally{for(const s of sockets)s.disconnect();await docker([...compose,'start','booking-order','booking-order-2','seat-management-2']).catch(()=>{});report.finishedAt=new Date().toISOString();fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify(report,null,2));
})();
