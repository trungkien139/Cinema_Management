const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const env = require("../config/env");
const { pool } = require("../config/db");

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function sanitizeUser(user) {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    role: user.role,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function createAccessToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role },
    env.jwtSecret,
    { expiresIn: env.jwtAccessExpiresIn }
  );
}

function sha256(input) {
  return crypto.createHash("sha256").update(String(input)).digest("hex");
}

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    passwordHash: row.password_hash,
    role: row.role,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function createRefreshTokenRecord(userId) {
  const token = `${crypto.randomUUID()}.${crypto.randomBytes(32).toString("hex")}`;
  const expiresAt = new Date(Date.now() + env.jwtRefreshExpiresDays * 86400000);
  await pool.query(
    `INSERT INTO refresh_tokens (id, token_hash, user_id, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [
      crypto.randomUUID(),
      sha256(token),
      userId,
      expiresAt,
    ]
  );
  return { token, expiresAt };
}

async function verifyRefreshToken(token) {
  if (!token) throw new Error("MISSING_REFRESH_TOKEN");
  const { rows } = await pool.query(
    "SELECT * FROM refresh_tokens WHERE token_hash = $1",
    [sha256(token)]
  );
  const record = rows[0];
  if (!record) throw new Error("REFRESH_NOT_FOUND");
  if (record.revoked) throw new Error("REFRESH_REVOKED");
  if (record.expires_at < new Date()) throw new Error("REFRESH_EXPIRED");
  return record;
}

async function revokeRefreshToken(token) {
  if (!token) return;
  await pool.query(
    "UPDATE refresh_tokens SET revoked = TRUE, updated_at = NOW() WHERE token_hash = $1",
    [sha256(token)]
  );
}

async function registerUser({ fullName, email, phone, password, adminSecret }) {
  if (!fullName || !email || !password) {
    const error = new Error("Full name, email and password are required.");
    error.statusCode = 400;
    throw error;
  }
  const normalizedEmail = normalizeEmail(email);
  const trimmedPassword = String(password).trim();
  if (trimmedPassword.length < 6) {
    const error = new Error("Password must be at least 6 characters long.");
    error.statusCode = 400;
    throw error;
  }
  const passwordHash = await bcrypt.hash(trimmedPassword, 12);
  const role =
    adminSecret && adminSecret === env.adminRegistrationSecret && env.adminRegistrationSecret
      ? "ADMIN"
      : "CUSTOMER";

  let user;
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (id, full_name, email, phone, password_hash, role)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [
        crypto.randomUUID(),
        String(fullName).trim(),
        normalizedEmail,
        phone ? String(phone).trim() : "",
        passwordHash,
        role,
      ]
    );
    user = mapUser(rows[0]);
  } catch (error) {
    if (error.code === "23505") {
      const conflict = new Error("Email is already registered.");
      conflict.statusCode = 409;
      throw conflict;
    }
    throw error;
  }
  const { token: refreshToken } = await createRefreshTokenRecord(user.id);
  return { user: sanitizeUser(user), accessToken: createAccessToken(user), refreshToken };
}

async function loginUser({ email, password }) {
  const { rows } = await pool.query(
    "SELECT * FROM users WHERE email = $1",
    [normalizeEmail(email)]
  );
  const user = mapUser(rows[0]);
  if (!user || !(await bcrypt.compare(String(password || "").trim(), user.passwordHash))) {
    const error = new Error("Invalid email or password.");
    error.statusCode = 401;
    throw error;
  }
  const { token: refreshToken } = await createRefreshTokenRecord(user.id);
  return { user: sanitizeUser(user), accessToken: createAccessToken(user), refreshToken };
}

async function refreshTokens({ refreshToken }) {
  const record = await verifyRefreshToken(refreshToken);
  const { rows } = await pool.query("SELECT * FROM users WHERE id = $1", [record.user_id]);
  const user = mapUser(rows[0]);
  if (!user) throw new Error("USER_NOT_FOUND");
  const revoked = await pool.query(
    `UPDATE refresh_tokens SET revoked = TRUE, updated_at = NOW()
     WHERE id = $1 AND revoked = FALSE`,
    [record.id]
  );
  if (!revoked.rowCount) throw new Error("REFRESH_REVOKED");
  const replacement = await createRefreshTokenRecord(user.id);
  return {
    user: sanitizeUser(user),
    accessToken: createAccessToken(user),
    refreshToken: replacement.token,
  };
}

function verifyToken(token) {
  return jwt.verify(token, env.jwtSecret);
}

module.exports = {
  registerUser,
  loginUser,
  refreshTokens,
  revokeRefreshToken,
  sanitizeUser,
  verifyToken,
};
