const { query, getPool } = require("../../config/db");

function mapMovieRow(row) {
  if (!row) return null;
  return {
    movieId: row.movie_id,
    title: row.title,
    genre: row.genre,
    rating: row.rating,
    poster: row.poster,
    showtimeKey: row.showtime_key,
    backdrop: row.backdrop_url || row.poster,
    trailerUrl: row.trailer_url || "",
    duration: row.duration || "",
    releaseDate: row.release_date || "",
    active: Boolean(row.active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEventRow(row) {
  if (!row) return null;
  return {
    eventId: row.event_id,
    title: row.title,
    count: row.count,
    banner: row.banner,
    active: Boolean(row.active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const Movie = {
  async countDocuments() {
    const res = await query("SELECT COUNT(*)::int AS count FROM movies");
    return res.rows[0]?.count || 0;
  },

  async insertMany(items) {
    for (const item of items) {
      await query(
        `INSERT INTO movies (movie_id, title, genre, rating, poster, showtime_key, active, backdrop_url, trailer_url, duration, release_date, display_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (movie_id) DO NOTHING`,
        [
          item.movieId,
          item.title,
          item.genre,
          item.rating,
          item.poster,
          item.showtimeKey,
          item.active !== false,
          item.backdrop || "",
          item.trailerUrl || "",
          item.duration || "",
          item.releaseDate || "",
          item.displayOrder ?? 1000,
        ],
      );
    }
  },

  async findActive() {
    const res = await query(
      "SELECT * FROM movies WHERE active = TRUE ORDER BY display_order ASC, created_at ASC",
    );
    return res.rows.map(mapMovieRow);
  },

  async findOneActive(movieId) {
    const res = await query(
      "SELECT * FROM movies WHERE movie_id = $1 AND active = TRUE LIMIT 1",
      [movieId],
    );
    return mapMovieRow(res.rows[0]);
  },

  async create({
    movieId,
    title,
    genre,
    rating,
    poster,
    showtimeKey,
    active = true,
  }) {
    if (!movieId || !title || !genre || !rating || !poster || !showtimeKey) {
      throw new Error("MOVIE_FIELDS_REQUIRED");
    }
    const res = await query(
      `INSERT INTO movies (movie_id, title, genre, rating, poster, showtime_key, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [movieId, title, genre, rating, poster, showtimeKey, Boolean(active)],
    );
    return mapMovieRow(res.rows[0]);
  },

  async updateByMovieId(movieId, patch) {
    return require("../../../../../shared/domains").salesTransaction(
      getPool(),
      async (db) => {
        const query = (...args) => db.query(...args);
        const columnMap = {
          title: "title",
          genre: "genre",
          rating: "rating",
          poster: "poster",
          showtimeKey: "showtime_key",
          active: "active",
          backdrop: "backdrop_url",
          trailerUrl: "trailer_url",
          duration: "duration",
          releaseDate: "release_date",
        };

        const setClauses = ["updated_at = NOW()"];
        const values = [movieId];
        let idx = 2;

        for (const [key, col] of Object.entries(columnMap)) {
          if (Object.prototype.hasOwnProperty.call(patch, key)) {
            setClauses.push(`${col} = $${idx}`);
            values.push(patch[key]);
            idx += 1;
          }
        }

        const res = await query(
          `UPDATE movies
       SET ${setClauses.join(", ")}
       WHERE movie_id = $1
       RETURNING *`,
          values,
        );
        return mapMovieRow(res.rows[0]);
      },
    );
  },
};

const Event = {
  async countDocuments() {
    const res = await query("SELECT COUNT(*)::int AS count FROM events");
    return res.rows[0]?.count || 0;
  },

  async insertMany(items) {
    for (const item of items) {
      await query(
        `INSERT INTO events (event_id, title, count, banner, active)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (event_id) DO NOTHING`,
        [
          item.eventId,
          item.title,
          item.count,
          item.banner,
          item.active !== false,
        ],
      );
    }
  },

  async findActive() {
    const res = await query(
      "SELECT * FROM events WHERE active = TRUE ORDER BY created_at ASC",
    );
    return res.rows.map(mapEventRow);
  },
};

module.exports = { Movie, Event };
