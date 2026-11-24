const { postInternal } = require("./http-client");
const enabled = () => process.env.DATA_OWNERSHIP === "true";
const defaults = {
  catalog: "http://catalog:4006",
  seat: "http://seat-management:4001",
  booking: "http://booking-order:4003",
  payment: "http://payment:4004",
  notification: "http://notification:4005",
};
const prefixes = {
  catalog: "/api/catalog",
  seat: "/api/seats",
  booking: "/api/bookings",
  payment: "/api/payments",
  notification: "/api/notifications",
};
async function call(owner, action, body = {}, env = {}) {
  const url =
    process.env[`${owner.toUpperCase()}_SERVICE_BASE_URL`] ||
    env[`${owner}ServiceBaseUrl`] ||
    defaults[owner];
  const config = {
    ...env,
    internalServiceSecret:
      env.internalServiceSecret || process.env.INTERNAL_SERVICE_SECRET,
  };
  const { data } = await postInternal(
    config,
    `${url}${prefixes[owner]}/internal/domain/${action}`,
    body,
    { service: owner.toUpperCase(), timeoutMs: 8000 },
  );
  return data;
}
function router(env, actions) {
  const r = require("express").Router();
  r.use(
    require("./security").requireInternal({
      ...env,
      internalServiceSecret:
        env.internalServiceSecret || process.env.INTERNAL_SERVICE_SECRET,
    }),
  );
  for (const [name, work] of Object.entries(actions))
    r.post(`/${name}`, async (req, res) => {
      try {
        res.json(await work(req.body || {}, req));
      } catch (e) {
        res
          .status(e.statusCode || e.response?.status || 503)
          .json({ error: e.response?.data?.error || e.message });
      }
    });
  return r;
}
async function salesTransaction(pool, work) {
  if (require("./sales-barrier").independent())
    return require("./sales-barrier").catalogTransaction(pool, work);
  return require("./transaction").transaction(pool, async (db) => {
    if (enabled()) {
      await db.query("SET LOCAL lock_timeout='5s'");
      await db.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('catalog:sales',0))",
      );
    }
    return work(db);
  });
}
module.exports = { enabled, call, router, salesTransaction };
