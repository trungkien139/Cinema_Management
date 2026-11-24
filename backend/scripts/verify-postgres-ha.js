const {Pool}=require('pg');const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');const assert=require('node:assert/strict');
const {execFile}=require('node:child_process');const {promisify}=require('node:util');const run=promisify(execFile);
const compose=['compose','-p','cinema-ha','-f','infra/postgres-ha/compose.yml'];
const endpoints={'pg-a':'http://127.0.0.1:28008','pg-b':'http://127.0.0.1:28009'};
const output=path.resolve(process.argv[2]||'docs/verification/phase4');fs.mkdirSync(output,{recursive:true});
const report={startedAt:new Date().toISOString(),rounds:[],failureModel:'Single host; async test intentionally pauses standby to expose replication lag. Only disposable cinema-ha data.',targetRtoMs:30000};
const pool=new Pool({connectionString:'postgresql://postgres:ha-fixture-password@127.0.0.1:26432/postgres',max:2,connectionTimeoutMillis:1500,query_timeout:3000});pool.on('error',()=>{});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const docker=async args=>(await run('docker',args,{maxBuffer:1024*1024})).stdout.trim();
async function poll(work,ms=90000){const end=Date.now()+ms;let last;while(Date.now()<end){try{const x=await work();if(x)return x;}catch(e){last=e;}await sleep(250);}throw last||new Error('Observation timeout');}
async function primary(){for(const [name,url]of Object.entries(endpoints)){try{if((await fetch(url+'/primary',{signal:AbortSignal.timeout(1000)})).status===200)return name;}catch{}}return null;}
async function clusterReady(){const name=await primary();if(!name)return false;const c=await(await fetch(endpoints[name]+'/cluster')).json();return c.members?.filter(x=>['running','streaming'].includes(x.state)&&['leader','replica','sync_standby'].includes(x.role)).length===2?name:false;}
async function setMode(sync){const name=await poll(primary);const r=await fetch(endpoints[name]+'/config',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({synchronous_mode:sync,synchronous_mode_strict:sync})});assert.ok(r.ok);await sleep(4500);}
async function write(id){await pool.query('INSERT INTO ha_probes(id) VALUES($1) ON CONFLICT DO NOTHING',[id]);fs.appendFileSync(path.join(output,'acknowledged.jsonl'),JSON.stringify({id,at:new Date().toISOString()})+'\n');}
(async()=>{let paused=null,stopped=null,stopWrites=()=>{},writer=Promise.resolve();
 try{
  await poll(clusterReady,150000);await poll(async()=>{await pool.query('SELECT 1');return true;});
  await pool.query('CREATE TABLE IF NOT EXISTS ha_probes(id TEXT PRIMARY KEY,created_at TIMESTAMPTZ DEFAULT NOW())');
  for(const mode of ['async','sync']){
   await setMode(mode==='sync');await poll(clusterReady);
   if(mode==='sync')await poll(async()=> (await pool.query("SELECT count(*)::int AS n FROM pg_stat_replication WHERE sync_state='sync'")).rows[0].n>0);
   const leader=await primary(),standby=leader==='pg-a'?'pg-b':'pg-a',ids=[];
   if(mode==='sync')await poll(async()=>{const value=await docker([...compose,'exec','-T','etcd1','etcdctl','get','/cinema/cinema-ha/sync','--print-value-only']);return JSON.parse(value||'{}').sync_standby===standby;});
   if(mode==='async'){await docker([...compose,'pause',standby]);paused=standby;}
   for(let i=0;i<30;i++){const id=`${mode}-${crypto.randomUUID()}`;await write(id);ids.push(id);await sleep(20);}
   let writing=true,writeErrors=0,promotedObservedAt=null,firstRecoveredAckAt=null;
   stopWrites=()=>{writing=false;};
   writer=(async()=>{let id=`${mode}-load-${crypto.randomUUID()}`;while(writing){try{await write(id);ids.push(id);if(promotedObservedAt&&!firstRecoveredAckAt)firstRecoveredAckAt=Date.now();id=`${mode}-load-${crypto.randomUUID()}`;}catch{writeErrors++;}await sleep(20);}})();
   await sleep(500);
   const failureAt=Date.now();await docker([...compose,'stop','-t','0',leader]);stopped=leader;
   const acknowledgedBeforePromotion=[...ids];
   if(paused){await docker([...compose,'unpause',paused]);paused=null;}
   const promoted=await poll(async()=>{const p=await primary();return p&&p!==leader?p:null;});promotedObservedAt=Date.now();
   // Read ACKs through the stable endpoint after it selects the promoted primary.
   const found=await poll(async()=>{const r=await pool.query('SELECT id FROM ha_probes WHERE id=ANY($1::text[])',[acknowledgedBeforePromotion]);return r.rows;});
   const missing=acknowledgedBeforePromotion.filter(id=>!found.some(r=>r.id===id));
   if(mode==='sync')assert.equal(missing.length,0);
   await docker([...compose,'start',leader]);stopped=null;
   await poll(clusterReady,120000);
   const recoveryId=`recovery-${crypto.randomUUID()}`;await poll(async()=>{await write(recoveryId);return true;},120000);
   writing=false;await writer;
   report.rounds.push({continuousWrites:true,writeErrors,totalAcknowledged:ids.length,rtoFirstRecoveredAckMs:firstRecoveredAckAt?firstRecoveredAckAt-failureAt:null,mode,oldPrimary:leader,newPrimary:promoted,acknowledged:acknowledgedBeforePromotion.length,missingAfterPromotion:missing.length,missingIds:missing,rtoUntilWriteMs:Date.now()-failureAt,meetsTarget:Date.now()-failureAt<=30000});
  }
  // Strict synchronous replication must not return an ACK without its standby.
  const leader=await primary(),standby=leader==='pg-a'?'pg-b':'pg-a';await docker([...compose,'stop','-t','0',standby]);stopped=standby;
  const client=await pool.connect();const id=`blocked-${crypto.randomUUID()}`;let ack=false;const start=Date.now();
  try{await client.query("SET statement_timeout='1500ms'");await client.query('INSERT INTO ha_probes(id) VALUES($1) ON CONFLICT DO NOTHING',[id]);ack=true;}catch(error){report.strictStandbyLoss={acknowledged:false,durationMs:Date.now()-start,errorCode:error.code,ambiguousCommitPossible:true};}finally{client.release(true);}
  assert.equal(ack,false);await docker([...compose,'start',standby]);stopped=null;await poll(clusterReady);await setMode(false);
  report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack;process.exitCode=1;}
 finally{stopWrites();await writer.catch(()=>{});if(paused)await docker([...compose,'unpause',paused]).catch(()=>{});if(stopped)await docker([...compose,'start',stopped]).catch(()=>{});await pool.end();report.finishedAt=new Date().toISOString();fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2)+'\n');}
 console.log(JSON.stringify(report,null,2));
})();
