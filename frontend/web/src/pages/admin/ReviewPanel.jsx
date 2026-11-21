import { useEffect, useState } from "react";
import { bookingApi } from "../../services/apiClientFixed";
export function ReviewPanel() {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function load() {
    try {
      setError("");
      setData((await bookingApi.get("/admin/review")).data);
    } catch {
      setError("Không tải được dữ liệu đối soát.");
    }
  }
  useEffect(() => {
    load();
  }, []);
  async function action(path, body) {
    setBusy(true);
    setError("");
    try {
      await bookingApi.post(`/admin/review/${path}`, body);
      await load();
    } catch (e) {
      setError(e.response?.data?.error || "Thao tác thất bại");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="admin-panel">
      <div className="admin-section-heading"><div><h2>Đối soát giao dịch và thông báo</h2><p>Kiểm tra giao dịch cần xử lý và trạng thái gửi vé cho khách hàng.</p></div>
      <button disabled={busy} onClick={load}>
        Làm mới đối soát
      </button></div>
      {error ? <p className="admin-notice error-text" role="alert">{error}</p> : null}
      <h3>Giao dịch cần đối soát</h3>
      {data && !data.payments.length ? <p className="admin-empty">Không có giao dịch cần đối soát.</p> : null}
      {!data && !error ? <p role="status">Đang tải dữ liệu đối soát…</p> : null}
      {data?.payments.map((p) => (
        <article className="admin-review-record" key={p.payment_ref}>
          <p>
            {p.booking_id} · {p.provider} · {p.status} · {p.amount} VND
          </p>
          <button
            disabled={busy}
            onClick={() => action("retry", { bookingId: p.booking_id })}
          >
            Đối soát lại
          </button>
          {["REFUND_PENDING", "REVIEW"].includes(p.status) ? (
            <button
              disabled={busy}
              onClick={() => {
                const evidence = window.prompt(
                  "Chỉ xác nhận sau khi đã kiểm tra hoàn tiền tại nhà cung cấp. Nhập mã chứng từ và ghi chú (ít nhất 10 ký tự):",
                );
                if (evidence)
                  action("verified-refund", {
                    paymentRef: p.payment_ref,
                    evidence,
                  });
              }}
            >
              Đã xác minh hoàn tiền
            </button>
          ) : null}
        </article>
      ))}
      <h3>Tác vụ xử lý đơn</h3>
      {data && !data.jobs.length ? <p className="admin-empty">Không có tác vụ cần xử lý.</p> : null}
      {data?.jobs.map((j) => (
        <div className="admin-review-record" key={j.booking_id}>
          {j.booking_id} · {j.status} · {j.attempts} lần · {j.last_error}
          <button
            disabled={busy}
            onClick={() => action("retry", { bookingId: j.booking_id })}
          >
            Thử lại tác vụ
          </button>
        </div>
      ))}
      <h3>Sự kiện cần gửi lại</h3>
      {data && !data.outbox.length ? <p className="admin-empty">Không có sự kiện cần gửi lại.</p> : null}
      {data?.outbox.map((e) => (
        <div className="admin-review-record" key={e.event_id}>
          {e.event_id} · {e.status} · {e.last_error}
          <button
            disabled={busy}
            onClick={() => action("retry", { eventId: e.event_id })}
          >
            Gửi lại sự kiện
          </button>
        </div>
      ))}
      <h3>Thông báo khách hàng</h3>
      {data && !data.notifications.length ? <p className="admin-empty">Chưa có thông báo trong danh sách đối soát.</p> : null}
      {data?.notifications.map((n) => (
        <div className="admin-review-record" key={n.event_id}>
          {n.recipient} · {n.status} · {n.last_error}
          {n.status !== "SENT" ? (
            <button
              disabled={busy}
              onClick={() => action("retry", { notificationId: n.event_id })}
            >
              Gửi lại email
            </button>
          ) : null}
        </div>
      ))}
    </section>
  );
}
