const jwt = require("jsonwebtoken");
function requireUser(env, db) {
  return async (req, res, next) => {
    let payload;
    try {
      const header = req.get("Authorization") || "";
      payload = jwt.verify(
        header.startsWith("Bearer ") ? header.slice(7) : "",
        env.jwtSecret,
      );
    } catch {
      return res.status(401).json({ error: "INVALID_TOKEN" });
    }
    try {
      const { rows } =
        require("./domains").enabled() &&
        process.env.SERVICE_DOMAIN !== "booking"
          ? {
              rows: [
                (
                  await require("./domains").call(
                    "booking",
                    "introspect",
                    { sub: payload.sub || "" },
                    env,
                  )
                ).user,
              ],
            }
          : await db.query(
              "SELECT id, role, active, token_version FROM users WHERE id::text = $1",
              [payload.sub || ""],
            );
      const user = rows[0];
      if (
        !user ||
        !user.active ||
        Number(payload.ver || 0) !== user.token_version
      )
        return res.status(401).json({ error: "SESSION_REVOKED" });
      req.user = { ...payload, sub: user.id, role: user.role };
      next();
    } catch {
      res.status(503).json({ error: "AUTH_UNAVAILABLE" });
    }
  };
}
const requireRole =
  (...roles) =>
  (req, res, next) =>
    roles.includes(req.user?.role)
      ? next()
      : res.status(403).json({ error: "ROLE_REQUIRED" });
module.exports = { requireUser, requireRole };
