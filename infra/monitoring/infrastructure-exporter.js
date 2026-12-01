// Read-only Redis/Sentinel/Kafka inspection. One bounded poll in flight, no writes.
const http=require('node:http');
const Redis=require('ioredis');
const {Kafka}=require('kafkajs');
const hosts={a:'100.90.1.98',b:'100.89.119.61',c:'100.93.150.22'};
let cached='',updated=0,running=false;
const labels=value=>'{'+Object.entries(value).map(([k,v])=>k+'='+JSON.stringify(String(v))).join(',')+'}';
async function poll(){
 if(running)return;running=true;const lines=[];
 const metric=(name,value,tags={})=>lines.push(name+labels(tags)+' '+Number(value));
 try{
  await Promise.all(Object.entries(hosts).map(async([node,host])=>{
   const clients=[];
   const client=port=>{const c=new Redis({host,port,lazyConnect:true,connectTimeout:1500,commandTimeout:2000,retryStrategy:null,maxRetriesPerRequest:0});c.on('error',()=>{});clients.push(c);return c;};
   try{
    const redis=client(16379);await redis.connect();const info=await redis.info('replication');
    const fields=Object.fromEntries(info.split('\r\n').filter(s=>s.includes(':')).map(s=>{const i=s.indexOf(':');return[s.slice(0,i),s.slice(i+1)];}));
    metric('cinema_redis_inspection_success',1,{node});
    metric('cinema_redis_is_primary',fields.role==='master',{node});
    metric('cinema_redis_replica_link_up',fields.role==='master'||fields.master_link_status==='up',{node});
    metric('cinema_redis_connected_replicas',Number(fields.connected_slaves||0),{node});
   }catch{metric('cinema_redis_inspection_success',0,{node});}
   try{const sentinel=client(26379);await sentinel.connect();const result=await sentinel.sentinel('ckquorum','cinema');metric('cinema_sentinel_quorum_ok',String(result).startsWith('OK '),{node});}
   catch{metric('cinema_sentinel_quorum_ok',0,{node});}
   finally{clients.forEach(c=>c.disconnect());}
  }));
  const admin=new Kafka({clientId:'cinema-monitoring',brokers:Object.values(hosts).map(h=>h+':29092'),connectionTimeout:1200,requestTimeout:3000,retry:{retries:0},logLevel:0}).admin();
  try{
   await admin.connect();const topic='cinema.notifications';
   const data=await admin.fetchTopicMetadata({topics:[topic]});
   const configs=await admin.describeConfigs({resources:[{type:2,name:topic,configNames:['min.insync.replicas']}]});
   const minISR=Number(configs.resources[0].configEntries.find(v=>v.configName==='min.insync.replicas').configValue);
   metric('cinema_kafka_inspection_success',1);metric('cinema_kafka_min_isr',minISR,{topic});
   for(const p of data.topics[0].partitions){const t={topic,partition:p.partitionId};metric('cinema_kafka_partition_isr',p.isr.length,t);metric('cinema_kafka_partition_replicas',p.replicas.length,t);metric('cinema_kafka_partition_writable',p.isr.length>=minISR&&p.leader>=0,t);}
  }catch{metric('cinema_kafka_inspection_success',0);}
  finally{await admin.disconnect().catch(()=>{});}
  updated=Date.now()/1000;cached=lines.join('\n')+'\n';
 }finally{running=false;}
}
const server=http.createServer((req,res)=>{
 if(req.url==='/live'){res.end('ok');return;}
 if(req.url!=='/metrics'){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type','text/plain; version=0.0.4');
 res.end(cached+'cinema_infra_last_poll_timestamp_seconds '+updated+'\ncinema_infra_poll_in_flight '+Number(running)+'\n');
});
server.listen(9818,'0.0.0.0');poll().catch(()=>{});
const timer=setInterval(()=>poll().catch(()=>{}),30000);timer.unref();
process.on('SIGTERM',()=>{clearInterval(timer);server.close(()=>process.exit(0));});
