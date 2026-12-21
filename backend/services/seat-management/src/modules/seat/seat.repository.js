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
    [showtimeId, seatId],
  );
  return mapSeat(rows[0]);
}

async function findOrCreateSeat(showtimeId, seatId, client = pool) {
  await client.query(
    `INSERT INTO seats (showtime_id, seat_id) VALUES ($1, $2)
     ON CONFLICT (showtime_id, seat_id) DO NOTHING`,
    [showtimeId, seatId],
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
    ],
  );
  return mapSeat(rows[0]);
}

// The room layout of a showtime (seat ids/types) almost never changes, but fetching
// it costs an internal HTTP call to Catalog on every seat-map read. Cache it briefly
// in-process. Seat status is never cached: it is always read fresh below, and every
// hold/confirm path validates against Catalog itself rather than this cache.
const LAYOUT_TTL_MS = Number(process.env.SEAT_LAYOUT_TTL_MS ?? 15000);
const LAYOUT_MAX = 500;
const layouts = new Map(); // showtimeId -> { expiresAt, seats }
const layoutLoads = new Map(); // showtimeId -> Promise

async function showtimeLayout(showtimeId) {
  if (LAYOUT_TTL_MS <= 0) {
    return (await require("../../../../../shared/inventory").getShowtime(pool, showtimeId)).seats;
  }
  const hit = layouts.get(showtimeId);
  if (hit && hit.expiresAt > Date.now()) return hit.seats;
  if (!layoutLoads.has(showtimeId)) {
    layoutLoads.set(
      showtimeId,
      require("../../../../../shared/inventory")
        .getShowtime(pool, showtimeId)
        .then((session) => {
          if (layouts.size >= LAYOUT_MAX) layouts.delete(layouts.keys().next().value);
          layouts.set(showtimeId, { expiresAt: Date.now() + LAYOUT_TTL_MS, seats: session.seats });
          return session.seats;
        })
        .finally(() => layoutLoads.delete(showtimeId)),
    );
  }
  return layoutLoads.get(showtimeId);
}

async function listSeats(showtimeId) {
  if (require("../../../../../shared/domains").enabled()) {
    const layoutSeats = await showtimeLayout(showtimeId);
    const current = (
      await pool.query("SELECT * FROM seats WHERE showtime_id=$1", [showtimeId])
    ).rows;
    return layoutSeats.map((seat) =>
      mapSeat(
        current.find((s) => s.seat_id === seat.seat_id) || {
          showtime_id: showtimeId,
          seat_id: seat.seat_id,
          status: "AVAILABLE",
          version: 0,
        },
      ),
    );
  }
  const { rows } = await pool.query(
    `SELECT $1::text AS showtime_id, rs.seat_id, COALESCE(s.status, 'AVAILABLE') AS status,
      s.hold_id, s.held_by, s.hold_expires_at, COALESCE(s.version, 0) AS version
      FROM showtimes st JOIN room_seats rs ON rs.room_id = st.room_id
      LEFT JOIN seats s ON s.showtime_id = st.showtime_id AND s.seat_id = rs.seat_id
      WHERE st.showtime_id = $1 ORDER BY rs.seat_id`,
    [showtimeId],
  );
  return rows.map(mapSeat);
}

module.exports = {
  findSeat,
  findOrCreateSeat,
  updateSeatWithVersion,
  listSeats,
};
