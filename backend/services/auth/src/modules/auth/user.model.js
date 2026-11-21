const crypto = require("crypto");
const { query } = require("../../config/db");

function mapUserRow(row) {
  if (!row) return null;
  return {
    userId: row.id,
    id: row.id,
    name: row.full_name,
    fullName: row.full_name,
    email: row.email,
    passwordHash: row.password_hash,
    avatarUrl: row.avatar_url || "",
    role: row.role,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const User = {
  async findOne({ email, userId }) {
    if (email !== undefined) {
      const res = await query("SELECT * FROM users WHERE email = $1 LIMIT 1", [email]);
      return mapUserRow(res.rows[0]);
    }
    if (userId !== undefined) {
      const res = await query("SELECT * FROM users WHERE id::text = $1 LIMIT 1", [String(userId)]);
      return mapUserRow(res.rows[0]);
    }
    return null;
  },

  async create({ userId, name, email, passwordHash, role = "CUSTOMER" }) {
    const id = userId || crypto.randomUUID();
    const res = await query(
      `INSERT INTO users (id, full_name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [id, name, email, passwordHash, role]
    );
    return mapUserRow(res.rows[0]);
  },

  async findOneAndUpdate({ userId }, { avatarUrl }) {
    const res = await query(
      `UPDATE users
       SET avatar_url = $2, updated_at = NOW()
       WHERE id::text = $1
       RETURNING *`,
      [String(userId), avatarUrl]
    );
    return mapUserRow(res.rows[0]);
  },
};

module.exports = User;
