const { validateSelection } = require("../../../../../shared/inventory");
const crypto = require("crypto");
const { pool } = require("../../config/db");
const {
  findOrCreateSeat,
  updateSeatWithVersion,
} = require("../seat/seat.repository");

function lockKey(showtimeId, seatId) {
  return `seat:${showtimeId}:${seatId}`;
}

function idempotencyKey(showtimeId, seatId, requestKey) {
  return `idempotency:hold:${showtimeId}:${seatId}:${requestKey}`;
}

// Redis NX chỉ tạo khóa khi khóa chưa tồn tại, nếu không lấy được khóa --> báo lỗi "Seat busy"
async function acquireLock(redisClient, key, value, ttlMs) {
  return (await redisClient.set(key, value, "PX", ttlMs, "NX")) === "OK";
}

async function releaseLock(redisClient, key, value) {
  const script = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end`;
  await redisClient.eval(script, 1, key, value);
}

async function beginTransaction(sales = false) {
  const deadline = Date.now() + 5000;
  do {
    const client = await pool.connect();
    let connectionError;
    const onError = (error) => {
      connectionError = error;
    };
    client.on("error", onError);
    const release = client.release.bind(client);
    client.release = (error) => {
      client.removeListener("error", onError);
      release(error || connectionError);
    };
    try {
      await client.query("BEGIN");
      if (
        !sales ||
        (
          await client.query(
            "SELECT pg_try_advisory_xact_lock(hashtextextended('catalog:sales',0)) AS locked",
          )
        ).rows[0].locked
      ) {
        if (sales && require("../../../../../shared/sales-barrier").independent())
          await require("../../../../../shared/sales-barrier").assertOpen(client);
        return client;
      }
      await client.query("ROLLBACK");
      client.release();
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      client.release(error);
      throw error;
    }
    // Waiting for sale coordination must not occupy all query slots used by owner guard APIs.
    await new Promise((resolve) => setTimeout(resolve, 15));
  } while (Date.now() < deadline);
  throw Object.assign(new Error("SALES_CHANGE_IN_PROGRESS"), {
    statusCode: 409,
  });
}

async function broadcastSeatUpdate(realtimePublisher, payload) {
  try {
    await realtimePublisher.broadcast(payload);
  } catch (error) {
    console.error("seat realtime broadcast failed:", error.message);
  }
}

async function holdSeat({
  showtimeId,
  seatId,
  userId,
  requestKey,
  holdMinutes,
  priceVersion,
  quoteExpiresAt,
  lockTtlMs,
  redisClient,
  realtimePublisher,
}) {
  if (
    !showtimeId ||
    !seatId ||
    !userId ||
    !Number.isFinite(holdMinutes) ||
    holdMinutes <= 0
  ) {
    throw new Error("INVALID_HOLD_REQUEST");
  }
  let session = await validateSelection(pool, showtimeId, [seatId]);

  const idemKey = requestKey
    ? idempotencyKey(showtimeId, seatId, `${userId}:${requestKey}`)
    : null;
  if (idemKey) {
    const cached = await redisClient.get(idemKey);
    if (cached) {
      const response = JSON.parse(cached);
      const valid = await pool.query(
        "SELECT hold_id FROM seat_holds WHERE hold_id = $1 AND user_id = $2 AND status = 'ACTIVE' AND expires_at > NOW()",
        [response.holdId, userId],
      );
      if (valid.rowCount) return response;
      throw new Error("HOLD_NO_LONGER_ACTIVE");
    }
  }

  if (idemKey) {
    const existing = await pool.query(
      "SELECT * FROM seat_holds WHERE request_key = $1",
      [idemKey],
    );
    if (existing.rowCount) {
      const hold = existing.rows[0];
      if (hold.status !== "ACTIVE" || new Date(hold.expires_at) <= new Date())
        throw new Error("HOLD_NO_LONGER_ACTIVE");
      return {
        holdId: hold.hold_id,
        showtimeId,
        seatId,
        status: "HELD",
        expiresAt: hold.expires_at,
      };
    }
  }

  const key = lockKey(showtimeId, seatId);
  const value = crypto.randomUUID();
  if (!(await acquireLock(redisClient, key, value, lockTtlMs))) {
    throw new Error("SEAT_BUSY");
  }

  let response;
  let didExpire = false;
  try {
    const client = await beginTransaction(
      require("../../../../../shared/domains").enabled(),
    );
    try {
      if (require("../../../../../shared/domains").enabled()) {
        // The coordination lock belongs to this business transaction, not a separate session.
        session = await validateSelection(pool, showtimeId, [seatId]);
        if (!priceVersion || !quoteExpiresAt) throw new Error("QUOTE_REQUIRED");
        if (
          Date.parse(quoteExpiresAt) <= Date.now() ||
          !Number.isFinite(Date.parse(quoteExpiresAt))
        )
          throw new Error("QUOTE_EXPIRED");
        if (String(session.priceVersion) !== String(priceVersion))
          throw new Error("PRICE_VERSION_CHANGED");
      }
      await findOrCreateSeat(showtimeId, seatId, client);
      const expiredSeat = await client.query(
        `UPDATE seats
         SET status = 'AVAILABLE', hold_id = NULL, held_by = NULL,
             hold_expires_at = NULL, version = version + 1, updated_at = NOW()
         WHERE showtime_id = $1 AND seat_id = $2 AND status = 'HELD'
           AND hold_expires_at <= NOW()
         RETURNING hold_id`,
        [showtimeId, seatId],
      );
      if (expiredSeat.rowCount) {
        didExpire = true;
        await client.query(
          `UPDATE seat_holds SET status = 'EXPIRED', updated_at = NOW()
           WHERE showtime_id = $1 AND seat_id = $2 AND status = 'ACTIVE'
             AND expires_at <= NOW()`,
          [showtimeId, seatId],
        );
      }

      const seat = await findOrCreateSeat(showtimeId, seatId, client);
      if (seat.status !== "AVAILABLE") throw new Error("SEAT_UNAVAILABLE");

      const holdId = crypto.randomUUID();
      const expiresAt = new Date(
        Math.min(
          Date.now() + holdMinutes * 60 * 1000,
          new Date(session.starts_at).getTime(),
        ),
      );
      const updated = await updateSeatWithVersion({
        showtimeId,
        seatId,
        expectedVersion: seat.version,
        patch: {
          status: "HELD",
          holdId,
          heldBy: userId,
          holdExpiresAt: expiresAt,
        },
        client,
      });
      if (!updated) throw new Error("SEAT_RACE_CONDITION");

      await client.query(
        `INSERT INTO seat_holds (hold_id, showtime_id, seat_id, user_id, status, expires_at, request_key)
         VALUES ($1, $2, $3, $4, 'ACTIVE', $5, $6)`,
        [holdId, showtimeId, seatId, userId, expiresAt, idemKey],
      );
      response = { holdId, showtimeId, seatId, status: "HELD", expiresAt };
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    if (idemKey)
      await redisClient.set(idemKey, JSON.stringify(response), "EX", 600);
    if (didExpire) {
      await broadcastSeatUpdate(realtimePublisher, {
        action: "RELEASED",
        showtimeId,
        seatId,
        status: "AVAILABLE",
      });
    }
    await broadcastSeatUpdate(realtimePublisher, {
      action: "HELD",
      showtimeId,
      seatId,
      status: "HELD",
      holdId: response.holdId,
      expiresAt: response.expiresAt,
    });
    return response;
  } finally {
    await releaseLock(redisClient, key, value);
  }
}

async function confirmHeldSeats({
  holdIds,
  userId,
  lockTtlMs,
  redisClient,
  realtimePublisher,
}) {
  if (!Array.isArray(holdIds) || !holdIds.length || !userId) {
    throw new Error("INVALID_HOLD_REQUEST");
  }
  const uniqueHoldIds = [...new Set(holdIds)];
  if (uniqueHoldIds.length !== holdIds.length)
    throw new Error("INVALID_HOLD_REQUEST");

  const { rows: initialHolds } = await pool.query(
    `SELECT hold_id, showtime_id, seat_id, status FROM seat_holds
     WHERE hold_id = ANY($1::text[]) AND user_id = $2
       AND status IN ('ACTIVE', 'CONFIRMED')`,
    [uniqueHoldIds, userId],
  );
  if (initialHolds.length !== uniqueHoldIds.length)
    throw new Error("HOLD_NOT_FOUND");
  if (initialHolds.every((hold) => hold.status === "CONFIRMED")) {
    return { holdIds: uniqueHoldIds, status: "BOOKED" };
  }
  if (initialHolds.some((hold) => hold.status !== "ACTIVE")) {
    throw new Error("HOLD_STATE_INVALID");
  }

  const orderedHolds = initialHolds.sort((a, b) =>
    lockKey(a.showtime_id, a.seat_id).localeCompare(
      lockKey(b.showtime_id, b.seat_id),
    ),
  );
  const acquired = [];
  try {
    for (const hold of orderedHolds) {
      const key = lockKey(hold.showtime_id, hold.seat_id);
      const value = crypto.randomUUID();
      if (!(await acquireLock(redisClient, key, value, lockTtlMs))) {
        throw new Error("SEAT_BUSY");
      }
      acquired.push({ key, value });
    }

    const client = await beginTransaction();
    try {
      const { rows: holds } = await client.query(
        `SELECT hold_id, showtime_id, seat_id, expires_at FROM seat_holds
         WHERE hold_id = ANY($1::text[]) AND user_id = $2 AND status = 'ACTIVE'
         FOR UPDATE`,
        [uniqueHoldIds, userId],
      );
      if (holds.length !== uniqueHoldIds.length)
        throw new Error("HOLD_NOT_FOUND");
      if (holds.some((hold) => new Date(hold.expires_at) <= new Date())) {
        throw new Error("HOLD_EXPIRED");
      }

      for (const hold of holds) {
        const { rowCount } = await client.query(
          `UPDATE seats SET status = 'BOOKED', hold_id = NULL, held_by = NULL,
             hold_expires_at = NULL, version = version + 1, updated_at = NOW()
           WHERE showtime_id = $1 AND seat_id = $2 AND status = 'HELD'
             AND hold_id = $3 AND hold_expires_at > NOW()`,
          [hold.showtime_id, hold.seat_id, hold.hold_id],
        );
        if (!rowCount) throw new Error("SEAT_STATE_INVALID");
      }
      await client.query(
        `UPDATE seat_holds SET status = 'CONFIRMED', updated_at = NOW()
         WHERE hold_id = ANY($1::text[]) AND user_id = $2`,
        [uniqueHoldIds, userId],
      );
      await client.query("COMMIT");
      for (const hold of holds) {
        await broadcastSeatUpdate(realtimePublisher, {
          action: "BOOKED",
          showtimeId: hold.showtime_id,
          seatId: hold.seat_id,
          status: "BOOKED",
          holdId: hold.hold_id,
        });
      }
      return { holdIds: uniqueHoldIds, status: "BOOKED" };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    for (const lock of acquired.reverse()) {
      await releaseLock(redisClient, lock.key, lock.value);
    }
  }
}

async function releaseExpiredHolds({
  lockTtlMs,
  redisClient,
  realtimePublisher,
}) {
  const { rows: expiredHolds } = await pool.query(
    `SELECT hold_id, showtime_id, seat_id FROM seat_holds
     WHERE status = 'ACTIVE' AND expires_at <= NOW()
     ORDER BY expires_at LIMIT 100`,
  );
  let released = 0;
  for (const hold of expiredHolds) {
    const key = lockKey(hold.showtime_id, hold.seat_id);
    const value = crypto.randomUUID();
    if (!(await acquireLock(redisClient, key, value, lockTtlMs))) continue;
    let seatReleased = false;
    try {
      const client = await beginTransaction();
      try {
        const { rows } = await client.query(
          `SELECT hold_id FROM seat_holds
           WHERE hold_id = $1 AND status = 'ACTIVE' AND expires_at <= NOW()
           FOR UPDATE`,
          [hold.hold_id],
        );
        if (!rows.length) {
          await client.query("COMMIT");
          continue;
        }
        const result = await client.query(
          `UPDATE seats SET status = 'AVAILABLE', hold_id = NULL, held_by = NULL,
             hold_expires_at = NULL, version = version + 1, updated_at = NOW()
           WHERE showtime_id = $1 AND seat_id = $2 AND status = 'HELD'
             AND hold_id = $3 AND hold_expires_at <= NOW()`,
          [hold.showtime_id, hold.seat_id, hold.hold_id],
        );
        seatReleased = result.rowCount > 0;
        await client.query(
          `UPDATE seat_holds SET status = 'EXPIRED', updated_at = NOW()
           WHERE hold_id = $1 AND status = 'ACTIVE'`,
          [hold.hold_id],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      if (seatReleased) {
        released += 1;
        await broadcastSeatUpdate(realtimePublisher, {
          action: "RELEASED",
          showtimeId: hold.showtime_id,
          seatId: hold.seat_id,
          status: "AVAILABLE",
        });
      }
    } finally {
      await releaseLock(redisClient, key, value);
    }
  }
  return released;
}

// Use the original hold as the identity for every release, including retries.
async function releaseSeat(
  { holdId, userId, lockTtlMs, redisClient, realtimePublisher },
  booked,
) {
  const initial = await pool.query(
    "SELECT * FROM seat_holds WHERE hold_id = $1 AND user_id = $2",
    [holdId, userId],
  );
  if (!initial.rowCount) throw new Error("HOLD_NOT_FOUND");
  const hold = initial.rows[0];
  const key = lockKey(hold.showtime_id, hold.seat_id);
  const value = crypto.randomUUID();
  if (!(await acquireLock(redisClient, key, value, lockTtlMs)))
    throw new Error("SEAT_BUSY");
  try {
    const client = await beginTransaction();
    let released = false;
    try {
      const current = await client.query(
        "SELECT status FROM seat_holds WHERE hold_id = $1 AND user_id = $2 FOR UPDATE",
        [holdId, userId],
      );
      const status = current.rows[0].status;
      const isBooked = booked && status === "CONFIRMED";
      if (status === "ACTIVE" || isBooked) {
        const result = await client.query(
          `UPDATE seats SET status = 'AVAILABLE', hold_id = NULL, held_by = NULL,
             hold_expires_at = NULL, version = version + 1, updated_at = NOW()
           WHERE showtime_id = $1 AND seat_id = $2 AND status = $3
             AND ($4::boolean OR hold_id = $5)`,
          [
            hold.showtime_id,
            hold.seat_id,
            isBooked ? "BOOKED" : "HELD",
            isBooked,
            holdId,
          ],
        );
        if (isBooked && !result.rowCount) throw new Error("SEAT_STATE_INVALID");
        released = result.rowCount > 0;
        await client.query(
          "UPDATE seat_holds SET status = 'RELEASED', updated_at = NOW() WHERE hold_id = $1",
          [holdId],
        );
      } else if (!["RELEASED", "EXPIRED"].includes(status)) {
        throw new Error("SEAT_STATE_INVALID");
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    if (released)
      await broadcastSeatUpdate(realtimePublisher, {
        action: "RELEASED",
        showtimeId: hold.showtime_id,
        seatId: hold.seat_id,
        status: "AVAILABLE",
        holdId,
      });
    return { holdId, status: "AVAILABLE" };
  } finally {
    await releaseLock(redisClient, key, value);
  }
}

const releaseHeldSeat = (args) => releaseSeat(args, false);
const releaseBookedSeat = (args) => releaseSeat(args, true);

module.exports = {
  holdSeat,
  confirmHeldSeats,
  releaseHeldSeat,
  releaseBookedSeat,
  releaseExpiredHolds,
};
