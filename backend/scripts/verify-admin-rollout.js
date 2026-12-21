// Authorized operational fixtures: three retained mock tickets to the owned SMTP inbox.
// The temporary ADMIN used for verification is disabled afterward; secrets never printed.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {Pool}=require('pg');const {connection}=require('./split-multihost-databases');const dotenv=require('dotenv');
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED,'0');
const root=path.resolve(__dirname,'../..');const config=dotenv.parse(fs.readFileSync(path.join(root,'infra/multihost/.env')));
const smtp=dotenv.parse(fs.readFileSync(path.join(root,'infra/multihost/secrets/smtp.env')));
const origin='http://'+config.IP_A+':5174';const report={startedAt:new Date().toISOString(),mockPayment:true,samplesRetained:true,passed:false,steps:[]};
async function api(route,{method='GET',body,token,base=origin}={}){const r=await fetch(base+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(180000)});const data=await r.json();report.steps.push({route,status:r.status,...(data.error?{error:data.error}:{} )});console.log(JSON.stringify({route,status:r.status,...(data.error?{error:data.error}:{} )}));return{status:r.status,data};}
(async()=>{const ctx=await connection();const url=new URL(ctx.url);url.pathname='/cinema_booking';const db=new Pool({connectionString:url.toString(),connectionTimeoutMillis:10000});let fixtureId;
 try{
  assert.equal(config.PAYMENT_PROVIDER,'mock');assert.equal(config.ALLOW_MOCK_PAYMENTS,'true');
  const [local,domain]=smtp.SMTP_USER.toLowerCase().split('@');assert.ok(['gmail.com','googlemail.com'].includes(domain));
  const email=local.split('+')[0]+'+cinemax-admincheck-'+crypto.randomUUID().slice(0,8)+'@'+domain,password=crypto.randomBytes(24).toString('base64url');
  const registration=await api('/api/auth/register',{method:'POST',body:{fullName:'Kiểm thử quản trị CineMax',email,password,phone:'0900000000',adminSecret:config.ADMIN_REG_SECRET}});assert.equal(registration.status,201);fixtureId=registration.data.user.id;
  const session=await api('/api/auth/login',{method:'POST',body:{email,password}});assert.equal(session.status,200);assert.equal(session.data.user.role,'ADMIN');const token=session.data.accessToken;
  const before=await api('/api/bookings/admin/analytics',{token});assert.equal(before.status,200);report.analyticsBefore=before.data.totals;
  const source=await api('/api/bookings/admin/samples',{method:'POST',body:{},token});assert.equal(source.status,200,source.data.error);assert.equal(source.data.items.length,3);const ids=source.data.items.map(x=>x.bookingId);report.sampleBookings=ids;report.samplesExcludedFromRevenue=source.data.excludedFromRevenue;
  const replay=await api('/api/bookings/admin/samples',{method:'POST',body:{},token});assert.equal(replay.status,200);assert.deepEqual(replay.data.items.map(x=>x.bookingId),ids);report.sampleCreationIdempotent=true;
  const concurrent=await Promise.all([api('/api/bookings/admin/samples',{method:'POST',body:{},token,base:'http://'+config.IP_B+':5174'}),api('/api/bookings/admin/samples',{method:'POST',body:{},token,base:'http://'+config.IP_C+':5174'})]);
  for(const result of concurrent){assert.equal(result.status,200);assert.deepEqual(result.data.items.map(x=>x.bookingId),ids);}report.concurrentReplayAcrossHosts=true;
  const after=await api('/api/bookings/admin/analytics',{token});assert.equal(after.status,200);assert.deepEqual(after.data.totals,before.data.totals);report.revenueUnchangedBySamples=true;
  const included=await api('/api/bookings/admin/analytics?includeSamples=true',{token});assert.equal(included.status,200);assert.ok(included.data.totals.paidBookings>=after.data.totals.paidBookings+3);report.analyticsIncludingSamples=included.data.totals;
  const tickets=await api('/api/bookings/admin/check-in/tickets',{token});assert.equal(tickets.status,200);const rows=tickets.data.items.filter(t=>ids.includes(t.bookingId));assert.equal(rows.length,3);assert.ok(rows.every(t=>t.isSample));report.ticketsListed=3;
  const eligible=rows.find(t=>!t.checkedInAt&&Date.parse(t.startsAt)-3600000<=Date.now()&&Date.parse(t.startsAt)+10800000>=Date.now());
  if(eligible){const scan=await api('/api/bookings/admin/check-in',{method:'POST',body:{bookingId:eligible.bookingId},token});assert.equal(scan.status,200);const duplicate=await api('/api/bookings/admin/check-in',{method:'POST',body:{bookingId:eligible.bookingId},token});assert.equal(duplicate.status,409);assert.equal(duplicate.data.error,'TICKET_ALREADY_USED');report.checkIn={bookingId:eligible.bookingId,accepted:true,duplicateRejected:true};}
  else report.checkIn={accepted:false,reason:'No retained sample inside the existing check-in window; rule preserved'};
  const review=await api('/api/bookings/admin/review',{token});assert.equal(review.status,200);assert.equal(review.data.history.filter(p=>ids.includes(p.booking_id)).length,3);report.recentPaymentsListed=3;
  report.crossHost=[];
  for(const node of ['A','B','C']){const base='http://'+config['IP_'+node]+':5174';const [a,t,r]=await Promise.all([api('/api/bookings/admin/analytics',{token,base}),api('/api/bookings/admin/check-in/tickets',{token,base}),api('/api/bookings/admin/review',{token,base})]);assert.equal(a.status,200);assert.equal(t.status,200);assert.equal(r.status,200);assert.equal(t.data.items.filter(t=>ids.includes(t.bookingId)).length,3);assert.equal(r.data.history.filter(p=>ids.includes(p.booking_id)).length,3);report.crossHost.push({node,analyticsHTTP:a.status,ticketsHTTP:t.status,reviewHTTP:r.status,sampleTicketsVisible:3});}
  report.passed=true;
 }finally{
  if(fixtureId){await db.query('UPDATE booking.users SET active=false,token_version=token_version+1 WHERE id::text=$1',[String(fixtureId)]);await db.query('UPDATE booking.refresh_tokens SET revoked=true WHERE user_id=$1',[String(fixtureId)]);report.temporaryAdminDisabled=true;}
  report.completedAt=new Date().toISOString();fs.mkdirSync(path.join(root,'docs/verification/complete-rollout'),{recursive:true});fs.writeFileSync(path.join(root,'docs/verification/complete-rollout/admin-flow.json'),JSON.stringify(report,null,2)+'\n');await db.end();ctx.db.release();await ctx.pool.end();
 }
 console.log(JSON.stringify(report));
})().catch(e=>{console.error((e.code||e.name)+': '+e.message);process.exitCode=1;});
