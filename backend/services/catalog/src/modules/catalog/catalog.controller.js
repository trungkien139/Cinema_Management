const express = require("express");
const crypto = require("crypto");
const { Movie, Event } = require("./catalog.model");
const Showtime = require("./showtime.model");
const { requireAdmin } = require("../../middleware/auth");

function createCatalogRouter(env) {
  const router = express.Router();

  router.get("/movies", async (_req, res) => {
    const items = await Movie.findActive();
    res.json({ items });
  });

  router.get("/events", async (_req, res) => {
    const items = await Event.findActive();
    res.json({ items });
  });

  router.get("/showtimes", async (req, res) => {
    const items = await Showtime.findActive({ movieId: req.query.movieId });
    res.json({ items });
  });

  const admin = requireAdmin(env);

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

  return router;
}

module.exports = { createCatalogRouter };
