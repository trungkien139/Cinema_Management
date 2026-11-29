# Database-per-service: vận hành sau chuyển đổi

Ngày hoàn tất: **29/11/2026**. Đây là migration đã áp dụng trên cụm A/B/C, không phải hướng dẫn bật flag trên một máy rồi coi như đã chuyển xong.

## Kết quả

| Service | Database thực | Schema / role |
|---|---|---|
| Catalog | cinema_catalog | catalog / cinema_catalog |
| Seat | cinema_seat | seat / cinema_seat |
| Booking/Auth | cinema_booking | booking / cinema_booking |
| Payment | cinema_payment | payment / cinema_payment |
| Notification | cinema_notification | notification / cinema_notification |

Topology mới nhất đã mở rộng lên **15 instance** (năm service trên từng A/B/C), dùng đúng database theo bảng và bật `INDEPENDENT_DATABASES=true`. Cả ba PostgreSQL có đủ năm database bằng WAL replication trong cùng cụm HA. Không cần năm cụm PostgreSQL riêng.

Nguồn `cinema_management` vẫn được giữ nguyên dữ liệu, nhưng runtime bị thu hồi CONNECT; mặc định database read-only và có comment archive. `postgres` là database quản trị. Năm database mới mới là nguồn ghi hiện hành; không chọn archive chỉ vì nó vẫn xuất hiện trong pgAdmin.

## Quy trình đã thực hiện

1. Kết nối Docker của cả ba host qua Portainer; đọc lại inventory, code hỗ trợ database độc lập và mount config. Chuẩn hóa CRLF khi kiểm tra mã trên Windows.
2. Backup online nguồn và roles; rehearsal khôi phục năm database tạm, kiểm tra hash, trigger và quyền, sau đó xóa đúng các database rehearsal được tạo trong lượt thử.
3. Dừng đủ mười writer/worker, thu hồi CONNECT trên nguồn khỏi PUBLIC và các role ứng dụng, đóng session cũ. Cụm PostgreSQL/etcd/Redis/Kafka vẫn chạy.
4. Export một snapshot từ database nguồn, dump đầy đủ nguồn/roles và từng schema. Tạo database đích mới; không ghi đè database đã tồn tại. Khôi phục, so hash 23 bảng/695 hàng tại snapshot cuối, tạo import marker và journal/barrier.
5. Cấp quyền từng miền, search_path riêng theo role/database; thử kết nối thực cả 20 cặp chéo và xác nhận bị từ chối.
6. Backup `.env` và config tại từng host, cập nhật cờ/năm tên DB, tạo lại ba HAProxy và mười app instance. HAProxy đã biết pg-a/b/c; PostgreSQL/Patroni không bị khởi tạo lại.
7. Kiểm tra readiness, đọc DB URL thật từ container, xác minh năm DB trên ba PostgreSQL, chạy nghiệp vụ thực qua API mock payment. Xóa container cũ đã dừng để không còn trùng nhãn Compose.
8. Giữ nguồn/backup; dọn các bản nhập chưa mở ghi của những lần thử đã rollback. Không xóa dữ liệu gốc hay volume PostgreSQL.

Trong giai đoạn trước mở ghi mới, công cụ đã thực hiện rollback khi gặp phản hồi Docker 304 và vấn đề mount/quyền file trên Windows. Đã sửa và kiểm thử hồi quy: stop/start idempotent, chuyển đường dẫn Windows sang đường dẫn Linux Engine, giữ nguyên quyền file khi restore backup. File cấu hình HAProxy được kiểm tra trong container tạm trước khi dừng writer.

## Cấu hình hiện hành trên từng máy

```dotenv
INDEPENDENT_DATABASES=true
CATALOG_DATABASE_NAME=cinema_catalog
SEAT_DATABASE_NAME=cinema_seat
BOOKING_DATABASE_NAME=cinema_booking
PAYMENT_DATABASE_NAME=cinema_payment
NOTIFICATION_DATABASE_NAME=cinema_notification
```

Các biến NODE/IP/secret/failover vẫn riêng theo từng host. Không copy `.env` A đè lên B/C. Các fallback `cinema_management` trong Compose và mode false của `.env.example` chỉ phục vụ fresh bootstrap trước migration. Script `apps` chặn cấu hình trộn database/flag. Không hạ flag xuống false trên production hiện hành.

