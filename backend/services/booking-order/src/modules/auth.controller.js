const express = require("express");
const { pool } = require("../config/db");
const { registerUser, loginUser, refreshTokens, revokeRefreshToken, verifyToken } = require("./auth.service");

function createAuthRouter() {
  const router = express.Router();

  router.post("/register", async (req, res) => {
    try {
      const payload = await registerUser(req.body || {});
      res.status(201).json(payload);
    } catch (error) {
      const status = error.statusCode || 500;
      res.status(status).json({ error: error.message || "Registration failed." });
    }
  });

  router.post("/login", async (req, res) => {
    try {
      const payload = await loginUser(req.body || {});
      res.json(payload);
    } catch (error) {
      const status = error.statusCode || 500;
      res.status(status).json({ error: error.message || "Login failed." });
    }
  });

  router.post("/refresh", async (req, res) => {
    try {
      const { refreshToken } = req.body || {};
      const payload = await refreshTokens({ refreshToken });
      res.json(payload);
    } catch (error) {
      const status = error.statusCode || 401;
      res.status(status).json({ error: error.message || "Refresh failed." });
    }
  });

  router.post("/logout", async (req, res) => {
    try {
      const { refreshToken } = req.body || {};
      await revokeRefreshToken(refreshToken);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: error.message || "Logout failed." });
    }
  });

  router.get("/me", async (req, res) => {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

    if (!token) {
      return res.status(401).json({ error: "Unauthorized." });
    }

    let payload;
    try {
      payload = verifyToken(token);
    } catch (_error) {
      return res.status(401).json({ error: "Invalid or expired token." });
    }

    try {
      const { rows } = await pool.query(
        `SELECT id, full_name, email, phone, role, created_at, updated_at
         FROM users WHERE id = $1`,
        [payload.sub]
      );
      const row = rows[0];
      if (!row) return res.status(401).json({ error: "User not found." });
      return res.json({
        user: {
          id: row.id,
          fullName: row.full_name,
          email: row.email,
          phone: row.phone,
          role: row.role,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        },
      });
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });

  // Root GET to help discovery (useful when visiting /api/auth in a browser)
  router.get("/", (_req, res) => {
    res.json({
      ok: true,
      available: [
        { method: "POST", path: "/register", description: "Register a new user" },
        { method: "POST", path: "/login", description: "Login with email & password" },
        { method: "POST", path: "/refresh", description: "Refresh access token" },
        { method: "POST", path: "/logout", description: "Logout / revoke refresh token" },
        { method: "GET", path: "/me", description: "Get current authenticated user" }
      ]
    });
  });

  return router;
}

module.exports = { createAuthRouter };
