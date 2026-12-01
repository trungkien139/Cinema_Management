const { transaction } = require("../../../../shared/transaction");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { createSmtpTransport } = require('../../../../shared/smtp');
const env = require("../config/env");
const User = require("./user.model");
const { pool } = require("../config/db");

function createMailTransport() {
  const transport=createSmtpTransport(env);
  if (!transport) throw new Error('SMTP_NOT_CONFIGURED');
  return transport;
}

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
    avatarUrl: user.avatarUrl || "",
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    active: user.active !== false,
  };
}

function createAccessToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, ver: user.tokenVersion || 0 },
    env.jwtSecret,
    { expiresIn: env.jwtAccessExpiresIn }
  );
}

function sha256(input) {
  return crypto.createHash("sha256").update(String(input)).digest("hex");
}

async function createRefreshTokenRecord(userId, db = pool) {
  const token = `${crypto.randomUUID()}.${crypto.randomBytes(32).toString("hex")}`;
  const expiresAt = new Date(Date.now() + env.jwtRefreshExpiresDays * 86400000);
  await db.query(
    `INSERT INTO refresh_tokens (token_hash, user_id, expires_at, token_version)
     SELECT $1, id::text, $3, token_version FROM users WHERE id::text = $2`,
    [
      sha256(token),
      userId,
      expiresAt,
    ]
  );
  return { token, expiresAt };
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
    user = await User.create({
      fullName: String(fullName).trim(), email: normalizedEmail,
      phone: phone ? String(phone).trim() : "", passwordHash, role,
    });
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
  const user = await User.findOne({ email: normalizeEmail(email) });
  if (!user || !(await bcrypt.compare(String(password || "").trim(), user.passwordHash))) {
    const error = new Error("Invalid email or password.");
    error.statusCode = 401;
    throw error;
  }
  if (!user.active) {
    const error = new Error("ACCOUNT_DISABLED");
    error.statusCode = 403;
    throw error;
  }
  const { token: refreshToken } = await createRefreshTokenRecord(user.id);
  return { user: sanitizeUser(user), accessToken: createAccessToken(user), refreshToken };
}

async function listCustomers() {
  const users = await User.findCustomers();
  return users.map((user) => sanitizeUser(user));
}

async function setCustomerStatus({ userId, active }) {
  const user = await User.setCustomerStatus(userId, Boolean(active));
  if (!user) {
    const error = new Error("CUSTOMER_NOT_FOUND");
    error.statusCode = 404;
    throw error;
  }
  return sanitizeUser(user);
}

async function changePassword({ userId, currentPassword, newPassword }) {
  if (!currentPassword || !newPassword) {
    const error = new Error("Current password and new password are required.");
    error.statusCode = 400;
    throw error;
  }

  const trimmedPassword = String(newPassword).trim();
  if (trimmedPassword.length < 6) {
    const error = new Error("Password must be at least 6 characters long.");
    error.statusCode = 400;
    throw error;
  }

  if (String(currentPassword) === trimmedPassword) {
    const error = new Error("New password must be different from the current password.");
    error.statusCode = 400;
    throw error;
  }

  const user = await User.findById(userId);
  if (!user) {
    const error = new Error("User not found.");
    error.statusCode = 404;
    throw error;
  }

  if (!(await bcrypt.compare(String(currentPassword), user.passwordHash))) {
    const error = new Error("Current password is incorrect.");
    error.statusCode = 400;
    throw error;
  }

  const passwordHash = await bcrypt.hash(trimmedPassword, 12);
  const updated = await User.updatePassword(userId, passwordHash);
  const replacement = await createRefreshTokenRecord(updated.id);
  return { user: sanitizeUser(updated), accessToken: createAccessToken(updated), refreshToken: replacement.token };
}

async function updateAvatar({ userId, avatarUrl }) {
  if (typeof avatarUrl !== "string" || avatarUrl.length > 700000) {
    const error = new Error("Invalid avatar.");
    error.statusCode = 400;
    throw error;
  }
  if (avatarUrl && !/^data:image\/(jpeg|png|webp);base64,/.test(avatarUrl)) {
    const error = new Error("Invalid avatar.");
    error.statusCode = 400;
    throw error;
  }

  const user = await User.updateAvatar(userId, avatarUrl);
  if (!user) {
    const error = new Error("User not found.");
    error.statusCode = 404;
    throw error;
  }
  return { user: sanitizeUser(user), accessToken: createAccessToken(user) };
}

