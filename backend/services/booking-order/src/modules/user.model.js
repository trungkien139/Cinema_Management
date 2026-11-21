const crypto = require("crypto");
const { query } = require("../config/db");

function mapUserRow(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone || "",
    avatarUrl: row.avatar_url || "",
    active: row.active !== false,
    passwordResetTokenHash: row.password_reset_token_hash || "",
    passwordResetExpiresAt: row.password_reset_expires_at
      ? new Date(row.password_reset_expires_at)
      : null,
    passwordHash: row.password_hash,
    role: row.role,
    tokenVersion: row.token_version || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const User = {
  async findOne({ email, passwordResetTokenHash, validResetExpiry }) {
    if (email !== undefined) {
      const res = await query("SELECT * FROM users WHERE email = $1 LIMIT 1", [email]);
      return mapUserRow(res.rows[0]);
    }
    if (passwordResetTokenHash !== undefined && validResetExpiry) {
      const res = await query(
        "SELECT * FROM users WHERE password_reset_token_hash = $1 AND password_reset_expires_at > NOW() LIMIT 1",
        [passwordResetTokenHash]
      );
      return mapUserRow(res.rows[0]);
    }
    return null;
  },

  async findById(id) {
    const res = await query("SELECT * FROM users WHERE id::text = $1 LIMIT 1", [String(id)]);
    return mapUserRow(res.rows[0]);
  },

  async create({ fullName, email, phone = "", passwordHash, role = "CUSTOMER" }) {
    const id = crypto.randomUUID();
    const res = await query(
      `INSERT INTO users (id, full_name, email, phone, password_hash, role)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [id, fullName, email, phone, passwordHash, role]
    );
    return mapUserRow(res.rows[0]);
  },

  async findCustomers() {
    const res = await query(
      "SELECT * FROM users WHERE role = 'CUSTOMER' ORDER BY created_at DESC"
    );
    return res.rows.map(mapUserRow);
  },

  async setCustomerStatus(userId, active) {
    const res = await query(
      `UPDATE users
       SET active = $2, token_version = token_version + 1, updated_at = NOW()
       WHERE id::text = $1 AND role = 'CUSTOMER'
       RETURNING *`,
      [String(userId), Boolean(active)]
    );
    return mapUserRow(res.rows[0]);
  },

  async updatePassword(userId, passwordHash) {
    const res = await query(
      `UPDATE users
       SET password_hash = $2,
           token_version = token_version + 1,
           password_reset_token_hash = '',
           password_reset_expires_at = NULL,
           updated_at = NOW()
       WHERE id::text = $1
       RETURNING *`,
      [String(userId), passwordHash]
    );
    return mapUserRow(res.rows[0]);
  },

  async updateAvatar(userId, avatarUrl) {
    const res = await query(
      `UPDATE users
       SET avatar_url = $2, updated_at = NOW()
       WHERE id::text = $1
       RETURNING *`,
      [String(userId), avatarUrl]
    );
    return mapUserRow(res.rows[0]);
  },

  async updateProfile(userId, { fullName, phone }) {
    const res = await query(
      `UPDATE users
       SET full_name = $2, phone = $3, updated_at = NOW()
       WHERE id::text = $1
       RETURNING *`,
      [String(userId), fullName, phone]
    );
    return mapUserRow(res.rows[0]);
  },

  async setResetToken(userId, tokenHash, expiresAt) {
    const res = await query(
      `UPDATE users
       SET password_reset_token_hash = $2,
           password_reset_expires_at = $3,
           updated_at = NOW()
       WHERE id::text = $1
       RETURNING *`,
      [String(userId), tokenHash, expiresAt]
    );
    return mapUserRow(res.rows[0]);
  },
};

module.exports = User;
module.exports.mapUserRow = mapUserRow;
