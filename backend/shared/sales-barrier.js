const { randomUUID } = require("node:crypto");
const { transaction } = require("./transaction");
const domains = () => require("./domains");
const independent = () => process.env.INDEPENDENT_DATABASES === "true";
const conflict = () => Object.assign(new Error("SALES_CHANGE_IN_PROGRESS"), { statusCode: 409 });

// PENDING can be aborted only while holding its journal row lock. The actual
// Catalog mutation holds that same lock until its outcome is durable.
async function abortPending(pool, operationId) {
  return transaction(pool, async (db) => {
    await db.query("SET LOCAL lock_timeout='1s'");
    await db.query("SELECT operation_id FROM sales_operations WHERE operation_id=$1 FOR UPDATE", [operationId]);
    await db.query("UPDATE sales_operations SET status='ABORTED',finished_at=NOW() WHERE operation_id=$1 AND status='PENDING'", [operationId]);
  });
}

async function catalogTransaction(pool, work) {
  const operationId = randomUUID();
  await pool.query("INSERT INTO sales_operations(operation_id,status) VALUES($1,'PENDING')", [operationId]);
  try {
    await domains().call("seat", "sales-freeze", { operationId });
    return await transaction(pool, async (db) => {
      const { rows } = await db.query("SELECT status FROM sales_operations WHERE operation_id=$1 FOR UPDATE", [operationId]);
      if (rows[0]?.status !== "PENDING") throw conflict();
      const result = await work(db);
      await db.query("UPDATE sales_operations SET status='COMMITTED',finished_at=NOW() WHERE operation_id=$1", [operationId]);
      return result;
    });
  } catch (error) {
    await abortPending(pool, operationId).catch(() => {});
    throw error;
  } finally {
    // A timeout is ambiguous. Seat checks the durable journal before unfreezing.
    // Failure leaves a durable barrier, which the recovery worker reconciles.
    await domains().call("seat", "sales-thaw", { operationId }).catch(() => {});
  }
}

async function freeze(pool, operationId) {
  if (typeof operationId !== "string" || !/^[a-f0-9-]{36}$/.test(operationId)) throw conflict();
  return transaction(pool, async (db) => {
    await db.query("SET LOCAL lock_timeout='5s'");
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('catalog:sales',0))");
    const { rows } = await db.query("SELECT operation_id FROM sales_barrier WHERE id=1 FOR UPDATE");
    if (rows[0]?.operation_id && rows[0].operation_id !== operationId) throw conflict();
    await db.query("UPDATE sales_barrier SET operation_id=$1,updated_at=NOW() WHERE id=1", [operationId]);
    return { operationId, frozen: true };
  });
}

async function assertOpen(db) {
  const { rows } = await db.query("SELECT operation_id FROM sales_barrier WHERE id=1");
  if (rows.length !== 1 || rows[0].operation_id) throw conflict();
}

async function thaw(pool, operationId) {
  const state = await domains().call("catalog", "sales-operation", { operationId });
  if (!["COMMITTED", "ABORTED"].includes(state.status)) throw conflict();
  await pool.query("UPDATE sales_barrier SET operation_id=NULL,updated_at=NOW() WHERE id=1 AND operation_id=$1", [operationId]);
  return { operationId, frozen: false };
}

async function recoverCatalog(pool) {
  // Row locks skip any Catalog mutation still in flight. No TTL can reopen sales
  // while a paused mutation may still commit.
  await pool.query(`WITH abandoned AS (
    SELECT operation_id FROM sales_operations WHERE status='PENDING'
    AND created_at<NOW()-INTERVAL '60 seconds' FOR UPDATE SKIP LOCKED LIMIT 20
  ) UPDATE sales_operations SET status='ABORTED',finished_at=NOW()
    WHERE operation_id IN (SELECT operation_id FROM abandoned)`);
}

async function recoverSeat(pool) {
  const { rows } = await pool.query("SELECT operation_id FROM sales_barrier WHERE id=1 AND operation_id IS NOT NULL");
  if (rows[0]) await thaw(pool, rows[0].operation_id);
}

module.exports = { independent, catalogTransaction, freeze, thaw, assertOpen, recoverCatalog, recoverSeat };
