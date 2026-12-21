// Small sequential read-only sample per origin, not a load/SLA benchmark.
const fs=require('node:fs'),path=require('node:path'),{performance}=require('node:perf_hooks');
const root=path.resolve(__dirname,'../..'),config=require('dotenv').parse(fs.readFileSync(path.join(root,'infra/multihost/.env')));
const phase=process.argv[2];if(!['before','after'].includes(phase))throw Error('Use before | after');
const origins={shared:config.FRONTEND_URL,a:'http://'+config.IP_A+':5174',b:'http://'+config.IP_B+':5174',c:'http://'+config.IP_C+':5174'};
const samples=6;let token,refreshToken;
async function request(base,route,options={}){const start=performance.now();const r=await fetch(base+route,{...options,headers:{...(token?{Authorization:'Bearer '+token}:{}),...options.headers},signal:AbortSignal.timeout(20000)});const text=await r.text();let data;try{data=JSON.parse(text);}catch{}return{ms:Math.round(performance.now()-start),status:r.status,bytes:Buffer.byteLength(text),gateway:r.headers.get('x-gateway'),instance:r.headers.get('x-instance-id'),contentEncoding:r.headers.get('content-encoding'),data};}
(async()=>{
 if(process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw Error('TLS_VALIDATION_REQUIRED');
 const login=await request(origins.a,'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin',password:process.env.PERF_ADMIN_PASSWORD})});
 if(login.status!==200)throw Error('ADMIN_LOGIN_REQUIRED');token=login.data.accessToken;refreshToken=login.data.refreshToken;
 try{
  const shows=await request(origins.a,'/api/catalog/showtimes');if(shows.status!==200||!shows.data.items?.length)throw Error('FUTURE_SHOWTIME_REQUIRED');
  let seatRoute='/api/seats/'+encodeURIComponent(shows.data.items[0].showtimeId);
  if(phase==='after'){const previous=JSON.parse(fs.readFileSync(path.join(root,'docs/verification/performance/before.json')));seatRoute=previous.nodes[0].requests.find(r=>r.route.startsWith('/api/seats/')).route;}
  const routes=['/health','/api/catalog/movies','/api/catalog/showtimes',seatRoute,'/api/bookings/admin/analytics'];
  const nodes=await Promise.all(Object.entries(origins).map(async([node,base])=>{const requests=[];for(const route of routes){await request(base,route);const rows=[];for(let index=0;index<samples;index++){const r=await request(base,route);delete r.data;rows.push(r);}const values=rows.map(r=>r.ms).sort((a,b)=>a-b);requests.push({route,samples,medianMs:Math.round((values[2]+values[3])/2),minMs:values[0],maxMs:values.at(-1),successes:rows.filter(r=>r.status===200).length,rows});}return{node,requests};}));
  const report={checkedAt:new Date().toISOString(),phase,samplesPerRoute:samples,method:'One warmup then six sequential reads per route; origins in parallel; same Mac client; no booking/payment writes',futureShowtimes:shows.data.items.length,nodes};
  const folder=path.join(root,'docs/verification/performance');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,phase+'.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({...report,nodes:nodes.map(n=>({...n,requests:n.requests.map(({rows,...r})=>r)}))}));
 }finally{if(refreshToken)await request(origins.a,'/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({refreshToken})});}
})().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
