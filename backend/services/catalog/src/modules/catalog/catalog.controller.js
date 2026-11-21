const { getShowtime } = require("../../../../../shared/inventory");
const db = require("../../config/db");
const express = require("express");
const crypto = require("crypto");
const { Movie, Event } = require("./catalog.model");
const Showtime = require("./showtime.model");
const { requireAdmin } = require("../../middleware/auth");

function createCatalogRouter(env) {
  const router = express.Router();
  for (const method of ['get','post','patch','delete']) {
    const register = router[method].bind(router);
    router[method] = (path,...handlers) => register(path,...handlers.flat(Infinity).map(handler =>
      (req,res,next) => Promise.resolve(handler(req,res,next)).catch(next)));
  }
  const cached = (key,load) => env.catalogCache ? env.catalogCache.get(key,load) : load();

  router.get("/movies", async (_req, res) => {
    const items = await cached('movies', () => Movie.findActive());
    res.json({ items });
  });

  router.get("/events", async (_req, res) => {
    const items = await cached('events', () => Event.findActive());
    res.json({ items });
  });

  router.get("/showtimes", async (req, res) => {
    const items = await cached(`showtimes:${req.query.movieId || 'all'}`, () => Showtime.findActive({ movieId: req.query.movieId }));
    res.json({ items: items.filter(s => new Date(s.startsAt) > new Date()) });
  });

  router.get('/showtimes/:showtimeId', async (req, res) => {
    try {
      const s = await getShowtime(db, req.params.showtimeId, { sellable: true });
      res.json({ showtimeId: s.showtime_id, movieId: s.movie_id, movieTitle: s.title,
        label: s.label, startsAt: s.starts_at, seatPrice: Number(s.seat_price), roomId: s.room_id,
        roomName: s.room_name, cinemaName: s.cinema_name, seats: s.seats.map(seat => ({ seatId: seat.seat_id, seatType: seat.seat_type })) });
    } catch (error) { res.status(error.statusCode || 500).json({ error: error.message }); }
  });

  const admin = requireAdmin(env);

  router.get('/admin/cache-metrics', admin, (_req,res)=>res.json(env.catalogCache?.metrics || {disabled:true}));
  router.use('/admin/rooms', admin, require('./rooms.controller').createRoomsRouter());
  router.get('/admin/showtimes', admin, async (_req,res) => {
    try {res.json({items:await Showtime.findActive({all:true})});} catch(error){res.status(503).json({error:error.message});}
  });

  router.post("/admin/movies", admin, async (req, res) => {
    try {
      const movie = await Movie.create({
        ...req.body,
        movieId: req.body.movieId || crypto.randomUUID(),
      });
      return res.status(201).json(movie);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
  });

  router.patch("/admin/movies/:movieId", admin, async (req, res) => {
    try {
      const movie = await Movie.updateByMovieId(req.params.movieId, req.body || {});
      if (!movie) return res.status(404).json({ error: "MOVIE_NOT_FOUND" });
      return res.json(movie);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
  });

  router.delete("/admin/movies/:movieId", admin, async (req, res) => {
    const movie = await Movie.updateByMovieId(req.params.movieId, { active: false });
    if (!movie) return res.status(404).json({ error: "MOVIE_NOT_FOUND" });
    return res.json(movie);
  });

  router.post("/admin/showtimes", admin, async (req, res) => {
    try {
      const movie = await Movie.findOneActive(req.body.movieId);
      if (!movie) return res.status(404).json({ error: "MOVIE_NOT_FOUND" });

      const showtime = await Showtime.create({
        ...req.body,
        showtimeId: req.body.showtimeId || crypto.randomUUID(),
        showtimeKey: req.body.showtimeKey || movie.showtimeKey,
        movieTitle: movie.title,
      });
      return res.status(201).json(showtime);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
  });

  router.patch("/admin/showtimes/:showtimeId", admin, async (req, res) => {
    try {
      const showtime = await Showtime.updateByShowtimeId(
        req.params.showtimeId,
        req.body || {}
      );
      if (!showtime) return res.status(404).json({ error: "SHOWTIME_NOT_FOUND" });
      return res.json(showtime);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
  });

  router.delete("/admin/showtimes/:showtimeId", admin, async (req, res) => {
    const showtime = await Showtime.updateByShowtimeId(req.params.showtimeId, {
      active: false,
    });
    if (!showtime) return res.status(404).json({ error: "SHOWTIME_NOT_FOUND" });
    return res.json(showtime);
  });

  router.use((error,_req,res,_next) => res.status(error.statusCode || 503).json({error:'CATALOG_UNAVAILABLE'}));
  return router;
}

module.exports = { createCatalogRouter };
