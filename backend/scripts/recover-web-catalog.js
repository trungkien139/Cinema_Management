// Back up application data before --apply. No deletes, no rescheduling of existing sessions.
const { Pool } = require('pg');
const env = require('../services/booking-order/src/config/env');
const defaults = require('../services/catalog/src/modules/catalog/catalog.defaults.json');
const { recoverWebCatalog } = require('../services/catalog/src/modules/catalog/catalog.recovery');
(async()=>{
  const pool=new Pool({connectionString:env.databaseUrl});
  try {
    if(!process.argv.includes('--apply')) {
      const {rows}=await pool.query('SELECT title FROM movies');
      const titles=new Set(rows.map(row=>row.title.trim().toLowerCase()));
      console.log(JSON.stringify({dryRun:true,originalMovies:defaults.length,missingTitles:defaults.filter(m=>!titles.has(m.title.trim().toLowerCase())).map(m=>m.title)},null,2));
      return;
    }
    const result=await recoverWebCatalog(pool,{withDemoShowtimes:process.argv.includes('--with-demo-showtimes'),allowDemo:process.env.PAYMENT_PROVIDER==='mock'&&process.env.ALLOW_MOCK_PAYMENTS==='true'});
    console.log(JSON.stringify(result,null,2));
  }finally{await pool.end();}
})().catch(error=>{console.error(error.message);process.exit(1);});
