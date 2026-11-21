import { useEffect, useState } from "react";
import { bookingApi } from "../../services/apiClientFixed";
import { PaymentModal } from "../../components/checkout/PaymentModal";
import "./MyTickets.css";

function formatDate(booking) {
  return `${String(booking.showDate).padStart(2, "0")}/${String(booking.showMonth).padStart(2, "0")}/${booking.showYear}`;
}

export function MyTicketsPage({ userId }) {
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [payingTicket, setPayingTicket] = useState(null);

  async function loadTickets() {
   if (!userId) return;

   setLoading(true);
   try {
     const response = await bookingApi.get("/");
     setTickets(response.data.items || response.data || []);
   } catch (err) {
     console.error("Load tickets failed:", err);
   } finally {
     setLoading(false);
   }
  }

  useEffect(() => {
   loadTickets();
  }, [userId]);

  if (!userId) {
   return (
     <section className="tickets-page">
       <div className="section-head">
         <h2>My Tickets</h2>
       </div>
       <p className="muted">Vui lòng đăng nhập để xem lịch sử vé của bạn.</p>
     </section>
   );
  }

  return (
   <section className="tickets-page">
     <div className="section-head">
       <h2>My Tickets</h2>
       <button type="button" className="slot-btn" onClick={loadTickets}>Refresh</button>
     </div>

     {loading ? <p className="muted">Dang tai...</p> : null}

     <div className="tickets-list">
       {tickets.map((ticket) => (
         <article className="ticket-card" key={ticket.bookingId}>
           <h3>{ticket.movieTitle}</h3>
           <p><strong>Ngay:</strong> {formatDate(ticket)}</p>
           <p><strong>Gio:</strong> {ticket.showtimeLabel}</p>
           <p><strong>Cho ngoi:</strong> {(ticket.seatIds || []).join(", ")}</p>
           <p><strong>Gia ve:</strong> {(ticket.totalAmount ?? 0).toLocaleString("vi-VN")} VND</p>
           <p>
             <strong>Trạng thái:</strong>{" "}
             {ticket.bookingStatus === "BOOKED" && ticket.paymentStatus === "PAID"
               ? "Đã thanh toán, vé đã xác nhận"
               : ticket.bookingStatus === "PAYMENT_REVIEW"
                 ? "Đã nhận thanh toán, đang đối soát"
                 : ticket.paymentStatus === "REFUNDED"
                   ? "Đã hoàn tiền"
                   : ticket.bookingStatus === "PAYING"
                     ? "Đang chờ xác nhận thanh toán"
                     : ticket.bookingStatus === "FAILED"
                       ? "Thanh toán không thành công"
                       : "Chờ thanh toán"}
           </p>

           {["PENDING_PAYMENT", "PAYING"].includes(ticket.bookingStatus) &&
           new Date(ticket.holdExpiresAt).getTime() > Date.now() ? (
             <button type="button" className="primary-btn full" onClick={() => setPayingTicket(ticket)}>
               Tiếp tục thanh toán
             </button>
           ) : null}
         </article>
       ))}
     </div>

     {payingTicket ? (
       <PaymentModal
         booking={payingTicket}
         onClose={() => setPayingTicket(null)}
       />
     ) : null}
   </section>
  );
}
