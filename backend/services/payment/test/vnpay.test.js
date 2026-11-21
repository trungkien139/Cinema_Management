const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildPaymentUrl,
  canonicalize,
  formatVnPayDate,
  hasValidSignature,
  signParams,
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
