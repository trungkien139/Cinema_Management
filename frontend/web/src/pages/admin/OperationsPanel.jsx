import {sampleTickets} from "./adminSamples";
import { useEffect, useState } from "react";
import { bookingApi, catalogApi } from "../../services/apiClientFixed";
import { overlappingShowtimes, showtimeRange } from "./showtimeSchedule";
const emptyRoom = {
  name: "",
  cinemaName: "CineMax",
  seats: "A1,A2,A3,A4,A5,A6,A7,A8,A9,A10",
  active: true,
};
const emptyShow = {
  movieId: "",
  roomId: "",
  label: "",
  startsAt: "",
  endsAt: "",
  seatPrice: 120000,
};
export function OperationsPanel({ movies, onChanged, activeSection = "rooms", seatOverview = {}, onArchiveShowtime }) {
  const [rooms, setRooms] = useState([]),
    [shows, setShows] = useState([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [roomForm, setRoomForm] = useState(emptyRoom),
    [editingRoom, setEditingRoom] = useState("");
  const [showForm, setShowForm] = useState(emptyShow),
    [editingShow, setEditingShow] = useState("");
  const scheduleConflicts = overlappingShowtimes(shows, showForm, editingShow);
  const [tickets,setTickets]=useState([]),[preview,setPreview]=useState(false),[ticketError,setTicketError]=useState('');
  async function loadTickets(){try{setTickets((await bookingApi.get('/admin/check-in/tickets')).data.items);setTicketError('');}catch{setTicketError('Chưa tải được danh sách vé. Kiểm tra kết nối hoặc xem dữ liệu mẫu.');}}
  useEffect(()=>{if(activeSection==='checkin')loadTickets();},[activeSection]);
  const [ticket, setTicket] = useState(""),
    [scan, setScan] = useState(null),
    [report, setReport] = useState(null);
  const [filters, setFilters] = useState({
    from: "",
    to: "",
    movieId: "",
    roomId: "",
  });
  async function load() {
    try {
      const [r, s] = await Promise.all([
        catalogApi.get("/admin/rooms"),
        catalogApi.get("/admin/showtimes"),
      ]);
      setRooms(r.data.items);
      setShows(s.data.items);
    } catch {
      setError("Không tải được phòng và suất chiếu.");
    }
  }
  useEffect(() => {
    load();
  }, []);
  async function perform(work) {
    setBusy(true);
    setError("");
    try {
      await work();
      await load();
      await onChanged?.();
    } catch (e) {
      const code=e.response?.data?.error;
      setError({ROOM_SCHEDULE_OVERLAP:'Phòng đã có suất chiếu trong khoảng thời gian này. Chọn phòng khác hoặc đổi giờ bắt đầu/kết thúc. Suất mới có thể bắt đầu ngay khi suất trước kết thúc.',INVALID_SHOWTIME_RANGE:'Giờ kết thúc phải sau giờ bắt đầu; một suất chiếu không được dài quá 8 giờ.',SHOWTIME_IN_PAST:'Giờ bắt đầu suất mới phải ở tương lai.',SHOWTIME_HAS_BOOKINGS:'Suất này đã có đặt vé hoặc giữ ghế, không thể thay đổi phòng, phim, thời gian hoặc giá vé.',ROOM_OR_MOVIE_NOT_AVAILABLE:'Phòng hoặc phim không còn hoạt động. Vui lòng chọn lại.',SERVICE_NOT_READY:'Cụm dữ liệu chưa sẵn sàng. Bật Docker/Tailscale trên B/C trước khi tạo vé mẫu.',SAMPLES_REQUIRE_MOCK_PAYMENT:'Chỉ tạo vé mẫu khi thanh toán mock đang bật.',SAMPLE_REQUIRES_FUTURE_SHOW_AND_AVAILABLE_SEAT:'Cần có suất chiếu tương lai và ghế trống để tạo vé mẫu.',SAMPLES_REQUIRE_OWNED_GMAIL_SMTP:'Cần cấu hình Gmail SMTP của dự án để nhận thông báo mẫu.'}[code]||code||e.message||'Thao tác thất bại');
      if (code === 'ROOM_SCHEDULE_OVERLAP') await load();
    } finally {
      setBusy(false);
    }
  }
  function field(form, set, name, label, type = "text") {
    return (
      <label key={name}>
        {label}
        <input
          aria-label={label}
          placeholder={{name:'Ví dụ: Phòng 01',cinemaName:'Ví dụ: CineMax Hà Đông',seats:'Ví dụ: A1,A2,A3,B1,B2,B3',label:'Ví dụ: 19:30 · Phụ đề',seatPrice:'Ví dụ: 120000'}[name]||'Chọn '+label.toLowerCase()}
          type={type}
          required
          value={form[name]}
          onChange={(e) => set({ ...form, [name]: e.target.value })}
        />
      </label>
    );
  }
  const localDate = (value) => {
    const d = new Date(value);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  };
  return (
    <section className="admin-panel admin-operations">
      {error ? <p className="admin-notice error-text" role="alert">{error}</p> : null}
      <div hidden={activeSection !== "rooms"}>
      <div className="admin-section-heading"><div><h2>Phòng và sơ đồ ghế</h2><p>Thiết lập phòng chiếu, sức chứa và trạng thái hoạt động.</p></div><span className="admin-status">{rooms.length} phòng</span></div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          perform(async () => {
            const body = {
              name: roomForm.name,
              cinemaName: roomForm.cinemaName,
              active: roomForm.active,
              ...(!editingRoom
                ? { seatIds: roomForm.seats.split(",").map((s) => s.trim()) }
                : {}),
            };
            if (editingRoom)
              await catalogApi.patch(`/admin/rooms/${editingRoom}`, body);
            else await catalogApi.post("/admin/rooms", body);
            setEditingRoom("");
            setRoomForm(emptyRoom);
          });
        }}
      >
        {field(roomForm, setRoomForm, "name", "Tên phòng")}
        {field(roomForm, setRoomForm, "cinemaName", "Tên rạp")}
        {!editingRoom
          ? field(
              roomForm,
              setRoomForm,
              "seats",
              "Danh sách ghế (phân cách dấu phẩy)",
            )
          : null}
        <label>
          <input
            type="checkbox"
            checked={roomForm.active}
            onChange={(e) =>
              setRoomForm({ ...roomForm, active: e.target.checked })
            }
          />
          Đang hoạt động
        </label>
        <button disabled={busy} type="submit">
          {editingRoom ? "Lưu phòng" : "Thêm phòng"}
        </button>
        {editingRoom ? (
          <button
            type="button"
            onClick={() => {
              setEditingRoom("");
              setRoomForm(emptyRoom);
            }}
          >
            Bỏ chỉnh sửa phòng
          </button>
        ) : null}
      </form>
      <h3 className="admin-list-heading">Danh sách phòng</h3>
      {rooms.map((r) => (
        <div className="admin-operation-row" key={r.roomId}>
          {r.cinemaName} · {r.name} · {r.seats.length} ghế ·{" "}
          {r.active ? "Mở" : "Ẩn"}{" "}
          <button
            onClick={() => {
              setEditingRoom(r.roomId);
              setRoomForm({
                ...r,
                seats: r.seats.map((s) => s.seatId).join(","),
              });
            }}
          >
            Sửa phòng {r.name}
          </button>
        </div>
      ))}
      {!rooms.length ? <p className="admin-empty">Chưa có phòng chiếu. Thêm phòng để tạo lịch chiếu.</p> : null}
      </div>
      <div hidden={activeSection !== "showtimes"}>
      <div className="admin-section-heading"><div><h2>Tạo và chỉnh sửa suất chiếu</h2><p>Chọn phim, phòng chiếu, thời gian và giá vé.</p></div><span className="admin-status">{shows.length} suất</span></div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          perform(async () => {
            const body = {
              ...showForm,
              startsAt: new Date(showForm.startsAt).toISOString(),
              endsAt: new Date(showForm.endsAt).toISOString(),
              seatPrice: Number(showForm.seatPrice),
            };
            if (editingShow)
              await catalogApi.patch(`/admin/showtimes/${editingShow}`, body);
            else await catalogApi.post("/admin/showtimes", body);
            setEditingShow("");
            setShowForm(emptyShow);
          });
        }}
      >
        <label>
          Phim
          <select
            aria-label="Phim cho suất"
            required
            value={showForm.movieId}
            onChange={(e) =>
              setShowForm({ ...showForm, movieId: e.target.value })
            }
          >
            <option value="">Chọn phim</option>
            {movies.map((m) => (
              <option key={m.movieId} value={m.movieId}>
                {m.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          Phòng
          <select
            aria-label="Phòng cho suất"
            required
            value={showForm.roomId}
            onChange={(e) =>
              setShowForm({ ...showForm, roomId: e.target.value })
            }
          >
            <option value="">Chọn phòng</option>
            {rooms
              .filter((r) => r.active)
              .map((r) => (
                <option key={r.roomId} value={r.roomId}>
                  {r.name}
                </option>
              ))}
          </select>
        </label>
        {field(showForm, setShowForm, "label", "Nhãn suất")}
        {field(showForm, setShowForm, "startsAt", "Bắt đầu", "datetime-local")}
        {field(showForm, setShowForm, "endsAt", "Kết thúc", "datetime-local")}
        {field(showForm, setShowForm, "seatPrice", "Giá vé", "number")}
        {scheduleConflicts.length ? (
          <div className="admin-notice error-text" role="alert">
            <strong>Khoảng giờ đã trùng lịch của phòng đã chọn:</strong>
            <ul>{scheduleConflicts.map((show) => (
              <li key={show.showtimeId}>{show.movieTitle} · {show.roomName} · {showtimeRange(show)}</li>
            ))}</ul>
            Chọn phòng khác hoặc đặt giờ bắt đầu từ sau giờ kết thúc suất trước.
          </div>
        ) : null}
        <button disabled={busy} type="submit">
          {editingShow ? "Lưu suất" : "Tạo suất"}
        </button>
        {editingShow ? (
          <button
            type="button"
            onClick={() => {
              setEditingShow("");
              setShowForm(emptyShow);
            }}
          >
            Bỏ chỉnh sửa suất
          </button>
        ) : null}
      </form>
      <h3 className="admin-list-heading">Danh sách suất chiếu</h3>
      {shows.map((s) => (
        <div className="admin-operation-row" key={s.showtimeId}>
          {s.movieTitle} · {s.roomName ? `${s.roomName} · ` : ""}{showtimeRange(s)} ·{" "}
          {s.label}
          <button
            onClick={() => {
              setEditingShow(s.showtimeId);
              setShowForm({
                ...s,
                startsAt: localDate(s.startsAt),
                endsAt: localDate(s.endsAt),
              });
            }}
          >
            Sửa suất {s.label}
          </button>
          <span className="admin-seat-count">{seatOverview[s.showtimeId] ? `${seatOverview[s.showtimeId].booked} đã đặt · ${seatOverview[s.showtimeId].available} trống · ${seatOverview[s.showtimeId].held} đang giữ` : "Chưa có dữ liệu ghế"}</span>
          {seatOverview[s.showtimeId]?.bookedSeats.length ? <details className="admin-seat-count"><summary>Xem ghế đã đặt</summary>{seatOverview[s.showtimeId].bookedSeats.join(", ")}</details> : null}
          {s.active !== false ? <button type="button" className="admin-danger" disabled={busy} onClick={() => perform(() => onArchiveShowtime(s.showtimeId))}>Ẩn suất</button> : <span className="admin-status is-disabled">Đã ẩn</span>}
        </div>
      ))}
      {!shows.length ? <p className="admin-empty">Chưa có suất chiếu.</p> : null}
      </div>
      <div hidden={activeSection !== "checkin"}>
      <div className="admin-section-heading"><div><h2>Kiểm vé</h2><p>Tra cứu vé đã thanh toán và xác nhận khách vào rạp.</p></div><div className="admin-row-actions"><button type="button" onClick={()=>{setPreview(false);loadTickets();}}>Tải vé thực tế</button><button type="button" onClick={()=>setPreview(v=>!v)}>{preview?'Đóng mẫu':'Xem 3 vé mẫu'}</button><button type="button" disabled={busy} onClick={()=>perform(async()=>{await bookingApi.post('/admin/samples');setPreview(false);await loadTickets();})}>Tạo 3 vé mẫu trong hệ thống</button></div></div>
      <p className="admin-field-hint">Vé mẫu tạo bằng luồng giữ ghế/thanh toán mock, không tính vào doanh thu; cần database và các service sẵn sàng.</p>
      {ticketError&&!preview?<p className="admin-notice" role="status">{ticketError}</p>:null}
      {preview?<p className="admin-sample-banner" role="status">Đang xem dữ liệu minh họa giao diện. Ba vé này chưa được ghi vào database và không thể dùng để kiểm vé.</p>:null}
      <div className="admin-table-wrap"><table><thead><tr><th>Mã đặt vé</th><th>Khách hàng</th><th>Phim / ghế</th><th>Giờ chiếu</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>{(preview?sampleTickets():tickets).map(t=><tr key={t.bookingId}><td>{t.bookingId}{t.isSample?<small className="admin-sample-tag">Dữ liệu mẫu</small>:null}</td><td>{t.customerName||'Chưa cập nhật'}</td><td><strong>{t.movieTitle}</strong><br/>{t.seatIds.join(', ')}</td><td>{t.startsAt?new Date(t.startsAt).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'Chưa cập nhật'}</td><td><span className="admin-status">{t.checkedInAt?'Đã kiểm vé':'Đã thanh toán · Chưa kiểm vé'}</span></td><td><button type="button" disabled={t.isPreview||Boolean(t.checkedInAt)} onClick={()=>setTicket(t.bookingId)}>Chọn vé</button></td></tr>)}</tbody></table></div>
      {!preview&&!ticketError&&!tickets.length?<p className="admin-empty">Chưa có vé đã thanh toán. Có thể tạo 3 vé mẫu khi cụm hoạt động.</p>:null}
      <p>
        Dán nội dung QR hoặc mã đặt vé. Mở kiểm vé từ 60 phút trước giờ chiếu
        tới khi suất kết thúc.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setScan(null);
          perform(async () => {
            let bookingId = ticket.trim();
            try {
              bookingId = JSON.parse(ticket).bookingId || bookingId;
            } catch {}
            setScan(
              (await bookingApi.post("/admin/check-in", { bookingId })).data,
            );
            await loadTickets();
          });
        }}
      >
        <input
          aria-label="Mã vé hoặc QR"
          placeholder='Dán mã đặt vé hoặc QR, ví dụ: {"bookingId":"..."}'
          required
          value={ticket}
          onChange={(e) => setTicket(e.target.value)}
        />
        <button disabled={busy}>Kiểm vé</button>
      </form>
      {scan ? (
        <p role="status">
          Vé hợp lệ: {scan.movieTitle} · Ghế {scan.seatIds.join(", ")}
        </p>
      ) : null}
      </div>
      <div hidden={activeSection !== "reports"}>
      <h2>Báo cáo theo ngày chiếu</h2>
      <p className="muted">Lọc theo thời gian, phim và phòng để theo dõi doanh thu.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          perform(async () =>
            setReport(
              (await bookingApi.get("/admin/reports", { params: filters }))
                .data,
            ),
          );
        }}
      >
        <label>
          Từ ngày
          <input
            aria-label="Báo cáo từ ngày"
            type="date"
            value={filters.from}
            onChange={(e) => setFilters({ ...filters, from: e.target.value })}
          />
        </label>
        <label>
          Đến ngày
          <input
            aria-label="Báo cáo đến ngày"
            type="date"
            value={filters.to}
            onChange={(e) => setFilters({ ...filters, to: e.target.value })}
          />
        </label>
        <select
          aria-label="Lọc báo cáo phim"
          value={filters.movieId}
          onChange={(e) => setFilters({ ...filters, movieId: e.target.value })}
        >
          <option value="">Tất cả phim</option>
          {movies.map((m) => (
            <option key={m.movieId} value={m.movieId}>
              {m.title}
            </option>
          ))}
        </select>
        <select
          aria-label="Lọc báo cáo phòng"
          value={filters.roomId}
          onChange={(e) => setFilters({ ...filters, roomId: e.target.value })}
        >
          <option value="">Tất cả phòng</option>
      {rooms.map((r) => (
            <option key={r.roomId} value={r.roomId}>
              {r.name}
            </option>
          ))}
        </select>
        <button disabled={busy}>Xem báo cáo</button>
      </form>
      {report ? (
        <>
          <p>
            Doanh thu: {report.totals.revenue.toLocaleString("vi-VN")} VND · Đã
            hoàn: {report.totals.refunded.toLocaleString("vi-VN")} VND · Ghế
            bán: {report.totals.soldSeats}
          </p>
          {report.projection ? (
            <p role="status">{report.projection.syncedAt
              ? `Lịch chiếu trong báo cáo cập nhật lúc ${new Date(report.projection.syncedAt).toLocaleString("vi-VN")}.`
              : "Lịch chiếu trong báo cáo đang chờ đồng bộ."}</p>
          ) : null}
          {report.truncated ? (
            <p>Hiển thị 500 suất đầu; tổng tiền tính trên toàn bộ bộ lọc.</p>
          ) : null}
          <div className="admin-table-wrap"><table>
            <thead>
              <tr>
                <th>Phim</th>
                <th>Phòng</th>
                <th>Giờ chiếu</th>
                <th>Ghế bán/sức chứa</th>
                <th>Doanh thu</th>
                <th>Hoàn tiền</th>
              </tr>
            </thead>
            <tbody>
              {report.items.map((r) => (
                <tr key={r.showtimeId}>
                  <td>{r.movieTitle}</td>
                  <td>{r.roomName}</td>
                  <td>{new Date(r.startsAt).toLocaleString("vi-VN")}</td>
                  <td>
                    {r.soldSeats}/{r.capacity}
                  </td>
                  <td>{r.revenue.toLocaleString("vi-VN")}</td>
                  <td>{r.refunded.toLocaleString("vi-VN")}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </>
      ) : null}
      </div>
    </section>
  );
}
