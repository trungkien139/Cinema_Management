const { query } = require("../config/db");

function mapRefreshRow(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    tokenHash: row.token_hash,
    userId: row.user_id,
    expiresAt: new Date(row.expires_at),
    revoked: Boolean(row.revoked),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const RefreshToken = {
  async create({ tokenHash, userId, expiresAt, revoked = false }) {
    const res = await query(
      `INSERT INTO refresh_tokens (token_hash, user_id, expires_at, revoked)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [tokenHash, String(userId), expiresAt, Boolean(revoked)]
    );
    return mapRefreshRow(res.rows[0]);
  },

  async findOne({ tokenHash }) {
    const res = await query(
      "SELECT * FROM refresh_tokens WHERE token_hash = $1 LIMIT 1",
      [tokenHash]
    );
    return mapRefreshRow(res.rows[0]);
  },

  async findOneAndUpdate({ tokenHash }, { revoked }) {
    const res = await query(
      `UPDATE refresh_tokens
       SET revoked = $2, updated_at = NOW()
       WHERE token_hash = $1
       RETURNING *`,
      [tokenHash, Boolean(revoked)]
    );
    return mapRefreshRow(res.rows[0]);
  },

  async findByIdAndUpdate(id, { revoked }) {
    const res = await query(
      `UPDATE refresh_tokens
       SET revoked = $2, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, Boolean(revoked)]
    );
    return mapRefreshRow(res.rows[0]);
  },
};

module.exports = RefreshToken;
