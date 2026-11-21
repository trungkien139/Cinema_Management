const { requireUser, requireRole } = require("../../../../shared/auth");
const db = require("../config/db");
module.exports = { requireAdmin: env => [requireUser(env, db), requireRole('ADMIN')] };
