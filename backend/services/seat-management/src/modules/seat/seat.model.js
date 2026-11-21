const { query, mapSeatRow } = require("../../config/db");

const Seat = {
  async findByShowtime(showtimeId) {
    const res = await query(
      "SELECT * FROM seats WHERE showtime_id = $1 ORDER BY seat_id ASC",
      [showtimeId]
    );
    return res.rows.map(mapSeatRow);
  },

  async findExpiredHeld(limit = 100) {
    const res = await query(
      "SELECT * FROM seats WHERE status = 'HELD' AND hold_expires_at IS NOT NULL AND hold_expires_at <= NOW() LIMIT $1",
      [limit]
    );
    return res.rows.map(mapSeatRow);
  },
};

module.exports = Seat;
