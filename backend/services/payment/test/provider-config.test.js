const test=require('node:test');const assert=require('node:assert/strict');
const {vnpayConfigurationIssues}=require('../../../shared/payment-provider-config');
const env={vnPayTmnCode:'MERCHANT',vnPayHashSecret:'fixture-secret',vnPayEnvironment:'production',
 vnPayPaymentUrl:'https://pay.vnpay.vn/vpcpay.html',vnPayRefundUrl:'https://pay.vnpay.vn/merchant_webapi/api/transaction',
 vnPayReturnUrl:'https://callbacks.merchant.test/api/payments/vnpay/return',vnPayIpnUrl:'https://callbacks.merchant.test/api/payments/vnpay/ipn',
 vnPayPublicCallbacksVerified:true,allowMockPayments:false};
test('production settings reject the private shared URL, unverified callbacks and mock payments',()=>{
 assert.deepEqual(vnpayConfigurationIssues(env),[]);
 assert.ok(vnpayConfigurationIssues({...env,vnPayIpnUrl:'https://cinemax.tail411db8.ts.net/api/payments/vnpay/ipn'}).includes('VNPAY_IPN_PRODUCTION_URL_INVALID'));
 assert.ok(vnpayConfigurationIssues({...env,vnPayPublicCallbacksVerified:false}).includes('VNPAY_PUBLIC_CALLBACKS_NOT_VERIFIED'));
 assert.ok(vnpayConfigurationIssues({...env,allowMockPayments:true}).includes('VNPAY_MOCK_MUST_BE_DISABLED'));
 assert.ok(vnpayConfigurationIssues({...env,vnPayPaymentUrl:'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'}).includes('VNPAY_PAYMENT_PRODUCTION_URL_INVALID'));
});
