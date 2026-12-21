// Configuration/authentication preflight only: never sends mail or moves money.
const fs=require('node:fs');
const path=require('node:path');
const dotenv=require('dotenv');
const {smtpEnvironment,transportOptions,createSmtpTransport}=require('../shared/smtp');
const {vnpayConfigurationIssues}=require('../shared/payment-provider-config');
const root=path.resolve(__dirname,'../..');
const args=process.argv.slice(2);
const option=(key,fallback)=>{const i=args.indexOf(key);return i<0?fallback:args[i+1];};
function config(file){
 if(!fs.existsSync(file))return{};
 if(process.platform!=='win32'&&(fs.statSync(file).mode&0o077))throw new Error('PROVIDER_SECRET_FILE_MUST_BE_PRIVATE');
 return dotenv.parse(fs.readFileSync(file));
}
async function run(){
 const deploymentFile=path.join(root,'infra/multihost/.env');
 const deployment=fs.existsSync(deploymentFile)?dotenv.parse(fs.readFileSync(deploymentFile)):{};
 const provider=option('--provider',deployment.PAYMENT_PROVIDER||'mock');
 if(!['mock','vnpay'].includes(provider))throw new Error('PAYMENT_PROVIDER_INVALID');
 const smtp=smtpEnvironment(config(path.resolve(root,option('--smtp-file','infra/multihost/secrets/smtp.env'))));
 const data=config(path.resolve(root,option('--vnpay-file','infra/multihost/secrets/vnpay.env')));
 const payment={vnPayTmnCode:data.VNPAY_TMN_CODE,vnPayHashSecret:data.VNPAY_HASH_SECRET,
  vnPayEnvironment:data.VNPAY_ENVIRONMENT||'production',vnPayPublicCallbacksVerified:data.VNPAY_PUBLIC_CALLBACKS_VERIFIED==='true',
  vnPayPaymentUrl:data.VNPAY_PAYMENT_URL,vnPayRefundUrl:data.VNPAY_REFUND_URL,
  vnPayReturnUrl:data.VNPAY_RETURN_URL,vnPayIpnUrl:data.VNPAY_IPN_URL,allowMockPayments:false};
 const report={checkedAt:new Date().toISOString(),paymentProvider:provider,smtp:{configured:false,authenticationVerified:false},
  vnpay:{required:provider==='vnpay',configurationIssues:provider==='vnpay'?vnpayConfigurationIssues(payment):[],merchantVerified:false,realTransactionTested:false},
  emailSent:false,paymentCreated:false};
 try{report.smtp.configured=Boolean(transportOptions(smtp));}
 catch(e){report.smtp.configurationError=e.message;}
 if(args.includes('--verify-smtp')&&report.smtp.configured){
  const transport=createSmtpTransport(smtp);
  try{await transport.verify();report.smtp.authenticationVerified=true;}
  catch(e){report.smtp.verifyErrorCode=e.code||e.name;}
  finally{transport.close();}
 }
 console.log(JSON.stringify(report,null,2));
 if(!report.smtp.configured||report.vnpay.configurationIssues.length||(args.includes('--verify-smtp')&&!report.smtp.authenticationVerified))process.exitCode=2;
}
run().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
