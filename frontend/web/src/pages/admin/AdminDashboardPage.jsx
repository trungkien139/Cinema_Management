import "./AdminDashboard.css";
import { OperationsPanel } from "./OperationsPanel";
import { ReviewPanel } from "./ReviewPanel";
import { useEffect, useState } from "react";
import { catalogApi, bookingApi, seatApi } from "../../services/apiClient";
import { authApi } from "../../services/apiClientFixed";

export function AdminDashboardPage() {
  const [activeSection, setActiveSection] = useState("overview");
  const [movieQuery, setMovieQuery] = useState("");
  const [movies, setMovies] = useState([]);
  const [showtimes, setShowtimes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [stats, setStats] = useState(null);
  const [editingMovie, setEditingMovie] = useState(null);
  const [movieForm, setMovieForm] = useState({ title: "", genre: "", rating: "", poster: "", showtimeKey: "" });
  const [savingMovie, setSavingMovie] = useState(false);
  const [seatOverview, setSeatOverview] = useState({});
  const [customers, setCustomers] = useState([]);
  const [customerQuery, setCustomerQuery] = useState("");

  async function loadMovies() {
    setLoading(true);
    setError("");
    try {
      const [moviesResponse, showtimesResponse, statsResponse, customersResponse] = await Promise.all([
        catalogApi.get("/movies"),
        catalogApi.get("/showtimes"),
        bookingApi.get("/admin/stats"),
        authApi.get("/admin/customers"),
      ]);
      const loadedMovies = moviesResponse.data.items || [];
      const loadedShowtimes = showtimesResponse.data.items || [];
      setMovies(loadedMovies);
      setShowtimes(loadedShowtimes);
      setStats(statsResponse.data);
      setCustomers(customersResponse.data.items || []);
      const seatEntries = await Promise.all(loadedShowtimes.map(async (showtime) => {
        try {
          const response = await seatApi.get(`/${showtime.showtimeId}`);
          const seats = response.data.items || [];
          return [showtime.showtimeId, {
            total: seats.length,
            booked: seats.filter((seat) => seat.status === "BOOKED").length,
            held: seats.filter((seat) => seat.status === "HELD").length,
            available: seats.filter((seat) => seat.status === "AVAILABLE").length,
            bookedSeats: seats.filter((seat) => seat.status === "BOOKED").map((seat) => seat.seatId),
            availableSeats: seats.filter((seat) => seat.status === "AVAILABLE").map((seat) => seat.seatId),
          }];
        } catch (_error) {
          return [showtime.showtimeId, null];
        }
      }));
      setSeatOverview(Object.fromEntries(seatEntries));
    } catch (_error) {
      setError("Không thể tải dữ liệu quản trị. Vui lòng thử lại.");
    } finally {
      setLoading(false);
    }
  }

  async function toggleCustomer(customer) {
    try {
      const response = await authApi.patch(`/admin/customers/${customer.id}/status`, { active: !customer.active });
      setCustomers((current) => current.map((item) => item.id === customer.id ? response.data.user : item));
    } catch (_error) {
      setError("Không thể cập nhật trạng thái khách hàng.");
    }
  }

  async function archiveMovie(movieId) {
    try {
      await catalogApi.delete(`/admin/movies/${movieId}`);
      setMovies((current) => current.filter((movie) => movie.movieId !== movieId));
    } catch (_error) {
      setError("Không thể ẩn phim này.");
    }
  }

  async function archiveShowtime(showtimeId) {
    try {
      await catalogApi.delete(`/admin/showtimes/${showtimeId}`);
      setShowtimes((current) => current.filter((item) => item.showtimeId !== showtimeId));
    } catch (_error) {
      setError("Không thể ẩn suất chiếu này.");
    }
  }

  function startMovieForm(movie = null) {
    setEditingMovie(movie);
    setMovieForm(movie ? {
      title: movie.title,
      genre: movie.genre,
      rating: movie.rating,
      poster: movie.poster,
      showtimeKey: movie.showtimeKey,
    } : { title: "", genre: "", rating: "", poster: "", showtimeKey: "" });
    setError("");
  }

  async function saveMovie(event) {
    event.preventDefault();
    setSavingMovie(true);
    setError("");
    try {
      const response = editingMovie
        ? await catalogApi.patch(`/admin/movies/${editingMovie.movieId}`, movieForm)
        : await catalogApi.post("/admin/movies", movieForm);
      setMovies((current) => editingMovie
        ? current.map((movie) => movie.movieId === editingMovie.movieId ? response.data : movie)
        : [...current, response.data]);
      startMovieForm();
    } catch (apiError) {
      setError(apiError.response?.data?.error || "Không thể lưu phim.");
    } finally {
      setSavingMovie(false);
    }
  }

  useEffect(() => {
    loadMovies();
  }, []);

  const sections = [
    ["overview", "Tổng quan", "01"], ["movies", "Phim", "02"],
    ["showtimes", "Suất chiếu", "03"], ["rooms", "Phòng chiếu", "04"],
    ["customers", "Khách hàng", "05"], ["checkin", "Kiểm vé", "06"],
    ["reports", "Báo cáo", "07"], ["review", "Đối soát", "08"],
  ];
  const matchingMovies = movies.filter((movie) => `${movie.title} ${movie.genre}`.toLowerCase().includes(movieQuery.toLowerCase()));
  const matchingCustomers = customers.filter((customer) => `${customer.fullName} ${customer.email}`.toLowerCase().includes(customerQuery.toLowerCase()));
  const upcomingShows = showtimes.filter((show) => new Date(show.startsAt) > new Date()).sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  const showDate = (value) => new Date(value).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" });

  return (
    <main className="admin-shell">
      <aside className="admin-sidebar">
        <div className="admin-identity"><span className="admin-monogram">C</span><div><strong>CineMax</strong><small>QUẢN TRỊ RẠP PHIM</small></div></div>
        <p className="admin-nav-caption">KHÔNG GIAN LÀM VIỆC</p>
        <nav aria-label="Quản trị">
          {sections.map(([id, label, number]) => <button key={id} type="button" aria-current={activeSection === id ? "page" : undefined} onClick={() => setActiveSection(id)}><span aria-hidden="true">{number}</span>{label}</button>)}
        </nav>
        <div className="admin-sidebar-footer"><strong>Vận hành CineMax</strong><p>Quản lý phim, lịch chiếu và trải nghiệm khách hàng.</p></div>
      </aside>
      <div className="admin-workspace">
        <header className="admin-page-header">
          <div><p className="admin-eyebrow">CINEMAX / QUẢN TRỊ</p><h1>{sections.find(([id]) => id === activeSection)?.[1]}</h1><p>Theo dõi hoạt động và quản lý rạp phim của bạn.</p></div>
          <button type="button" className="admin-refresh" onClick={loadMovies} disabled={loading}>{loading ? "Đang cập nhật…" : "Làm mới dữ liệu"}</button>
        </header>
        {error ? <p className="admin-notice error-text" role="alert">{error}</p> : null}
        {loading ? <p className="admin-notice" role="status">Đang tải dữ liệu quản trị…</p> : null}

        {activeSection === "overview" ? <>
          <div className="admin-metrics">
            {[["Lượt đặt vé", stats?.totalBookings], ["Đã thanh toán", stats?.paidBookings], ["Doanh thu", stats ? `${(stats.revenue || 0).toLocaleString("vi-VN")} ₫` : null], ["Phim trong danh mục", loading ? null : movies.length]].map(([label, value], i) => <article key={label}><span>{label}</span><strong>{value ?? "—"}</strong><small>{["Tổng số đơn đặt vé", "Đơn hoàn tất thanh toán", "Theo giao dịch ghi nhận", "Đang hiển thị trên website"][i]}</small></article>)}
          </div>
          <section className="admin-panel">
            <div className="admin-section-heading"><div><h2>Suất chiếu sắp tới</h2><p>Lịch chiếu và tình trạng ghế tại rạp.</p></div><button type="button" onClick={() => setActiveSection("showtimes")}>Quản lý suất chiếu →</button></div>
            <div className="admin-table-wrap"><table><thead><tr><th>Phim</th><th>Thời gian chiếu</th><th>Giá vé</th><th>Tình trạng ghế</th><th>Thao tác</th></tr></thead><tbody>
              {upcomingShows.slice(0, 8).map((show) => <tr key={show.showtimeId}><td><strong>{show.movieTitle}</strong></td><td>{showDate(show.startsAt)}</td><td>{(show.seatPrice || 0).toLocaleString("vi-VN")} ₫</td><td>{seatOverview[show.showtimeId] ? `${seatOverview[show.showtimeId].booked} đã đặt · ${seatOverview[show.showtimeId].available} trống · ${seatOverview[show.showtimeId].held} đang giữ` : "Chưa có dữ liệu ghế"}</td><td><button type="button" onClick={() => archiveShowtime(show.showtimeId)}>Ẩn suất</button></td></tr>)}
            </tbody></table></div>
            {!loading && !upcomingShows.length ? <p className="admin-empty">Chưa có suất chiếu sắp tới. Tạo lịch mới trong mục Suất chiếu.</p> : null}
          </section>
          <section className="admin-panel"><div className="admin-section-heading"><div><h2>Danh mục phim</h2><p>{movies.length} phim đang hiển thị</p></div><button type="button" onClick={() => setActiveSection("movies")}>Quản lý phim →</button></div><div className="admin-film-strip">{movies.slice(0, 6).map((movie) => <article key={movie.movieId}><img src={movie.poster} alt="" loading="lazy" /><strong>{movie.title}</strong><small>{movie.genre}</small></article>)}</div></section>
        </> : null}

        <div hidden={activeSection !== "movies"}>
          <section className="admin-panel">
            <div className="admin-section-heading"><div><h2>{editingMovie ? "Chỉnh sửa phim" : "Thêm phim mới"}</h2><p>Cập nhật thông tin hiển thị trong danh mục.</p></div></div>
            <form className="admin-editor" onSubmit={saveMovie}>
              {[["title", "Tên phim"], ["genre", "Thể loại"], ["rating", "Đánh giá"], ["poster", "Đường dẫn poster"], ["showtimeKey", "Mã lịch chiếu"]].map(([name, label]) => <label key={name}><span>{label}</span><input name={name} value={movieForm[name]} onChange={(event) => setMovieForm((current) => ({ ...current, [name]: event.target.value }))} required /></label>)}
              <div className="admin-form-actions"><button type="submit" className="primary-btn" disabled={savingMovie}>{savingMovie ? "Đang lưu..." : editingMovie ? "Lưu thay đổi" : "Thêm phim"}</button>{editingMovie ? <button type="button" onClick={() => startMovieForm()}>Hủy chỉnh sửa</button> : null}</div>
            </form>
          </section>
          <section className="admin-panel"><div className="admin-section-heading"><div><h2>Danh sách phim</h2><p>{matchingMovies.length} / {movies.length} phim</p></div><input aria-label="Tìm phim trong quản trị" value={movieQuery} onChange={(e) => setMovieQuery(e.target.value)} placeholder="Tìm tên phim, thể loại…" /></div>
            <div className="admin-table-wrap"><table><thead><tr><th>Phim</th><th>Thể loại</th><th>Đánh giá</th><th>Thao tác</th></tr></thead><tbody>{matchingMovies.map((movie) => <tr key={movie.movieId}><td><div className="admin-film-cell"><img src={movie.poster} alt="" loading="lazy" /><strong>{movie.title}</strong></div></td><td>{movie.genre}</td><td>{movie.rating}</td><td><div className="admin-row-actions"><button type="button" onClick={() => startMovieForm(movie)}>Sửa</button><button type="button" className="admin-danger" onClick={() => archiveMovie(movie.movieId)}>Ẩn phim</button></div></td></tr>)}</tbody></table></div>
            {!loading && !matchingMovies.length ? <p className="admin-empty">Không tìm thấy phim phù hợp.</p> : null}
          </section>
        </div>

        <div hidden={activeSection !== "customers"}><section className="admin-panel"><div className="admin-section-heading"><div><h2>Tài khoản khách hàng</h2><p>{matchingCustomers.length} tài khoản</p></div><input aria-label="Tìm khách hàng" value={customerQuery} onChange={(e) => setCustomerQuery(e.target.value)} placeholder="Tìm theo tên hoặc email…" /></div><div className="admin-table-wrap"><table><thead><tr><th>Khách hàng</th><th>Email</th><th>Số điện thoại</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>{matchingCustomers.map((customer) => <tr key={customer.id}><td><strong>{customer.fullName}</strong></td><td>{customer.email}</td><td>{customer.phone || "Chưa cập nhật"}</td><td><span className={`admin-status ${customer.active ? "is-active" : "is-disabled"}`}>{customer.active ? "Đang hoạt động" : "Đã khóa"}</span></td><td><button type="button" onClick={() => toggleCustomer(customer)}>{customer.active ? "Khóa" : "Mở khóa"}</button></td></tr>)}</tbody></table></div>{!loading && !matchingCustomers.length ? <p className="admin-empty">Không tìm thấy khách hàng phù hợp.</p> : null}</section></div>
        <div hidden={!['rooms', 'showtimes', 'checkin', 'reports'].includes(activeSection)}><OperationsPanel movies={movies} onChanged={loadMovies} activeSection={activeSection} seatOverview={seatOverview} onArchiveShowtime={archiveShowtime} /></div>
        {activeSection === "review" ? <ReviewPanel /> : null}
      </div>
    </main>
  );
}
