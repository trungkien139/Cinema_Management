const { createPool } = require("../../../../shared/database");
const env = require("./env");

const pool = createPool(env.databaseUrl);

module.exports = { pool, query: (text, params) => pool.query(text, params) };
