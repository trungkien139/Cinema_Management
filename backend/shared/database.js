const {Pool}=require('pg');
const {log}=require('./observability');
function createPool(connectionString,options={}){
 const pool=new Pool({connectionString,max:Number(process.env.DB_POOL_MAX)||10,connectionTimeoutMillis:3000,idleTimeoutMillis:10000,...options});
 pool.on('error',error=>log('database.connection_lost',{outcome:error.code||'connection_error'}));
 return pool;
}
module.exports={createPool};
