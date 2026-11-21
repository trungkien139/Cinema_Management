async function transaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
// Locks have a separate bounded pool: requests must never reserve all business-query connections while awaiting work.
const lockPools = new WeakMap();
async function withLock(pool, key, work) {
  let locks = lockPools.get(pool);
  if (!locks) {
    locks = new (require("pg").Pool)({
      ...pool.options,
      max: 5,
      allowExitOnIdle: true,
    });
    lockPools.set(pool, locks);
  }
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const client = await locks.connect();
    let locked = false;
    try {
      locked = (
        await client.query(
          "SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked",
          [key],
        )
      ).rows[0].locked;
      if (locked) return await work();
    } finally {
      try {
        if (locked)
          await client.query(
            "SELECT pg_advisory_unlock(hashtextextended($1,0))",
            [key],
          );
      } finally {
        client.release();
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw Object.assign(new Error("OPERATION_IN_PROGRESS"), { statusCode: 409 });
}
async function closeLocks(pool) {
  const locks = lockPools.get(pool);
  if (locks) {
    lockPools.delete(pool);
    await locks.end();
  }
}
module.exports = { transaction, withLock, closeLocks };
