# Cinema Management

Một web React phục vụ khách hàng và quản trị, dùng Node.js, PostgreSQL, Redis, Kafka và Socket.IO. Không có app hoặc POS riêng.

Đọc [system-review.md](system-review.md) trước khi đóng góp: phạm vi đã chốt, hợp đồng API/schema, nhật ký từng giai đoạn, kiểm thử và backlog được duy trì tại đó.

## Khởi chạy bằng một lệnh (macOS/Linux)

```sh
./start-dev.sh
```

Script khởi động DB/Redis/Kafka/backend bằng Docker, kiểm tra readiness rồi chạy frontend. Thiếu `database/.env` hoặc secret dev thì tự chuẩn bị; cấu hình đã có được giữ lại. Docker dùng `database/.env`, không dùng `backend/.env`. Cần Docker đang chạy, Node.js >= 22.12, npm và curl.

Web mặc định: `http://localhost:5173`; nếu bận, script tự chọn cổng trống trong 5173–5192 và in URL thực tế. Chỉ định cổng cố định bằng `WEB_PORT=5174 ./start-dev.sh`. `Ctrl+C` dừng frontend; dừng DB/backend bằng `docker compose -f database/docker-compose.yml stop` (giữ dữ liệu). Xem thêm `./start-dev.sh --help`.

## Khởi chạy thủ công

Cần Docker Compose và Node.js phù hợp Vite 7 (CI/Docker dùng Node 22).

1. Tạo `database/.env` từ [mẫu](database/.env.example) nếu chưa có. Điền `INTERNAL_SERVICE_SECRET`, `ADMIN_REG_SECRET`; cấu hình SMTP nếu cần gửi mail.
2. Từ thư mục gốc: `docker compose -f database/docker-compose.yml up -d --build`.
3. Trong `frontend/web`: `npm ci`, sau đó `npm run dev`. Mở `http://localhost:5173`.

Backend tự migrate trước khi khởi động. Không chạy Node backend cùng lúc Compose backend trên cùng cổng. Chạy bằng Node và cấu hình database cũ: xem [tài liệu bàn giao](system-review.md#5-schema-và-cách-khởi-chạy).

PostgreSQL được publish ở `127.0.0.1:55432` để tránh cổng 5432 đang được ứng dụng khác dùng. Đổi bằng `POSTGRES_PORT` trong `database/.env`; kết nối nội bộ Docker vẫn là `postgres:5432`. Nếu dùng volume cũ, cấu hình `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` và `DOCKER_DATABASE_URL` phải khớp tài khoản đã tồn tại trong volume; thay env không tự đổi user/password của DB cũ.

## Các thành phần

| Thành phần    | Cổng                                    | Vai trò                                                  |
| --------------- | ---------------------------------------- | --------------------------------------------------------- |
| frontend/web    | 5173                                     | Khách/admin, checkout mock, kiểm vé, báo cáo         |
| booking-order   | 4003                                     | Auth chuẩn, booking, hủy/refund, outbox, recovery/admin |
| seat-management | 4001                                     | Nguồn trạng thái ghế, lock/confirm nhóm/realtime     |
| payment         | 4004                                     | Payment persistent, mock/VNPay, callback/refund           |
| catalog         | 4006                                     | Phim/suất/phòng/layout và cache                        |
| notification    | 4005, không publish ra host mặc định | Consumer Kafka, lịch sử và gửi SMTP                   |

Các service hiện dùng chung PostgreSQL. API ghi ghế và callback nội bộ cần secret; frontend không được chứa secret. Chế độ mock không thu tiền; mã tích hợp VNPay cần nghiệm thu merchant riêng.

## Kiểm thử

- Frontend: `npm run lint`, `npm test`, `npm run build` trong `frontend/web`.
- Integration, browser, Docker smoke và CI: hướng dẫn tái hiện trong [system-review.md](system-review.md#6-kiểm-thử-và-bằng-chứng).
- Schema canonical: [database/schema.sql](database/schema.sql); không xóa volume ứng dụng để chữa migration.

## ADMIN

Hệ thống đang chạy với quyền Admin trên tài khoản:

- Tài khoản: admin
- Mật khẩu: 1
