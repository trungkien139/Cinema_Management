const crypto = require("crypto");

function encodeValue(value) {
  return encodeURIComponent(String(value)).replace(/%20/g, "+");
}

function canonicalize(params) {
  return Object.keys(params)
    .filter(
      (key) =>
        params[key] !== undefined &&
        params[key] !== null &&
        key !== "vnp_SecureHash" &&
        key !== "vnp_SecureHashType"
    )
    .sort()
    .map((key) => `${encodeValue(key)}=${encodeValue(params[key])}`)
    .join("&");
}

function signParams(params, secret) {
  return crypto
    .createHmac("sha512", secret)
    .update(canonicalize(params), "utf8")
    .digest("hex");
}

function hasValidSignature(params, secret) {
  return Boolean(secret) && verifyHash(signParams(params, secret), params.vnp_SecureHash);
}

function verifyHash(expected, actual) {
  if(typeof actual!=='string'||!/^[a-fA-F0-9]{128}$/.test(actual))return false;
  return crypto.timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(actual,'hex'));
}

// VNPay API 2.1 refund uses ordered raw fields separated by '|', not the
// sorted/URL-encoded payment redirect/IPN format.
// https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr%26refund.html
const refundRequestFields=['vnp_RequestId','vnp_Version','vnp_Command','vnp_TmnCode',
  'vnp_TransactionType','vnp_TxnRef','vnp_Amount','vnp_TransactionNo',
  'vnp_TransactionDate','vnp_CreateBy','vnp_CreateDate','vnp_IpAddr','vnp_OrderInfo'];
const refundResponseFields=['vnp_ResponseId','vnp_Command','vnp_ResponseCode','vnp_Message',
  'vnp_TmnCode','vnp_TxnRef','vnp_Amount','vnp_BankCode','vnp_PayDate',
  'vnp_TransactionNo','vnp_TransactionType','vnp_TransactionStatus','vnp_OrderInfo'];
function signFields(params,fields,secret){
  return crypto.createHmac('sha512',secret).update(fields.map(k=>params[k]??'').join('|'),'utf8').digest('hex');
}
function signRefundRequest(params,secret){return signFields(params,refundRequestFields,secret);}
function hasValidRefundResponse(params,secret){
  return Boolean(secret)&&verifyHash(signFields(params,refundResponseFields,secret),params.vnp_SecureHash);
}

function formatVnPayDate(date) {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  );
  return `${values.year}${values.month}${values.day}${values.hour}${values.minute}${values.second}`;
}

function buildPaymentUrl(params, paymentUrl, secret) {
  const query = canonicalize(params);
  const signature = signParams(params, secret);
  return `${paymentUrl}?${query}&vnp_SecureHash=${signature}`;
}

module.exports = {
  buildPaymentUrl,
  canonicalize,
  formatVnPayDate,
  hasValidSignature,
  signParams,
  signRefundRequest,
  hasValidRefundResponse,
};
