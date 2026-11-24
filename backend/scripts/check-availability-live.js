const fs = require("node:fs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { Kafka, logLevel } = require("kafkajs");
const live = require("./live-data");
const c=live.config();
const run=(service,source)=>JSON.parse(execFileSync("docker",[...live.compose,"exec","-T",service,"node","-e",source],{encoding:"utf8"}).trim());
async function check(){
  assert.equal(c.INDEPENDENT_DATABASES,"true");assert.equal(c.LIVE_AVAILABILITY,"true");
  const report={checkedAt:new Date().toISOString(),failureDomains:1,multiHostDeployed:false,databases:[],web:[]};
  for(const service of ["catalog","booking","booking-2","seat","seat-2","payment","notification"]){
    const state=run(service,`const {createPool}=require('./shared/database');const p=createPool(process.env.DATABASE_URL);p.query('SELECT current_database() database,current_user role').then(r=>console.log(JSON.stringify(r.rows[0]))).finally(()=>p.end()).catch(()=>process.exit(1));`);
    const domain=service.replace(/-2$/,"");assert.equal(state.database,"cinema_"+domain);assert.equal(state.role,"cinema_"+domain);
    report.databases.push({service,...state});
  }
  report.redis=run("seat",`const {createRedis}=require('./shared/redis');const r=createRedis(process.env.REDIS_URI);r.ping().then(async pong=>{const info=await r.info('replication');console.log(JSON.stringify({pong,primary:info.includes('role:master'),sentinels:process.env.REDIS_SENTINELS.split(',').length}));}).finally(()=>r.quit()).catch(()=>process.exit(1));`);
  assert.equal(report.redis.pong,"PONG");assert.equal(report.redis.primary,true);assert.equal(report.redis.sentinels,3);
  for(const port of [c.LIVE_WEB_PORT,c.LIVE_EDGE_SECONDARY_PORT]){
    const gateways=new Set();
    for(let i=0;i<6;i++){
      const r=await fetch(`http://127.0.0.1:${port}/api/catalog/movies`,{signal:AbortSignal.timeout(5000)});assert.equal(r.status,200);assert.ok((await r.json()).items.length>=20);gateways.add(r.headers.get("x-gateway"));
    }
    assert.equal(gateways.size,2);report.web.push({port:Number(port),gateways:[...gateways]});
  }
  const admin=new Kafka({brokers:["127.0.0.1:19092","127.0.0.1:19093","127.0.0.1:19094"],logLevel:logLevel.NOTHING}).admin();
  try{
    await admin.connect();report.kafka={cluster:await admin.describeCluster(),topics:(await admin.fetchTopicMetadata()).topics};
    assert.equal(report.kafka.cluster.brokers.length,3);
    for(const t of report.kafka.topics)for(const p of t.partitions){assert.equal(p.replicas.length,3);assert.equal(p.isr.length,3);}
  }finally{await admin.disconnect();}
  report.passed=true;fs.mkdirSync("docs/verification/availability",{recursive:true});fs.writeFileSync("docs/verification/availability/health.json",JSON.stringify(report,null,2)+"\n");
  console.log(JSON.stringify({passed:true,applicationInstances:7,independentDatabases:5,redisSentinels:3,kafkaBrokers:3,nginx:2,haproxy:2,failureDomains:1,webPorts:report.web.map(w=>w.port)}));
}
check().catch(error=>{console.error(error.message);process.exitCode=1;});
