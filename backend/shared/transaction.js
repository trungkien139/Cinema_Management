async function transaction(pool, work) {
  const client = await pool.connect();
  let connectionError;
  const onError=error=>{connectionError=error;};
  client.on("error",onError);
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(()=>{});
    throw error;
  } finally {
    client.removeListener("error",onError);
    client.release(connectionError);
  }
}
// Locks have a separate bounded pool: requests must never reserve all business-query connections while awaiting work.
const lockPools = new WeakMap();
async function withLock(pool, key, work) {
  let locks = lockPools.get(pool);
  if (!locks) {
    locks = require("./database").createPool(pool.options.connectionString,{
      ...pool.options,
      max: 5,
      allowExitOnIdle: true,
      connectionTimeoutMillis: 3000,
    });
    locks.on("error", error => require("./observability").log("database.lock_connection_lost", {outcome:error.code || "connection_error"}));
    lockPools.set(pool, locks);
  }
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const client = await locks.connect();
    let connectionError;
    const onError=error=>{connectionError=error;};
    client.on("error",onError);
    let locked = false;
    try {
      locked = (
        await client.query(
          "SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked",
          [key],
        )
      ).rows[0].locked;
      if (locked) {
        const result=await work();
        if(connectionError)throw Object.assign(new Error('LOCK_CONNECTION_LOST_RECONCILE_REQUIRED'),{statusCode:503});
        return result;
      }
    } finally {
      try {
        if (locked && !connectionError)
          await client.query(
            "SELECT pg_advisory_unlock(hashtextextended($1,0))",
            [key],
          );
      } finally {
        client.removeListener("error",onError);
        client.release(connectionError);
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