async function updateProfile({ userId, fullName, phone }) {
  const normalizedName = String(fullName || "").trim();
  const normalizedPhone = String(phone || "").trim();
  if (normalizedName.length < 2 || normalizedName.length > 100) {
    const error = new Error("Full name must be between 2 and 100 characters.");
    error.statusCode = 400;
    throw error;
  }
  if (normalizedPhone && !/^[0-9+() .-]{8,20}$/.test(normalizedPhone)) {
    const error = new Error("Invalid phone number.");
    error.statusCode = 400;
    throw error;
  }

  const user = await User.updateProfile(userId, {
    fullName: normalizedName,
    phone: normalizedPhone,
  });
  if (!user) {
    const error = new Error("User not found.");
    error.statusCode = 404;
    throw error;
  }
  return { user: sanitizeUser(user), accessToken: createAccessToken(user) };
}

async function requestPasswordReset(email) {
  const user = await User.findOne({ email: normalizeEmail(email) });
  if (!user) return { message: "If the email exists, a reset code has been created." };

  const resetToken = crypto.randomBytes(24).toString("hex");
  const tokenHash = sha256(resetToken);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
  await User.setResetToken(user.id, tokenHash, expiresAt);

  const transport=createMailTransport();
  try { await transport.sendMail({
    from: env.smtpFrom,
    to: user.email,
    subject: "Cinema Management - Password reset code",
    text: `Your password reset code is:\n\n${resetToken}\n\nThis code expires in 15 minutes. If you did not request this, ignore this email.`,
  }); } finally { transport.close(); }
  return {
    message: "If the email exists, a reset code has been sent.",
  };
}

async function resetPassword({ resetToken, newPassword }) {
  const trimmedPassword = String(newPassword || "").trim();
  if (!resetToken || trimmedPassword.length < 6) {
    const error = new Error("Reset code and a password of at least 6 characters are required.");
    error.statusCode = 400;
    throw error;
  }

  const user = await User.findOne({
    passwordResetTokenHash: sha256(resetToken),
    validResetExpiry: true,
  });
  if (!user) {
    const error = new Error("Reset code is invalid or expired.");
    error.statusCode = 400;
    throw error;
  }

  const passwordHash = await bcrypt.hash(trimmedPassword, 12);
  const updated = await User.updatePassword(user.id, passwordHash);
  const replacement = await createRefreshTokenRecord(updated.id);
  return { user: sanitizeUser(updated), accessToken: createAccessToken(updated), refreshToken: replacement.token };
}

async function refreshTokens({ refreshToken }) {
  if (!refreshToken) throw new Error('MISSING_REFRESH_TOKEN');
  return transaction(pool, async client => {
    const { rows } = await client.query(`SELECT r.*, u.active, u.token_version AS current_version, to_jsonb(u) AS user_row
      FROM refresh_tokens r JOIN users u ON u.id::text = r.user_id
      WHERE token_hash = $1 FOR UPDATE OF r, u`, [sha256(refreshToken)]);
    const record = rows[0];
    if (!record || record.revoked || new Date(record.expires_at) <= new Date()) throw new Error('REFRESH_REVOKED');
    if (!record.active || record.token_version !== record.current_version) throw new Error('USER_NOT_FOUND_OR_DISABLED');
    await client.query('UPDATE refresh_tokens SET revoked = TRUE, updated_at = NOW() WHERE id = $1', [record.id]);
    const replacement = await createRefreshTokenRecord(record.user_id, client);
    const user = User.mapUserRow(record.user_row);
    return { user: sanitizeUser(user), accessToken: createAccessToken(user), refreshToken: replacement.token };
  });
}

function verifyToken(token) {
  return jwt.verify(token, env.jwtSecret);
}

module.exports = {
  registerUser,
  loginUser,
  changePassword,
  updateAvatar,
  updateProfile,
  requestPasswordReset,
  resetPassword,
  listCustomers,
  setCustomerStatus,
  refreshTokens,
  revokeRefreshToken,
  sanitizeUser,
  verifyToken,
};
