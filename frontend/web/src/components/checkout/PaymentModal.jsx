import { useEffect, useRef, useState } from "react";
import { bookingApi } from "../../services/apiClientFixed";
import { HoldCountdown } from "./HoldCountdown";

export function PaymentModal({ booking, onClose }) {
  const busy = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [holdExpired, setHoldExpired] = useState(false);

  useEffect(() => {
    const updateExpiry = () => {
      setHoldExpired(
        !booking.holdExpiresAt ||
          new Date(booking.holdExpiresAt).getTime() <= Date.now(),
      );
    };
    updateExpiry();
    const timer = setInterval(updateExpiry, 1000);
    return () => clearInterval(timer);
  }, [booking.holdExpiresAt]);

  async function confirmPayment() {
    if (busy.current || holdExpired) return;
    busy.current = true;
    setSubmitting(true);
    setError("");

    try {
      const response = await bookingApi.post("/pay", {
        bookingId: booking.bookingId,
      });
      if (!response.data?.paymentUrl) {
        throw new Error("Payment gateway did not return a checkout URL.");
      }
      // The mock checkout lives on this web app. Stay on the edge the user opened
      // (B or C) instead of FRONTEND_URL, so login (localStorage is per origin) and
      // failover keep working. Real providers (VNPay) keep their absolute URL.
      const target = new URL(response.data.paymentUrl, window.location.origin);
      window.location.assign(
        target.pathname === "/mock-payment"
          ? `${target.pathname}${target.search}`
          : target.toString(),
      );
    } catch (apiError) {
      if (!apiError.response) {
        setError(apiError.message || "Cannot connect to booking service.");
      } else {
        const code =
          apiError.response.data?.error?.error ||
          apiError.response.data?.error ||
          "PAYMENT_FAILED";
        const messages = {
          VNPAY_NOT_CONFIGURED:
            "Phương thức thanh toán hiện chưa sẵn sàng.",
          INTERNAL_SERVICE_SECRET_NOT_CONFIGURED:
            "Không thể kết nối dịch vụ thanh toán. Vui lòng thử lại sau.",
          MOCK_PAYMENTS_DISABLED:
            "Thanh toán hiện chưa khả dụng. Vui lòng thử lại sau.",
          HOLD_EXPIRED:
            "Thời gian giữ ghế đã hết. Vui lòng chọn ghế lại.",
          PAYMENT_NOT_RETRYABLE:
            "Giao dịch này không thể tiếp tục. Vui lòng chọn ghế và tạo đơn mới.",
          PAYMENT_INITIATION_FAILED:
            "Chưa thể tạo giao dịch. Vui lòng thử lại sau.",
          "42703":
            "Dữ liệu thanh toán trên máy chủ chưa sẵn sàng. Vui lòng thử lại sau.",
        };
        setError(
          messages[code] || "Không thể bắt đầu thanh toán. Vui lòng thử lại.",
        );
      }
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="payment-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="close-btn" onClick={onClose}>
          x
        </button>
        <p className="section-kicker">THANH TOÁN</p>
        <h2>Xác nhận đặt vé</h2>
        <div className="payment-summary">
          <p>
            <strong>Phim:</strong> {booking.movieTitle}
          </p>
          <p>
            <strong>Suất chiếu:</strong> {booking.showtimeLabel}
          </p>
          <p>
            <strong>Ghế:</strong> {booking.seatIds.join(", ")}
          </p>
          <p>
            <strong>Tổng tiền:</strong>{" "}
            {booking.totalAmount.toLocaleString("vi-VN")} VND
          </p>
          <p>
            <strong>Phương thức:</strong> QR hoặc thẻ ngân hàng
          </p>
          <HoldCountdown expiresAt={booking.holdExpiresAt} />
        </div>

        <div className="payment-provider-note">
          <strong>Hoàn tất thanh toán</strong>
          <span>
            Chọn phương thức thanh toán ở bước tiếp theo và hoàn tất giao dịch
            trước khi thời gian giữ ghế kết thúc.
          </span>
        </div>

        {error ? <p className="error-text">{error}</p> : null}
        {holdExpired ? (
          <p className="error-text">
            Ghế đã hết hạn giữ. Vui lòng chọn ghế lại trước khi thanh toán.
          </p>
        ) : null}

        <button
          type="button"
          className="primary-btn confirm pay-btn"
          disabled={submitting || holdExpired}
          onClick={confirmPayment}
        >
          {submitting
            ? "Đang mở thanh toán..."
            : "Tiếp tục thanh toán"}
        </button>
        <p className="payment-security-note">
          Đơn đặt vé được xác nhận sau khi thanh toán thành công.
        </p>
      </div>
    </div>
  );
}
