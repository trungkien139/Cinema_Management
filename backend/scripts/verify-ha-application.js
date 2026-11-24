const {Pool}=require('pg');const assert=require('node:assert/strict');const crypto=require('node:crypto');const fs=require('node:fs');
const {execFile}=require('node:child_process');const run=require('node:util').promisify(execFile);
const base='http://127.0.0.1:24800',compose=['compose','-p','cinema-ha','-f','infra/postgres-ha/compose.yml'];
const urls={'pg-a':'http://127.0.0.1:28008','pg-b':'http://127.0.0.1:28009'};const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function primary(){for(const [name,url]of Object.entries(urls)){try{if((await fetch(url+'/primary',{signal:AbortSignal.timeout(800)})).ok)return name;}catch{}}}
async function poll(fn,ms=90000){const until=Date.now()+ms;let err;while(Date.now()<until){try{const r=await fn();if(r)return r;}catch(e){err=e;}await sleep(250);}throw err||new Error('timeout');}
const result={startedAt:new Date().toISOString(),scope:'Disposable application database; async replication, no standby lag injection; same host.'};let stopped;
const pool=new Pool({connectionString:'postgresql://postgres:ha-fixture-password@127.0.0.1:26432/cinema_ha',connectionTimeoutMillis:1500});pool.on('error',()=>{});
async function api(route,body,token,key){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`} : {}),...(key?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(6000)});const d=await r.json();assert.ok(r.ok,JSON.stringify(d));return d;}
(async()=>{try{
 await poll(async()=>{const r=await fetch(base+"/api/catalog/movies");return r.ok&&r.headers.get("content-type")?.includes("application/json")&&(await r.json()).items.length;});
 const suffix=crypto.randomUUID(),admin=await api('/api/auth/register',{fullName:'HA acceptance',email:`ha-${suffix}@example.test`,password:'fixture-password',adminSecret:'phase1-test-admin'}),token=admin.accessToken;
 const movie=(await api('/api/catalog/movies')).items[0];const room=await api('/api/catalog/admin/rooms',{name:`HA ${suffix}`,cinemaName:'CineMax',seatIds:['A1','A2']},token);
 const show=await api('/api/catalog/admin/showtimes',{movieId:movie.movieId,roomId:room.roomId,label:'HA',startsAt:new Date(Date.now()+86400000).toISOString(),seatPrice:120000},token);
 const key=crypto.randomUUID(),body={showtimeId:show.showtimeId,seatIds:['A1']};const before=await api('/api/bookings/create',body,token,key);
 const containers=await run('docker',['ps','--filter','label=com.docker.compose.project=cinema-phase1','--format','{{.ID}}']);
 const leader=await primary(),at=Date.now();await run('docker',[...compose,'stop','-t','0',leader]);stopped=leader;
 await poll(async()=>{const n=await primary();return n&&n!==leader;});
 const after=await poll(async()=>api('/api/bookings/create',body,token,key));assert.equal(after.bookingId,before.bookingId);
 const another=await poll(async()=>api('/api/bookings/create',{...body,seatIds:['A2']},token,`${key}-second`));
 const count=await pool.query('SELECT count(*)::int n FROM bookings WHERE booking_id=$1',[before.bookingId]);assert.equal(count.rows[0].n,1);
 const containersAfter=await run('docker',['ps','--filter','label=com.docker.compose.project=cinema-phase1','--format','{{.ID}}']);assert.equal(containers.stdout,containersAfter.stdout);
 Object.assign(result,{passed:true,rtoUntilConfirmedWriteMs:Date.now()-at,bookingId:before.bookingId,replaySameId:true,rows:1,newBookingId:another.bookingId,applicationContainersUnchanged:true});
 }catch(e){result.passed=false;result.error=e.stack;process.exitCode=1;}finally{if(stopped)await run('docker',[...compose,'start',stopped]);await pool.end();result.finishedAt=new Date().toISOString();fs.mkdirSync('docs/verification/phase4',{recursive:true});fs.writeFileSync('docs/verification/phase4/application.json',JSON.stringify(result,null,2)+'\n');console.log(result);}})();
