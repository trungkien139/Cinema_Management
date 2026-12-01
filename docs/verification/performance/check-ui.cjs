// Live read-only UI verification; no booking/payment mutations or fixture emails.
const {chromium}=require('../../../frontend/web/node_modules/@playwright/test');
const fs=require('node:fs'),{performance}=require('node:perf_hooks');
(async()=>{
 const origin='https://cinemax.tail411db8.ts.net';
 const login=await fetch(origin+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin',password:process.env.PERF_ADMIN_PASSWORD}),signal:AbortSignal.timeout(20000)});
 if(!login.ok)throw Error('ADMIN_LOGIN_REQUIRED');const session=await login.json();
 const browser=await chromium.launch({headless:true});
 const report={checkedAt:new Date().toISOString(),liveData:true,financialWrites:false,seatRequests:0,overviewRequests:0};
 try{
  const page=await browser.newPage({viewport:{width:1512,height:1050}});
  await page.addInitScript(s=>{localStorage.setItem('cinema_user',JSON.stringify(s.user));localStorage.setItem('cinema_access_token',s.accessToken);if(s.refreshToken)localStorage.setItem('cinema_refresh_token',s.refreshToken);},session);
  page.on('request',request=>{const path=new URL(request.url()).pathname;if(/^\/api\/seats\/[^/]+$/.test(path))report.seatRequests++;if(path==='/api/bookings/admin/seat-overview')report.overviewRequests++;});
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  const response=page.waitForResponse(r=>r.url().endsWith('/api/bookings/admin/seat-overview')&&r.status()===200,{timeout:30000});
  const started=performance.now();await page.getByRole('button',{name:'Admin',exact:true}).click();
  const data=await(await response).json();
  await page.getByText('Đang tải dữ liệu quản trị…',{exact:true}).waitFor({state:'hidden',timeout:15000});
  await page.locator('section.admin-panel').filter({has:page.getByRole('heading',{name:'Suất chiếu sắp tới',exact:true})}).locator('tbody tr').first().getByText(/đã đặt.*trống/).waitFor();
  report.adminDataReadyMs=Math.round(performance.now()-started);report.showtimesSummarized=data.items.length;
  if(report.seatRequests!==0||report.overviewRequests!==1||data.items.length<1)throw Error('ADMIN_N_PLUS_ONE_REGRESSION');
  await page.screenshot({path:'docs/verification/performance/admin-live.png',fullPage:true});report.passed=true;
 }finally{
  fs.writeFileSync('docs/verification/performance/browser.json',JSON.stringify(report,null,2)+'\n');await browser.close();
  if(session.refreshToken)await fetch(origin+'/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({refreshToken:session.refreshToken}),signal:AbortSignal.timeout(10000)});
 }
 console.log(JSON.stringify(report));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
