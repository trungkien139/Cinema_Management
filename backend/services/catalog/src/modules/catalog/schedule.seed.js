const crypto = require("crypto");

// Seed/top-up schedule: several rooms, many showtimes across the next days,
// never overlapping inside the same room (mirrors real cinema schedules).
const TIME_ZONE = "Asia/Ho_Chi_Minh";
const DAY_SLOTS = [9 * 60, 13 * 60, 17 * 60, 21 * 60]; // minutes after VN midnight
const TURNOVER_MINUTES = 15;
const HORIZON_DAYS = 14;

const ROOM_DEFS = [
  {
    roomId: "room-main",
    name: "Phòng 1",
    rows: ["A", "B", "C", "D", "E"],
    seatsPerRow: 10,
    seatPrice: 120000,
  },
  {
    roomId: "room-vip",
    name: "Phòng 2 - VIP",
    rows: ["A", "B", "C", "D"],
    seatsPerRow: 10,
    seatPrice: 150000,
  },
  {
    roomId: "room-premiere",
    name: "Phòng 3 - Premier",
    rows: ["A", "B", "C", "D", "E", "F", "G", "H"],
    seatsPerRow: 10,
    seatPrice: 180000,
  },
];

function vnDateParts(now) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type) => parts.find((p) => p.type === type).value;
  return { year: part("year"), month: part("month"), day: part("day") };
}

function vnMidnightMs(now, addDays = 0) {
  const { year, month, day } = vnDateParts(now);
  return new Date(`${year}-${month}-${day}T00:00:00+07:00`).getTime() + addDays * 86400000;
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd + TURNOVER_MINUTES * 60000 && bStart < aEnd + TURNOVER_MINUTES * 60000;
}

async function ensureRooms(db) {
  const rooms = [];
  for (const def of ROOM_DEFS) {
    const inserted = await db.query(
      `INSERT INTO rooms(room_id, cinema_name, name, active) VALUES($1,'CineMax',$2,TRUE)
       ON CONFLICT(room_id) DO NOTHING RETURNING room_id`,
      [def.roomId, def.name],
    );
    if (inserted.rowCount) {
      const seatIds = [];
      for (const row of def.rows) {
        for (let n = 1; n <= def.seatsPerRow; n += 1) seatIds.push(`${row}${n}`);
      }
      await db.query(
        "INSERT INTO room_seats(room_id, seat_id) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING",
        [def.roomId, seatIds],
      );
    }
    const room = (
      await db.query("SELECT room_id, name, cinema_name, active FROM rooms WHERE room_id=$1", [def.roomId])
    ).rows[0];
    if (room) rooms.push({ ...room, ...def });
  }
  return rooms;
}

function movieMinutes(movie) {
  const minutes = Number.parseInt(movie.duration, 10);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : 180;
}

function loadOccupied(db, now) {
  return db
    .query(
      `SELECT room_id, starts_at, COALESCE(ends_at, starts_at + INTERVAL '3 hours') AS ends_at
       FROM showtimes WHERE active AND starts_at > $1`,
      [now],
    )
    .then(({ rows }) => {
      const occupied = new Map();
      for (const row of rows) {
        const list = occupied.get(row.room_id) || [];
        list.push({ start: +new Date(row.starts_at), end: +new Date(row.ends_at) });
        occupied.set(row.room_id, list);
      }
      return occupied;
    });
}

function createPlanner({ rooms, occupied, now, days = HORIZON_DAYS }) {
  const earliest = now.getTime() + 30 * 60000;
  function tryPlace(movie, roomOrder, dayOffset, preferredSlot = null) {
    const minutes = movieMinutes(movie);
    const slotOrder = preferredSlot == null
      ? [...DAY_SLOTS.keys()]
      : [...DAY_SLOTS.keys()].sort((a, b) => ((a - preferredSlot + 4) % 4) - ((b - preferredSlot + 4) % 4));
    for (const slotIndex of slotOrder) {
      const start = vnMidnightMs(now, dayOffset) + DAY_SLOTS[slotIndex] * 60000;
      const end = start + minutes * 60000;
      if (start < earliest) continue;
      for (const room of roomOrder) {
        const busy = occupied.get(room.roomId) || [];
        if (busy.some((iv) => overlaps(start, end, iv.start, iv.end))) continue;
        const list = occupied.get(room.roomId) || [];
        list.push({ start, end });
        occupied.set(room.roomId, list);
        const hh = String(Math.floor(DAY_SLOTS[slotIndex] / 60)).padStart(2, "0");
        const mm = String(DAY_SLOTS[slotIndex] % 60).padStart(2, "0");
        return {
          movie,
          room,
          startsAt: new Date(start),
          endsAt: new Date(end),
          label: `${hh}:${mm}`,
        };
      }
    }
    return null;
  }

  function findDay(movie, dayOffset, preferredSlot, roomOrder) {
    for (let d = dayOffset; d < days; d += 1) {
      const placed = tryPlace(movie, roomOrder, d, preferredSlot);
      if (placed) return placed;
    }
    return null;
  }

  return { tryPlace, findDay, occupied };
}

