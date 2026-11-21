import { useEffect, useState } from "react";
import { bookingApi } from "../../services/apiClientFixed";
import { HoldCountdown } from "./HoldCountdown";

function isFinderCell(row, column, top, left) {
  const y = row - top;
  const x = column - left;
  if (y < 0 || y > 6 || x < 0 || x > 6) return null;
  return (
    y === 0 ||
    y === 6 ||
    x === 0 ||
    x === 6 ||
    (y >= 2 && y <= 4 && x >= 2 && x <= 4)
  );
}

function qrCellIsDark(row, column) {
  for (const [top, left] of [[0, 0], [0, 14], [14, 0]]) {
    const finderCell = isFinderCell(row, column, top, left);
    if (finderCell !== null) return finderCell;
  }
  return (row * 17 + column * 13 + row * column) % 7 < 3;
}

const mockQrCells = Array.from({ length: 21 * 21 }, (_, index) => ({
  index,
  dark: qrCellIsDark(Math.floor(index / 21), index % 21),
}));

export function MockPaymentPage() {
  const search = new URLSearchParams(window.location.search);
  const bookingId = search.get("bookingId") || "";
  const paymentRef = search.get("paymentRef") || "";
  const [booking, setBooking] = useState(null);
  const [method, setMethod] = useState("qr");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [holdExpired, setHoldExpired] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!bookingId) {
      setError("Không tìm thấy mã đơn thanh toán.");
      setLoading(false);
      return undefined;
    }

    let active = true;
    bookingApi
      .get(`/status/${encodeURIComponent(bookingId)}`)
      .then(({ data }) => {
        if (!active) return;
        if (data.paymentRef !== paymentRef || data.bookingStatus !== "PAYING") {
          setError("Đơn thanh toán không còn hợp lệ. Hãy kiểm tra mục vé.");
          return;
        }
        setBooking(data);
      })
      .catch(() => {
        if (active) {
          setError("Không tải được đơn hàng. Hãy đăng nhập lại rồi thử lại.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [bookingId, paymentRef]);

  useEffect(() => {
    if (!booking?.holdExpiresAt) return undefined;
    const updateExpiry = () => {
      setHoldExpired(new Date(booking.holdExpiresAt).getTime() <= Date.now());
    };
    updateExpiry();
    const timer = setInterval(updateExpiry, 1000);
    return () => clearInterval(timer);
  }, [booking?.holdExpiresAt]);

  async function finishSimulation(outcome) {
    setSubmitting(true);
    setError("");
    try {
      await bookingApi.post("/mock-payment", { bookingId, outcome });
      window.location.assign(
        `/?paymentReturn=1&bookingId=${encodeURIComponent(bookingId)}`,
      );
    } catch (apiError) {
      const code = apiError.response?.data?.error || "PAYMENT_FAILED";
      const messages = {
        HOLD_EXPIRED: "Hạn giữ ghế đã hết. Giao dịch mô phỏng không thu tiền.",
        PAYMENT_NOT_RETRYABLE: "Giao dịch này đã kết thúc. Vui lòng kiểm tra mục vé.",
      };
      setError(messages[code] || `Không thể hoàn tất mô phỏng (${code}).`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mock-payment-page">
      <div className="mock-payment-layout">
        <header className="mock-payment-header">
          <a className="mock-payment-brand" href="/">
            CINEMAX <span>CHECKOUT</span>
          </a>
          <div className="mock-secure-badge">MÔ PHỎNG</div>
        </header>

        <div className="mock-payment-disclaimer" role="note">
          Môi trường thanh toán mô phỏng — không kết nối ngân hàng, không trừ tiền.
        </div>

        {loading ? (
          <section className="mock-payment-card">
            <p>Đang tải thông tin đơn hàng...</p>
          </section>
        ) : error && !booking ? (
          <section className="mock-payment-card mock-payment-error">
            <h1>Không thể mở thanh toán</h1>
            <p>{error}</p>
            <a className="mock-secondary-button" href="/">
              Quay lại CineMax
            </a>
          </section>
        ) : booking ? (
          <section className="mock-payment-card">
            <div className="mock-payment-title">
              <p className="mock-eyebrow">ĐƠN ĐẶT VÉ</p>
              <h1>Hoàn tất thanh toán</h1>
              <p>Chọn phương thức mô phỏng để tiếp tục.</p>
            </div>

            <div className="mock-payment-columns">
              <div className="mock-order-summary">
                <h2>Thông tin đơn hàng</h2>
                <dl>
                  <div>
                    <dt>Phim</dt>
                    <dd>{booking.movieTitle}</dd>
                  </div>
                  <div>
                    <dt>Lịch chiếu</dt>
                    <dd>{booking.showtimeLabel}</dd>
                  </div>
                  <div>
                    <dt>Ghế</dt>
                    <dd>{booking.seatIds.join(", ")}</dd>
                  </div>
                  <div>
                    <dt>Mã giao dịch</dt>
                    <dd className="mock-reference">{paymentRef}</dd>
                  </div>
                </dl>
                <div className="mock-total">
                  <span>Tổng thanh toán</span>
                  <strong>{booking.totalAmount.toLocaleString("vi-VN")} ₫</strong>
                </div>
                <div className="mock-hold-countdown">
                  <HoldCountdown expiresAt={booking.holdExpiresAt} />
                </div>
              </div>

              <div className="mock-method-panel">
                <h2>Phương thức thanh toán</h2>
                <button
                  type="button"
                  className={`mock-method ${method === "qr" ? "selected" : ""}`}
                  onClick={() => setMethod("qr")}
                  aria-pressed={method === "qr"}
                >
                  <span className="mock-method-icon">QR</span>
                  <span>
                    <strong>Quét mã QR</strong>
                    <small>Mô phỏng thanh toán ngân hàng</small>
                  </span>
                  <span className="mock-radio" />
                </button>
                <button
                  type="button"
                  className={`mock-method ${method === "card" ? "selected" : ""}`}
                  onClick={() => setMethod("card")}
                  aria-pressed={method === "card"}
                >
                  <span className="mock-method-icon card-icon">▰</span>
                  <span>
                    <strong>Thẻ ngân hàng</strong>
                    <small>Demo — không nhập thông tin thẻ</small>
                  </span>
                  <span className="mock-radio" />
                </button>

                <div className="mock-instrument">
                  {method === "qr" ? (
                    <>
                      <div className="mock-qr" aria-label="Mã QR minh họa, không thể thanh toán">
                        {mockQrCells.map((cell) => (
                          <i
                            key={cell.index}
                            className={cell.dark ? "dark" : ""}
                          />
                        ))}
                        <span>DEMO</span>
                      </div>
                      <p>Mã QR minh họa, không dùng để chuyển khoản.</p>
                    </>
                  ) : (
                    <div className="mock-card-preview">
                      <span>CINEMAX PAY</span>
                      <strong>•••• &nbsp;•••• &nbsp;•••• &nbsp;0000</strong>
                      <small>THẺ DEMO · KHÔNG CÓ GIAO DỊCH THẬT</small>
                    </div>
                  )}
                </div>

                {error ? <p className="mock-inline-error">{error}</p> : null}
                {holdExpired ? (
                  <p className="mock-inline-error">
                    Ghế đã hết hạn giữ. Mô phỏng này sẽ không ghi nhận thanh toán.
                  </p>
                ) : null}

                <button
                  type="button"
                  className="mock-pay-button"
                  disabled={submitting || holdExpired}
                  onClick={() => finishSimulation("SUCCESS")}
                >
                  {submitting ? "Đang xử lý giao dịch..." : "Xác nhận thanh toán mô phỏng"}
                </button>
                <button
                  type="button"
                  className="mock-cancel-button"
                  disabled={submitting}
                  onClick={() => finishSimulation("CANCELLED")}
                >
                  Mô phỏng hủy giao dịch
                </button>
                <p className="mock-security-copy">
                  Không yêu cầu số thẻ, mã CVV, OTP hoặc chuyển khoản thật.
                </p>
              </div>
            </div>
          </section>
        ) : null}

        <footer className="mock-payment-footer">
          Màn hình demo phục vụ kiểm thử quy trình đặt vé CineMax.
        </footer>
      </div>
    </main>
  );
}
