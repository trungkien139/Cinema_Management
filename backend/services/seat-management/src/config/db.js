const { createPool } = require("../../../../shared/database");
const env = require("./env");

const pool = createPool(env.databaseUrl);

async function connectDb() {
  await require('../../../../shared/database').checkDatabase(pool);
}

module.exports = { pool, connectDb };
