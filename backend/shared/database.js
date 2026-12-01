const {Pool}=require('pg');
const {log}=require('./observability');
const { EventEmitter } = require('node:events');
// pg-pool handles idle client errors, but a checked-out Client needs its own
// listener even between queries. Never let a dropped leased connection kill Node.
function guardLease(client){
 const release=client.release;
 let connectionError;
 const onError=error=>{connectionError=error;log('database.leased_connection_lost',{outcome:error.code||'connection_error'});};
 client.on('error',onError);
 client.release=error=>{
  try{return release.call(client,error||connectionError);}
  finally{client.removeListener('error',onError);}
 };
 return client;
}
class ConnectionPool extends Pool {
 connect(callback){
  if(callback)return super.connect((error,client)=>{
   if(error)return callback(error);
   guardLease(client);callback(null,client,client.release);
  });
  return super.connect().then(guardLease);
 }
}
// Select an endpoint only when acquiring a connection. Never replay a query or transaction:
// a connection lost after COMMIT may already have committed its effects.
class FailoverPool extends EventEmitter {
 constructor(connectionString,options,hosts){
  super();
  this.options={connectionString,...options};
  this.pools=hosts.map(address=>{
   const url=new URL(connectionString),[host,port]=address.split(':');
   url.hostname=host;url.port=port||'5432';
   const pool=new ConnectionPool({...options,connectionString:url.toString()});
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
 const settings={max:Number(process.env.DB_POOL_MAX)||10,connectionTimeoutMillis:Number(process.env.DB_CONNECT_TIMEOUT_MS)||1500,idleTimeoutMillis:Math.min(45000,Math.max(1000,Number(process.env.DB_IDLE_TIMEOUT_MS)||10000)),...options};
 const hosts=process.env.DATABASE_FAILOVER_HOSTS?.split(',').map(x=>x.trim()).filter(Boolean);
 const pool=hosts?.length?new FailoverPool(connectionString,settings,hosts):new ConnectionPool({connectionString,...settings});
 pool.on('error',error=>log('database.connection_lost',{outcome:error.code||'connection_error'}));
 return pool;
}
async function checkDatabase(db){
 const writable=process.env.READINESS_REQUIRE_WRITABLE_DB==='true';
 const result=await db.query({text:writable?"SELECT NOT pg_is_in_recovery() AND current_setting('transaction_read_only')='off' AS writable":'SELECT 1',query_timeout:Number(process.env.READINESS_TIMEOUT_MS)||1000});
 if(writable&&!result.rows[0]?.writable)throw Object.assign(new Error('Database is not writable'),{code:'DATABASE_NOT_WRITABLE'});
}
module.exports={createPool,FailoverPool,checkDatabase};
