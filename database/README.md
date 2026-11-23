# Database và messaging

Nguồn schema chính: `schema.sql`. PostgreSQL lưu cả nghiệp vụ và các tác vụ cần phục hồi; Redis dùng lock/cache/pubsub; Kafka truyền notification event.

`docker compose up -d --build` khởi động stack dev. Job `migrate` chạy trước các container Catalog/Seat/Booking/Payment/Notification; từng service không tự chạy DDL. `schema.sql` sở hữu transaction và schema lock; Docker entrypoint chỉ khởi tạo volume mới. Với backend chạy bằng Node, dùng `npm run migrate` trong `backend` trước khi chạy riêng service.

Không dùng `down -v` cho volume ứng dụng nếu chưa sao lưu. Không có import MongoDB tự động. Script giữ lịch sử `holds` cũ, thêm `seat_holds`, và hỗ trợ refresh ID kiểu SERIAL cũ; schema tùy biến khác cần kiểm thử trên bản sao.

Tạo `.env` từ `.env.example` nếu chưa có, cấu hình secret nội bộ và admin. Mock là mặc định, không thu tiền. VNPay cần merchant và IPN có thể truy cập; SMTP chỉ ghi SENT khi server chấp nhận thư, thiếu cấu hình sẽ retry/DEAD để admin kiểm tra.

Hiện có một PostgreSQL, một Redis và một Kafka broker, chưa HA/replication. Hợp đồng dữ liệu, bảng mới, fixture test cách ly và backlog: [system-review.md](../system-review.md).

## Cổng host và volume cũ

PostgreSQL mặc định publish `127.0.0.1:55432`, có thể đổi bằng `POSTGRES_PORT`; các service Docker vẫn gọi `postgres:5432`. Backend chạy Node trên host phải đặt DATABASE_URL trỏ đúng cổng host.

POSTGRES_USER/PASSWORD/DB chỉ khởi tạo user/database khi volume mới. Với volume cũ, đặt các giá trị theo tài khoản hiện có và cấu hình DOCKER_DATABASE_URL tương ứng (hostname postgres, cổng 5432). Không xóa volume để xử lý lỗi authentication. Script khởi động sẽ hiển thị log sớm nếu backend restart vì migration/configuration.

## Danh mục phim trước khi chuyển sang API

20 phim của trang khách cũ được lưu tại `backend/services/catalog/src/modules/catalog/catalog.defaults.json`. DB mới seed bộ này. DB đã có dữ liệu cần chạy chủ động `recover-web-catalog.js --apply` sau backup/migrate; không đổi lại frontend sang danh sách cứng và không ghi đè phim admin tạo. Tùy chọn `--with-demo-showtimes` chỉ dùng ở mock, thêm lịch mới cho phim thiếu lịch tương lai, không dời lịch sử. Chi tiết và bằng chứng bảo toàn dữ liệu nằm trong system-review.md.


## Các service độc lập — giai đoạn 1

Compose dùng chung image nhưng mỗi workspace có container riêng; inter-service URL dùng `seat-management`, `booking-order`, `payment` trong mạng Docker. Không đổi schema ownership hoặc thêm HA trong giai đoạn này. Dừng riêng service bằng `docker compose --env-file database/.env -f database/docker-compose.yml stop payment`; dùng `start payment` để chạy lại. Chỉ thử lỗi trên stack cách ly được hướng dẫn trong [PHASE1.md](../docs/PHASE1.md).
