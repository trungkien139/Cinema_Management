function invalid(code, statusCode = 400) {
  return Object.assign(new Error(code), { statusCode });
}
async function getShowtime(db, showtimeId, { sellable = false } = {}) {
  if (
    require("./domains").enabled() &&
    process.env.SERVICE_DOMAIN !== "catalog"
  )
    return require("./domains").call("catalog", "offer", {
      showtimeId,
      sellable,
    });
  const { rows } = await db.query(
    `SELECT s.*, m.title, r.name AS room_name, r.cinema_name
    FROM showtimes s JOIN movies m ON m.movie_id = s.movie_id JOIN rooms r ON r.room_id = s.room_id
    WHERE s.showtime_id = $1 ${sellable ? "AND s.active AND m.active AND r.active AND s.starts_at > NOW()" : ""}`,
    [showtimeId],
  );
  if (!rows.length) throw invalid("SHOWTIME_NOT_AVAILABLE", 404);
  const { rows: seats } = await db.query(
    "SELECT seat_id, seat_type FROM room_seats WHERE room_id = $1 ORDER BY seat_id",
    [rows[0].room_id],
  );
  return { ...rows[0], seats };
}
async function validateSelection(db, showtimeId, seatIds) {
  if (
    !Array.isArray(seatIds) ||
    !seatIds.length ||
    seatIds.length > 10 ||
    seatIds.some((id) => typeof id !== "string") ||
    new Set(seatIds).size !== seatIds.length
  )
    throw invalid("INVALID_SEAT_SELECTION");
  const showtime =
    require("./domains").enabled() && process.env.SERVICE_DOMAIN !== "catalog"
      ? await require("./domains").call("catalog", "offer", {
          showtimeId,
          seatIds,
        })
      : await getShowtime(db, showtimeId, { sellable: true });
  const allowed = new Set(showtime.seats.map((s) => s.seat_id));
  if (seatIds.some((id) => !allowed.has(id)))
    throw invalid("SEAT_OUTSIDE_ROOM");
  const price = Number(showtime.seat_price);
  if (!Number.isSafeInteger(price) || price <= 0)
    throw invalid("INVALID_SEAT_PRICE");
  return showtime;
}
module.exports = { getShowtime, validateSelection, invalid };
