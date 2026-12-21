const {AsyncLocalStorage}=require('node:async_hooks');
const crypto=require('node:crypto');
const context=new AsyncLocalStorage();
const counts=new Map(),histograms=new Map();
const buckets=[.005,.01,.025,.05,.1,.25,.5,1,2,5,10];
const forbidden=/password|token|authorization|secret|cookie|email|recipient|phone|payload|content/i;
function sanitize(value){if(!value||typeof value!=='object')return value;return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,forbidden.test(k)?'[REDACTED]':typeof v==='object'?sanitize(v):v]));}
function log(event,fields={}){console.log(JSON.stringify({service:process.env.SERVICE_NAME||process.argv[1]?.match(/services\/([^/]+)\//)?.[1]||'test',instanceId:process.env.INSTANCE_ID||`${require('node:os').hostname()}-${process.pid}`,time:new Date().toISOString(),event,...context.getStore(),...sanitize(fields)}));}
function increment(name,labels={},n=1){const key=name+JSON.stringify(labels);const r=counts.get(key)||{name,labels,value:0};r.value+=n;counts.set(key,r);}
function observe(name,value,labels={}){const key=name+JSON.stringify(labels),r=histograms.get(key)||{name,labels,count:0,sum:0,buckets:buckets.map(()=>0)};r.count++;r.sum+=value;buckets.forEach((b,i)=>{if(value<=b)r.buckets[i]++;});histograms.set(key,r);}
function requestContext(service,instanceId){return(req,res,next)=>{
 const incoming=req.get('X-Correlation-Id');const correlationId=/^[a-zA-Z0-9_.:-]{1,128}$/.test(incoming||'')?incoming:crypto.randomUUID();
 res.setHeader('X-Correlation-Id',correlationId);const started=performance.now();
 context.run({service,instanceId,correlationId,...(/^[a-zA-Z0-9-]{1,100}$/.test(req.get('X-Booking-Id')||'')?{bookingId:req.get('X-Booking-Id')}:{})},()=>{
  res.once('finish',()=>{const durationMs=performance.now()-started;const labels={service,method:req.method,route:req.route?.path||'unmatched',status:String(res.statusCode)};
   increment('cinema_http_requests_total',labels);observe('cinema_http_duration_seconds',durationMs/1000,{service,route:labels.route});
   if(res.statusCode===409)increment('cinema_conflicts_total',{service});
   log('http.request',{method:req.method,route:labels.route,bookingId:req.params?.bookingId||req.body?.bookingId,durationMs:Math.round(durationMs),outcome:res.statusCode});
  });next();
 });
};}
const labelString=labels=>'{'+Object.entries(labels).map(([k,v])=>`${k}=${JSON.stringify(String(v))}`).join(',')+'}';
function exposition(){const lines=[];for(const r of counts.values())lines.push(`${r.name}${labelString(r.labels)} ${r.value}`);
for(const r of histograms.values()){buckets.forEach((b,i)=>lines.push(`${r.name}_bucket${labelString({...r.labels,le:b})} ${r.buckets[i]}`));lines.push(`${r.name}_bucket${labelString({...r.labels,le:'+Inf'})} ${r.count}`,`${r.name}_sum${labelString(r.labels)} ${r.sum}`,`${r.name}_count${labelString(r.labels)} ${r.count}`);}return lines.join('\n')+'\n';}
// One in-flight probe per dependency. A timed-out request never queues another probe
// while the underlying connect/query is still running.
function createProbe(work,{timeoutMs=1000,cacheMs=1000}={}){
 let pending=null,cached=null,at=0;
 return async()=>{
  if(cached&&Date.now()-at<cacheMs)return cached;
  if(!pending){
   let timedOut=false,timer;
   const operation=Promise.resolve().then(work);
   const timeout=new Promise(resolve=>{timer=setTimeout(()=>{timedOut=true;resolve({ok:false,code:'DEPENDENCY_TIMEOUT'});},timeoutMs);});
   pending=Promise.race([operation.then(()=>({ok:true}),error=>({ok:false,code:error.code||'DEPENDENCY_UNAVAILABLE'})),timeout])
    .then(result=>{cached=result;at=Date.now();return result;});
   operation.finally(()=>{clearTimeout(timer);pending=null;if(timedOut){cached=null;at=0;}}).catch(()=>{});
  }
  return pending;
 };
}
function mount(app,service,{db,redis,env={},kafkaStatus,startup}={}){
 const timeoutMs=Number(process.env.READINESS_TIMEOUT_MS)||1000;
 const postgres=createProbe(()=>require('./database').checkDatabase(db),{timeoutMs});
 const redisProbe=redis?createProbe(()=>redis.ping(),{timeoutMs}):null;
 let lastDependencies={};
 async function check(){
  const dependencies={};let ready=true;
  if(startup&&!startup.ready){lastDependencies={postgres:'waiting_for_initialization'};return{ready:false,dependencies:lastDependencies,startup:{status:startup.status,attempts:startup.attempts,errorCode:startup.errorCode}};}
  const [result,redisResult]=await Promise.all([postgres(),redisProbe?redisProbe():null]);
  dependencies.postgres=result.ok?'ready':'unavailable';if(!result.ok)ready=false;
  if(redisResult){dependencies.redis=redisResult.ok?'ready':'unavailable';if(!redisResult.ok&&service==='seat-management')ready=false;}
  if(kafkaStatus)dependencies.kafka=kafkaStatus()?'ready':'degraded_async_delivery';
  if(service==='payment'&&env.paymentProvider==='vnpay'&&require('./payment-provider-config').vnpayConfigurationIssues(env).length){dependencies.provider='not_configured';ready=false;}
  lastDependencies=dependencies;return{ready,dependencies};
 }
 app.get('/live',(_req,res)=>res.json({status:'alive',service}));
 app.get('/ready',async(_req,res)=>{const result=await check();res.status(result.ready?200:503).json({status:result.ready?'ready':'not_ready',service,dependencies:result.dependencies,...(result.startup?{startup:result.startup}:{})});});
 if(startup)app.use('/api',async(_req,res,next)=>{
  const result=await check();if(result.ready)return next();
  res.setHeader('Retry-After','5');res.status(503).json({error:'SERVICE_NOT_READY',service,dependencies:result.dependencies,...(result.startup?{startup:result.startup}:{})});
 });
 const table=service==='booking-order'?'outbox':service==='notification'?'notifications':null;
 let stats=null;
 const statsProbe=table?createProbe(async()=>{
  const value=(await db.query(`SELECT COUNT(*)::int AS pending,COALESCE(MAX(EXTRACT(EPOCH FROM(NOW()-created_at))),0)::float AS age FROM ${table} WHERE status='PENDING'`)).rows[0];
  if(service==='booking-order')value.recovery=(await db.query("SELECT COUNT(*)::int AS count FROM recovery_jobs WHERE status<>'DONE'")).rows[0].count;
  stats=value;
 },{timeoutMs:250,cacheMs:15000}):null;
 app.get('/metrics',async(_req,res)=>{
  let text=exposition();
  for(const [dependency,status] of Object.entries(lastDependencies))text+=`cinema_dependency_ready${labelString({service,dependency})} ${Number(status==='ready')}\n`;
  if(statsProbe){const result=await statsProbe();text+=`cinema_async_stats_available${labelString({service})} ${Number(result.ok)}\n`;
   if(result.ok&&stats){text+=`cinema_async_pending{service="${service}"} ${stats.pending}\ncinema_async_oldest_seconds{service="${service}"} ${stats.age}\n`;
    if(service==='booking-order')text+=`cinema_recovery_pending ${stats.recovery}\n`;
   }
  }
  res.type('text/plain; version=0.0.4').send(text);
 });
}
function runContext(values,work){return context.run({...context.getStore(),...values},work);}
module.exports={createProbe,context,requestContext,log,increment,observe,exposition,mount,runContext,sanitize};
