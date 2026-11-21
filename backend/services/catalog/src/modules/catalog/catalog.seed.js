const { Movie, Event } = require("./catalog.model");

// Preserve the original customer catalog; IDs are namespaced to avoid the legacy five-row demo catalog.
const movies = require('./catalog.defaults.json').map((movie,index)=>({
  ...movie, movieId:`web-${movie.id}`, displayOrder:index+1,
}));

const events = [
  ["event-1", "Comedy Shows", "205+ Events", "/assets/events/comedy.svg"],
  ["event-2", "Amusement Park", "20+ Events", "/assets/events/amusement.svg"],
  ["event-3", "Theatre Shows", "80+ Events", "/assets/events/theatre.svg"],
  ["event-4", "Kids", "25+ Events", "/assets/events/kids.svg"],
  ["event-5", "Music Shows", "10+ Events", "/assets/events/music.svg"],
].map(([eventId, title, count, banner]) => ({ eventId, title, count, banner }));

async function seedCatalog() {
  if ((await Movie.countDocuments()) === 0) await Movie.insertMany(movies);
  if ((await Event.countDocuments()) === 0) await Event.insertMany(events);
}

module.exports = { seedCatalog };