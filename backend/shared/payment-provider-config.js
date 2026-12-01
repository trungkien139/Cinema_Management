const net=require('node:net');
function privateHost(host){
  if(['localhost','cinemax.tail411db8.ts.net'].includes(host)||/\.(localhost|local|invalid|example)$/.test(host))return true;
  if(net.isIP(host)===4){const [a,b]=host.split('.').map(Number);return a===127||a===10||a===0||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127;}
  return net.isIP(host)===6;
}
function vnpayConfigurationIssues(env){
  const issues=[];
  if(!env.vnPayTmnCode||!env.vnPayHashSecret)issues.push('VNPAY_MERCHANT_NOT_CONFIGURED');
  const production=env.vnPayEnvironment==='production';
  if(!['sandbox','production'].includes(env.vnPayEnvironment||'sandbox'))issues.push('VNPAY_ENVIRONMENT_INVALID');
  for(const [name,value] of Object.entries({PAYMENT:env.vnPayPaymentUrl,REFUND:env.vnPayRefundUrl,RETURN:env.vnPayReturnUrl,IPN:env.vnPayIpnUrl})){
    try{
      const u=new URL(value);
      if(u.username||u.password||!['http:','https:'].includes(u.protocol))throw new Error();
      if(production&&(u.protocol!=='https:'||privateHost(u.hostname)||u.hostname.includes('sandbox')))
        issues.push('VNPAY_'+name+'_PRODUCTION_URL_INVALID');
    }catch{issues.push('VNPAY_'+name+'_URL_REQUIRED');}
  }
  if(production&&!env.vnPayPublicCallbacksVerified)issues.push('VNPAY_PUBLIC_CALLBACKS_NOT_VERIFIED');
  if(production&&env.allowMockPayments)issues.push('VNPAY_MOCK_MUST_BE_DISABLED');
  return issues;
}
module.exports={vnpayConfigurationIssues};
