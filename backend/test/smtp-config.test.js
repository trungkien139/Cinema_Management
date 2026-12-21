const test=require('node:test');
const assert=require('node:assert/strict');
const {smtpEnvironment,transportOptions}=require('../shared/smtp');
test('SMTP supports provider-independent STARTTLS and implicit TLS without disabling certificate verification',()=>{
 const a=transportOptions(smtpEnvironment({SMTP_HOST:'smtp.provider.test',SMTP_PORT:'587',SMTP_USER:'user',SMTP_PASS:'fixture',SMTP_FROM:'test@example.invalid'}));
 assert.equal(a.secure,false);assert.equal(a.requireTLS,true);assert.equal(a.tls.rejectUnauthorized,true);
 const b=transportOptions(smtpEnvironment({SMTP_HOST:'smtp.provider.test',SMTP_PORT:'465',SMTP_FROM:'test@example.invalid'}));
 assert.equal(b.secure,true);assert.equal(b.tls.minVersion,'TLSv1.2');
});
test('SMTP validates credentials/ports and preserves old Gmail-only settings',()=>{
 assert.equal(transportOptions(smtpEnvironment({})),null);
 assert.equal(smtpEnvironment({SMTP_USER:'fixture',SMTP_PASS:'fixture'}).smtpHost,'smtp.gmail.com');
 assert.throws(()=>transportOptions({smtpHost:'test',smtpFrom:'test',smtpPort:70000}),/SMTP_PORT_INVALID/);
 assert.throws(()=>transportOptions({smtpHost:'test',smtpFrom:'test',smtpPort:587,smtpUser:'user'}),/SMTP_AUTH_INCOMPLETE/);
});
