const crypto = require("crypto");
const { Movie } = require("./catalog.model");
const Showtime = require("./showtime.model");


async function seedShowtimes() {
  if ((await Showtime.countDocuments()) > 0) return;

  const movies = await Movie.findActive();
  // One room: schedule movies sequentially rather than assigning overlapping sessions.
  const showtimes = movies.map((movie,index)=>({
    showtimeId:crypto.randomUUID(),movieId:movie.movieId,movieTitle:movie.title,showtimeKey:movie.showtimeKey,
    label:`Suất ${index+1}`,startsAt:new Date(Date.now()+(24+index*4)*3600000),
    roomId:'room-main',seatPrice:120000,
  }));

  if (showtimes.length) await Showtime.insertMany(showtimes);
}

module.exports = { seedShowtimes };
