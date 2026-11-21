const { query, mapSeatRow } = require("../../config/db");

async function findSeat(showtimeId, seatId) {
  const res = await query(
    "SELECT * FROM seats WHERE showtime_id = $1 AND seat_id = $2",
    [showtimeId, seatId]
  );
  return mapSeatRow(res.rows[0]);
}

async function findOrCreateSeat(showtimeId, seatId) {
  const existing = await findSeat(showtimeId, seatId);
  if (existing) return existing;

  await query(
    `INSERT INTO seats (showtime_id, seat_id, status, version)
     VALUES ($1, $2, 'AVAILABLE', 0)
     ON CONFLICT (showtime_id, seat_id) DO NOTHING`,
    [showtimeId, seatId]
  );

  return findSeat(showtimeId, seatId);
}

async function updateSeatWithVersion({
  showtimeId,
  seatId,
  expectedVersion,
  patch,
}) {
  const columnMap = {
    status: "status",
    holdId: "hold_id",
    heldBy: "held_by",
    holdExpiresAt: "hold_expires_at",
  };

  const setClauses = ["version = version + 1", "updated_at = NOW()"];
  const values = [showtimeId, seatId, expectedVersion];
  let paramIndex = 4;

  for (const [key, col] of Object.entries(columnMap)) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) {
      setClauses.push(`${col} = $${paramIndex}`);
      values.push(patch[key]);
      paramIndex += 1;
    }
  }

  const sql = `
    UPDATE seats
    SET ${setClauses.join(", ")}
    WHERE showtime_id = $1 AND seat_id = $2 AND version = $3
    RETURNING *
  `;

  const res = await query(sql, values);
  return mapSeatRow(res.rows[0]);
}

module.exports = {
  findSeat,
  findOrCreateSeat,
  updateSeatWithVersion,
};
