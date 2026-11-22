const { Movie } = require("./catalog.model");
const Showtime = require("./showtime.model");
const { query } = require("../../config/db");
const { ensureRooms, planShowtimes, insertPlanned } = require("./schedule.seed");

async function seedShowtimes() {
  // Rooms are ensured on every boot (idempotent) so extra halls appear even on
  // databases that already have showtimes; the rich schedule only fills an
  // empty showtimes table.
  const rooms = await ensureRooms({ query });
  if ((await Showtime.countDocuments()) > 0) return;

  const movies = await Movie.findActive();
  if (!movies.length) return;

  const usable = rooms.filter((room) => room.active);
  if (!usable.length) return;
  const plan = await planShowtimes({ query }, { mode: "catalog", movies, rooms: usable, now: new Date() });
  await insertPlanned({ query }, plan);
}

module.exports = { seedShowtimes };
