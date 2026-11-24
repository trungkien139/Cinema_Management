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
async function bounded(work,ms=1000){return Promise.race([work(),new Promise((_,reject)=>{const t=setTimeout(()=>reject(new Error('DEPENDENCY_TIMEOUT')),ms);t.unref();})]);}
function mount(app,service,{db,redis,env={},kafkaStatus}={}){
 app.get('/live',(_req,res)=>res.json({status:'alive',service}));
 app.get('/ready',async(_req,res)=>{const dependencies={};let ready=true;
  try{await bounded(()=>db.query('SELECT 1'));dependencies.postgres='ready';}catch{dependencies.postgres='unavailable';ready=false;}
  if(redis){try{await bounded(()=>redis.ping());dependencies.redis='ready';}catch{dependencies.redis='unavailable';if(service==='seat-management')ready=false;}}
  if(kafkaStatus)dependencies.kafka=kafkaStatus()?'ready':'degraded_async_delivery';
  if(service==='payment'&&env.paymentProvider==='vnpay'&&(!env.vnPayTmnCode||!env.vnPayHashSecret)){dependencies.provider='not_configured';ready=false;}
  res.status(ready?200:503).json({status:ready?'ready':'not_ready',service,dependencies});
 });
 app.get('/metrics',async(_req,res)=>{
  let text=exposition();
  const table=service==='booking-order'?'outbox':service==='notification'?'notifications':null;
  if(table){try{const r=(await db.query(`SELECT COUNT(*)::int AS pending,COALESCE(MAX(EXTRACT(EPOCH FROM(NOW()-created_at))),0)::float AS age FROM ${table} WHERE status='PENDING'`)).rows[0];text+=`cinema_async_pending{service="${service}"} ${r.pending}\ncinema_async_oldest_seconds{service="${service}"} ${r.age}\n`;}catch{}}
  if(service==='booking-order'){try{const r=(await db.query("SELECT COUNT(*)::int AS count FROM recovery_jobs WHERE status<>'DONE'")).rows[0];text+=`cinema_recovery_pending ${r.count}\n`;}catch{}}
  res.type('text/plain; version=0.0.4').send(text);
 });
}
function runContext(values,work){return context.run({...context.getStore(),...values},work);}
module.exports={context,requestContext,log,increment,observe,exposition,mount,runContext,sanitize};
