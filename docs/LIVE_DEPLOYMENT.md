# Triển khai đang phục vụ — 24/11/2026

Đã cutover thực tế sang project Compose `cinema-live`. Đây là stack đang dùng dữ liệu dự án, khác các project fixture `cinema-phase1`, `cinema-owned`, `cinema-ha`. Không chạy các lệnh dừng/xóa fixture để quản lý stack này.

## Điểm truy cập và thành phần

- Website khách hàng/quản trị, API và Socket.IO: **http://localhost:5174**. Cổng 5173 của IDE giữ nguyên. Vite cũ đã dừng và được thay bằng Nginx chạy bền trong Docker.
- PostgreSQL cho pgAdmin: **127.0.0.1:55432**, database **cinema_management**. Tài khoản/mật khẩu PostgreSQL cũ được giữ trong cấu hình riêng, không ghi vào tài liệu/Git.
- Năm service độc lập: Catalog, Booking/Auth, Seat, Payment, Notification. Booking và Seat có hai instance mỗi service, tổng **7 container ứng dụng**.
- HA database: `pg-a`, `pg-b` chạy PostgreSQL16/Patroni; `etcd1/2/3` giữ quorum; `db-primary` HAProxy route tới primary.
- Redis/Kafka hiện có tiếp tục dùng container `cinema-redis`, `cinema-kafka` trên `database_default`, giữ nguyên dữ liệu broker/cache. Không khởi tạo broker trống thay thế.
- Runtime dùng5 schema/5 role riêng. Chỉ migration job dùng quyền quản trị; frontend không nhận secret nội bộ.

