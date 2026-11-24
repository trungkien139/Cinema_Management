const fs=require("node:fs");
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const {randomUUID}=require("node:crypto");
const {Kafka,logLevel}=require("kafkajs");
const live=require("./live-data");
const c=live.config(),primaryWeb=c.FRONTEND_URL,secondaryWeb="http://127.0.0.1:"+c.LIVE_EDGE_SECONDARY_PORT;
const report={startedAt:new Date().toISOString(),failureDomains:1,stableWebEndpointAcrossProxyLoss:false,tests:[]};
const container=service=>"cinema-live-"+service+"-1";
const docker=(...args)=>execFileSync("docker",args,{encoding:"utf8"}).trim();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(work,timeout=60000){const deadline=Date.now()+timeout;let error;while(Date.now()<deadline){try{const result=await work();if(result)return result;}catch(e){error=e;}await sleep(300);}throw error||new Error("FAILOVER_TIMEOUT");}
async function request(base,path,body,token,key,method=body?"POST":"GET"){
 const r=await fetch(base+path,{method,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{}),...(key?{"Idempotency-Key":key}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(8000)});
 const data=await r.json();return {status:r.status,data};
}
function ok(r){assert.ok(r.status<300,JSON.stringify(r));return r.data;}
const disabled=new Set();
function kill(service){const name=container(service);disabled.add(name);docker("update","--restart=no",name);docker("kill",name);}
function restore(service){const name=container(service);docker("update","--restart=unless-stopped",name);docker("start",name);disabled.delete(name);}
function redisPrimary(){return JSON.parse(docker("exec",container("sentinel-a"),"redis-cli","--json","-p","26379","SENTINEL","get-master-addr-by-name","cinema"))[0];}
function redisWritable(){return docker("exec",container("seat"),"node","-e",`const {createRedis}=require('./shared/redis');const r=createRedis(process.env.REDIS_URI);r.set('ha:probe:${Date.now()}','ok','EX',60).then(v=>console.log(v)).finally(()=>r.quit()).catch(()=>process.exit(1));`)==="OK";}
async function main(){
 assert.equal(c.LIVE_AVAILABILITY,"true");assert.equal(c.INDEPENDENT_DATABASES,"true");assert.equal(c.PAYMENT_PROVIDER,"mock");assert.ok(process.env.LIVE_SMOKE_ADMIN_PASSWORD);
 const session=ok(await request(primaryWeb,"/api/auth/login",{email:"admin",password:process.env.LIVE_SMOKE_ADMIN_PASSWORD})),token=session.accessToken;
 const show=ok(await request(primaryWeb,"/api/catalog/showtimes")).items[0];assert.ok(show,"A future showtime is required for the failover acceptance test");
 const seat=ok(await request(primaryWeb,"/api/seats/"+show.showtimeId)).items.find(s=>s.status==="AVAILABLE");assert.ok(seat);
 const old=redisPrimary();assert.match(old,/^redis-[abc]$/);
 const start=Date.now();kill(old);
 try{
  await wait(()=>redisPrimary()!==old);await wait(()=>redisWritable());
  const promoted=redisPrimary(),attempts=await Promise.all(Array.from({length:20},()=>request(primaryWeb,"/api/bookings/create",{showtimeId:show.showtimeId,seatIds:[seat.seatId]},token,randomUUID())));
  const winners=attempts.filter(r=>r.status===201);
  // Cleanup even if the invariant fails: do not leave test holds or paid orders.
  for(const r of winners)ok(await request(primaryWeb,"/api/bookings/"+r.data.bookingId,undefined,token,undefined,"DELETE"));
  assert.equal(winners.length,1);assert.ok(attempts.filter(r=>r.status!==201).every(r=>r.status===409));
  report.tests.push({component:"redis",oldPrimary:old,newPrimary:promoted,writeRecoveredMs:Date.now()-start,clientsAfterPromotion:20,winners:1,conflicts:19,passed:true});
 }finally{restore(old);}
 await wait(()=>docker("exec",container(redisPrimary()),"redis-cli","INFO","replication").includes("connected_slaves:2"));

 let t=Date.now();kill("gateway");
 try{
  const samples=[];for(let i=0;i<12;i++){try{const r=await request(primaryWeb,"/api/catalog/movies");samples.push(r.status);}catch{samples.push("unavailable");}await sleep(150);}
  await wait(async()=>{const r=await request(primaryWeb,"/api/catalog/movies");return r.status===200;},15000);
  assert.ok(samples.some(s=>s===200));report.tests.push({component:"nginx",stopped:"gateway",sameEndpoint:primaryWeb,samples,elapsedMs:Date.now()-t,passed:true});
 }finally{restore("gateway");}
 await wait(async()=>{const r=await fetch(primaryWeb+"/health");return r.ok;});

 t=Date.now();kill("db-primary");
 try{
  await wait(async()=>{const r=await request(secondaryWeb,"/api/catalog/movies");return r.status===200;});
  const available=ok(await request(secondaryWeb,"/api/seats/"+show.showtimeId)).items.find(s=>s.status==="AVAILABLE");
  const created=ok(await request(secondaryWeb,"/api/bookings/create",{showtimeId:show.showtimeId,seatIds:[available.seatId]},token,randomUUID()));
  ok(await request(secondaryWeb,"/api/bookings/"+created.bookingId,undefined,token,undefined,"DELETE"));
  report.tests.push({component:"haproxy",stopped:"db-primary",survivingWebEndpoint:secondaryWeb,databaseConnectionFailover:true,bookingCreatedAndCancelled:true,elapsedMs:Date.now()-t,passed:true});
 }finally{restore("db-primary");}

 const kafka=new Kafka({brokers:["127.0.0.1:19092","127.0.0.1:19093","127.0.0.1:19094"],logLevel:logLevel.NOTHING,retry:{retries:6}}),admin=kafka.admin(),producer=kafka.producer();
 let killed;
 try{
  await admin.connect();const cluster=await admin.describeCluster();killed="kafka-"+"abc"[cluster.controller-1];assert.ok(killed.length===7);
  t=Date.now();kill(killed);
  await producer.connect();const id=randomUUID();
  await producer.send({topic:"cinema.notifications",acks:-1,messages:[{key:"ha-probe:"+id,value:JSON.stringify({eventId:"ha-probe:"+id,to:"verification@example.invalid",bookingId:"ha-probe:"+id,title:"HA verification",content:"Controlled verification event; SMTP is not configured.",aggregateVersion:1})}]});
  const metadata=await admin.fetchTopicMetadata({topics:["cinema.notifications"]});assert.ok(metadata.topics[0].partitions.every(p=>p.isr.length>=2));
  // Exercise the real application through its existing provider while a voter is down.
  const output=execFileSync(process.execPath,["backend/scripts/verify-live-flow.js"],{encoding:"utf8",env:process.env,timeout:60000});
  const flow=JSON.parse(output.trim().split("\n").at(-1));assert.equal(flow.passed,true);
  fs.copyFileSync("docs/verification/availability/flow.json","docs/verification/availability/flow-during-kafka-loss.json");
  report.tests.push({component:"kafka",stopped:killed,controllerBefore:cluster.controller,acknowledgedProbe:id,minimumIsrObserved:Math.min(...metadata.topics[0].partitions.map(p=>p.isr.length)),checkoutAndRefundDuringOutage:true,elapsedMs:Date.now()-t,passed:true});
 }finally{await producer.disconnect().catch(()=>{});await admin.disconnect().catch(()=>{});if(killed&&disabled.has(container(killed)))restore(killed);}
 report.passed=true;
}
main().catch(e=>{report.passed=false;report.error=e.stack;process.exitCode=1;}).finally(()=>{
 for(const name of disabled){try{docker("update","--restart=unless-stopped",name);docker("start",name);}catch{}}
 report.finishedAt=new Date().toISOString();fs.mkdirSync("docs/verification/availability",{recursive:true});fs.writeFileSync("docs/verification/availability/failover.json",JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report));
});
