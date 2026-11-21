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
  if (!secret || typeof params.vnp_SecureHash !== "string") return false;
  const expected = Buffer.from(signParams(params, secret), "hex");
  const actual = Buffer.from(params.vnp_SecureHash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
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
};
