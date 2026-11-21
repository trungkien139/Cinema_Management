const { query, mapHoldRow } = require("../../config/db");

const Hold = {
  async create({ holdId, showtimeId, seatId, userId, status = "ACTIVE", expiresAt }) {
    const res = await query(
      `INSERT INTO holds (hold_id, showtime_id, seat_id, user_id, status, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [holdId, showtimeId, seatId, userId, status, expiresAt]
    );
    return mapHoldRow(res.rows[0]);
  },

  async findByHoldAndUser(holdId, userId, allowedStatuses) {
    const res = await query(
      `SELECT * FROM holds
       WHERE hold_id = $1 AND user_id = $2 AND status = ANY($3::text[])
       LIMIT 1`,
      [holdId, userId, allowedStatuses]
    );
    return mapHoldRow(res.rows[0]);
  },

  async updateStatus(holdId, status) {
    const res = await query(
      `UPDATE holds
       SET status = $2, updated_at = NOW()
       WHERE hold_id = $1
       RETURNING *`,
      [holdId, status]
    );
    return mapHoldRow(res.rows[0]);
  },

  async findExpiredActive(limit = 100) {
    const res = await query(
      `SELECT * FROM holds
       WHERE status = 'ACTIVE' AND expires_at <= NOW()
       ORDER BY expires_at ASC
       LIMIT $1`,
      [limit]
    );
    return res.rows.map(mapHoldRow);
  },
};

module.exports = Hold;
