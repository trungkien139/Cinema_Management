import { useEffect, useState } from "react";
import { AuthModal } from "../../components/AuthModal";
import { HeaderBar } from "../../components/home/HeaderBar";
import { HeroBanner } from "../../components/home/HeroBanner";
import { PopularMoviesSection } from "../../components/home/PopularMoviesSection";
import TrailerModal from "../../components/movies/TrailerModal";
import { MovieDetailModal } from "../../components/movies/MovieDetailModal";
import { ExploreEventsSection } from "../../components/home/ExploreEventsSection";
import { Footer } from "../../components/home/Footer";
import { BookingModal } from "../../components/checkout/BookingModal";
import {
  catalogApi,
  authApi,
  bookingApi,
  clearAuthSession,
  getStoredUser,
  getRefreshToken,
} from "../../services/apiClientFixed";
import { MyTicketsPage } from "./MyTicketsPage";
import { ProfilePage } from "./ProfilePage";
import { AdminDashboardPage } from "../admin/AdminDashboardPage";

export function CustomerHomePage() {
  const [movies, setMovies] = useState([]);
  const [events, setEvents] = useState([]);
  const [catalogError, setCatalogError] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [currentPage, setCurrentPage] = useState("home");
  const [authUser, setAuthUser] = useState(getStoredUser());
  const [movieForBooking, setMovieForBooking] = useState(null);
  const [toastMessage, setToastMessage] = useState("");
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);
  const [selectedMovie, setSelectedMovie] = useState(null);

  useEffect(() => {
    if (currentPage !== 'home') return undefined;
    let active = true;
    setCatalogLoading(true);
    Promise.all([catalogApi.get('/movies'), catalogApi.get('/events')]).then(([film, event]) => {
      if (!active) return;
      setMovies(film.data.items.map(movie => ({ ...movie, id: movie.movieId, backdrop: movie.backdrop || movie.poster })));
      setEvents(event.data.items.map(item => ({ ...item, id: item.eventId })));
      setCatalogError('');
    }).catch(() => { if (active) setCatalogError('Không tải được danh mục. Vui lòng tải lại trang.'); })
      .finally(() => { if (active) setCatalogLoading(false); });
    return () => { active = false; };
  }, [currentPage]);

  function showSuccessToast(message) {
    setToastMessage(message);
    setTimeout(() => {
      setToastMessage("");
    }, 5000);
  }

  useEffect(() => {
    const url = new URL(window.location.href);
    const paymentReturn = url.searchParams.get("paymentReturn");
    if (!paymentReturn) return;

    const bookingId = url.searchParams.get("bookingId");
    url.searchParams.delete("paymentReturn");
    url.searchParams.delete("bookingId");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
    setCurrentPage("tickets");

    if (paymentReturn === "unverified" || !bookingId) {
      showSuccessToast(
        "Chưa xác minh được giao dịch VNPay. Vui lòng làm mới mục vé để kiểm tra."
      );
      return;
    }

    let cancelled = false;
    async function checkPaymentStatus() {
      try {
        for (let attempt = 0; attempt < 6; attempt += 1) {
          const response = await bookingApi.get(
            `/status/${encodeURIComponent(bookingId)}`
          );
          if (cancelled) return;
          const booking = response.data;

          if (booking.bookingStatus === "BOOKED" && booking.paymentStatus === "PAID") {
            showSuccessToast("Thanh toán đã được xác nhận. Vé của bạn đã được đặt.");
            return;
          }
          if (booking.paymentStatus === "REFUNDED") {
            showSuccessToast("Khoản thanh toán đã được hoàn lại.");
            return;
          }
          if (booking.bookingStatus === "PAYMENT_REVIEW") {
            showSuccessToast(
              "Thanh toán chưa thể xác nhận ghế. Giao dịch đang được đối soát."
            );
            return;
          }
          if (booking.bookingStatus === "FAILED") {
            showSuccessToast("Thanh toán không hoàn tất. Vui lòng chọn ghế và đặt lại.");
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        if (!cancelled) {
          showSuccessToast(
            "Giao dịch đang xử lý. Mục vé sẽ được cập nhật khi nhận xác nhận."
          );
        }
      } catch (_error) {
        if (!cancelled) {
          showSuccessToast("Không đọc được trạng thái giao dịch. Vui lòng kiểm tra mục vé.");
        }
      }
    }

    checkPaymentStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  function openAuthModal(nextAction = null) {
    setPendingAction(nextAction);
    setAuthModalOpen(true);
  }

  function handleAuthSuccess(user) {
    setAuthUser(user);
    setAuthModalOpen(false);

    if (pendingAction?.type === "booking" && pendingAction.movie) {
      setMovieForBooking(pendingAction.movie);
    }

    if (pendingAction?.type === "tickets") {
      setCurrentPage("tickets");
    }

    setPendingAction(null);
  }

  async function handleLogout() {
    try {
      const refreshToken = getRefreshToken();
      if (refreshToken) {
        await authApi.post("/logout", { refreshToken });
      }
    } catch (_e) {
      // ignore
    }

    clearAuthSession();
    setAuthUser(null);
    setMovieForBooking(null);
    setCurrentPage("home");
  }

  function handleBookNow(movie) {
    // Close the movie detail/trailer popup so it does not stay on top of the booking modal.
    setSelectedMovie(null);
    if (!authUser) {
      openAuthModal({ type: "booking", movie });
      return;
    }
    setMovieForBooking(movie);
  }

  function handleNavigateTickets() {
    if (!authUser) {
      openAuthModal({ type: "tickets" });
      return;
    }
    setCurrentPage("tickets");
  }

  const [trailerMovie, setTrailerMovie] = useState(null);

  function handleOpenTrailer(movie) {
    setSelectedMovie(movie);
  }

  function handleCloseTrailer() {
    setTrailerMovie(null);
  }

  function handleCloseDetail() {
    setSelectedMovie(null);
  }

  return (
    <main className="home-page">
      <HeaderBar
        currentPage={currentPage}
        authUser={authUser}
        onNavigateHome={(page) => {
          if (page === "admin") return setCurrentPage("admin");
          setCurrentPage("home");
        }}
        onNavigateTickets={handleNavigateTickets}
        onNavigateProfile={() => {
          if (!authUser) return openAuthModal();
          setCurrentPage("profile");
        }}
        onOpenAuth={() => openAuthModal()}
        onLogout={handleLogout}
      />

      {currentPage === "home" ? (
        <section className="home-content">
          <HeroBanner />
          {catalogLoading ? <p role="status">Đang tải danh mục...</p> : null}
          {catalogError ? <p role="alert">{catalogError}</p> : null}
          <PopularMoviesSection movies={movies} onBookNow={handleBookNow} onPosterClick={handleOpenTrailer} />
          <ExploreEventsSection events={events} />
          <Footer />
        </section>
      ) : currentPage === "tickets" ? (
        <section className="home-content">
          <MyTicketsPage userId={authUser?.id || null} />
          <Footer />
        </section>
      ) : currentPage === "profile" ? (
        <section className="home-content">
          <ProfilePage
            user={authUser}
            onUserUpdated={setAuthUser}
            onNavigateTickets={() => setCurrentPage("tickets")}
          />
          <Footer />
        </section>
      ) : currentPage === "admin" ? (
        <section className="home-content">
          <AdminDashboardPage />
          <Footer />
        </section>
      ) : null}

      {movieForBooking && authUser ? (
        <BookingModal
          movie={movieForBooking}
          onClose={() => setMovieForBooking(null)}
        />
      ) : null}

      {authModalOpen ? (
        <AuthModal
          onClose={() => {
            setAuthModalOpen(false);
            setPendingAction(null);
          }}
          onAuthSuccess={handleAuthSuccess}
        />
      ) : null}

      {selectedMovie ? (
        <MovieDetailModal
          movie={selectedMovie}
          onClose={handleCloseDetail}
          onBookNow={handleBookNow}
        />
      ) : null}

      {toastMessage ? <div className="success-toast">{toastMessage}</div> : null}
    </main>
  );
}