function roomOrderFor(rooms, seed) {
  const order = [...rooms];
  const shift = ((seed % order.length) + order.length) % order.length;
  return [...order.slice(shift), ...order.slice(0, shift)];
}

// mode "catalog": spread every movie over the horizon like a real weekly schedule.
// mode "topup": only add showings for movies that requested `count` extra sessions.
async function planShowtimes(db, { movies, rooms, now, mode, requests = null }) {
  const occupied = await loadOccupied(db, now);
  const planner = createPlanner({ rooms, occupied, now });
  const plan = [];

  if (mode === "catalog") {
    for (let day = 0; day < HORIZON_DAYS; day += 1) {
      for (const [index, movie] of movies.entries()) {
        // Each movie plays on roughly 7 of 14 days, staggered per title.
        if ((index + day * 7) % 10 >= 5) continue;
        const placed = planner.findDay(movie, day, (index + day) % DAY_SLOTS.length, roomOrderFor(rooms, index + day));
        if (placed) plan.push(placed);
      }
    }
  } else {
    for (const [requestIndex, request] of (requests || []).entries()) {
      const movie = movies.find((m) => m.movieId === request.movieId || m.movie_id === request.movieId);
      if (!movie) continue;
      for (let k = 0; k < request.count; k += 1) {
        const placed = planner.findDay(
          movie,
          (requestIndex + k) % 3,
          (requestIndex + k) % DAY_SLOTS.length,
          roomOrderFor(rooms, requestIndex + k),
        );
        if (placed) plan.push(placed);
      }
    }
  }
  return plan;
}

async function insertPlanned(db, plan) {
  let inserted = 0;
  for (const item of plan) {
    const result = await db.query(
      `INSERT INTO showtimes(showtime_id,movie_id,movie_title,showtime_key,label,starts_at,ends_at,seat_price,room_id,active)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,TRUE)
       ON CONFLICT(showtime_id) DO NOTHING`,
      [
        crypto.randomUUID(),
        item.movie.movieId || item.movie.movie_id,
        item.movie.title,
        item.movie.showtimeKey || item.movie.showtime_key,
        item.label,
        item.startsAt,
        item.endsAt,
        item.room.seatPrice,
        item.room.roomId || item.room.room_id,
      ],
    );
    inserted += result.rowCount;
  }
  return inserted;
}

async function ensureRoomsAndPlan(db, options) {
  const rooms = await ensureRooms(db);
  const usable = rooms.filter((room) => room.active);
  if (!usable.length) throw new Error("NO_ACTIVE_ROOM_FOR_SCHEDULE");
  const plan = await planShowtimes(db, { ...options, rooms: usable });
  const inserted = await insertPlanned(db, plan);
  return { rooms: usable.length, planned: plan.length, inserted };
}

// Top-up for existing databases: every active movie gets at least `minFuture`
// upcoming showings inside the horizon, without touching existing sessions.
async function topUpShowtimes(db, { minFuture = 3, days = HORIZON_DAYS, now = new Date() } = {}) {
  const rooms = await ensureRooms(db);
  const usable = rooms.filter((room) => room.active);
  if (!usable.length) throw new Error("NO_ACTIVE_ROOM_FOR_SCHEDULE");

  const { rows: movies } = await db.query(
    "SELECT * FROM movies WHERE active ORDER BY display_order, created_at",
  );
  const { rows: counts } = await db.query(
    `SELECT s.movie_id, COUNT(*)::int AS future
     FROM showtimes s JOIN rooms r ON r.room_id = s.room_id
     WHERE s.active AND r.active AND s.starts_at > $1
     GROUP BY s.movie_id`,
    [now],
  );
  const futureByMovie = new Map(counts.map((row) => [row.movie_id, row.future]));
  const requests = movies
    .map((movie) => ({ movieId: movie.movie_id, count: Math.max(0, minFuture - (futureByMovie.get(movie.movie_id) || 0)) }))
    .filter((request) => request.count > 0);
  if (!requests.length) return { rooms: usable.length, planned: 0, inserted: 0, moviesNeeding: 0 };

  const occupied = await loadOccupied(db, now);
  const planner = createPlanner({ rooms: usable, occupied, now, days });
  const plan = [];
  requests.forEach((request, requestIndex) => {
    const movie = movies.find((m) => m.movie_id === request.movieId);
    for (let k = 0; k < request.count; k += 1) {
      const placed = planner.findDay(
        movie,
        requestIndex % days,
        (requestIndex + k) % DAY_SLOTS.length,
        roomOrderFor(usable, requestIndex + k),
      );
      if (placed) plan.push(placed);
    }
  });
  const inserted = await insertPlanned(db, plan);
  return { rooms: usable.length, planned: plan.length, inserted, moviesNeeding: requests.length };
}

module.exports = { ensureRooms, planShowtimes, insertPlanned, topUpShowtimes, ROOM_DEFS, HORIZON_DAYS };
