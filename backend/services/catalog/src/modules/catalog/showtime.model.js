const { query, getPool } = require("../../config/db");
function map(row) {
  if (!row) return null;
  return {
    showtimeId: row.showtime_id,
    movieId: row.movie_id,
    movieTitle: row.movie_title,
    showtimeKey: row.showtime_key,
    label: row.label,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    seatPrice: Number(row.seat_price),
    roomId: row.room_id,
    roomName: row.room_name,
    cinemaName: row.cinema_name,
    active: row.active,
  };
}
function fail(code) {
  throw Object.assign(new Error(code), { statusCode: 409 });
}
async function save(input, updating = false) {
  return require("../../../../../shared/domains").salesTransaction(
    getPool(),
    async (db) => {
      // Serialize schedule changes per room, including concurrent inserts by different admins.
      const old = updating
        ? (
            await db.query(
              "SELECT * FROM showtimes WHERE showtime_id=$1 FOR UPDATE",
              [input.showtimeId],
            )
          ).rows[0]
        : null;
      if (updating && !old) return null;
      const values = {
        showtimeId: input.showtimeId,
        movieId: old?.movie_id,
        label: old?.label,
        startsAt: old?.starts_at,
        endsAt: old?.ends_at,
        seatPrice: Number(old?.seat_price),
        roomId: old?.room_id || "room-main",
        active: old?.active ?? true,
        ...input,
      };
      const start = new Date(values.startsAt),
        end = values.endsAt
          ? new Date(values.endsAt)
          : new Date(start.getTime() + 3 * 3600000);
      if (
        !Number.isFinite(start.getTime()) ||
        !Number.isFinite(end.getTime()) ||
        end <= start ||
        end - start > 8 * 3600000
      )
        fail("INVALID_SHOWTIME_RANGE");
      if (
        !Number.isSafeInteger(Number(values.seatPrice)) ||
        Number(values.seatPrice) < 1
      )
        fail("INVALID_SEAT_PRICE");
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        `room:${values.roomId}`,
      ]);
      const room = (
        await db.query("SELECT * FROM rooms WHERE room_id=$1 FOR SHARE", [
          values.roomId,
        ])
      ).rows[0];
      const movie = (
        await db.query("SELECT * FROM movies WHERE movie_id=$1 FOR SHARE", [
          values.movieId,
        ])
      ).rows[0];
      if (typeof values.active !== "boolean") fail("INVALID_ACTIVE_STATUS");
      if (!room || !movie || (values.active && (!room.active || !movie.active)))
        fail("ROOM_OR_MOVIE_NOT_AVAILABLE");
      if (!updating && start <= new Date()) fail("SHOWTIME_IN_PAST");
      const changed =
        old &&
        (old.room_id !== values.roomId ||
          old.movie_id !== values.movieId ||
          +new Date(old.starts_at) !== +start ||
          +new Date(old.ends_at) !== +end ||
          Number(old.seat_price) !== Number(values.seatPrice));
      if (
        changed &&
        (await require("./sales.guard").blocked(db, [values.showtimeId]))
      )
        fail("SHOWTIME_HAS_BOOKINGS");
      if (
        values.active &&
        (
          await db.query(
            `SELECT 1 FROM showtimes WHERE room_id=$1 AND active
      AND showtime_id<>$2 AND starts_at<$4 AND COALESCE(ends_at,starts_at+INTERVAL '3 hours')>$3 LIMIT 1`,
            [values.roomId, values.showtimeId, start, end],
          )
        ).rowCount
      )
        fail("ROOM_SCHEDULE_OVERLAP");
      const args = [
        values.showtimeId,
        values.movieId,
        movie.title,
        movie.showtime_key,
        values.label || start.toISOString(),
        start,
        Number(values.seatPrice),
        values.active,
        values.roomId,
        end,
      ];
      const { rows } = await db.query(
        updating
          ? `UPDATE showtimes SET movie_id=$2,movie_title=$3,showtime_key=$4,label=$5,starts_at=$6,seat_price=$7,active=$8,room_id=$9,ends_at=$10,updated_at=NOW() WHERE showtime_id=$1 RETURNING *`
          : `INSERT INTO showtimes(showtime_id,movie_id,movie_title,showtime_key,label,starts_at,seat_price,active,room_id,ends_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        args,
      );
      return map(rows[0]);
    },
  );
}
const Showtime = {
  async countDocuments() {
    return (await query("SELECT COUNT(*)::int AS count FROM showtimes")).rows[0]
      .count;
  },
  async insertMany(items) {
    for (const item of items) await save(item);
  },
  async findActive({ movieId, all = false } = {}) {
    return (
      await query(
        `SELECT s.*, r.name AS room_name, r.cinema_name FROM showtimes s JOIN movies m ON m.movie_id=s.movie_id JOIN rooms r ON r.room_id=s.room_id
      WHERE ($1::text IS NULL OR s.movie_id=$1) ${all ? "" : "AND s.active AND m.active AND r.active AND s.starts_at > NOW()"} ORDER BY starts_at`,
        [movieId || null],
      )
    ).rows.map(map);
  },
  create: (input) => save(input),
  updateByShowtimeId: (showtimeId, patch) =>
    save({ ...patch, showtimeId }, true),
};
module.exports = Showtime;
