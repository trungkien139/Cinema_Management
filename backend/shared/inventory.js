function invalid(code, statusCode = 400) {
  return Object.assign(new Error(code), { statusCode });
}
function validateShowtimeIds(ids){
 if(!Array.isArray(ids)||ids.length>200||ids.some(id=>typeof id!=='string'||!id.length||id.length>200))throw invalid('INVALID_SHOWTIME_IDS');
 return [...new Set(ids)];
}
async function getShowtimeLayouts(db,showtimeIds){
 const ids=validateShowtimeIds(showtimeIds);
 if(!ids.length)return[];
 const {rows}=await db.query(`SELECT s.showtime_id AS "showtimeId",
  COALESCE(array_agg(rs.seat_id ORDER BY rs.seat_id) FILTER(WHERE rs.seat_id IS NOT NULL),ARRAY[]::text[]) AS "seatIds"
  FROM showtimes s JOIN movies m ON m.movie_id=s.movie_id JOIN rooms r ON r.room_id=s.room_id
  LEFT JOIN room_seats rs ON rs.room_id=r.room_id
  WHERE s.showtime_id=ANY($1::text[]) GROUP BY s.showtime_id`,[ids]);
 return rows;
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
    `SELECT s.*, m.title, m.poster, r.name AS room_name, r.cinema_name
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
module.exports = { getShowtime, validateSelection, invalid, validateShowtimeIds, getShowtimeLayouts };
