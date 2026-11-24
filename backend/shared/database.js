const {Pool}=require('pg');
const {log}=require('./observability');
const { EventEmitter } = require('node:events');
// Select an endpoint only when acquiring a connection. Never replay a query or transaction:
// a connection lost after COMMIT may already have committed its effects.
class FailoverPool extends EventEmitter {
 constructor(connectionString,options,hosts){
  super();
  this.options={connectionString,...options};
  this.pools=hosts.map(address=>{
   const url=new URL(connectionString),[host,port]=address.split(':');
   url.hostname=host;url.port=port||'5432';
   const pool=new Pool({...options,connectionString:url.toString()});
   pool.on('error',error=>this.emit('error',error));return pool;
  });
  this.preferred=0;
 }
 async connect(){
  let last;
  for(let i=0;i<this.pools.length;i++){
   const index=(this.preferred+i)%this.pools.length;
   try{const client=await this.pools[index].connect();this.preferred=index;return client;}
   catch(error){last=error;}
  }
  throw last;
 }
 async query(text,values){
  const client=await this.connect();let failure;
  try{return await client.query(text,values);}catch(error){failure=error;throw error;}
  finally{client.release(failure);}
 }
 async end(){await Promise.all(this.pools.map(pool=>pool.end()));}
}
function createPool(connectionString,options={}){
 // Multi-host links (e.g. a relayed VPN) need a longer connect budget than one Docker host.
 const settings={max:Number(process.env.DB_POOL_MAX)||10,connectionTimeoutMillis:Number(process.env.DB_CONNECT_TIMEOUT_MS)||1500,idleTimeoutMillis:10000,...options};
 const hosts=process.env.DATABASE_FAILOVER_HOSTS?.split(',').map(x=>x.trim()).filter(Boolean);
 const pool=hosts?.length?new FailoverPool(connectionString,settings,hosts):new Pool({connectionString,...settings});
 pool.on('error',error=>log('database.connection_lost',{outcome:error.code||'connection_error'}));
 return pool;
}
module.exports={createPool,FailoverPool};
