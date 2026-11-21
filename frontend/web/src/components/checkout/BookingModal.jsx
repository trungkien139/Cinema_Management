import { useEffect, useRef, useState } from "react";
import { bookingApi, catalogApi, seatApi } from "../../services/apiClientFixed";
import { seatSocket } from "../../services/seatRealtime";
import { SeatPickerGrid } from "../seat-map/SeatPickerGrid";
import { PaymentModal } from "./PaymentModal";

export function BookingModal({ movie, onClose }) {
  const [showtimes, setShowtimes] = useState([]);
  const [showtimeId, setShowtimeId] = useState("");
  const [detail, setDetail] = useState(null);
  const [seatStates, setSeatStates] = useState({});
  const [selectedSeats, setSelectedSeats] = useState([]);
  const [pendingBooking, setPendingBooking] = useState(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const intentKey = useRef(crypto.randomUUID());
  useEffect(() => {
    let active = true;
    catalogApi
      .get("/showtimes", { params: { movieId: movie.movieId } })
      .then(({ data }) => {
        if (!active) return;
        setShowtimes(data.items);
        setShowtimeId(data.items[0]?.showtimeId || "");
        if (!data.items.length) {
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
    intentKey.current = crypto.randomUUID();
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
      intentKey.current = crypto.randomUUID();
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
        <h2>{movie.title}</h2>
        <label>
          Suất chiếu
          <select
            aria-label="Suất chiếu"
            value={showtimeId}
            disabled={!!pendingBooking || submitting}
            onChange={(e) => setShowtimeId(e.target.value)}
          >
            {showtimes.map((s) => (
              <option key={s.showtimeId} value={s.showtimeId}>
                {new Date(s.startsAt).toLocaleString("vi-VN")} · {s.label}
              </option>
            ))}
          </select>
        </label>
        {loading ? <p role="status">Đang tải ghế...</p> : null}
        {detail ? (
          <>
            <p>
              {detail.cinemaName} · {detail.roomName}
            </p>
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
                intentKey.current = crypto.randomUUID();
              }}
            />
            <p>
              Tổng tiền:{" "}
              {(selectedSeats.length * detail.seatPrice).toLocaleString(
                "vi-VN",
              )}{" "}
              VND
            </p>
          </>
        ) : null}
        {error ? (
          <p role="alert" className="error-text">
            {error}
          </p>
        ) : null}
        {!pendingBooking ? (
          <button
            className="primary-btn"
            disabled={loading || !detail || !selectedSeats.length || submitting}
            onClick={confirmBooking}
          >
            Xác nhận đặt vé
          </button>
        ) : (
          <>
            <button
              className="primary-btn"
              disabled={submitting}
              onClick={() => setPaymentOpen(true)}
            >
              Tiếp tục thanh toán
            </button>
            <button disabled={submitting} onClick={discard}>
              Hủy đơn đang giữ
            </button>
          </>
        )}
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
