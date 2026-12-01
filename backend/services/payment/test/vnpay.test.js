const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildPaymentUrl,
  canonicalize,
  formatVnPayDate,
  hasValidSignature,
  signParams,
  signRefundRequest,
  hasValidRefundResponse,
} = require("../src/modules/payment/vnpay");

const secret = "sandbox-test-secret";
const params = {
  vnp_Amount: "12000000",
  vnp_Command: "pay",
  vnp_OrderInfo: "Cinema ticket booking",
  vnp_TxnRef: "payment-reference",
};

test("VNPay signatures verify the complete sorted request and reject tampering", () => {
  const signedParams = {
    ...params,
    vnp_SecureHash: signParams(params, secret),
  };

  assert.equal(hasValidSignature(signedParams, secret), true);
  assert.equal(
    hasValidSignature({ ...signedParams, vnp_Amount: "1" }, secret),
    false
  );
});

test('refund request signs the VNPay pipe-delimited API fields, including optional empty values',()=>{
 const request={vnp_OrderInfo:'Refund booking',vnp_RequestId:'req-1',vnp_Version:'2.1.0',vnp_Command:'refund',
  vnp_TmnCode:'MERCHANT',vnp_TransactionType:'02',vnp_TxnRef:'txn-1',vnp_Amount:'12000000',vnp_TransactionNo:'12345',
  vnp_TransactionDate:'20261130010000',vnp_CreateBy:'cinema',vnp_CreateDate:'20261130020000',vnp_IpAddr:'127.0.0.1'};
 // Independently computed with Python hmac over the literal vendor field order.
 assert.equal(signRefundRequest(request,'fixture-merchant-secret'),'8340367307db993de16bca2b2481ddc4ce68a5e7babe70d15849ffdc06a77ca02d39a74d298ddc3b9adb93e0a2efc72e8ab5a86f25d369770ef9f1abebdf1262');
 assert.notEqual(signRefundRequest(request,'fixture-merchant-secret'),signParams(request,'fixture-merchant-secret'));
});
test('refund response verifies its own signed field order and rejects changed amount or malformed hashes',()=>{
 const response={vnp_ResponseId:'res-1',vnp_Command:'refund',vnp_ResponseCode:'00',vnp_Message:'Success',
  vnp_TmnCode:'MERCHANT',vnp_TxnRef:'txn-1',vnp_Amount:'12000000',vnp_BankCode:'NCB',vnp_PayDate:'20261130020000',
  vnp_TransactionNo:'9988',vnp_TransactionType:'02',vnp_TransactionStatus:'00',vnp_OrderInfo:'Refund booking',
  vnp_SecureHash:'be7df0fd307f069617ac3a4fa63fba4861f698d82be213f759b49e6af3098dd2aa895cd1096d93afa03635511c8a6a1c900eb93d2251fac00e9363099893b8b0'};
 assert.equal(hasValidRefundResponse(response,'fixture-merchant-secret'),true);
 assert.equal(hasValidRefundResponse({...response,vnp_Amount:'1'},'fixture-merchant-secret'),false);
 assert.equal(hasValidRefundResponse({...response,vnp_SecureHash:response.vnp_SecureHash+'zz'},'fixture-merchant-secret'),false);
 const signed={...params,vnp_SecureHash:signParams(params,secret)+'zz'};
 assert.equal(hasValidSignature(signed,secret),false);
});

test("canonical signature data excludes the provider signature fields", () => {
  assert.equal(
    canonicalize({
      ...params,
      vnp_SecureHash: "signature",
      vnp_SecureHashType: "HMACSHA512",
    }),
    canonicalize(params)
  );
});

test("VNPay URL uses its signed, sorted parameters and Ho Chi Minh time", () => {
  const url = new URL(
    buildPaymentUrl(params, "https://sandbox.example/pay", secret)
  );

  assert.equal(url.searchParams.get("vnp_TxnRef"), params.vnp_TxnRef);
  assert.equal(
    url.searchParams.get("vnp_SecureHash"),
    signParams(params, secret)
  );
  assert.equal(
    formatVnPayDate(new Date("2024-01-01T00:00:00.000Z")),
    "20240101070000"
  );
});
