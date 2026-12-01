// Explicit self-test only. Does not create bookings, notifications, or payments.
const fs=require('node:fs');
const path=require('node:path');
const dotenv=require('dotenv');
const {smtpEnvironment,createSmtpTransport}=require('../shared/smtp');
async function main(){
 if(process.argv.length!==3||process.argv[2]!=='--self')throw new Error('USAGE: node backend/scripts/test-smtp.js --self');
 const file=path.resolve(__dirname,'../../infra/multihost/secrets/smtp.env');
 if(process.platform!=='win32'&&(fs.statSync(file).mode&0o077))throw new Error('PROVIDER_SECRET_FILE_MUST_BE_PRIVATE');
 const env=smtpEnvironment(dotenv.parse(fs.readFileSync(file)));
 if(!env.smtpUser||!env.smtpUser.includes('@'))throw new Error('SMTP_USER_EMAIL_REQUIRED');
 const transport=createSmtpTransport(env);if(!transport)throw new Error('SMTP_NOT_CONFIGURED');
 try{
  await transport.verify();
  const result=await transport.sendMail({from:env.smtpFrom,to:env.smtpUser,
   subject:'CineMax — Kiểm tra gửi email SMTP',
   text:'CineMax đã kết nối SMTP và gửi email kiểm tra tới chính tài khoản gửi.\n\nEmail này dùng để kiểm tra kỹ thuật, không xác nhận đặt vé hay giao dịch thanh toán.'});
  const accepted=result.accepted?.some(v=>String(v).toLowerCase()===env.smtpUser.toLowerCase())===true;
  console.log(JSON.stringify({checkedAt:new Date().toISOString(),authenticationVerified:true,recipient:'SMTP_USER',serverAccepted:accepted,inboxDeliveryConfirmed:false,paymentProviderUnchanged:true}));
  if(!accepted)process.exitCode=1;
 }finally{transport.close();}
}
main().catch(error=>{console.error(error.code||'SMTP_SELF_TEST_FAILED');process.exitCode=1;});
