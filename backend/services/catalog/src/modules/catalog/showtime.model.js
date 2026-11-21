const { query } = require("../../config/db");

function mapShowtimeRow(row) {
  if (!row) return null;
  return {
    showtimeId: row.showtime_id,
    movieId: row.movie_id,
    movieTitle: row.movie_title,
    showtimeKey: row.showtime_key,
    label: row.label,
    startsAt: row.starts_at ? new Date(row.starts_at) : null,
    seatPrice: Number(row.seat_price),
    active: Boolean(row.active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const Showtime = {
  async countDocuments() {
    const res = await query("SELECT COUNT(*)::int AS count FROM showtimes");
    return res.rows[0]?.count || 0;
  },

  async insertMany(items) {
    for (const item of items) {
      await query(
        `INSERT INTO showtimes (
          showtime_id, movie_id, movie_title, showtime_key, label, starts_at, seat_price, active
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (showtime_id) DO NOTHING`,
        [
          item.showtimeId,
          item.movieId,
          item.movieTitle,
          item.showtimeKey,
          item.label,
          item.startsAt,
          Number(item.seatPrice),
          item.active !== false,
        ]
      );
    }
  },

  async findActive({ movieId } = {}) {
    if (movieId) {
      const res = await query(
        "SELECT * FROM showtimes WHERE active = TRUE AND movie_id = $1 ORDER BY starts_at ASC",
        [movieId]
      );
      return res.rows.map(mapShowtimeRow);
    }
    const res = await query(
      "SELECT * FROM showtimes WHERE active = TRUE ORDER BY starts_at ASC"
    );
    return res.rows.map(mapShowtimeRow);
  },

  async create({
    showtimeId,
    movieId,
    movieTitle,
    showtimeKey,
    label,
    startsAt,
    seatPrice,
    active = true,
  }) {
    if (!showtimeId || !movieId || !movieTitle || !showtimeKey || !label || !startsAt) {
      throw new Error("SHOWTIME_FIELDS_REQUIRED");
    }
    if (!Number.isFinite(Number(seatPrice)) || Number(seatPrice) < 1) {
      throw new Error("INVALID_SEAT_PRICE");
    }
    const res = await query(
      `INSERT INTO showtimes (
        showtime_id, movie_id, movie_title, showtime_key, label, starts_at, seat_price, active
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *`,
      [
        showtimeId,
        movieId,
        movieTitle,
        showtimeKey,
        label,
        new Date(startsAt),
        Number(seatPrice),
        Boolean(active),
      ]
    );
    return mapShowtimeRow(res.rows[0]);
  },

  async updateByShowtimeId(showtimeId, patch) {
    const columnMap = {
      movieId: "movie_id",
      movieTitle: "movie_title",
      showtimeKey: "showtime_key",
      label: "label",
      startsAt: "starts_at",
      seatPrice: "seat_price",
      active: "active",
    };

    const setClauses = ["updated_at = NOW()"];
    const values = [showtimeId];
    let idx = 2;

    for (const [key, col] of Object.entries(columnMap)) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) {
        setClauses.push(`${col} = $${idx}`);
        values.push(key === "startsAt" ? new Date(patch[key]) : patch[key]);
        idx += 1;
      }
    }

    const res = await query(
      `UPDATE showtimes
       SET ${setClauses.join(", ")}
       WHERE showtime_id = $1
       RETURNING *`,
      values
    );
    return mapShowtimeRow(res.rows[0]);
  },
};

module.exports = Showtime;
