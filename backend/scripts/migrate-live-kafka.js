// Transfer retained business records and translate consumer offsets into a new
// three-voter cluster. Original broker volume is never reformatted or deleted.
const fs = require("node:fs");
const path = require("node:path");
const { Kafka, logLevel } = require("kafkajs");
const live = require("./live-data");
const kafka = (brokers) => new Kafka({ clientId: "cinema-kafka-migration", brokers, logLevel: logLevel.ERROR, retry: { retries: 5 }, requestTimeout: 10000 });
const encode = (b) => b == null ? null : Buffer.from(b).toString("base64");
const decode = (b) => b == null ? null : Buffer.from(b, "base64");
async function exportBroker(file) {
  const k = kafka(process.argv.includes("--source-live-ha") ? ["127.0.0.1:19092","127.0.0.1:19093","127.0.0.1:19094"] : ["127.0.0.1:9092"]), admin = k.admin();
  await admin.connect();
  try {
    const topics = (await admin.listTopics()).filter(t => !t.startsWith("__"));
    const archive = { createdAt: new Date().toISOString(), topics: [], groups: [] };
    for (const topic of topics) {
      const partitions = await admin.fetchTopicOffsets(topic), records = [];
      const needed = partitions.filter(p => BigInt(p.high) > BigInt(p.low));
      if (needed.length) {
        const consumer = k.consumer({ groupId: "cinema-export-" + Date.now(), readUncommitted: false });
        let done, fail;
        const completion = new Promise((resolve,reject) => { done=resolve;fail=reject; });
        const timer = setTimeout(() => fail(new Error("KAFKA_EXPORT_TIMEOUT")), 90000);
        try {
          await consumer.connect(); await consumer.subscribe({ topic, fromBeginning: true });
          const seen = new Map();
          await consumer.run({ autoCommit: false, eachBatchAutoResolve: false,
            eachBatch: async ({ batch, heartbeat }) => {
              const bounds = partitions.find(p => p.partition === batch.partition);
              for (const m of batch.messages) {
                if (BigInt(m.offset) >= BigInt(bounds.high)) continue;
                records.push({ partition: batch.partition, offset: m.offset, timestamp: m.timestamp, key: encode(m.key), value: encode(m.value),
                  headers: Object.fromEntries(Object.entries(m.headers || {}).map(([key,value]) => [key,Array.isArray(value)?value.map(encode):encode(value)])) });
                seen.set(batch.partition, BigInt(m.offset)+1n);
              }
              await heartbeat();
              if (needed.every(p => (seen.get(p.partition)||0n) >= BigInt(p.high))) done();
            } });
          await completion;
        } finally { clearTimeout(timer); await consumer.disconnect(); }
      }
      records.sort((a,b) => a.partition-b.partition || (BigInt(a.offset)<BigInt(b.offset)?-1:1));
      archive.topics.push({ topic, partitions, records });
    }
    for (const g of (await admin.listGroups()).groups.filter(g => !g.groupId.startsWith("cinema-export-"))) {
      archive.groups.push({ groupId:g.groupId, offsets:await admin.fetchOffsets({groupId:g.groupId,topics}) });
    }
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
    fs.writeFileSync(file,JSON.stringify(archive),{mode:0o600});
    console.log(JSON.stringify({exported:true,topics:archive.topics.map(t=>({topic:t.topic,records:t.records.length})),groups:archive.groups.map(g=>g.groupId)}));
  } finally { await admin.disconnect(); }
}
async function importBroker(file) {
  const archive=JSON.parse(fs.readFileSync(file,"utf8")),k=kafka(["127.0.0.1:19092","127.0.0.1:19093","127.0.0.1:19094"]),admin=k.admin(),producer=k.producer({allowAutoTopicCreation:false});
  await admin.connect();
  const evidence={checkedAt:new Date().toISOString(),topics:[],groups:[]};
  try {
    const existing=await admin.listTopics();
    for(const t of archive.topics) if(existing.includes(t.topic)) {
      const offsets=await admin.fetchTopicOffsets(t.topic);
      if(offsets.some(p=>p.high!=="0"||p.low!=="0")) throw new Error("TARGET_HAS_RECORDS_REFUSE_DUPLICATE_IMPORT: "+t.topic);
    }
    const missing=archive.topics.filter(t=>!existing.includes(t.topic));
    if(missing.length) await admin.createTopics({waitForLeaders:true,topics:missing.map(t=>({topic:t.topic,numPartitions:t.partitions.length,replicationFactor:3,configEntries:[{name:"min.insync.replicas",value:"2"}]}))});
    const deadline=Date.now()+60000;
    while(true){
      try{const m=await admin.fetchTopicMetadata({topics:archive.topics.map(t=>t.topic)});if(m.topics.every(t=>t.partitions.every(p=>p.leader>=0&&p.isr.length===3)))break;}catch{}
      if(Date.now()>deadline)throw new Error("KAFKA_LEADERS_AND_ISR_NOT_READY");
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    await producer.connect();
    for(const t of archive.topics){
      for(const p of t.partitions){
        const messages=t.records.filter(r=>r.partition===p.partition).map(r=>({partition:r.partition,key:decode(r.key),value:decode(r.value),timestamp:r.timestamp,headers:Object.fromEntries(Object.entries(r.headers).map(([key,value])=>[key,Array.isArray(value)?value.map(decode):decode(value)]))}));
        for(let i=0;i<messages.length;i+=100) await producer.send({topic:t.topic,acks:-1,messages:messages.slice(i,i+100)});
      }
      const metadata=await admin.fetchTopicMetadata({topics:[t.topic]});
      if(metadata.topics[0].partitions.some(p=>p.replicas.length!==3||p.isr.length!==3)) throw new Error("THREE_IN_SYNC_REPLICAS_REQUIRED");
      const offsets=await admin.fetchTopicOffsets(t.topic);
      for(const p of offsets) if(BigInt(p.high)!==BigInt(t.records.filter(r=>r.partition===p.partition).length)) throw new Error("KAFKA_IMPORT_COUNT_MISMATCH");
      evidence.topics.push({topic:t.topic,records:t.records.length,replicationFactor:3,minInSyncReplicas:2,metadata:metadata.topics[0].partitions});
    }
    for(const g of archive.groups){
      const topics=g.offsets.filter(t=>archive.topics.some(x=>x.topic===t.topic)).map(t=>({topic:t.topic,partitions:t.partitions.map(p=>({partition:p.partition,offset:String(archive.topics.find(x=>x.topic===t.topic).records.filter(r=>r.partition===p.partition&&BigInt(r.offset)<BigInt(p.offset)).length)}))}));
      for(const t of topics) await admin.setOffsets({groupId:g.groupId,topic:t.topic,partitions:t.partitions});
      evidence.groups.push({groupId:g.groupId,translatedOffsets:topics});
    }
    evidence.passed=true;
    fs.mkdirSync("docs/verification/availability",{recursive:true});fs.writeFileSync("docs/verification/availability/kafka-import.json",JSON.stringify(evidence,null,2)+"\n");
    console.log(JSON.stringify({passed:true,topics:evidence.topics.map(t=>({topic:t.topic,records:t.records,replicationFactor:3})),groups:evidence.groups.length}));
  } finally {await producer.disconnect().catch(()=>{});await admin.disconnect();}
}
const action=process.argv[2], file=process.argv[3];
if(!file||!["export","import"].includes(action)) throw new Error("Use export|import PRIVATE_ARCHIVE_PATH");
(action==="export"?exportBroker(file):importBroker(file)).catch(e=>{console.error(e.message);process.exitCode=1;});
