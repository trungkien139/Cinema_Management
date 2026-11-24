# Chạy và kiểm chứng ownership theo miền

Profile này có database và volume riêng `cinema_owned`, tuyệt đối không thay URL database đang dùng của chủ dự án. Thiết kế hợp đồng và ma trận owner: [DATA_OWNERSHIP.md](../../docs/DATA_OWNERSHIP.md).

```sh
docker compose --env-file infra/ownership/fixture.env.example -p cinema-owned \
  -f infra/ownership/compose.yml up -d --build
node backend/test/distributed/ownership.js
node backend/scripts/capture-report-ui.js
```

Web khách hàng/quản trị và checkout cùng `http://localhost:34800`. PostgreSQL fixture: 35432, Redis: 36379, Kafka: 39092. Đây là thông số test, không phải thông tin đăng nhập DB thật. Không dùng fixture password trên Internet. Internal API dùng shared secret; chưa có mTLS hay secret riêng từng service. Nginx cần `mime.types` để phục vụ đúng JavaScript module; `FRONTEND_URL` của Payment phải cùng origin web.

Job `bootstrap-ownership.js` chạy canonical migration ở DB chưa split, chuẩn bị snapshot/event feed, rồi chuyển lần lượt Catalog → Seat → Booking → Payment → Notification. Mỗi bước là transaction riêng có journal. Khi đã split, job không chạy lại schema.sql public. Runtime không tự DDL. Chỉ role migrator được sửa schema; service dùng role DML của mình. Feed Catalog là event log bền vững được Booking pull qua HTTP mỗi 5 giây, không phải Kafka topic mới. Kafka tiếp tục vận chuyển sự kiện booking/thông báo. Read model có watermark; replay xây dữ liệu thay thế trước rồi commit atomic, lỗi tải feed giữ báo cáo cũ. Giới hạn một lượt replay 20.000 sự kiện; vượt giới hạn báo lỗi rõ, cần chạy công cụ batch trước khi mở rộng production.

## Di chuyển DB thật và rollback

Chưa áp dụng trên database của chủ dự án. Khi triển khai phải có backup đã thử restore, maintenance dừng ghi và URL migrator riêng; không copy mật khẩu fixture. Các lệnh dưới dùng biến môi trường do người vận hành thiết lập, không có secret thật trong repository:

```sh
node backend/scripts/migrate-ownership.js prepare
node backend/scripts/migrate-ownership.js up catalog
node backend/scripts/migrate-ownership.js up seat
node backend/scripts/migrate-ownership.js up booking
node backend/scripts/migrate-ownership.js up payment
node backend/scripts/migrate-ownership.js up notification
```

Các lệnh đọc `MIGRATION_DATABASE_URL`, `OWNERSHIP_ROLE_PASSWORD`; cấu hình URL role tương ứng ở runtime và `DATA_OWNERSHIP=true`, `SERVICE_DOMAIN`. Chỉ mở traffic sau khi đủ năm bước và smoke test. Không chạy runtime mode cũ giữa các bước. Trong maintenance rollback theo thứ tự notification → payment → booking → seat → catalog bằng `down DOMAIN`; trả bảng về public, thu hồi grant runtime, phục hồi FK chéo khi mọi miền đã trở lại. Cột snapshot/event/projection thêm mới được giữ, không xóa dữ liệu. Khởi động lại cấu hình runtime cũ và canonical migration sau rollback toàn bộ nếu cần.

Kiểm thử `backend/test/ownership.test.js` dùng DB scratch: mỗi miền có một dòng nguồn, di chuyển từng bước, chặn 40 thao tác chéo miền, thử event lặp/cũ, rollback và so sánh số dòng/FK. DB scratch được giữ để kiểm tra; không xóa volume. Harness HTTP kiểm tra thêm 20 request/2 Booking/2 Seat, snapshot/quote, hold trước khi có Booking row, hoàn tiền, kiểm vé một lần, recovery owner API, projection/replay và thu hồi phiên.

Kết thúc: `docker compose --env-file infra/ownership/fixture.env.example -p cinema-owned -f infra/ownership/compose.yml stop`. Cùng host/cùng PostgreSQL vẫn chia sẻ tài nguyên và điều phối khóa `catalog:sales`; schema/role là biên quyền truy cập, chưa phải độc lập vật lý. Khi tách cluster phải thay điều phối khóa bằng giao thức đóng bán/fencing liên miền, triển khai owner từng bước cùng contract test.
