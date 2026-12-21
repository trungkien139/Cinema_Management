const express = require("express");
const { pool } = require("../../config/db");
const { withLock, transaction } = require("../../../../../shared/transaction");
function createOperationsRouter(env={}) {
  const router = express.Router();
  router.post('/seat-overview',async(req,res)=>{
    try{
      const ids=require('../../../../../shared/inventory').validateShowtimeIds(req.body?.showtimeIds);
      const result=require('../../../../../shared/domains').enabled()
        ?await require('../../../../../shared/domains').call('seat','overview',{showtimeIds:ids},env)
        :await require('../../../../seat-management/src/modules/seat/overview').seatOverview(pool,ids,rows=>require('../../../../../shared/inventory').getShowtimeLayouts(pool,rows));
      res.json(result);
    }catch(error){res.status(error.statusCode||error.response?.status||503).json({error:error.response?.data?.error||error.message});}
  });
  router.get('/analytics',async(req,res)=>{
    try{res.json(await require('../../../../../shared/admin-analytics').getAnalytics(pool,req.query));}
    catch(error){res.status(error.statusCode||503).json({error:error.statusCode?error.message:'ANALYTICS_UNAVAILABLE'});}
  });
  router.get('/check-in/tickets',async(_req,res)=>{
    try{const owned=require('../../../../../shared/domains').enabled();const {rows}=await pool.query(`SELECT b.booking_id AS "bookingId",b.movie_title AS "movieTitle",b.seat_ids AS "seatIds",b.total_amount::float AS "totalAmount",b.checked_in_at AS "checkedInAt",u.full_name AS "customerName",${owned?'b.show_starts_at':'s.starts_at'} AS "startsAt",COALESCE(b.request_key,'') LIKE 'admin-sample-%' AS "isSample"
    FROM bookings b LEFT JOIN users u ON u.id::text=b.user_id::text ${owned?'':'LEFT JOIN showtimes s ON s.showtime_id=b.showtime_id'}
    WHERE b.booking_status='BOOKED' AND b.payment_status='PAID' ORDER BY b.created_at DESC LIMIT 30`);res.json({items:rows});}
    catch{res.status(503).json({error:'TICKETS_UNAVAILABLE'});}
  });
  router.post('/samples',async(_req,res)=>{
    try{res.json(await require('./sample-bookings').createSamples(env,pool));}
    catch(error){res.status(error.statusCode||503).json({error:error.code||error.message||'SAMPLES_UNAVAILABLE'});}
  });
  router.post("/check-in", async (req, res) => {
    const bookingId = req.body?.bookingId;
    if (typeof bookingId !== "string" || bookingId.length > 100)
      return res.status(400).json({ error: "BOOKING_ID_REQUIRED" });
    try {
      const result = await withLock(pool, `booking:${bookingId}`, () =>
        transaction(pool, async (db) => {
          const b = (
            await db.query(
              require("../../../../../shared/domains").enabled()
                ? `SELECT b.*,show_starts_at AS starts_at,show_ends_at AS ends_at FROM bookings b WHERE b.booking_id::text=$1 FOR UPDATE OF b`
                : `SELECT b.*, s.starts_at, s.ends_at FROM bookings b LEFT JOIN showtimes s ON s.showtime_id=b.showtime_id
          WHERE b.booking_id::text=$1 FOR UPDATE OF b`,
              [bookingId],
            )
          ).rows[0];
          let error;
          if (!b) error = "TICKET_NOT_FOUND";
          else if (b.booking_status !== "BOOKED" || b.payment_status !== "PAID")
            error = "TICKET_NOT_VALID";
          else if (b.checked_in_at) error = "TICKET_ALREADY_USED";
          else if (
            !b.starts_at ||
            new Date(b.starts_at).getTime() - 3600000 > Date.now() ||
            new Date(
              b.ends_at || new Date(b.starts_at).getTime() + 3 * 3600000,
            ) < new Date()
          )
            error = "OUTSIDE_CHECK_IN_WINDOW";
          if (!error)
            await db.query(
              "UPDATE bookings SET checked_in_at=NOW(),checked_in_by=$2,updated_at=NOW() WHERE booking_id::text=$1",
              [bookingId, req.user.sub],
            );
          await db.query(
            "INSERT INTO ticket_scans(booking_id,scanned_by,result) VALUES($1,$2,$3)",
            [bookingId, req.user.sub, error || "ACCEPTED"],
          );
          return error
            ? { error }
            : {
                ok: true,
                bookingId,
                movieTitle: b.movie_title,
                seatIds: b.seat_ids,
              };
        }),
      );
      res.status(result.error ? 409 : 200).json(result);
    } catch (error) {
      res.status(503).json({ error: error.message });
    }
  });
  router.get("/reports", async (req, res) => {
    const { from, to, movieId, roomId } = req.query;
    const valid = (value) =>
      !value ||
      (typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(Date.parse(value)) &&
        new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value);
    if (!valid(from) || !valid(to) || (from && to && from > to))
      return res.status(400).json({ error: "INVALID_REPORT_RANGE" });
    try {
      const ownership = require("../../../../../shared/domains").enabled();
      const { rows } = await pool.query(
        ownership
          ? `
        SELECT rs.showtime_id AS "showtimeId",rs.payload->>'movieId' AS "movieId",rs.payload->>'movieTitle' AS "movieTitle",
        rs.payload->>'roomId' AS "roomId",rs.payload->>'roomName' AS "roomName",rs.payload->>'cinemaName' AS "cinemaName",
        (rs.payload->>'startsAt')::timestamptz AS "startsAt",(rs.payload->>'capacity')::int AS capacity,
        COUNT(b.booking_id)::int AS bookings,
        COALESCE(SUM(cardinality(b.seat_ids)) FILTER(WHERE b.booking_status='BOOKED' AND b.payment_status='PAID'),0)::int AS "soldSeats",
        COALESCE(SUM(b.total_amount) FILTER(WHERE b.booking_status='BOOKED' AND b.payment_status='PAID'),0)::float AS revenue,
        COALESCE(SUM(b.total_amount) FILTER(WHERE b.payment_status='REFUNDED'),0)::float AS refunded
        FROM reporting_sessions rs LEFT JOIN bookings b ON b.showtime_id=rs.showtime_id AND COALESCE(b.request_key,'') NOT LIKE 'admin-sample-%'
        WHERE NOT rs.deleted
          AND ($1::text IS NULL OR (rs.payload->>'startsAt')::timestamptz>=($1::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
          AND ($2::text IS NULL OR (rs.payload->>'startsAt')::timestamptz<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
          AND ($3::text IS NULL OR rs.payload->>'movieId'=$3) AND ($4::text IS NULL OR rs.payload->>'roomId'=$4)
        GROUP BY rs.showtime_id ORDER BY "startsAt" DESC,rs.showtime_id`
          : `SELECT s.showtime_id AS "showtimeId",m.movie_id AS "movieId",m.title AS "movieTitle",
        r.room_id AS "roomId",r.name AS "roomName",r.cinema_name AS "cinemaName",s.starts_at AS "startsAt",
        (SELECT COUNT(*)::int FROM room_seats WHERE room_id=r.room_id) AS capacity,
        COUNT(b.booking_id)::int AS bookings,
        COALESCE(SUM(cardinality(b.seat_ids)) FILTER(WHERE b.booking_status='BOOKED' AND b.payment_status='PAID'),0)::int AS "soldSeats",
        COALESCE(SUM(b.total_amount) FILTER(WHERE b.booking_status='BOOKED' AND b.payment_status='PAID'),0)::float AS revenue,
        COALESCE(SUM(b.total_amount) FILTER(WHERE b.payment_status='REFUNDED'),0)::float AS refunded
        FROM showtimes s JOIN movies m ON m.movie_id=s.movie_id JOIN rooms r ON r.room_id=s.room_id
        LEFT JOIN bookings b ON b.showtime_id=s.showtime_id AND COALESCE(b.request_key,'') NOT LIKE 'admin-sample-%'
        WHERE ($1::text IS NULL OR s.starts_at>=($1::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
          AND ($2::text IS NULL OR s.starts_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
          AND ($3::text IS NULL OR s.movie_id=$3) AND ($4::text IS NULL OR s.room_id=$4)
        GROUP BY s.showtime_id,m.movie_id,r.room_id ORDER BY s.starts_at DESC,s.showtime_id`,
        [from || null, to || null, movieId || null, roomId || null],
      );
      res.json({
        ...(ownership
          ? {
              projection: {
                source: "catalog.sessions",
                ...((
                  await pool.query(
                    "SELECT last_version::text AS watermark,synced_at AS \"syncedAt\" FROM projection_offsets WHERE name='catalog.sessions'",
                  )
                ).rows[0] || { watermark: "0", syncedAt: null }),
              },
            }
          : {}),
        items: rows.slice(0, 500),
        truncated: rows.length > 500,
        totals: rows.reduce(
          (a, row) => ({
            revenue: a.revenue + row.revenue,
            refunded: a.refunded + row.refunded,
            soldSeats: a.soldSeats + row.soldSeats,
          }),
          { revenue: 0, refunded: 0, soldSeats: 0 },
        ),
      });
    } catch (error) {
      res.status(503).json({ error: error.message });
    }
  });
  return router;
}
module.exports = { createOperationsRouter };
