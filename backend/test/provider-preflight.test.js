const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const {spawnSync}=require('node:child_process');
test('SMTP preflight allows configured SMTP with mock payments and still blocks missing merchant when VNPay is selected',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cinema-provider-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const file=path.join(directory,'smtp.env');fs.writeFileSync(file,'SMTP_HOST=smtp.example.test\nSMTP_FROM=fixture@example.test\n',{mode:0o600});
 const check=provider=>spawnSync(process.execPath,[path.resolve(__dirname,'../scripts/check-providers.js'),'--smtp-file',file,'--vnpay-file',path.join(directory,'absent.env'),'--provider',provider],{encoding:'utf8'});
 const mock=check('mock');assert.equal(mock.status,0,mock.stderr);const report=JSON.parse(mock.stdout);
 assert.equal(report.smtp.configured,true);assert.equal(report.vnpay.required,false);assert.deepEqual(report.vnpay.configurationIssues,[]);assert.equal(report.emailSent,false);
 const vnpay=check('vnpay');assert.equal(vnpay.status,2);assert.ok(JSON.parse(vnpay.stdout).vnpay.configurationIssues.includes('VNPAY_MERCHANT_NOT_CONFIGURED'));
});
