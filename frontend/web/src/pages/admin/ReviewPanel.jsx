import {sampleReview} from "./adminSamples";
import { useEffect, useState } from "react";
import { bookingApi } from "../../services/apiClientFixed";
export function ReviewPanel() {
  const [preview,setPreview]=useState(false),[refundRef,setRefundRef]=useState(''),[evidence,setEvidence]=useState('');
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
      return true;
    } catch (e) {
      setError(e.response?.data?.error || "Thao tác thất bại");
      return false;
    } finally {
      setBusy(false);
    }
  }
  const shown=preview?sampleReview():data;
  return (
    <section className="admin-panel">
      <div className="admin-section-heading"><div><h2>Đối soát giao dịch và thông báo</h2><p>Kiểm tra giao dịch cần xử lý và trạng thái gửi vé cho khách hàng.</p></div>
      <button disabled={busy} onClick={load}>
        Làm mới đối soát
      </button></div>
      {error ? <p className="admin-notice error-text" role="alert">{error}</p> : null}
      <div className="admin-row-actions"><button type="button" onClick={()=>setPreview(v=>!v)}>{preview?'Đóng dữ liệu mẫu':'Xem 3 giao dịch mẫu'}</button></div>
      {preview?<p className="admin-sample-banner" role="status">Dữ liệu minh họa giao diện, không phải giao dịch đã phát sinh. Không cộng vào doanh thu và không có thao tác xác nhận tài chính.</p>:null}
      <h3>Giao dịch gần đây</h3><p className="admin-field-hint">Hiển thị cả giao dịch thành công; các trường hợp cần xử lý nằm ở mục bên dưới.</p>
      <div className="admin-table-wrap"><table><thead><tr><th>Mã thanh toán</th><th>Mã đặt vé</th><th>Nhà cung cấp</th><th>Số tiền</th><th>Trạng thái</th><th>Cập nhật</th></tr></thead><tbody>{shown?.history?.map(p=><tr key={p.payment_ref}><td>{p.payment_ref}</td><td>{p.booking_id}</td><td>{p.provider}</td><td>{Number(p.amount).toLocaleString('vi-VN')} ₫</td><td><span className="admin-status">{{PAID:'Đã thanh toán',PENDING:'Chưa thanh toán',REFUNDED:'Đã hoàn tiền',REFUND_PENDING:'Chờ hoàn tiền',PROCESSING:'Đang xử lý',REVIEW:'Cần đối soát',FAILED:'Thất bại'}[p.status]||p.status}</span></td><td>{new Date(p.updated_at).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})}</td></tr>)}</tbody></table></div>
      {shown&&!shown.history?.length?<p className="admin-empty">Chưa có giao dịch. Vé mẫu tạo ở mục Kiểm vé sẽ xuất hiện tại đây khi thanh toán hoàn tất.</p>:null}
      <h3>Giao dịch cần đối soát</h3>
      {shown && !shown.payments.length ? <p className="admin-empty">Không có giao dịch cần đối soát.</p> : null}
      {!shown && !error ? <p role="status">Đang tải dữ liệu đối soát…</p> : null}
      {shown?.payments.map((p) => (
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
              onClick={() => {setRefundRef(p.payment_ref);setEvidence('');}}
            >
              Đã xác minh hoàn tiền
            </button>
          ) : null}
        </article>
      ))}
      {refundRef&&!preview?<form className="admin-refund-form" onSubmit={async e=>{e.preventDefault();if(await action('verified-refund',{paymentRef:refundRef,evidence}))setRefundRef('');}}><strong>Xác nhận chứng từ hoàn tiền: {refundRef}</strong><label htmlFor="refund-evidence">Mã chứng từ và nội dung đối chiếu</label><textarea id="refund-evidence" required minLength={10} maxLength={2000} placeholder="Ví dụ: Mã chứng từ HT-20261130-001; số tiền, thời điểm và kết quả đã kiểm tra tại nhà cung cấp." value={evidence} onChange={e=>setEvidence(e.target.value)}/><div className="admin-row-actions"><button disabled={busy}>Xác nhận đã đối chiếu</button><button type="button" onClick={()=>setRefundRef('')}>Hủy</button></div></form>:null}
      <h3>Tác vụ xử lý đơn</h3>
      {shown && !shown.jobs.length ? <p className="admin-empty">Không có tác vụ cần xử lý.</p> : null}
      {shown?.jobs.map((j) => (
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
      {shown && !shown.outbox.length ? <p className="admin-empty">Không có sự kiện cần gửi lại.</p> : null}
      {shown?.outbox.map((e) => (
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
      {shown && !shown.notifications.length ? <p className="admin-empty">Chưa có thông báo trong danh sách đối soát.</p> : null}
      {shown?.notifications.map((n) => (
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
