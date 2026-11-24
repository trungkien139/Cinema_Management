# Backend

5 service: Catalog, Seat, Booking/Auth, Payment và Notification. Một web khách hàng/admin; không có Auth hoặc POS service riêng.

## Chạy local bằng Node

```sh
npm ci
npm run migrate
npm run start:catalog
# Các terminal khác: start:seat, start:booking, start:payment, start:notification.
```

Cấu hình `backend/.env` nếu chưa có; không đặt PORT chung cho mọi service. `npm run dev` vẫn migrate rồi chạy supervisor local; không dùng chế độ này để chứng minh cô lập lỗi. Docker chạy trực tiếp từng service, không qua supervisor.

`npm run migrate` dùng một connection để thực thi schema canonical; `database/schema.sql` sở hữu transaction và advisory lock, bao gồm upgrade legacy. Không bọc thêm BEGIN/COMMIT. Docker chạy job migrate trước API; service startup chỉ kiểm tra kết nối và seed dữ liệu phù hợp, không sửa schema.

## Kiểm thử

`npm test` có unit và integration; integration/Kafka cần `CINEMA_TEST_DATABASE_URL`, `CINEMA_TEST_REDIS_URL`, `CINEMA_TEST_KAFKA_BROKERS`. Thiếu biến sẽ SKIP. Dùng DB test riêng, áp schema trước; xem [DEMO.md](../DEMO.md).

Kiểm chứng cô lập Payment giai đoạn 1:

```sh
# Từ gốc repo:
docker compose --env-file backend/test/phase1.env.example -p cinema-phase1 -f backend/test/compose.phase1.yml up -d --build
node backend/scripts/verify-service-isolation.js
```

Harness chạy khoảng 2–4 phút, chỉ dừng Payment của `cinema-phase1`, xuất JSON/CSV tại `docs/verification/phase1`. Không dùng test fixture cho dữ liệu ứng dụng.

## Các bất biến

Redis lock, PostgreSQL version/transaction, idempotency, outbox, dedup và recovery vẫn được giữ. Hủy vé claim trạng thái CANCELLING trong khóa ngắn rồi gọi refund ngoài khóa Booking để cho phép callback quay lại. HTTP nội bộ dùng agent giới hạn kết nối và tổng deadline; retry transport chỉ bật khi có durable identity. Refund không tự retry mù.

Shutdown ngừng nhận request và tick worker, đợi công việc đang chạy, rồi đóng HTTP clients/Kafka/Redis/DB trong deadline. Hiện chưa có claim/lease recovery xuyên nhiều replica, chưa HA, vẫn chung schema PostgreSQL. Xem [PHASE1.md](../docs/PHASE1.md).
