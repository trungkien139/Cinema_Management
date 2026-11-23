// Phase 1 acceptance. Mutates ONLY cinema-phase1 fixtures; stops ONLY its Payment.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);
const root = path.resolve(__dirname, '../..');
const compose = ['compose','--env-file',path.join(root,'backend/test/phase1.env.example'),'-p','cinema-phase1','-f',path.join(root,'backend/test/compose.phase1.yml')];
const services = ['catalog','seat-management','booking-order','payment','notification'];
const urls = { catalog:'http://127.0.0.1:24606', seat:'http://127.0.0.1:24601', booking:'http://127.0.0.1:24603', payment:'http://127.0.0.1:24604' };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const docker = async args => (await run('docker',args,{maxBuffer:1024*1024})).stdout.trim();
const samples = [], checks = {};
const output = path.resolve(process.argv[2] || path.join(root,'docs/verification/phase1'));
const report = { schemaVersion:1, project:'cinema-phase1', startedAt:new Date().toISOString(),
  scope:'Single host, separate service containers; not HA, not a multi-replica test.',
  workload:{ratePerEndpointPerSecond:5,beforeSeconds:30,paymentStoppedSeconds:60,afterSeconds:30,recoveryObservationLimitMs:120000}, checks };
async function api(base, route, body, token, extra = {}) {
  const response = await fetch(base+route,{ method:body?'POST':'GET', signal:AbortSignal.timeout(12000),
    headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`} : {}),...extra},
    ...(body?{body:JSON.stringify(body)}:{}) });
  return {status:response.status, data:await response.json()};
}
function ok(result) { assert.ok(result.status>=200&&result.status<300,JSON.stringify(result)); return result.data; }
async function poll(work, timeout=30000) {
  const end=Date.now()+timeout; let last;
  while(Date.now()<end) { try {const result=await work();if(result)return result;} catch(error){last=error;} await sleep(250); }
  throw last||new Error('Observation deadline exceeded');
}
async function snapshot() {
  const result={};
  for (const service of services) {
    const id=await docker([...compose,'ps','-a','-q',service]);
    assert.ok(id,`Missing ${service}`);
    const row=JSON.parse(await docker(['inspect','--format','{{json .}}',id]));
    assert.equal(row.Config.Labels['com.docker.compose.project'],'cinema-phase1');
    result[service]={id:row.Id,image:row.Image,restarts:row.RestartCount,startedAt:row.State.StartedAt,status:row.State.Status};
  }
  return result;
}
async function sql(query) { return docker([...compose,'exec','-T','postgres','psql','-v','ON_ERROR_STOP=1','-U','postgres','-d','cinema_phase1','-Atc',query]); }
async function measure(phase, seconds, endpoints) {
  console.log(`Measuring ${phase}: ${seconds}s, 5 requests/s/endpoint`);
  const end=Date.now()+seconds*1000, pending=[];
  while(Date.now()<end) {
    for(const [endpoint,url] of Object.entries(endpoints)) pending.push((async()=>{
      const at=new Date().toISOString(), start=performance.now();
      let status=0,valid=false,error='';
      try { const r=await fetch(url,{signal:AbortSignal.timeout(2000)});status=r.status; const data=await r.json(); valid=r.ok&&Array.isArray(data.items)&&data.items.length>0; }
      catch(e){error=e.code||e.name;}
      samples.push({phase,endpoint,at,status,ok:valid,latencyMs:Number((performance.now()-start).toFixed(3)),error});
    })());
    await sleep(200);
  }
  await Promise.all(pending);
}
function summarize() {
  return ['before','during','after'].flatMap(phase=>['movies','showtimes','seats'].map(endpoint=>{
    const rows=samples.filter(r=>r.phase===phase&&r.endpoint===endpoint), times=rows.map(r=>r.latencyMs).sort((a,b)=>a-b);
    const succeeded=rows.filter(r=>r.ok).length;
    return {phase,endpoint,requests:rows.length,succeeded,failed:rows.length-succeeded,
      successRate:rows.length?succeeded/rows.length:0,p95Ms:times[Math.max(0,Math.ceil(times.length*.95)-1)]||0};
  }));
}
function save() {
  fs.mkdirSync(output,{recursive:true});
  report.finishedAt=new Date().toISOString(); report.summary=summarize();
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2)+'\n');
  const columns=['phase','endpoint','at','status','ok','latencyMs','error'];
  fs.writeFileSync(path.join(output,'samples.csv'),columns.join(',')+'\n'+samples.map(r=>columns.map(c=>JSON.stringify(r[c])).join(',')).join('\n')+'\n');
}
(async()=>{
  let stopped=false;
  try {
    report.baseCommit=(await run('git',['rev-parse','HEAD'],{cwd:root})).stdout.trim();
    report.containersBefore=await snapshot();
    for(const url of Object.values(urls)) await poll(async()=> (await fetch(url+'/health',{signal:AbortSignal.timeout(3000)})).ok);
    const suffix=crypto.randomUUID();
    const admin=ok(await api(urls.booking,'/api/auth/register',{fullName:'Phase One',email:`phase1-${suffix}@example.test`,password:'fixture-password',adminSecret:'phase1-test-admin'}));
    assert.equal(admin.user.role,'ADMIN'); const token=admin.accessToken;
    const movie=ok(await api(urls.catalog,'/api/catalog/movies')).items[0];assert.ok(movie);
    const room=ok(await api(urls.catalog,'/api/catalog/admin/rooms',{name:`Phase1 ${suffix}`,cinemaName:'CineMax',seatIds:['A1','A2','A3']},token));
    const start=new Date(Date.now()+86400000);
    const show=ok(await api(urls.catalog,'/api/catalog/admin/showtimes',{movieId:movie.movieId,roomId:room.roomId,
      label:start.toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit'}),
      startsAt:start.toISOString(),endsAt:new Date(start.getTime()+10800000).toISOString(),seatPrice:120000},token));
    const create=async seat=>ok(await api(urls.booking,'/api/bookings/create',{showtimeId:show.showtimeId,seatIds:[seat]},token,{'Idempotency-Key':crypto.randomUUID()}));
    const recover=await create('A1'), probe=await create('A2');
    const initial=ok(await api(urls.booking,'/api/bookings/pay',{bookingId:recover.bookingId},token));
    report.fixtures={showtimeId:show.showtimeId,recoveryBookingId:recover.bookingId,probeBookingId:probe.bookingId,paymentRef:initial.paymentRef};
    const endpoints={movies:urls.catalog+'/api/catalog/movies',showtimes:urls.catalog+`/api/catalog/showtimes?movieId=${movie.movieId}`,seats:urls.seat+`/api/seats/${show.showtimeId}`};
    await measure('before',30,endpoints);
    const stopStarted=Date.now();
    await docker([...compose,'stop','payment']);stopped=true;const stoppedAt=Date.now();
    const stoppedState=JSON.parse(await docker(['inspect','--format','{{json .State}}',report.containersBefore.payment.id]));
    report.paymentStop={durationMs:stoppedAt-stopStarted,exitCode:stoppedState.ExitCode,oomKilled:stoppedState.OOMKilled};
    assert.equal(stoppedState.ExitCode,0);assert.equal(stoppedState.OOMKilled,false);
    report.paymentStoppedAt=new Date(stoppedAt).toISOString();
    const during=measure('during',60,endpoints);
    const requestAt=performance.now();
    const unavailable=await api(urls.booking,'/api/bookings/pay',{bookingId:probe.bookingId},token);
    report.paymentWhileStopped={http:unavailable.status,error:unavailable.data.error,durationMs:Number((performance.now()-requestAt).toFixed(3))};
    assert.equal(unavailable.status,503);assert.equal(unavailable.data.error,'PAYMENT_SERVICE_UNAVAILABLE');
    assert.ok(performance.now()-requestAt<11000);
    const notPaid=ok(await api(urls.booking,`/api/bookings/status/${probe.bookingId}`,undefined,token));
    assert.notEqual(notPaid.paymentStatus,'PAID');assert.notEqual(notPaid.bookingStatus,'BOOKED');checks.noFalsePayment=true;
    // Controlled persisted-state injection in this fixture DB only. Not a real provider charge.
    await sql(`UPDATE payments SET status='PROCESSING',requested_outcome='SUCCESS',processing_started_at=NOW()-INTERVAL '31 seconds' WHERE payment_ref='${initial.paymentRef}'`);
    report.recoveryInjection='Fixture SQL sets persisted PROCESSING/requested_outcome; not a real network cut or bank charge.';
    await during;
    const raw=await sql(`SELECT json_build_object('payment',p.status,'booking',b.booking_status,'attempts',j.attempts) FROM payments p JOIN bookings b ON b.booking_id::text=p.booking_id LEFT JOIN recovery_jobs j ON j.booking_id=p.booking_id WHERE p.payment_ref='${initial.paymentRef}'`);
    report.beforePaymentRestart=JSON.parse(raw);assert.equal(report.beforePaymentRestart.payment,'PROCESSING');
    const restartAt=Date.now();await docker([...compose,'start','payment']);stopped=false;
    await poll(async()=> (await fetch(urls.payment+'/health',{signal:AbortSignal.timeout(3000)})).ok);
    report.paymentStoppedUntilReadyMs=Date.now()-stoppedAt;
    const after=measure('after',30,endpoints);
    const recovered=await poll(async()=>{
      const b=ok(await api(urls.booking,`/api/bookings/status/${recover.bookingId}`,undefined,token));
      return b.bookingStatus==='BOOKED'&&b.paymentStatus==='PAID'?b:null;
    },120000);
    report.recovery={durationFromRestartMs:Date.now()-restartAt,bookingStatus:recovered.bookingStatus,paymentStatus:recovered.paymentStatus,mechanism:'Automatic existing Booking recovery worker -> Payment reconcile; no manual reconcile call'};
    const resumed=ok(await api(urls.booking,'/api/bookings/pay',{bookingId:probe.bookingId},token));
    assert.ok(resumed.paymentRef);
    ok(await api(urls.booking,'/api/bookings/mock-payment',{bookingId:probe.bookingId,outcome:'SUCCESS'},token));
    const final=ok(await api(urls.booking,`/api/bookings/status/${probe.bookingId}`,undefined,token));assert.equal(final.bookingStatus,'BOOKED');assert.equal(final.paymentStatus,'PAID');
    checks.paymentResumed=true;
    await after;
    report.containersAfter=await snapshot();
    for(const name of services.filter(s=>s!=='payment')) {
      assert.equal(report.containersBefore[name].id,report.containersAfter[name].id);
      assert.equal(report.containersBefore[name].startedAt,report.containersAfter[name].startedAt);
      assert.equal(report.containersBefore[name].restarts,report.containersAfter[name].restarts);
    }
    checks.noCollateralRestart=true;
    for(const row of summarize()){assert.ok(row.requests>0);assert.equal(row.failed,0);}
    checks.catalogSeatAvailable=true;
    report.databaseVerification=JSON.parse(await sql(`SELECT json_build_object('payments', (SELECT COUNT(*) FROM payments WHERE booking_id IN ('${recover.bookingId}','${probe.bookingId}')), 'paidBookings',(SELECT COUNT(*) FROM bookings WHERE booking_id::text IN ('${recover.bookingId}','${probe.bookingId}') AND booking_status='BOOKED' AND payment_status='PAID'))`));
    assert.equal(report.databaseVerification.payments,2);assert.equal(report.databaseVerification.paidBookings,2);
    report.passed=true;
  } catch(error) {report.passed=false;report.error=error.stack;process.exitCode=1;}
  finally {if(stopped)await docker([...compose,'start','payment']).catch(()=>{});save();}
  console.log(JSON.stringify({passed:report.passed,summary:report.summary,paymentWhileStopped:report.paymentWhileStopped,recovery:report.recovery,error:report.error,output},null,2));
})();
