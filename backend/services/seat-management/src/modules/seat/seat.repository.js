const { pool } = require("../../config/db");

function mapSeat(row) {
  if (!row) return null;
  return {
    showtimeId: row.showtime_id,
    seatId: row.seat_id,
    status: row.status,
    holdId: row.hold_id,
    heldBy: row.held_by,
    holdExpiresAt: row.hold_expires_at,
    version: row.version,
  };
}

async function findSeat(showtimeId, seatId, client = pool) {
  const { rows } = await client.query(
    "SELECT * FROM seats WHERE showtime_id = $1 AND seat_id = $2",
    [showtimeId, seatId]
  );
  return mapSeat(rows[0]);
}

async function findOrCreateSeat(showtimeId, seatId, client = pool) {
  await client.query(
    `INSERT INTO seats (showtime_id, seat_id) VALUES ($1, $2)
     ON CONFLICT (showtime_id, seat_id) DO NOTHING`,
    [showtimeId, seatId]
  );
  return findSeat(showtimeId, seatId, client);
}

async function updateSeatWithVersion({
  showtimeId,
  seatId,
  expectedVersion,
  patch,
  client = pool,
}) {
  const { rows } = await client.query(
    `UPDATE seats
     SET status = $4, hold_id = $5, held_by = $6, hold_expires_at = $7,
         version = version + 1, updated_at = NOW()
     WHERE showtime_id = $1 AND seat_id = $2 AND version = $3
     RETURNING *`,
    [
      showtimeId,
      seatId,
      expectedVersion,
      patch.status,
      patch.holdId === undefined ? null : patch.holdId,
      patch.heldBy === undefined ? null : patch.heldBy,
      patch.holdExpiresAt === undefined ? null : patch.holdExpiresAt,
    ]
  );
  return mapSeat(rows[0]);
}

async function listSeats(showtimeId) {
  const { rows } = await pool.query(
    "SELECT * FROM seats WHERE showtime_id = $1 ORDER BY seat_id",
    [showtimeId]
  );
  return rows.map(mapSeat);
}

module.exports = { findSeat, findOrCreateSeat, updateSeatWithVersion, listSeats };
