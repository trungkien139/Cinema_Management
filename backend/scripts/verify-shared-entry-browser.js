// Persistent browser controlled over stdin by test-shared-entry.py.
// Login once; read-only probes during faults; always disable the fixture.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { Pool } = require('pg');
const { chromium } = require('../../frontend/web/node_modules/@playwright/test');
const { connection } = require('./split-multihost-databases');
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
const origin = 'https://cinemax.tail411db8.ts.net';
const root = path.resolve(__dirname, '../..');
const directory = path.join(root, 'docs/verification/multihost');
const report = { startedAt:new Date().toISOString(), origin, certificateValidation:true,
  browserLogin:false, phases:[], passed:false };
const emit = row => process.stdout.write(JSON.stringify(row)+'\n');
async function run() {
  let context, pool, browser, fixtureId;
  try {
    context = await connection();
    const dbUrl = new URL(context.url); dbUrl.pathname='/cinema_booking';
    pool = new Pool({ connectionString:dbUrl.toString(), connectionTimeoutMillis:10000 });
    const email='entry-browser-'+crypto.randomUUID()+'@example.invalid';
    const password=crypto.randomBytes(24).toString('base64url');
    const response=await fetch(origin+'/api/auth/register', { method:'POST',
      headers:{'Content-Type':'application/json'}, signal:AbortSignal.timeout(30000),
      body:JSON.stringify({fullName:'Entry verification',email,password}) });
    assert.ok(response.ok,'Fixture registration'); fixtureId=(await response.json()).user.id;
    report.fixtureUserId=fixtureId;
    browser=await chromium.launch({headless:true});
    const page=await browser.newPage({viewport:{width:1440,height:1000}});
    const sockets=[];
    page.on('websocket',ws=>{
      const row={url:ws.url(),frames:0};sockets.push(row);
      ws.on('framereceived',()=>{row.frames++;});
    });
    await page.goto(origin,{waitUntil:'domcontentloaded',timeout:30000});
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.locator('input[name=email]').fill(email);
    await page.locator('input[name=password]').fill(password);
    await page.locator('.auth-submit').click();
    await page.getByRole('button',{name:'Sign out',exact:true}).waitFor({timeout:30000});
    report.browserLogin=true;
    const initialToken=await page.evaluate(()=>localStorage.getItem('cinema_access_token'));
    assert.ok(initialToken);
    async function check(label,expectedGateway) {
      const started=Date.now(),failures=[];let proof;
      while(Date.now()-started<120000) {
        try {
          const firstSocket=sockets.length;
          const response=await page.goto(origin,{waitUntil:'domcontentloaded',timeout:12000});
          assert.ok(response.ok());assert.equal(new URL(page.url()).origin,origin);
          await page.getByRole('button',{name:'Sign out',exact:true}).waitFor({timeout:8000});
          const state=await page.evaluate(async()=>{
            const token=localStorage.getItem('cinema_access_token');
            // index.html may legitimately be served from the browser cache;
            // measure current routing using a fresh read, not cached headers.
            const health=await fetch('/health',{cache:'no-store',signal:AbortSignal.timeout(8000)});
            const me=await fetch('/api/auth/me',{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(8000)});
            const profile=await me.json();
            const catalog=await fetch('/api/catalog/movies',{signal:AbortSignal.timeout(8000)});
            const movies=await catalog.json();
            return {userId:profile.user?.id,authHTTP:me.status,catalogHTTP:catalog.status,
              movieCount:movies.items?.length,token,gateway:health.headers.get('x-gateway'),healthHTTP:health.status};
          });
          const gateway=state.gateway;
          assert.equal(state.healthHTTP,200);
          if(expectedGateway) assert.equal(gateway,expectedGateway);
          assert.equal(state.userId,fixtureId);assert.equal(state.authHTTP,200);
          assert.equal(state.catalogHTTP,200);assert.ok(state.movieCount>=20);
          assert.equal(state.token,initialToken,'Session changed across entry failover');
          const socketDeadline=Date.now()+5000;
          while(Date.now()<socketDeadline&&!sockets.slice(firstSocket).some(s=>s.frames>0))
            await new Promise(r=>setTimeout(r,100));
          const socket=sockets.slice(firstSocket).find(s=>s.frames>0);
          assert.ok(socket,'New WebSocket receives frames');
          assert.equal(new URL(socket.url).origin,'wss://cinemax.tail411db8.ts.net');
          proof={label,gateway,seconds:Math.round((Date.now()-started))/1000,
            sameOrigin:true,sameToken:true,authHTTP:state.authHTTP,catalogHTTP:state.catalogHTTP,
            movieCount:state.movieCount,websocketReceivedFrames:true,readFailures:failures,passed:true};
          await page.screenshot({path:path.join(directory,'entry-browser-'+label+'.png'),fullPage:true});
          report.phases.push(proof);emit({ok:true,...proof});return;
        } catch(error) {
          failures.push({type:error.name,message:error.message.split('\n')[0].slice(0,140)});
          report.lastReadRetry={label,readFailures:failures};
          fs.writeFileSync(path.join(directory,'entry-browser.json'),JSON.stringify(report,null,2)+'\n');
          await new Promise(r=>setTimeout(r,1000));
        }
      }
      report.phases.push({label,passed:false,readFailures:failures});
      throw new Error('Browser phase did not recover: '+label);
    }
    await check('initial');
    emit({ready:true});
    const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
    for await(const line of input) {
      const command=JSON.parse(line);
      if(command.action==='finish'){report.passed=true;break;}
      await check(command.label,command.expectedGateway);
    }
  } finally {
    if(browser)await browser.close();
    if(fixtureId&&pool) {
      await pool.query('UPDATE booking.users SET active=false,token_version=token_version+1 WHERE id::text=$1',[String(fixtureId)]);
      await pool.query('UPDATE booking.refresh_tokens SET revoked=true WHERE user_id=$1',[String(fixtureId)]);
      report.fixtureDisabled=true;
    }
    if(pool)await pool.end();
    if(context){context.db.release();await context.pool.end();}
    report.completedAt=new Date().toISOString();
    fs.writeFileSync(path.join(directory,'entry-browser.json'),JSON.stringify(report,null,2)+'\n');
  }
  emit({completed:true,passed:report.passed});
}
run().then(()=>process.stdin.destroy()).catch(error=>{
  emit({error:error.name,message:error.message.split('\n')[0].slice(0,180)});
  process.stdin.destroy();process.exitCode=1;
});
