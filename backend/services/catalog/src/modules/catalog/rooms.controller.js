const express = require("express");
const crypto = require("node:crypto");
const { query, getPool } = require("../../config/db");
function createRoomsRouter() {
  const router = express.Router();
  router.get("/", async (_req, res) => {
    try {
      const rows = (
        await query(`SELECT r.*, COALESCE(json_agg(json_build_object('seatId',s.seat_id,'seatType',s.seat_type) ORDER BY s.seat_id)
        FILTER(WHERE s.seat_id IS NOT NULL),'[]') AS seats FROM rooms r LEFT JOIN room_seats s USING(room_id) GROUP BY r.room_id ORDER BY r.name`)
      ).rows;
      res.json({
        items: rows.map((r) => ({
          roomId: r.room_id,
          name: r.name,
          cinemaName: r.cinema_name,
          active: r.active,
          seats: r.seats,
        })),
      });
    } catch (error) {
      res.status(503).json({ error: error.message });
    }
  });
  async function save(req, res) {
    const { name, cinemaName, seatIds, active = true } = req.body || {};
    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof cinemaName !== "string" ||
      !cinemaName.trim() ||
      typeof active !== "boolean"
    )
      return res.status(400).json({ error: "ROOM_FIELDS_REQUIRED" });
    if (
      seatIds &&
      (!Array.isArray(seatIds) ||
        !seatIds.length ||
        seatIds.length > 500 ||
        new Set(seatIds).size !== seatIds.length ||
        seatIds.some(
          (id) =>
            typeof id !== "string" || !/^[A-Z]{1,2}[1-9][0-9]{0,2}$/.test(id),
        ))
    )
      return res.status(400).json({ error: "INVALID_ROOM_SEATS" });
    try {
      const roomId = req.params.roomId || crypto.randomUUID();
      await require("../../../../../shared/domains").salesTransaction(
        getPool(),
        async (db) => {
          await db.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            [`room:${roomId}`],
          );
          if (
            req.params.roomId &&
            !(
              await db.query(
                "SELECT 1 FROM rooms WHERE room_id=$1 FOR UPDATE",
                [roomId],
              )
            ).rowCount
          )
            throw new Error("ROOM_NOT_FOUND");
          if (
            req.params.roomId &&
            seatIds &&
            (await require("./sales.guard").blocked(
              db,
              (
                await db.query(
                  "SELECT showtime_id FROM showtimes WHERE room_id=$1",
                  [roomId],
                )
              ).rows.map((s) => s.showtime_id),
              true,
            ))
          )
            throw new Error("ROOM_HAS_BOOKING_HISTORY");
          if (!req.params.roomId && !seatIds) throw new Error("SEATS_REQUIRED");
          await db.query(
            `INSERT INTO rooms(room_id,name,cinema_name,active) VALUES($1,$2,$3,$4)
          ON CONFLICT(room_id) DO UPDATE SET name=$2,cinema_name=$3,active=$4`,
            [roomId, name.trim(), cinemaName.trim(), active],
          );
          if (seatIds) {
            await db.query("DELETE FROM room_seats WHERE room_id=$1", [roomId]);
            await db.query(
              "INSERT INTO room_seats(room_id,seat_id) SELECT $1,unnest($2::text[])",
              [roomId, seatIds],
            );
          }
        },
      );
      res.status(req.params.roomId ? 200 : 201).json({ roomId });
    } catch (error) {
      res.status(409).json({ error: error.message });
    }
  }
  router.post("/", save);
  router.patch("/:roomId", save);
  return router;
}
module.exports = { createRoomsRouter };
