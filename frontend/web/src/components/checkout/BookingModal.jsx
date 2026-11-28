import { useEffect, useMemo, useRef, useState } from "react";
import { bookingApi, catalogApi, seatApi } from "../../services/apiClientFixed";
import { seatSocket } from "../../services/seatRealtime";
import { SeatPickerGrid } from "../seat-map/SeatPickerGrid";
import { PaymentModal } from "./PaymentModal";

const VN_TZ = "Asia/Ho_Chi_Minh";
const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const MONTHS = ["Th 1", "Th 2", "Th 3", "Th 4", "Th 5", "Th 6", "Th 7", "Th 8", "Th 9", "Th 10", "Th 11", "Th 12"];

// crypto.randomUUID only exists in secure contexts (HTTPS or localhost). The multihost
// edges are plain HTTP on Tailscale IPs, so fall back to getRandomValues (available everywhere).
function newIntentKey() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function dateKeyOf(value) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: VN_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}

function timeOf(value) {
  return new Date(value).toLocaleTimeString("vi-VN", {
    timeZone: VN_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function fullDateOf(value) {
  return new Date(value).toLocaleDateString("vi-VN", {
    timeZone: VN_TZ,
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function sessionOf(value) {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: VN_TZ,
      hour: "2-digit",
      hour12: false,
    }).format(new Date(value)),
  );
  if (hour < 11) return "Suất sáng";
  if (hour < 15) return "Suất chiều";
  if (hour < 19) return "Suất tối";
  return "Suất đêm";
}

function formatVnd(value) {
  return `${Number(value || 0).toLocaleString("vi-VN")} ₫`;
}

export function BookingModal({ movie, onClose }) {
  const [showtimes, setShowtimes] = useState([]);
  const [showtimeId, setShowtimeId] = useState("");
  const [activeDate, setActiveDate] = useState("");
  const [detail, setDetail] = useState(null);
  const [seatStates, setSeatStates] = useState({});
  const [selectedSeats, setSelectedSeats] = useState([]);
  const [pendingBooking, setPendingBooking] = useState(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const intentKey = useRef(newIntentKey());

  useEffect(() => {
    let active = true;
    catalogApi
      .get("/showtimes", { params: { movieId: movie.movieId } })
      .then(({ data }) => {
        if (!active) return;
        const items = [...(data.items || [])].sort(
          (a, b) => new Date(a.startsAt) - new Date(b.startsAt),
        );
        setShowtimes(items);
        const first = items[0];
        if (first) {
          setShowtimeId(first.showtimeId);
          setActiveDate(dateKeyOf(first.startsAt));
        } else {
          setError("Phim chưa có suất đang mở bán.");
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setError("Không tải được suất chiếu.");
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [movie.movieId]);

  useEffect(() => {
    if (!showtimeId) return undefined;
    let active = true;
    let generation = 0;
    setSelectedSeats([]);
    setDetail(null);
    setLoading(true);
    setError("");
    intentKey.current = newIntentKey();
    async function load() {
      const revision = ++generation;
      try {
        const [info, seats] = await Promise.all([
          catalogApi.get(`/showtimes/${showtimeId}`),
          seatApi.get(`/${showtimeId}`),
        ]);
        if (!active || revision !== generation) return;
        setDetail(info.data);
        setSeatStates(
          Object.fromEntries(seats.data.items.map((s) => [s.seatId, s])),
        );
        setError("");
      } catch {
        if (active) {
          setDetail(null);
          setError("Không tải được sơ đồ ghế. Vui lòng mở lại suất chiếu.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    const join = () => {
      seatSocket.emit("seat-room:join", showtimeId);
      load();
    };
    const update = (payload) => {
      if (payload.showtimeId !== showtimeId) return;
      // Snapshot includes all seat versions and avoids stale out-of-order event writes.
      load();
    };
    join();
    seatSocket.on("connect", join);
    seatSocket.on("seat.updated", update);
    return () => {
      active = false;
      seatSocket.emit("seat-room:leave", showtimeId);
      seatSocket.off("connect", join);
      seatSocket.off("seat.updated", update);
    };
  }, [showtimeId]);

  const dates = useMemo(() => {
    const map = new Map();
    for (const show of showtimes) {
      const key = dateKeyOf(show.startsAt);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(show);
    }
    return [...map.entries()];
  }, [showtimes]);

  const roomsForDate = useMemo(() => {
    const dayShows = dates.find(([key]) => key === activeDate)?.[1] || [];
    const byRoom = new Map();
    for (const show of dayShows) {
      const key = show.roomId || show.roomName || "room";
      if (!byRoom.has(key)) {
        byRoom.set(key, { roomId: key, roomName: show.roomName || "Phòng chiếu", cinemaName: show.cinemaName || "", items: [] });
      }
      byRoom.get(key).items.push(show);
    }
    return [...byRoom.values()];
  }, [dates, activeDate]);

  const todayKey = dateKeyOf(new Date());
  const tomorrowKey = dateKeyOf(new Date(Date.now() + 86400000));

  function dateLabel(key) {
    if (key === todayKey) return "Hôm nay";
    if (key === tomorrowKey) return "Ngày mai";
    const [y, m, d] = key.split("-").map(Number);
    const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
    return `${weekday} ${d}/${m}`;
  }

  const availableCount = useMemo(
    () =>
      Object.values(seatStates).filter(
        (seat) => (seat?.status || "").toUpperCase() === "AVAILABLE",
      ).length,
    [seatStates],
  );
  const soldOut = !!detail && Object.keys(seatStates).length > 0 && availableCount === 0;
  const pickerLocked = !!pendingBooking || submitting;

  async function confirmBooking() {
    if (busy.current || !detail || !selectedSeats.length) return;
    busy.current = true;
    setSubmitting(true);
    setError("");
    try {
      const { data } = await bookingApi.post(
        "/create",
        { showtimeId, seatIds: selectedSeats },
        { headers: { "Idempotency-Key": intentKey.current } },
      );
      setPendingBooking(data);
      setPaymentOpen(true);
    } catch (err) {
      setError(
        err.response?.data?.error || "Không thể giữ ghế. Vui lòng chọn lại.",
      );
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }
  async function discard() {
    if (busy.current) return;
    busy.current = true;
    setSubmitting(true);
    try {
      await bookingApi.delete(`/${pendingBooking.bookingId}`);
      setPendingBooking(null);
      setSelectedSeats([]);
      intentKey.current = newIntentKey();
    } catch {
      setError("Chưa hủy được đơn. Hãy kiểm tra mục vé.");
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-label="Đặt vé"
      aria-modal="true"
    >
      <div className="booking-modal">
        <button type="button" className="close-btn" onClick={onClose}>
          ×
        </button>
        <header className="booking-header">
          <img className="booking-poster" src={movie.poster} alt="" />
          <div>
            <p className="booking-eyebrow">ĐẶT VÉ XEM PHIM</p>
            <h2>{movie.title}</h2>
            <p className="booking-subtitle">Chọn ngày, chọn suất chiếu rồi chọn ghế ngồi.</p>
          </div>
        </header>

        <div className="booking-body">
          <aside className="showtime-picker">
            <p className="picker-caption">CHỌN NGÀY</p>
            <div className="date-tabs" role="tablist" aria-label="Chọn ngày chiếu">
              {dates.map(([key]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={activeDate === key}
                  className={`date-tab ${activeDate === key ? "active" : ""}`}
                  onClick={() => setActiveDate(key)}
                >
                  <span>{dateLabel(key)}</span>
                </button>
              ))}
            </div>

            <p className="picker-caption">SUẤT CHIẾU THEO PHÒNG</p>
            <div className="room-groups">
              {roomsForDate.map((room) => (
                <div className="room-group" key={room.roomId}>
                  <div className="room-group-head">
                    <strong>{room.roomName}</strong>
                    {room.cinemaName ? <span>{room.cinemaName}</span> : null}
                  </div>
                  <div className="time-chips">
                    {room.items.map((show) => {
                      const selected = show.showtimeId === showtimeId;
                      return (
                        <button
                          key={show.showtimeId}
                          type="button"
                          disabled={pickerLocked}
                          className={`time-chip ${selected ? "active" : ""}`}
                          onClick={() => setShowtimeId(show.showtimeId)}
                        >
                          <strong>{timeOf(show.startsAt)}</strong>
                          <small>{sessionOf(show.startsAt)}</small>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {!roomsForDate.length ? (
                <p className="picker-empty">Không có suất chiếu trong ngày này.</p>
              ) : null}
            </div>
          </aside>

          <section className="seat-panel" aria-label="Sơ đồ ghế">
            {loading ? <p className="seat-panel-loading" role="status">Đang tải ghế...</p> : null}
            {detail ? (
              <div className={`showtime-detail ${soldOut ? "is-sold-out" : ""}`}>
                <div className="showtime-detail-top">
                  <span className="session-tag">{sessionOf(detail.startsAt)}</span>
                  <strong className="showtime-time">{timeOf(detail.startsAt)}</strong>
                  <span className="showtime-date">{fullDateOf(detail.startsAt)}</span>
                </div>
                <div className="showtime-detail-meta">
                  <span>{detail.cinemaName} · {detail.roomName}</span>
                  <span>{formatVnd(detail.seatPrice)} / ghế</span>
                  {!loading && Object.keys(seatStates).length
                    ? <span className={soldOut ? "sold-out-text" : "available-text"}>
                        {soldOut ? "Đã hết vé" : `Còn ${availableCount} ghế`}
                      </span>
                    : null}
                </div>
              </div>
            ) : null}
            {detail ? (
              <>
                <SeatPickerGrid
                  seats={detail.seats.map((s) => s.seatId)}
                  seatStates={seatStates}
                  selectedSeats={selectedSeats}
                  onToggleSeat={(id, status) => {
                    if (pendingBooking || submitting || status !== "available")
                      return;
                    setSelectedSeats((old) =>
                      old.includes(id) ? old.filter((s) => s !== id) : [...old, id],
                    );
                    intentKey.current = newIntentKey();
                  }}
                />
                <div className="seat-legend">
                  <span><i className="legend-dot available" /> Còn trống</span>
                  <span><i className="legend-dot selected" /> Đang chọn</span>
                  <span><i className="legend-dot held" /> Đang giữ</span>
                  <span><i className="legend-dot booked" /> Đã bán</span>
                </div>
              </>
            ) : null}
            {soldOut ? (
              <p className="sold-out-notice" role="alert">
                Suất này đã hết vé. Vui lòng chọn giờ hoặc phòng khác.
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="error-text">
                {error}
              </p>
            ) : null}

            <footer className="booking-footer">
              <div className="booking-total">
                <span>Ghế đã chọn: <strong>{selectedSeats.length}</strong></span>
                <span className="booking-total-price">
                  Tổng tiền: <strong>{formatVnd(selectedSeats.length * (detail?.seatPrice || 0))}</strong>
                </span>
              </div>
              {!pendingBooking ? (
                <button
                  className="primary-btn confirm"
                  disabled={loading || !detail || soldOut || !selectedSeats.length || submitting}
                  onClick={confirmBooking}
                >
                  {submitting ? "Đang giữ ghế..." : "Xác nhận đặt vé"}
                </button>
              ) : (
                <>
                  <button
                    className="primary-btn confirm"
                    disabled={submitting}
                    onClick={() => setPaymentOpen(true)}
                  >
                    Tiếp tục thanh toán
                  </button>
                  <button className="booking-cancel" disabled={submitting} onClick={discard}>
                    Hủy đơn đang giữ
                  </button>
                </>
              )}
            </footer>
          </section>
        </div>
      </div>
      {pendingBooking && paymentOpen ? (
        <PaymentModal
          booking={pendingBooking}
          onClose={() => setPaymentOpen(false)}
        />
      ) : null}
    </div>
  );
}
