const { requireUser, requireRole } = require("../../../../shared/auth");
const { pool } = require("../config/db");
module.exports = { requireAuth: env => requireUser(env, pool), requireAdmin: () => requireRole('ADMIN') };