Cấu hình triển khai: `infra/live/compose.yml`, `patroni.yml`, `nginx.conf`, `haproxy.cfg`. File thực `infra/live/.env` có quyền 0600 và ignored Git; `.env.example` chỉ chứa placeholder. Secret Auth/JWT được lấy từ backend đang chạy trước cutover, không sinh lại tùy tiện. Các biến xác thực Patroni dùng theo [tài liệu chính thức](https://patroni.readthedocs.io/en/latest/ENVIRONMENT.html).

## Khởi động từ nay

```sh
./start-dev.sh
```

Script phát hiện `infra/live/.active.json` và chuyển sang `infra/live/start.sh`: giữ Redis/Kafka hiện có; chỉ build image ứng dụng và frontend; start hạ tầng bằng --no-recreate, đợi primary+standby, chạy migration có marker, sau đó up API/Nginx và đợi7 service healthy. HAProxy reload cấu hình DNS trong master-worker mode. Không quay lại backend gộp hay khởi động PostgreSQL cũ vào cùng cổng55432. Các container tiếp tục chạy sau khi terminal kết thúc; không cần giữ Vite chạy nền.

```sh
./start-dev.sh --help
node backend/scripts/check-live.js
# Xem trạng thái mà không in environment/secret:
docker compose --env-file infra/live/.env -f infra/live/compose.yml ps
# Dừng stack mới, GIỮ volume:
docker compose --env-file infra/live/.env -f infra/live/compose.yml stop
```

Không chạy lại database/schema.sql canonical trong Query Tool trên DB live đã chia schema. Hãy dùng migration job tương ứng. Không dùng `database/docker-compose.yml up` để khởi động deployment hiện hành: file đó là cấu hình legacy và PostgreSQL cũ đang được giữ làm bản đối chiếu. Không dùng down-v.

## Dữ liệu và đường chuyển đổi

1. Tạo bản sao lưu online theo snapshot PostgreSQL, khôi phục thử và đối chiếu count/hash19 bảng.
2. Chạy thử canonical migration và tách owner trên bản khôi phục; chỉ catalog_revision thay đổi như dự kiến.
3. Dừng backend gộp và Vite thuộc đúng checkout. Sao lưu cuối, restore database thực trên cụm mới và đối chiếu lại.
4. Lưu import marker bền vững. Migration job từ chối khởi tạo một database trống chưa có marker này. Chuyển lần lượt5miền, kiểm tra toàn bộ cột gốc; không thay DB thật bằng fixture.
5. Bật synchronous strict sau khi PostgreSQL và DCS đã ghi nhận standby. Chuyển cổng55432 sang endpoint HA rồi mở7 container ứng dụng và Nginx.
6. Trước cutover DB nguồn có20 phim,5 suất cũ đã qua,0 tài khoản và0booking. Giữ nguyên dữ liệu đó; thêm tài khoảnadmin theo yêu cầu trước, thêm60 suất tương lai cho20 phim bằng công cụ top-up. Không sửa/xóa5 suất cũ.

Các bản dump/manifest nằm trong `database/backups/live-rehearsal-*`, `live-cutover-*`, `live-active-*`, quyền truy cập riêng và ignored Git. `cinema-backend`, `cinema-postgres` cũ đã stop, container và volume vẫn được giữ. Đối chiếu trước/sau ở `docs/verification/live/cutover.json`:19 bảng khớp các cột gốc, chỉ loại bộ đếm cache khỏi so sánh sau migration.

## Kiểm chứng trên deployment thật

- Form login tài khoản admin và dashboard hoạt động.
- Qua cùng origin5174: tạo booking, replay qua cả2 Booking, initiate đồng thời tạo một payment, click checkout tới BOOKED/PAID rồi hủy/hoàn thành CANCELLED/REFUNDED; ghế AVAILABLE trở lại, không lỗi JavaScript. Provider vẫn **mock** như cấu hình cũ, không có chuyển tiền ngân hàng.
- Đơn kiểm tra được giữ làm audit với trạng thái đã hủy/hoàn; không xóa lịch sử để che hoạt động nghiệm thu.
- 40 phép SELECT/DELETE ngoài miền bị DB từ chối42501 trên chính role đang chạy.
- Dừng primary pg-a có kiểm soát: pg-b được bầu sau19,553 giây; ghi xác nhận phục hồi22,108 giây;5/5ID đã ACK còn nguyên.7 container ứng dụng không đổi ID/startedAt/restart trong bài thử.
- HTTP Catalog tạm không sẵn sàng khi bầu leader:75 mẫu,11 HTTP 200,64 mẫu lỗi/unavailable. Đây không phải zero-downtime. Sau thử, cả primary và synchronous standby hoạt động lại.
- Backup active sau rollout được restore và đối chiếu27 bảng, gồm23 bảng nghiệp vụ và4 bảng quản trị triển khai; role/grant cũng được kiểm tra trên DB restore riêng.

Bằng chứng: `restore-rehearsal.json`, `migration-rehearsal.json`, `cutover.json`, `flow.json`, `browser-login.json`, `failover.json`, `active-backup-restore.json`, `health.json` trong `docs/verification/live/`. Ảnh browser ở cùng thư mục.

## Sao lưu và phục hồi

```sh
node backend/scripts/backup-live.js
```

Công cụ này sao lưu **database HA đang hoạt động**, giữ snapshot xuyên các schema và ACL; dump chỉ đổi từ.partial sang.dump khi thành công. Thư mục backup có manifest/hash và `secrets.env` quyền 0600 để bảo quản cấu hình role/JWT. Không đưa thư mục này lên Git hoặc chia sẻ công khai.

Khôi phục trước vào database tên mới; helper từ chối ghi đè database đã tồn tại. Nếu chuyển sang một cluster hoàn toàn mới, cần tạo các role tương ứng cấu hình riêng trước khi restore ACL. Bài restore được nghiệm thu trên cùng cụm với role đã tồn tại; chưa phải disaster recovery mất toàn máy/secret.

Sau khi đã mở traffic, **không bật lại DB nguồn cũ rồi chuyển ứng dụng về đó**, vì các giao dịch mới sẽ bị bỏ lại. Ưu tiên sửa tiếp trên DB HA hiện hành; rollback schema nếu cần phải dùng backup mới nhất và maintenance được kiểm chứng. Controller chỉ tự rollback về legacy khi chưa bắt đầu mở traffic mới. Các dump cũ giữ làm đối chiếu, không phải bản chứa đầy đủ giao dịch sau cutover.

## Giới hạn vận hành

Hai PostgreSQL, ba etcd và các service hiện cùng một Docker host. Synchronous strict cần standby đủ điều kiện mới ACK ghi; mất standby có thể chặn ghi. Redis/Kafka/proxy còn đơn lẻ. Chưa có TLS/mTLS/public domain, merchant thật, PITR/WAL archive hoặc chứng minh chịu lỗi mất cả laptop. Memory limit đã đặt cho các container mới để phù hợp VM Docker khoảng3,8GiB đang chia sẻ với dự án khác; không thay đổi hoặc dừng Airflow/Hyperledger.

Bản Word BaoCaoTongKet.docx đang có lock từ ứng dụng soạn thảo nên không ghi đè nội dung có thể đang chỉnh sửa. Bản cập nhật sau rollout được xuất riêng thành BaoCaoTongKet-TrienKhai.docx từ Markdown hiện hành.

Đổi image PostgreSQL là thao tác rolling riêng, từng node và chờ đồng bộ; start thường ngày không thực hiện việc này. Khi cần dựng trên host mới, chuẩn bị image bằng `docker build -t cinema-patroni:live infra/postgres-ha` trước khi nạp dữ liệu/cấu hình riêng. Đây không phải lệnh chạy trên hai node đang phục vụ cùng lúc.
