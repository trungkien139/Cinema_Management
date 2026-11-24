const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const net=require('node:net');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {migrate}=require('../scripts/migrate');
async function freePort(){const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));return port;}
test('two Payment processes start concurrently with DML-only credentials and shut down cleanly',
 {skip:!process.env.CINEMA_TEST_DATABASE_URL,timeout:15000},async()=>{
  const {Pool}=require('pg');const admin=new Pool({connectionString:process.env.CINEMA_TEST_DATABASE_URL});
  const id=crypto.randomUUID().replace(/-/g,''),schema=`startup_${id}`,role=`runtime_${id}`,password=crypto.randomUUID();
  const children=[];
  try{
   await admin.query(`CREATE SCHEMA ${schema}; CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
   const uri=new URL(process.env.CINEMA_TEST_DATABASE_URL);uri.searchParams.set('options',`-c search_path=${schema}`);
   await migrate({databaseUrl:uri.toString()});
   await admin.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA ${schema} TO ${role}; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO ${role}`);
   uri.username=role;uri.password=password;
   const ports=await Promise.all([freePort(),freePort()]);
   for(const port of ports){
    const child=spawn(process.execPath,['services/payment/src/server.js'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,DATABASE_URL:uri.toString(),PORT:String(port)},stdio:['ignore','pipe','pipe']});
    const entry={child,exited:once(child,'exit'),port,logs:''};child.stdout.on('data',b=>entry.logs+=b);child.stderr.on('data',b=>entry.logs+=b);children.push(entry);
   }
   await Promise.all(children.map(async entry=>{
    const end=Date.now()+7000;let ready=false;
    while(Date.now()<end&&entry.child.exitCode===null){try{ready=(await fetch(`http://127.0.0.1:${entry.port}/health`)).ok;if(ready)break;}catch{}await new Promise(r=>setTimeout(r,30));}
    assert.ok(ready,entry.logs);
   }));
   for(const entry of children)entry.child.kill('SIGTERM');
   for(const entry of children){const [code,signal]=await entry.exited;assert.equal(code,0,entry.logs);assert.equal(signal,null);assert.match(entry.logs,/Graceful shutdown complete/);}
  }finally{
   for(const entry of children)if(entry.child.exitCode===null){entry.child.kill('SIGKILL');await entry.exited;}
   await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; DROP ROLE IF EXISTS ${role}`);await admin.end();
  }
 });
