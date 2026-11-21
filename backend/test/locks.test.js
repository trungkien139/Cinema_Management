const test = require('node:test');
const assert = require('node:assert/strict');
const { withLock, closeLocks } = require('../shared/transaction');
test('many independent operations cannot exhaust the business-query pool while holding locks', {skip:!process.env.CINEMA_TEST_DATABASE_URL,timeout:10000}, async()=>{
  const {Pool}=require('pg');
  const pool=new Pool({connectionString:process.env.CINEMA_TEST_DATABASE_URL,max:2});
  try {
    const results=await Promise.all(Array.from({length:20},(_,index)=>withLock(pool,`pool-regression:${crypto.randomUUID()}:${index}`,async()=>{
      const {rows}=await pool.query('SELECT 1 AS result');return rows[0].result;
    })));
    assert.equal(results.length,20);assert.ok(results.every(result=>result===1));
  }finally{await closeLocks(pool);await pool.end();}
});
