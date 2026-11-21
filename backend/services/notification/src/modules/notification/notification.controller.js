const express = require("express");
const {
  recordNotification,
  getProcessedNotifications,
} = require("./notification.consumer");

function createNotificationRouter() {
  const router = express.Router();

  router.get("/", (_req, res) => {
    res.json({ items: getProcessedNotifications() });
  });

  router.post("/send", (req, res) => {
    const { channel, to, title, content } = req.body || {};
    const entry = {
      status: "QUEUED",
      source: "HTTP",
      channel,
      to,
      title,
      content,
    };
    recordNotification(entry);

    res.status(201).json({
      status: "QUEUED",
      channel,
      to,
      title,
      content,
    });
  });

  return router;
}

module.exports = { createNotificationRouter };
