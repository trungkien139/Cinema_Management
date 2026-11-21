import { useEffect, useState } from "react";
import { bookingApi } from "../../services/apiClientFixed";
import { HoldCountdown } from "./HoldCountdown";

export function PaymentModal({ booking, onClose }) {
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
    setSubmitting(true);
    setError("");

    try {
      const response = await bookingApi.post("/pay", {
        bookingId: booking.bookingId,
      });
      if (!response.data?.paymentUrl) {
        throw new Error("Payment gateway did not return a checkout URL.");
      }
      window.location.assign(response.data.paymentUrl);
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
            "VNPay Sandbox chưa được cấu hình thông tin merchant.",
          INTERNAL_SERVICE_SECRET_NOT_CONFIGURED:
            "Backend chưa cấu hình xác thực nội bộ cho thanh toán.",
          MOCK_PAYMENTS_DISABLED:
            "Chế độ thanh toán mô phỏng hiện không được bật.",
          HOLD_EXPIRED:
            "Thời gian giữ ghế đã hết. Vui lòng chọn ghế lại.",
          PAYMENT_NOT_RETRYABLE:
            "Giao dịch này không thể tiếp tục. Vui lòng chọn ghế và tạo đơn mới.",
          PAYMENT_INITIATION_FAILED:
            "Chưa thể tạo giao dịch mô phỏng. Vui lòng thử lại sau.",
          "42703":
            "Dữ liệu thanh toán trên máy chủ chưa sẵn sàng. Vui lòng thử lại sau.",
        };
        setError(
          messages[code] || "Không thể bắt đầu thanh toán. Vui lòng thử lại.",
        );
      }
    } finally {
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
        <p className="section-kicker">THANH TOÁN MÔ PHỎNG</p>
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
            <strong>Phương thức:</strong> Thanh toán mô phỏng
          </p>
          <HoldCountdown expiresAt={booking.holdExpiresAt} />
        </div>

        <div className="payment-provider-note">
          <strong>Thanh toán demo — không trừ tiền</strong>
          <span>
            Nhấn tiếp tục để mở màn hình thanh toán mô phỏng. Không kết nối ngân
            hàng, không cần nhập thông tin thẻ và không phát sinh giao dịch thật.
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
            : "Tiếp tục tới thanh toán mô phỏng"}
        </button>
        <p className="payment-security-note">
          Đơn chỉ được xác nhận sau khi hoàn tất bước mô phỏng tiếp theo.
        </p>
      </div>
    </div>
  );
}
