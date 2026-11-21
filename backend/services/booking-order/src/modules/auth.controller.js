const express = require("express");
const User = require("./user.model");
const { registerUser, loginUser, changePassword, updateAvatar, updateProfile, requestPasswordReset, resetPassword, listCustomers, setCustomerStatus, refreshTokens, revokeRefreshToken, sanitizeUser, verifyToken } = require("./auth.service");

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

  router.post("/forgot-password", async (req, res) => {
    try {
      const result = await requestPasswordReset(req.body?.email);
      return res.json(result);
    } catch (error) {
      const status = error.message === "SMTP_NOT_CONFIGURED" ? 503 : 500;
      return res.status(status).json({ error: error.message || "Unable to send reset email." });
    }
  });

  router.post("/reset-password", async (req, res) => {
    try {
      const result = await resetPassword(req.body || {});
      return res.json(result);
    } catch (error) {
      return res.status(error.statusCode || 400).json({ error: error.message || "Password reset failed." });
    }
  });

  router.use(["/me", "/change-password"], require("../middleware/auth").requireAuth(require("../config/env")));

  router.post("/change-password", async (req, res) => {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
    if (!token) return res.status(401).json({ error: "Unauthorized." });

    try {
      const payload = verifyToken(token);
      const result = await changePassword({ ...req.body, userId: payload.sub });
      return res.json(result);
    } catch (error) {
      const status = error.name === "TokenExpiredError" || error.name === "JsonWebTokenError"
        ? 401
        : error.statusCode || 400;
      return res.status(status).json({ error: error.message || "Password change failed." });
    }
  });

  router.patch("/me/avatar", async (req, res) => {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
    if (!token) return res.status(401).json({ error: "Unauthorized." });

    try {
      const payload = verifyToken(token);
      const result = await updateAvatar({ userId: payload.sub, avatarUrl: req.body?.avatarUrl });
      return res.json(result);
    } catch (error) {
      const status = error.name === "TokenExpiredError" || error.name === "JsonWebTokenError"
        ? 401
        : error.statusCode || 400;
      return res.status(status).json({ error: error.message || "Avatar update failed." });
    }
  });

  function requireAdmin(req, res) {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
    if (!token) {
      res.status(401).json({ error: "Unauthorized." });
      return null;
    }
    try {
      const payload = verifyToken(token);
      if (payload.role !== "ADMIN") {
        res.status(403).json({ error: "ADMIN_REQUIRED" });
        return null;
      }
      return payload;
    } catch (_error) {
      res.status(401).json({ error: "Invalid or expired token." });
      return null;
    }
  }

  router.get("/admin/customers", async (req, res) => {
    if (!requireAdmin(req, res)) return;
    try {
      return res.json({ items: await listCustomers() });
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });

  router.patch("/admin/customers/:userId/status", async (req, res) => {
    if (!requireAdmin(req, res)) return;
    try {
      return res.json({ user: await setCustomerStatus({ userId: req.params.userId, active: req.body?.active }) });
    } catch (error) {
      return res.status(error.statusCode || 400).json({ error: error.message });
    }
  });

  router.patch("/me", async (req, res) => {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
    if (!token) return res.status(401).json({ error: "Unauthorized." });

    try {
      const payload = verifyToken(token);
      const result = await updateProfile({ ...req.body, userId: payload.sub });
      return res.json(result);
    } catch (error) {
      const status = error.name === "TokenExpiredError" || error.name === "JsonWebTokenError"
        ? 401
        : error.statusCode || 400;
      return res.status(status).json({ error: error.message || "Profile update failed." });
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
      const user = await User.findById(payload.sub);
      if (!user || !user.active) return res.status(401).json({ error: "User not found or disabled." });
      return res.json({ user: sanitizeUser(user) });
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
