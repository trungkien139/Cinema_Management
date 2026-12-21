const express = require("express");
const { requireInternal } = require("../../../../../shared/security");
function createNotificationRouter(env, db) {
  const router = express.Router();
  router.use(requireInternal(env));
  router.get("/", async (_req, res) => {
    try {
      res.json({
        items: (
          await db.query(
            "SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100",
          )
        ).rows.map(require('../../../../../shared/booking-email').publicNotification),
      });
    } catch {
      res.status(503).json({ error: "NOTIFICATIONS_UNAVAILABLE" });
    }
  });
  return router;
}
module.exports = { createNotificationRouter };