Bootstrap khi mode true chỉ kiểm tra import marker và migration trong năm DB; thiếu marker sẽ lỗi thay vì tự nhập dữ liệu archive hoặc seed dữ liệu mới. Không chạy lại import để “đồng bộ” replica: đó là nhiệm vụ của WAL/Patroni.

## Công cụ và giới hạn khôi phục

Các công cụ chạy từ thư mục gốc repo, cần Docker đang chạy, Node có dependencies backend và Python 3:

- `backend/scripts/split-multihost-databases.js`: `backup`, `rehearse`, `apply` chỉ cho **nguồn chưa split**. `apply` yêu cầu nguồn đã bị fence và drain. Chặn target đã tồn tại và chặn chạy lại khi `.env` đã mode true.
- `infra/multihost/cutover-independent.py`: điều phối qua Portainer, kiểm tra toàn bộ host trước thay đổi; `PORTAINER_PASSWORD` chỉ nhận từ environment, không lưu trong source. Recovery state và inspect snapshots có secret, nằm dưới `infra/multihost/secrets/` với quyền hạn chế, không đưa vào Git.
- `stage-independent-config.js`: backup file và permission trước khi cập nhật trên từng host; backup private không làm thay đổi quyền đọc của file cấu hình khi restore.
- `verify-multihost-independent.js`: kiểm tra API và các database hiện hành bằng mock payment; fixture được đăng ký qua API, login thật, sau đó disable và revoke token. Không đổi mật khẩu tài khoản gốc.

**Trước target mở ghi:** có thể restore quyền CONNECT nguồn và config cũ từ recovery state, khởi động lại writer cũ. Các target đã nhập dở không tự bị ghi đè; phải kiểm tra không có ghi nghiệp vụ rồi xử lý theo hồ sơ.

**Sau target mở ghi:** không tự rollback về archive. Repair forward hoặc thiết kế reverse migration bảo toàn các ghi mới. Công cụ giữ nguồn fenced khi lỗi ở giai đoạn này. Có thể tiếp tục khởi động/kiểm tra các container mới bằng:

```sh
python3 infra/multihost/cutover-independent.py resume infra/multihost/secrets/independent-cutover-<id>.json
```

Cần cung cấp `PORTAINER_PASSWORD` qua environment riêng; không ghi mật khẩu vào câu lệnh chia sẻ/Git. Chỉ dùng đúng state của lượt cutover đang phục hồi. State trước mở target không dùng lệnh resume này.

## Backup sau cutover

```sh
node backend/scripts/backup-multihost-independent.js
```

Công cụ dump **năm database đang phục vụ**, kèm globals, marker, manifest/hash và bản `.env` private dưới `database/backups/`. Nó không lấy archive thay dữ liệu hiện hành. Mỗi database có snapshot online riêng; đây **không phải một snapshot atomic xuyên cả năm DB**. Muốn điểm phục hồi phối hợp phải dừng/drain writer/worker, chốt sự kiện/offset và lập manifest phục hồi. Backup trên Mac vẫn cần được sao lưu ra nơi khác để chịu mất máy/đĩa; chưa nghiệm thu restore ngoài máy trong lượt này.

Backup ở thời điểm cutover gồm một snapshot nguồn chung trước mở ghi, các domain dump, roles và config; các lần backup online sau đó không tự có tính nhất quán xuyên miền như cùng một snapshot nguồn. Không dùng các script `*-live.js` vốn đọc `infra/live/.env` để sao lưu nhầm stack local.

## Bằng chứng và kiểm tra tiếp theo

Topology 15 instance sau đợt mở rộng: [replica/gateway](../../docs/verification/multihost/fifteen-instances.json). Các con số mười writer trong trình tự cutover bên trên là lịch sử của đợt chuyển database, không phải số replica hiện tại.

- [Tổng hợp cutover](../../docs/verification/multihost/independent-cutover.json)
- [DB URL của 10 instance tại thời điểm cutover](../../docs/verification/multihost/independent-instances.json)
- [SQL/replication và tài khoản gốc](../../docs/verification/multihost/independent-sql.json)
- [Luồng Catalog/Booking/Seat/Payment/Notification](../../docs/verification/multihost/independent-flow.json)

Đã kiểm tra thanh toán mock, chưa kiểm tra merchant thật. Chưa ép PostgreSQL promote A, chưa thử mất host/partition, chưa đo RTO/RPO mới. Giữ chính sách Patroni một standby sync khi khả dụng, strict tắt; không suy ra RPO bằng 0 trong mọi tình huống.
