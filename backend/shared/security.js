const crypto = require("node:crypto");
function safeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || !right)
    return false;
  const a = Buffer.from(left),
    b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function requireInternal(env) {
  return (req, res, next) =>
    safeEqual(req.get("X-Internal-Service-Secret"), env.internalServiceSecret)
      ? next()
      : res.status(401).json({ error: "INTERNAL_AUTH_REQUIRED" });
}
const { internalConfig } = require('./http-client');
module.exports = { safeEqual, requireInternal, internalConfig };
