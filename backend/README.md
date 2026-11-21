# Backend

Một hợp đồng auth tại `booking-order:4003`. Các service đang chạy: Booking/Auth, Seat, Payment, Catalog, Notification. Auth/POS legacy đã được loại bỏ theo quyết định một web.

- `npm ci`
- `npm run migrate`: schema canonical `../database/schema.sql` và migration bổ sung, trong transaction có schema lock.
- `npm run dev`: migrate trước, sau đó khởi chạy các service.
- `npm test`: unit và integration. Integration/Kafka cần `CINEMA_TEST_DATABASE_URL`, `CINEMA_TEST_REDIS_URL`, `CINEMA_TEST_KAFKA_BROKERS`; thiếu biến sẽ SKIP.

Tạo `backend/.env` từ `.env.example` nếu chưa có khi chạy bằng Node. Không đặt PORT chung. Không chạy Node song song Compose backend trên cùng cổng.

Shared modules nằm ở `shared/`: inventory validation, auth/service secret, transaction/advisory lock, outbox/worker. Chỉ một schema PG dùng chung; không giả định các service có DB độc lập.

Luồng checkout, idempotency, recovery, outbox/SMTP và tiêu chí bàn giao nằm trong [system-review.md](../system-review.md).
