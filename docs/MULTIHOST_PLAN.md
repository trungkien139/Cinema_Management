## Cập nhật 02/12/2026 — cổng Payment trên Windows C

Windows C từ chối bind TCP 14004 ngay cả với .NET. Đã tạo lại riêng Payment C, giữ nguyên image/Env/database/volume/network và chuyển publish sang `24004:4004`; `.env` C có `PAYMENT_HOST_PORT=24004`. A lưu `PAYMENT_PORT_C=24004`; readiness/metrics và cấu hình giám sát đã dùng cổng mới. Nginx A/B/C đã đổi peer C sang 24004; B đã xác nhận syntax check và reload thành công. Đường gọi qua cả ba gateway đã đạt HTTP200 từ payment-c. C giữ thêm tuyến tương thích cho địa chỉ/công cụ cũ bằng Tailscale Serve trên Windows C: `14004 → 127.0.0.1:24004`; đây là tương thích địa chỉ, không tăng số replica.

Probe trực tiếp C, qua gateway A/B/C và địa chỉ cũ đều HTTP200 từ `payment-c`. Luồng mock qua URL chung đã đạt BOOKED/PAID và đúng một payment; fixture đã hủy/hoàn, khóa tài khoản. Xem `docs/verification/demo-manual/kb23-flow-20261202.json` và KB2.3 trong DEMO.md. Payment A/B được giữ dừng để người dùng tiếp tục demo; kết quả này không đại diện snapshot 15/15 ready. B đã hoàn tất bước `-GatewayOnly`. Forward 14004 hiện vẫn giữ; nếu gỡ về sau phải cập nhật cả các công cụ kiểm tra địa chỉ cũ. Không thay đổi cụm database hay quorum.

# CineMax multihost — trạng thái vận hành và kế hoạch tiếp theo

**Cập nhật: 30/11/2026, múi giờ Việt Nam — topology cấu hình: 15 instance ứng dụng.** Đây là tài liệu hiện hành cho cụm **một Mac và hai Windows, kết nối qua Tailscale**. Phân biệt nghiệm thu lúc cả ba máy online với trạng thái kết nối cuối phiên ở checkpoint bên dưới.

**Đánh giá mới nhất khoảng 17:25 ngày 30/11/2026:** [COMPLETION_REVIEW.md](COMPLETION_REVIEW.md). Kiểm tra read-only lần cuối 15/15 API ready, B primary, A/C streaming; mẫu replication không xác nhận lag 0. Trước đó có mẫu 11/15 rồi tự hồi phục, chưa xác định nguyên nhân. Không đổi cấu hình trong đợt đánh giá. Các vai trò C primary/timeline25 và mô tả B/C offline ở checkpoint cũ chỉ dùng đối chiếu lịch sử.

- **Checkpoint triển khai trước đó sau khi B/C online trở lại: mỗi máy A/B/C chạy đủ năm service, tổng 15 instance**, vẫn dùng năm database riêng; [bằng chứng replica và gateway](verification/multihost/fifteen-instances.json). Đợt chuyển database trước đó có 10 instance; xem [nghiệm thu chuyển đổi](verification/multihost/independent-cutover.json), [10 instance ở thời điểm cutover](verification/multihost/independent-instances.json), [SQL trên ba máy](verification/multihost/independent-sql.json) và [luồng nghiệp vụ](verification/multihost/independent-flow.json).
- [2026-11-29-status.json](verification/multihost/2026-11-29-status.json) là snapshot **trước cutover**, còn mô hình một DB/năm schema; chỉ dùng làm đối chiếu lịch sử.
- Hồ sơ triển khai A: [28/11/2026](verification/multihost/2026-11-28-node-a.md).
- Cấu hình và script: [infra/multihost](../infra/multihost/README.md).
- Kế hoạch LAN và các quyết định trước đây được giữ tại [bản lưu lịch sử](MULTIHOST_PLAN_LAN_ARCHIVE.md). Không lấy IP `192.168.50.*`, IP C cũ `100.91.49.103` hoặc nhận định “A không chạy PostgreSQL” trong bản đó làm cấu hình hiện hành.

## Checkpoint triển khai B/C — 30/11/2026, 14:40 giờ Việt Nam

Checkpoint này thay thế nhận định B/C offline trong các mục lịch sử bên dưới.

- **A/B/C đã triển khai đủ 15/15 app ready**, mỗi máy có Catalog, Seat, Booking, Payment, Notification. Image native ARM64 trên Mac A, AMD64 trên Windows B/C; đối chiếu 83 file shared/service và package manifest, giữ nguyên database URL/JWT. Frontend build và source/boot script đã cập nhật trên B/C.
- **Năm database riêng theo service** vẫn là `cinema_catalog`, `cinema_seat`, `cinema_booking`, `cinema_payment`, `cinema_notification`, được nhân bản vật lý cùng cụm PostgreSQL. Không tạo database tổng, không gộp quyền sở hữu dữ liệu, không reset schema/dữ liệu.
- Booking và Notification trên cả ba máy xác thực SMTP thành công (**6/6**), From hiển thị **CineMax**; dùng chung mẫu HTML/text có thông tin khách, phim/poster, suất, ghế, tổng tiền, mã đơn và trạng thái thanh toán nổi bật. Giữ **mock payment**, chưa kích hoạt merchant VNPay.
- Đã tạo và giữ lại **3 đơn BOOKED/PAID**, phim Parasite, qua luồng Booking → Seat → Payment mock → outbox/Kafka → Notification. SQL Notification xác nhận gửi SMTP (`SENT`); chưa có xác nhận người nhận mở Inbox. Ba đơn hiện trên phần Kiểm vé/Giao dịch gần đây ở cả ba web, được đánh dấu dữ liệu mẫu và loại khỏi doanh thu mặc định. Request lặp và hai yêu cầu đồng thời qua B/C trả cùng ba ID, không sinh thêm đơn/payment. Tách khóa orchestration theo từng vé để không giữ một kết nối khóa SQL nhàn rỗi xuyên suốt cả ba workflow.
- PostgreSQL C primary timeline 25; B đã khắc phục lỗi timeline và trở lại streaming/sync; A đã dựng lại thành công từ C, streaming/async. Cả hai standby bắt kịp WAL (lag 0 tại lần đo); đủ một primary và hai standby. Đọc trực tiếp trên từng PostgreSQL xác nhận cả năm DB có cùng dữ liệu kiểm chứng: 20 phim, ba đơn BOOKED/PAID, ba hold CONFIRMED, ba payment PAID và ba thông báo SENT. A được chuyển từ `pg_rewind` chậm sang base backup sau khi lưu bản sao, vì đường Tailscale đang relay. Không ép promote hay đổi quorum. Primary được bầu theo Patroni/etcd, không cố định C trong thiết kế.
- Trước khi dựng lại replica: đã dump năm DB từ primary tại `database/backups/multihost-active-1796023101539` trên A, lưu bản sao volume replica dừng trên B và A trong thư mục secret tương ứng; archive đã kiểm tra đọc được. Năm dump là snapshot riêng từng DB, chưa phải backup atomic xuyên năm DB hoặc một bài restore đã nghiệm thu.
- Admin analytics/CSV, tỷ trọng khách theo phim, danh sách vé và lịch sử payment đã thực chạy qua A/B/C. Vé mẫu chưa nằm trong khung kiểm vé ở lúc thử; không giả thời điểm hoặc trạng thái scan. Dashboard giám sát trên A hoạt động, vẫn là điểm đơn và chưa cấu hình gửi cảnh báo ra ngoài. Không chạy lại bài tắt cả host trong đợt rollout này.

Bằng chứng: `docs/verification/complete-rollout/acceptance.json`, `admin-flow.json`, `image-v2-{a,b,c}.json`, `rollout-v2-{a,b,c}.json`, `replica-{a,b}-reinit.json`. `admin-flow-attempt1.json` giữ lại lần đầu trả HTTP 503 sau khi các mẫu đã commit; đối chiếu lại bằng request key và trạng thái PAID trước khi thử lại, không đặt thêm mẫu để che lỗi.

Khởi động: `./start-dev.sh`; xem trạng thái bằng `./start-dev.sh --status`. Script hiện in cả **role/state PostgreSQL**, số instance PostgreSQL đang chạy và cảnh báo dự phòng suy giảm, vì 15 API ready không tự chứng minh hai standby đã đồng bộ. Trên Windows dùng Docker Desktop/Tailscale cùng `infra/multihost/start.ps1`; `start-dev.sh` là entry point shell trên Mac/Git Bash có các dependency tương ứng.

### Khôi phục đăng nhập quản trị — 30/11/2026

Kiểm tra phát hiện database Booking hiện hành không có bản ghi đăng nhập `admin`; API trên A/B/C trả 401. Đã tạo lại tài khoản ADMIN đang hoạt động theo yêu cầu đã được chủ dự án cung cấp trước đó, không sửa tài khoản khách hoặc dữ liệu đơn/payment. Đăng nhập trên cả A/B/C đã trả 200 với quyền ADMIN. Chưa xác định được thời điểm/nguyên nhân bản ghi cũ không còn; không suy diễn rằng mật khẩu đã bị đổi. Bằng chứng không chứa mật khẩu/token: `docs/verification/complete-rollout/admin-account-recovery.json`.

### Sửa email cho tài khoản đăng nhập `admin` — 30/11/2026

Đơn `b6fe0cab-8e08-24da-d08f-0863067993b8` (Dune: Part Two) đã BOOKED/PAID nhưng không có email: tài khoản username `admin` dùng trường email chứa chuỗi `admin`. Outbox SENT chỉ chứng minh Kafka đã nhận; consumer ghi `INVALID_NOTIFICATION_EVENT`, chưa có bản ghi delivery. Đây là thiếu sót khi khôi phục tài khoản quản trị.

Bổ sung `SMTP_ADMIN_RECIPIENT` trong secret SMTP để chỉ định hộp thư nhận cho đúng tài khoản email=`admin`, role=ADMIN; nếu chưa đặt thì dùng SMTP_USER. Giữ đăng nhập admin và mật khẩu hiện hành. Email khách hàng và admin có email hợp lệ vẫn gửi về địa chỉ của chính họ; không chuyển email khách sang hộp thư vận hành. Snapshot email dùng cùng địa chỉ với envelope. Các địa chỉ cấu hình không hợp lệ không được dùng làm fallback.

Đã lưu riêng payload gốc và xếp lại đúng event BOOKING_PAID qua outbox/Kafka (giữ event ID/version); không gọi lại payment, không tạo thêm đơn/vé, không xóa lỗi consumer cũ khỏi audit. Theo dõi `docs/verification/admin-mail-fix/recovery.json`, `delivery.json` và biên bản rollout/image từng máy. Trạng thái SENT của Notification nghĩa là SMTP chấp nhận; người nhận kiểm tra Inbox/Spam.

Nghiệm thu bản sửa: đã rollout image native mới và cấu hình hộp thư admin trên cả A/B/C; 15/15 API ready, 6/6 instance Booking/Notification xác thực SMTP, năm database trên ba PostgreSQL khớp dữ liệu kiểm chứng. Runtime probe của ba Booking xác nhận địa chỉ envelope/snapshot khớp SMTP_ADMIN_RECIPIENT, email khách vẫn giữ nguyên. Đơn nêu trên có một payment PAID và một notification SENT; SMTP chấp nhận lúc **15:01:17 ngày 30/11/2026**. Bộ test tập trung: 6 đạt, 2 ca cần DB kiểm thử riêng được skip; bằng chứng nghiệp vụ thực chạy ở `docs/verification/admin-mail-fix/`.

### Tối ưu request thực tế — 30/11/2026

Đã tối ưu A/B/C: gateway ưu tiên service cùng Docker, owner API/SQL dùng đường cục bộ trước và giữ dự phòng ba máy; pool giữ kết nối rảnh 30 giây; gzip/cache asset có hash. Admin dùng API tổng hợp ghế có bảo vệ ADMIN, thay 122 GET bằng một request cho dữ liệu hiện tại, không xóa chi tiết ghế hoặc đọc chéo DB. Không đổi khóa/kiểm tra giá/giữ ghế/thanh toán, quorum hoặc synchronous replication.

Đo URL chung (trung vị sáu lượt đọc/route): phim 948→328 ms, suất 720→327 ms, sơ đồ ghế 930→104 ms, analytics 476→114 ms. Health 116→254 ms cho thấy mạng vẫn dao động; chưa suy rộng thành SLA hoặc mức tăng tốc checkout. Browser live xác nhận một request tổng hợp, không còn GET ghế mỗi suất; khoảng 2,1 giây để sẵn dữ liệu admin trong lần đo. 15/15 API ready, 6/6 SMTP auth và dữ liệu kiểm chứng năm DB trên ba PostgreSQL khớp. Chi tiết phạm vi, nguồn đo và giới hạn: `docs/PERFORMANCE.md`; bằng chứng `docs/verification/performance/`.

## Checkpoint lịch sử — 30/11/2026, 02:43 giờ Việt Nam

**Phần triển khai cốt lõi đã hoàn thành; chưa hoàn thành toàn bộ nghiệm thu/vận hành thực tế.** Các checkpoint nghiệm thu online bên dưới vẫn là bằng chứng lịch sử đúng tại thời điểm đo, không phải trạng thái live liên tục.

Lần kiểm tra mới: B (`100.89.119.61`) và C (`100.93.150.22`) đều được Tailscale báo offline; Agent không liên lạc được. Năm service A `/ready=503` do PostgreSQL unavailable; etcd A `RAFT NO LEADER`, PostgreSQL A là replica. Tổng readiness 0/15 tại snapshot. URL HTTPS `/health` vẫn 200 qua gateway A: chỉ chứng minh tầng web còn sống, không chứng minh đặt vé/thanh toán hoạt động. Mất hai trong ba node vượt khả năng quorum của cụm; cần khôi phục Docker/Tailscale B/C và chờ quorum/replication trở lại trước demo. Không reset dữ liệu hoặc ép promote để bỏ qua quorum.

Đã triển khai/nghiệm thu khi online: 15 instance trên ba máy; năm database logic/role riêng trong một cụm PostgreSQL HA; Redis/Sentinel, Kafka RF3, ba HAProxy/Nginx; URL HTTPS/TailVIP; luồng booking/payment/refund/notification; tranh ghế 20 client; thử mất stack chính và thử entry được ghi riêng.

Còn chưa nghiệm thu đầy đủ: mất OS/điện toàn máy qua URL chung từ client độc lập; network partition/pause và fencing/watchdog; restore/PITR phối hợp năm database; RTO/RPO toàn host với ACK liên tục/in-flight transaction. Merchant thật, SMTP ngoài, giám sát/cảnh báo tập trung và mTLS liên service chưa được nghiệm thu cho vận hành production. Năm database hiện là năm DB logic trong một cụm PG, không phải năm cụm PG vật lý độc lập.

[Bản đối chiếu](verification/multihost/plan-audit-20261130.json), [readiness snapshot](verification/multihost/startup-rollout-status.json), [nghiệm thu URL lần online trước](verification/multihost/entry-summary.json).

## URL chung đã triển khai và nghiệm thu entry — 30/11/2026

**Truy cập chính: `https://cinemax.tail411db8.ts.net`**, từ thiết bị còn kết nối tailnet. C đã online lại; ba entry A/B/C dùng tag `tag:cinemax-entry`, cùng quảng bá `svc:cinemax`. Tên chung phân giải tới TailVIP `100.123.128.10` và IPv6 tương ứng; HTTPS đã xác minh chứng chỉ hợp lệ. Ba IP :5174 giữ làm đường chẩn đoán/dự phòng. Không đổi danh tính Tailscale cá nhân của máy.

Đã lưu `FRONTEND_URL` chung vào `.env` cả ba host và thay lần lượt ba Payment để URL checkout/return dùng tên chung; cùng image và database. Chỉ Payment đọc biến này trong backend hiện hành. Các service khác nhận biến persisted ở lần deploy bình thường tiếp theo, không cần restart chỉ vì biến chưa dùng. Năm database nghiệp vụ và khóa JWT giữ nguyên.

Nghiệp vụ qua HTTPS đạt: Catalog barrier, giữ ghế, replay qua ba Booking, một payment, PAID, hủy/hoàn tiền, trả ghế và hai Notification. Browser đăng nhập một lần, sau đó lần lượt chỉ cho entry A, B, C phục vụ; cùng URL, cùng access token, `/me=200`, 20 phim và WebSocket WSS có frame. Đã khôi phục ba entry/restart policy, fixture đã disable. Có timeout GET tạm thời; bước browser sau đổi entry mất 19,861 / 18,135 / 20,223 giây. Đây không phải RTO toàn host hay cam kết zero downtime.

Lượt browser đầu không đạt vì đo tuyến qua header HTML đã cache và harness chờ kết thúc tiến trình; đã sửa phép đo qua `/health` không cache và dọn tiến trình/fixture. Giữ [lượt đầu](verification/multihost/entry-failover-attempt1.json), không thay bằng kết quả pass. Lượt sau đạt đủ ba entry; phép thử chỉ fault container entry, không cắt điện máy hoặc dừng stack dữ liệu. Hạn chế physical host/partition/fencing vẫn còn.

Bằng chứng: [tổng hợp hiện hành](verification/multihost/entry-summary.json), [trạng thái entry](verification/multihost/entry-status.json), [canonical URL](verification/multihost/entry-web-origin.json), [nghiệp vụ](verification/multihost/entry-flow.json), [browser](verification/multihost/entry-browser.json), [thử entry](verification/multihost/entry-failover.json). [Runbook](../infra/multihost/ENTRY_URL.md), [demo](../DEMO.md). Runtime có 36 container chính và ba entry, tách thành project `cinema-lan-*` và `cinema-entry-*`; không tính Portainer/Agent.

## Lịch sử nghiệm thu HA theo host — 29/11/2026

Đã thử SIGKILL đồng thời toàn bộ **12 container CineMax trên từng A/B/C**, mỗi lần một host; Portainer/Agent, Tailscale, máy vật lý và các dự án khác vẫn hoạt động. Đã khôi phục đủ cụm trước lượt kế tiếp. Có năm lượt tổng cộng, A/B/C đều có một lượt đạt đầy đủ nghiệp vụ khi host lỗi còn dừng; hai lượt đầu từng gặp HTTP409 khi hủy và HTTP500 khi đọc ghế, trạng thái cuối được recovery/đọc lại xác nhận đúng. Không diễn giải kết quả này thành failover không có lỗi HTTP.

PostgreSQL tự chuyển A→C khi A mất, C→A khi C mất; Redis đã chuyển A→B và B→A khi primary tương ứng mất. etcd còn quorum hai thành viên; Kafka ISR xuống 2 với min ISR2 giữ nguyên, rồi về 3 sau rejoin. Mẫu dữ liệu đã ACK trước mỗi lỗi giữ nguyên digest trong cả năm lượt. Mẫu là đơn đã hủy/hoàn tiền, chưa phải stream ACK liên tục hoặc cửa sổ COMMIT đang chạy.

Số đo nhóm service ready của các lượt full pass: A 158,6 giây; B 6,7 giây; C 10,3 giây. Vai trò bị mất khác nhau nên không so sánh như cùng một tải/điều kiện; lượt mất C khi C là primary ghi 66,7 giây nhưng cuối flow có một GET500. ACK booking mới còn bao gồm chuẩn bị fixture và kiểm tra hạ tầng. Xem đầy đủ [DEMO.md](../DEMO.md) và [tổng hợp mọi lượt](verification/multihost/ha-hosts-summary.json).

Trạng thái tại checkpoint 29/11: 15 service ready, 36 container chạy, policy restart gốc đã khôi phục; PostgreSQL A primary/timeline11, B/C streaming và lag replay0; Redis A primary, hai replica online; Kafka ISR3. [Hạ tầng](verification/multihost/ha-final-infrastructure.json), [restoration](verification/multihost/ha-final-restoration.json), [fixture](verification/multihost/ha-final-fixtures.json).

Tại mốc thử host 29/11 còn thiếu ingress chung; nay đã bổ sung theo checkpoint 30/11 phía trên. Cần nghiệm thu thêm: mất điện/kernel/physical host thực, partition/fencing/watchdog, RPO toàn cục với ACK liên tục/in-flight COMMIT và restore phối hợp năm DB. Backup trước đợt thử là online snapshot riêng từng DB, chưa phải snapshot nguyên tử xuyên cả năm.

## Hoàn tất rollout và nghiệm thu ứng dụng — 29/11/2026

**A/B/C đã nhận bản sửa v3; đủ 15 instance ứng dụng**, mỗi máy chạy Catalog, Seat, Booking/Auth, Payment và Notification. Trong đợt nghiệm thu đã xác minh 15 `/ready=200`, Docker `healthy`, đúng năm database/role theo service. [Trạng thái mới nhất](verification/multihost/startup-rollout-status.json), [rollout B/C](verification/multihost/startup-recovery-remote.json).

| Máy | Image đang dùng | Nguồn bản phát hành |
|---|---|---|
| A, ARM64 | `cinema-backend:startup-20261129-v3-arm64` | Delta trên image đã kiểm thử, xác minh 76 hash source |
| B, AMD64 | `cinema-backend:startup-20261129-v3-b-amd64` | Delta nhỏ qua relay, xác minh dependency JSON/lock và 76 hash source |
| C, AMD64 | `cinema-backend:startup-20261129-v3-amd64` | Delta trên image đã kiểm thử, xác minh 76 hash source |

Image ID giữa các host khác nhau; source runtime và dependency manifest đã được đối chiếu. `.env` từng host giữ đúng `BACKEND_IMAGE` cho lần khởi động sau. Receipt: [A](verification/multihost/startup-rollout-delta-a.json), [B](verification/multihost/startup-rollout-delta-b.json), [C](verification/multihost/startup-rollout-delta-c.json).

### Các lỗi đã sửa và áp dụng thật

- Service mở HTTP và chờ DB theo backoff khi boot; chỉ bật nghiệp vụ/worker sau khi khởi tạo thành công. Health probe không xếp hàng thêm truy vấn khi lần kiểm tra trước còn chạy. Lỗi cấu hình cố định được báo riêng.
- Bảo vệ cả PostgreSQL client đang được mượn khỏi pool; kết nối bị ngắt giữa hai query không làm Node thoát vì `Unhandled error`. Client lỗi được loại khỏi pool, không thêm replay SQL/transaction.
- Profile multihost đặt `INTERNAL_HTTP_TIMEOUT_MULTIPLIER=3`: deadline mặc định 8 → 24 giây, các deadline tường minh 10/20 → 30/60 giây. Số lần retry và điều kiện idempotency giữ nguyên. Nginx read timeout 90 giây, HAProxy web 120 giây; cả sáu edge đã cập nhật và kiểm tra cú pháp. [Bằng chứng config](verification/multihost/startup-rollout-edge-validation.json).
- Đã phát hiện Docker OOM trên PostgreSQL A ở giới hạn 384 MiB khi thử tải. Tăng **cả ba PostgreSQL lên 768 MiB** bằng cập nhật resource trực tiếp và lưu vào Compose, giữ nguyên container/volume tại thời điểm tăng. Bài 20 client sau đó chạy đạt, PostgreSQL A không restart thêm. [Bằng chứng OOM/resource](verification/multihost/startup-rollout-pg-memory.json). Hai lần restart PG trước khi sửa được giữ trong counter/bằng chứng, không diễn giải thành restart bằng 0 của database.

### Kết quả nghiệm thu

| Nội dung | Kết quả đã chạy |
|---|---|
| Năm DB riêng và quyền owner | Đủ năm DB/role; năm CONNECT đúng owner được phép, 20 CONNECT chéo bị từ chối |
| Ba PostgreSQL và ba SQL proxy | Cùng system identifier, một primary/hai standby; proxy trỏ primary; xem snapshot hạ tầng cuối |
| Redis/Sentinel | Một primary/hai replica online, ba Sentinel đủ quorum |
| Kafka | Topic thông báo RF3, cả ba partition ISR 3 |
| Luồng nghiệp vụ | Catalog barrier → giữ ghế → replay cùng booking qua A/B/C → một payment → PAID → hủy/hoàn tiền → trả ghế → hai sự kiện Notification: **đạt** |
| Tranh ghế | 20 khách đồng thời qua ba Booking: **một HTTP 201, 19 HTTP 409**; booking thử đã hủy, 20 tài khoản thử đã disable |
| Mất một Payment replica | Dừng Payment A: 18/18 lần đọc trạng thái qua ba edge do B/C phục vụ; A đã bật và readiness về 200 |
| Backend | 33 bài: 23 pass, 10 skip do thiếu fixture tương ứng, 0 fail; bài startup tích hợp chạy riêng 1 pass; sáu bài công cụ config pass |

Bằng chứng: [hạ tầng](verification/multihost/startup-rollout-infrastructure-final.json), [quyền database](verification/multihost/startup-rollout-isolation.json), [luồng v3](verification/multihost/startup-rollout-flow-v3.json), [20 client](verification/multihost/startup-rollout-contention.json). Thử lỗi ứng dụng: [Payment A dừng/bật](verification/multihost/startup-rollout-payment-failover.json), chỉ đọc trạng thái payment đã có, không phải thử tiền đang xử lý. Payment dùng provider cấu hình `mock`; merchant thật chưa được nghiệm thu.

Các lượt trước bị gián đoạn bởi peer offline, timeout và OOM được giữ làm lịch sử. Fixture bị timeout đã được recovery xử lý: [hết hạn hold, booking FAILED](verification/multihost/startup-rollout-fixture-recovery.json), [hủy/hoàn tiền và release hold](verification/multihost/startup-rollout-fixture-ab-recovery.json). [Checkpoint v2 lưu riêng](verification/multihost/rollout-v2-checkpoint.md).

**Phần cần làm tiếp sau bài mô phỏng mất stack/host:** physical power-off/kernel, RPO với ACK liên tục/in-flight COMMIT, partition/fencing và rehearsal restore năm DB. Tiếp tục từ cấu hình hiện hành; không chạy lại migration hay khởi tạo cụm. [Runbook khôi phục/kiểm tra](../infra/multihost/STARTUP_RECOVERY.md).

## 1. Hệ thống tại checkpoint cả ba máy online

Bảng mô tả checkpoint nghiệm thu khi cả ba máy online. Vai trò leader/standby có thể đổi; ưu tiên JSON mới nhất ở phần đầu tài liệu.

| Hạng mục             | Kết quả xác minh tại checkpoint                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Máy vật lý          | A: Mac ARM; B/C: Windows; Docker Desktop chạy Linux containers trên từng máy                                                   |
| Kết nối              | IP Tailscale; không yêu cầu ba máy cùng Wi-Fi; chưa dùng Kubernetes                                                         |
| Ứng dụng             | Năm service trên từng A/B/C, ba replica mỗi service; tổng 15 endpoint `/ready`                                              |
| Web edge | HTTPS TailVIP `cinemax.tail411db8.ts.net` qua ba Tailscale entry → HAProxy/Nginx; ba IP :5174 dự phòng |
| PostgreSQL/Patroni     | Ba node, tổng cộng một primary và hai standby; A primary, B sync standby, C standby streaming                                  |
| Dữ liệu PostgreSQL   | **Năm database nghiệp vụ riêng**, mỗi service có database/role riêng; `cinema_management` được giữ làm archive |
| PostgreSQL replication | B/C streaming, lag báo bằng 0 tại snapshot; ba proxy SQL đều kết nối được tới primary hiện hành                       |
| etcd                   | Ba endpoint healthy; quorum 2/3                                                                                                    |
| Redis                  | **A đang là primary**, B/C là hai replica online; Sentinel báo đủ ba thành viên dùng được và đạt quorum       |
| Kafka                  | Ba voter 1/2/3; controller leader ID 3 tại snapshot; topic thông báo RF3, ba partition đều ISR 3                              |
| Thanh toán            | Profile cấu hình `PAYMENT_PROVIDER=mock`; không phải tích hợp merchant thật                                               |
| Nghiệm thu chịu lỗi | Đã mô phỏng mất stack từng host và đo phục hồi/mẫu ACK; physical power-off, partition và RPO toàn cục còn chờ                        |

Vai trò primary/standby và leader là **động**, có thể đổi sau failover. A không còn chỉ là máy điều phối: hiện A có bản sao PostgreSQL, web edge, ứng dụng và các thành viên quorum riêng. Docker Desktop vẫn dùng lớp Linux ảo hóa nội bộ; không có VM Linux bổ sung do nhóm tự quản lý trong profile này.

## 2. Phân bố theo máy

| Thành phần            | Mac A                                              | Windows B                                          | Windows C                                          |
| ----------------------- | -------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------- |
| IP Tailscale            | `100.90.1.98`                                    | `100.89.119.61`                                  | `100.93.150.22`                                  |
| Compose project         | `cinema-lan-a`                                   | `cinema-lan-b`                                   | `cinema-lan-c`                                   |
| Service ứng dụng      | Catalog, Seat, Booking/Auth, Payment, Notification | Catalog, Seat, Booking/Auth, Payment, Notification | Catalog, Seat, Booking/Auth, Payment, Notification |
| PostgreSQL/Patroni      | `pg-a`: primary                        | `pg-b`: sync standby                             | `pg-c`: async standby                                  |
| HAProxy + Nginx         | Có, HTTP đã kiểm tra                           | Có, HTTP đã kiểm tra                           | Có, HTTP đã kiểm tra                           |
| etcd                    | etcd-a                                             | etcd-b                                             | etcd-c                                             |
| Kafka broker/controller | ID 1                                               | ID 2                                               | ID 3                                               |
| Redis tại snapshot     | Primary                                            | Replica của A                                     | Replica của A                                     |
| Sentinel                | Một thành viên                                  | Một thành viên                                  | Một thành viên                                  |

Mỗi project `cinema-lan-a/b/c` có đủ năm container ứng dụng và bảy container hạ tầng: `pg`, `haproxy`, `gateway`, `etcd`, `redis`, `sentinel`, `kafka`. Các container Agent/Portainer nằm ngoài số 15 instance ứng dụng. Inventory và database URL được kiểm tra qua Docker/Portainer trên cả ba host.

Mỗi máy giữ config và tài nguyên runtime của mình; B/C không cần mount repo hoặc Docker socket của Mac để phục vụ. Portainer là giao diện quản trị riêng, không thuộc đường đi bắt buộc của giao dịch CineMax. Các stack `cinema-live`, `cinema-owned` hoặc dự án khác trên Docker không được tính là replica của cụm này.

## 3. Kiến trúc và giao thức

```mermaid
flowchart TB
  U["Trình duyệt: khách hàng / quản trị"]
  E["Ba edge A/B/C\nHAProxy :5174 → Nginx :18081"]
  I["Nginx internal A/B/C :18082\nOwner API"]
  A["Mac A\n5 service"]
  B["Windows B\n5 service"]
  C["Windows C\n5 service"]
  SQL["HAProxy SQL A/B/C :6432\nChọn backend có Patroni /primary = 200"]
  PG["PostgreSQL A/B/C :25432\n1 primary + 2 standby\n5 database riêng theo service"]
  D["etcd A/B/C :2379 / :2380\nQuorum 2/3, Raft"]
  R["Redis :16379 + Sentinel :26379\n1 primary + 2 replica"]
  K["Kafka A/B/C :29092 / :29093\n3 broker/controller, RF3, min ISR2"]
  U -->|HTTP, WebSocket| E
  E -->|HTTP API| A & B & C
  A & B & C -->|HTTP JSON nội bộ| I
  I -->|Theo miền nghiệp vụ| A & B & C
  A & B & C -->|PostgreSQL protocol| SQL
  SQL -->|SQL, chỉ tới primary| PG
  D -->|DCS, leader lease| PG
  A & B & C -->|RESP, Pub/Sub| R
  A & B & C -->|Kafka protocol| K
```

- Browser dùng một website; Nginx chọn upstream theo miền API, không yêu cầu frontend biết database nằm ở máy nào.
- Service trên A hiện ưu tiên proxy SQL A và internal API A, sau đó C/B. Danh sách fallback nằm trong `.env`, không hardcode lại ở frontend.
- HAProxy SQL kiểm tra Patroni `/primary`; standby không nhận traffic ghi qua proxy. Patroni REST, PostgreSQL và etcd là các giao thức/cổng khác nhau.
- PostgreSQL truyền WAL để đồng bộ các bản dữ liệu. etcd dùng Raft để thống nhất thông tin điều phối; etcd không giữ dữ liệu phim, vé hay thanh toán thay PostgreSQL.
- URL web chung đã có HTTPS tại Tailscale Serve. Sau điểm kết thúc TLS, hop Docker tới HAProxy/Nginx và RPC liên service vẫn HTTP; chưa nghiệm thu mTLS giữa service.

### Cổng đang dùng

| Thành phần             | Cổng host                                                                                      | Vai trò                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Web qua HAProxy          | `5174`                                                                                        | Browser → HAProxy → Nginx public                     |
| Nginx public trực tiếp | `18081`                                                                                       | HAProxy → Nginx; `/health`                          |
| Nginx internal           | `18082`                                                                                       | Owner API giữa service; `/health`                   |
| PostgreSQL proxy         | `6432`                                                                                        | Service kết nối primary hiện hành                  |
| PostgreSQL trực tiếp   | `25432`                                                                                       | Replication và truy vấn quản trị được phép     |
| Patroni REST             | `18080`                                                                                       | `/patroni`, `/cluster`, `/primary`, `/replica` |
| etcd                     | `2379`, `2380`                                                                              | Client/DCS và trao đổi peer                         |
| Redis, Sentinel          | `16379`, `26379`                                                                            | Dữ liệu cache/PubSub và phát hiện primary         |
| Kafka                    | `29092`, `29093`                                                                            | Client/broker và controller                           |
| Ứng dụng trực tiếp   | Catalog `14006`, Notification `14005`, Seat `14001`, Booking `14003`, Payment `14004` | Chỉ host có instance tương ứng mới publish cổng |

Các cổng này dùng trong tailnet; không thay việc kiểm tra firewall trên từng Windows và quyền truy cập tailnet. Không mở Docker API không xác thực ra mạng chỉ để điều khiển từ xa.

## 4. Năm database độc lập đang phục vụ production

Đợt cutover đã chuyển 10 instance ban đầu sang `INDEPENDENT_DATABASES=true`; sau đó đã bổ sung năm instance còn thiếu. **Hiện cả 15 instance trên A/B/C** dùng cờ này và database riêng theo service. Các URL database thực trong container đã được đọc lại qua Docker API, không chỉ đối chiếu Compose.

| Service      | Database                | Schema nghiệp vụ | Role kết nối          |
| ------------ | ----------------------- | ------------------ | ----------------------- |
| Catalog      | `cinema_catalog`      | `catalog`        | `cinema_catalog`      |
| Seat         | `cinema_seat`         | `seat`           | `cinema_seat`         |
| Booking/Auth | `cinema_booking`      | `booking`        | `cinema_booking`      |
| Payment      | `cinema_payment`      | `payment`        | `cinema_payment`      |
| Notification | `cinema_notification` | `notification`   | `cinema_notification` |

- Đây là năm database PostgreSQL thật, không phải đổi tên schema. Mỗi database vẫn có schema miền để giữ các truy vấn và trigger hiện có. Role chỉ được CONNECT database của miền mình; cả **20 cặp kết nối chéo** đã bị từ chối trong kiểm tra thực.
- A/B/C cùng lưu cả năm database bằng WAL replication trong **một cụm PostgreSQL HA**. Chưa phải năm cụm PostgreSQL vật lý độc lập. A từng là primary tại checkpoint SQL lịch sử; vai trò hiện hành phải đọc lại, cùng system identifier `7713249656756183072`.
- Đã nhập **23 bảng dữ liệu nguồn, 695 hàng tại snapshot cuối**; hash dữ liệu các bảng khớp trước khi mở ghi. Catalog giữ các hàm trigger public; sequence/default/FK nội miền đi cùng pg_dump/pg_restore. Đã chạy thử trigger trước mở ghi và nghiệp vụ sau mở ghi.
- Đã bổ sung journal `catalog.sales_operations`, hàng rào `seat.sales_barrier` và marker `deployment_admin.import_state` tại các database đích. Giao dịch Catalog/Seat qua hai DB dùng owner API và trạng thái bền vững; không dựa vào advisory lock dùng chung xuyên database.
- Bốn tài khoản có sẵn được đối chiếu: ID, password hash và role giữ nguyên. Smoke dùng tài khoản fixture đăng ký qua API, kiểm tra đăng nhập rồi vô hiệu hóa/revoke token sau khi hoàn tất; không đặt lại mật khẩu người dùng.

`cinema_management` **vẫn tồn tại để lưu nguồn trước cutover**: đã thu hồi CONNECT khỏi năm role ứng dụng, không còn phiên ứng dụng kết nối, mặc định read-only và có comment archive. `postgres` là database quản trị mặc định. Vì vậy pgAdmin có thể hiển thị nhiều hơn năm database, nhưng chỉ năm database trong bảng trên phục vụ nghiệp vụ. Không xóa archive hay trỏ ứng dụng về archive sau khi DB mới đã nhận ghi.

`.env` của cả ba host đã cập nhật `INDEPENDENT_DATABASES=true` và năm biến `*_DATABASE_NAME=cinema_<domain>`; Compose sử dụng các biến này. Các fallback legacy trong Compose/`.env.example` phục vụ bước bootstrap ban đầu, không mô tả runtime sau cutover. Script `apps` chặn cấu hình trộn flag/database, bootstrap sau split chỉ kiểm tra marker/migration, không seed lại database chung.

Backups/dump/role/config thật nằm trong `database/backups/` và `infra/multihost/secrets/` trên máy A, không đưa vào Git. Công cụ import chặn chạy lại khi đã split hoặc khi database đích đã tồn tại. Hướng dẫn phục hồi và backup hiện hành: [runbook chuyển database](../infra/multihost/INDEPENDENT_DATABASES.md).

## 5. HA hiện hoạt động ở những tầng nào?

### PostgreSQL/Patroni

- Ba PostgreSQL đều dùng container `linux/amd64`; A chạy giả lập trên Mac ARM. A đã clone từ primary C và streaming thành công, không tạo cụm mới.
- Chính sách DCS thực tế: `synchronous_mode=true`, `synchronous_node_count=1`, `synchronous_mode_strict=false`, `ttl=45`, `loop_wait=10`, `retry_timeout=15`, `maximum_lag_on_failover=1048576`.
- Có hai standby nhưng chỉ yêu cầu một standby synchronous khi khả dụng; không khẳng định B/C luôn cùng synchronous.
- Strict tắt cho phép tiếp tục ghi khi không có standby sync. Những ghi đó có thể mất nếu primary lỗi trước khi dữ liệu được sao chép; không cam kết RPO bằng 0 cho mọi tình huống.
- Các giá trị trong `bootstrap.dcs` áp dụng khi bootstrap; sửa YAML không tự sửa DCS của cụm đã tồn tại.
- `/patroni` trả 200 cho trạng thái node không chứng minh node là primary. `/primary` trả 503 trên B/C khi đang là standby là hành vi đúng. `HTTP 000` từ curl là chưa nhận HTTP response, cần xem lỗi kết nối/timeout.

### Ứng dụng và HTTP

- Ba instance mỗi service chạy song song, một instance trên từng A/B/C; các replica ứng dụng không có bầu chọn primary/standby như PostgreSQL.
- Nginx có nhiều upstream; backend HTTP client có retry/failover cho các trường hợp được cho phép. Request đang xử lý vẫn có thể lỗi, nhất là POST đã gửi hoặc mất kết nối sau commit.
- URL chung đã dùng TailVIP với entry A/B/C; browser giữ cùng origin khi đổi entry. Ba URL IP không tự đổi host. Đã thử mất entry, chưa thử kết hợp mất toàn host qua URL mới.
- Khóa nghiệp vụ, idempotency và recovery bảo vệ giao dịch khi thử lại; không dựa vào việc khôi phục bộ nhớ của container đã chết.

### Redis/Sentinel

Snapshot khi ba máy online xác nhận A primary, B/C replica online; `sentinel ckquorum cinema` báo ba Sentinel usable và đủ quorum/failover authorization. Primary ban đầu B trong cấu hình bootstrap không cố định vai trò hiện tại. PostgreSQL vẫn là nguồn sự thật cho ghế/hold; không dùng cache để tái tạo ghế đã bán.

### Kafka/outbox

Đã kiểm tra `cinema.notifications`: ba partition, replication factor 3, `min.insync.replicas=2`, cả ba partition ISR 3. Controller voters `[1,2,3]`, controller leader ID 3 tại snapshot. Controller leader và partition leader là hai khái niệm khác nhau; partition hiện phân bố leader trên các broker.

Booking ghi outbox cùng transaction nghiệp vụ; publisher gửi lại, Notification dùng inbox/dedup và lease theo mã nguồn. Kafka không tự giữ mọi request HTTP thất bại, không tự mở trang Payment trong browser, không thay việc xác minh giao dịch thanh toán. SMTP/merchant thật không được nghiệm thu trong checkpoint này.

## 6. Điểm chưa được xác minh đầy đủ

| Hạng mục                                 | Đã biết                                                                                                             | Cần làm tiếp                                                                      |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| HAProxy B/C biết pg-a | Đã triển khai và nghiệm thu proxy/SQL khi A primary; nghiệp vụ đa máy đạt | Tái kiểm tra sau khi cụm online; phần cơ bản này không còn là mục chưa triển khai |
| A lên primary qua mọi đường truy cập | Đã đọc SQL qua cả ba proxy khi A là primary; cùng system identifier                                                               | Switchover có kiểm soát và thử ba cổng SQL cùng nghiệp vụ                   |
| Chịu lỗi host/rejoin | Đã SIGKILL 12 container trên từng host và nghiệm thu rejoin/mẫu ACK | Chưa cắt OS/điện thật hoặc đo toàn host qua URL chung; hiện B/C offline nên cần phục hồi quorum trước |
| Network partition/fencing                  | Docker Desktop chưa có watchdog/fencing đã nghiệm thu                                                             | Thử riêng model partition/pause; không lấy fail-stop host thay cho partition     |
| Năm database độc lập                   | Đã chuyển 10 instance ban đầu và mở rộng lên 15; hash 23 bảng nguồn khớp; 20 kết nối chéo bị từ chối | Backup/restore năm DB hiện hành và rehearsal phục hồi phối hợp               |
| Một URL web tự phục hồi | Đã có HTTPS TailVIP, thử từng entry phục vụ độc lập, giữ phiên/WSS | Thử tiếp mất toàn host với client ngoài host lỗi; chưa có RTO toàn host cho URL mới |
| Build/config B/C | Đã xác minh source/dependency native images và hash JS/CSS frontend trên A/B/C | Còn chuẩn hóa phát hành tự động/inventory OS–WSL; không còn thiếu đối chiếu frontend cơ bản |
| RTO/RPO và khôi phục backup             | Đã có số đo mất stack/host và mẫu ACK; chưa nghiệm thu RPO toàn cục/restore                                                                            | Rehearsal, restore trên môi trường cô lập, giữ bằng chứng                   |

## 7. Việc cần làm trên A/B/C tiếp theo

### A — Mac

A hiện chạy đủ năm service, PostgreSQL/Patroni, HAProxy và Nginx; không cần khởi tạo lại. Cấu hình A ưu tiên DB/internal API cục bộ rồi C/B. Giữ PostgreSQL `linux/amd64` để tương thích cụm; không đổi sang ARM native trên volume dữ liệu hiện tại.

Kiểm tra từ gốc repo:

```sh
./infra/multihost/start.sh status
curl --noproxy '*' http://100.90.1.98:18080/cluster
```

### B và C — Windows

B/C đã được kết nối Portainer qua Agent trong đợt cutover. Đã cập nhật file Compose/start/bootstrap/HAProxy, `.env` và runtime ứng dụng trên cả hai Windows. Không cần chạy lại migration. Các bước dưới là hướng dẫn đồng bộ cho contributor về sau, không phải các việc còn chưa triển khai:

1. Đồng bộ `infra/multihost/compose.yml`, `haproxy.cfg`, `start.ps1`, `start.sh` từ bản mới. Giữ `.env`/secret riêng, không copy `.env` của A đè lên Windows.
2. B: `PEER_EDGE_IP=100.93.150.22`; C: `PEER_EDGE_IP=100.89.119.61`. Cả hai thêm `PEER_EDGE_2_IP=100.90.1.98`.
3. Thêm `100.90.1.98:6432` vào `DB_PROXY_HOSTS`, `100.90.1.98:18082` vào `INTERNAL_API_HOSTS`; ưu tiên local của mỗi Windows như trước.
4. Chạy lần lượt B rồi C, giữ edge còn lại hoạt động:

```powershell
.\infra\multihost\start.ps1 haproxy
.\infra\multihost\start.ps1 apps
.\infra\multihost\start.ps1 status
```

Script kiểm tra file/cú pháp HAProxy trong container trước khi tạo lại proxy. Việc thay proxy có thể ngắt kết nối đang đi qua nó. Không chạy `init`, không recreate PostgreSQL B/C chỉ để thêm A. Container tạo tay từ image HAProxy trong Portainer không tự có mount cấu hình hoặc biến môi trường của Compose.

Đợt cutover đã kiểm tra mount/config. Không tự chạy lại các lệnh thay container khi không có thay đổi. Docker API qua Agent dùng đường dẫn Linux của Docker Desktop; công cụ triển khai đã chuẩn hóa đường dẫn Windows và giữ nguyên quyền đọc file cấu hình khi backup/restore.

## 8. Kịch bản demo và tiêu chí nghiệm thu

Các bài dưới đây giữ làm kế hoạch mở rộng. Đã đạt bài 20 client, mất Payment replica và mô phỏng mất stack từng host; xem checkpoint HA và DEMO cho điều kiện/kết quả, không dùng chúng thay cho physical power-off hoặc partition:

| Bài thử                       | Thao tác                                                      | Kết quả cần chứng minh                                                       |
| ------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Mất một replica ứng dụng    | Dừng một Payment/Seat instance                               | Replica còn lại phục vụ request mới; retry không nhân thanh toán/đơn   |
| Tranh một ghế                 | Đã chạy 20 client qua A/B/C cùng suất/ghế | Đạt một thành công, 19 conflict; xem `startup-rollout-contention.json`                |
| Chuyển primary có kiểm soát | Sau khi B/C biết pg-a, dùng Patroni switchover               | Ba proxy trỏ đúng primary mới; hai node còn lại theo WAL                   |
| Tắt host A/B/C lần lượt     | Một host mỗi lượt; phục hồi đủ cụm trước lượt sau | Còn quorum; dùng URL sống; giao dịch và dữ liệu khôi phục đúng        |
| Redis failover                  | Dừng primary Redis hiện hành, không giả định luôn ở B | Sentinel chọn primary mới, app kết nối lại; trạng thái ghế dựa trên DB |
| Kafka mất một broker          | Dừng một broker rồi bật lại                               | ISR và publish/retry được quan sát; inbox không nhân tác động          |
| Host quay lại                  | Bật Docker Desktop trên host đã tắt                       | PG/Kafka/Redis theo kịp và join lại; không tự trở thành primary thứ hai  |
| Backup/restore                  | Restore vào môi trường cô lập                            | Dữ liệu, role, sequence, journal/barrier, outbox/inbox còn đúng             |

Dùng client nằm ngoài host bị tắt để lưu thời điểm lỗi và ACK. Phân biệt lỗi trước/sau commit, giao dịch tiền mơ hồ và đơn hết hạn giữ ghế. Không cam kết mọi request đang chạy đều thành công hoặc tự phát lại POST một cách mù quáng.

## 9. Vận hành và nguyên tắc kế thừa

- URL chính: `https://cinemax.tail411db8.ts.net`. IP dự phòng: `http://100.90.1.98:5174`, `http://100.89.119.61:5174`, `http://100.93.150.22:5174`.
- Xem đúng project `cinema-lan-a/b/c` trong Portainer. Lọc tên container để tránh thao tác vào stack local cũ hoặc dự án khác.
- `start.sh stop` / `start.ps1 stop` giữ volume nhưng dừng toàn project trên máy đó; chỉ dùng khi chủ động thử host/service interruption.
- Không dùng `docker compose down -v`, không xóa khóa initialize/leader trong etcd, không copy data directory ARM/AMD64 để “đồng bộ”. Thêm standby qua clone/WAL của Patroni.
- Không chạy lại `init` trên cụm có dữ liệu. Thay đổi database cần kế hoạch migration, backup, nguồn ghi duy nhất và rollback phù hợp.
- Mỗi lần sửa topology, IP, replication policy hoặc thực hiện thử lỗi phải cập nhật tài liệu và hồ sơ `docs/verification/multihost/`. Ghi rõ phần đã chạy, phần chỉ có cấu hình nguồn và phần chưa đo.
- Endpoint healthy trong một snapshot không thay thế thử lỗi, kiểm thử nghiệp vụ, kiểm chứng quyền hay restore. Các tài liệu báo cáo/slide phải ghi đúng mô hình runtime hoặc nêu rõ là kiến trúc mục tiêu.

## 10. Vận hành URL chung

Đã kích hoạt, xem checkpoint đầu tài liệu và [ENTRY_URL.md](../infra/multihost/ENTRY_URL.md). Project chính vẫn 12 container/máy, thêm một entry Running/máy trong project riêng. `deploy-entry.py status` xác minh login/node và HTTPS; `test-shared-entry.py --allow-entry-fault` chủ động dừng entry, không dùng thay lệnh xem trạng thái. Test cũ SIGKILL 12 container chính không tự dừng project entry.

## 11. Sửa hiện tượng proxy loại nhầm primary — 29/11/2026

Đã áp dụng thật trên A/B/C: SQL HAProxy `timeout connect=5s`, `timeout check=10s`, `inter=5s`, `fall=3`, `rise=2`; HTTP web check 5 giây. Patroni sử dụng Unix socket và giới hạn truy vấn giám sát 5 giây, thay vì trùng deadline ngầm 2 giây của proxy. Giữ kiểm tra `/primary=200`, leader lease/quorum và đóng session khi backend được xác định DOWN. Không đổi URL database, tài khoản, cơ chế commit hay tự phát lại SQL. Không restart PostgreSQL trong lượt rollout. Ngân sách mới chấp nhận phản hồi chậm hơn nhưng có thể kéo dài thời gian phát hiện lỗi; không suy ra RTO mới từ bảng đo cũ.

Chẩn đoán chỉ đọc trong container HAProxy: `wget -qO- 'http://127.0.0.1:8404/stats;csv'`. Cổng 8404 chỉ bind loopback bên trong container, không publish trên host. Backend PostgreSQL standby báo `DOWN/L7STS/503` là đúng; cần đúng một primary `UP/L7OK`, không có chu kỳ primary DOWN/UP vì timeout khi cụm ổn định. HAProxy 3.0 cần hoàn tất phân loại backend sau khi restart; giữ cửa sổ bảo trì và kiểm tra trước khi thử giao dịch.

Hồ sơ: [tổng hợp nghiệm thu](verification/multihost/healthcheck-fix-summary.json), [rollout](verification/multihost/healthcheck-fix-rollout.json), [regression](verification/multihost/healthcheck-fix-regression.json), [nghiệp vụ](verification/multihost/healthcheck-fix-flow.json), [quan sát thô](verification/multihost/healthcheck-fix-observation.json), [kết nối SQL](verification/multihost/healthcheck-fix-sql.json), [hạ tầng](verification/multihost/healthcheck-fix-infrastructure.json). Kết quả: 601,6 giây, 540 readiness/108 web/309 truy vấn SQL đạt, không đứt SQL hoặc timeout mới trong log. B primary timeline12, A/C streaming khi kiểm tra. Raw monitor có false alarm do tiền tố `* L7OK` chỉ check đang chạy; nguồn đã sửa, tổng hợp giữ bằng chứng và diễn giải đúng theo tài liệu hãng. Bài quan sát chỉ có hiệu lực trong khoảng thời gian ghi trong JSON, không thay phép cắt host mới; giữ nguyên các lượt lỗi và RTO lịch sử trong DEMO.

### Mở năm database bằng pgAdmin4

Register Server → Connection: Host A `100.90.1.98` (hoặc B/C), Port `6432`. Mỗi kết nối đặt cả Maintenance database và Username theo một trong năm tên: `cinema_catalog`, `cinema_seat`, `cinema_booking`, `cinema_payment`, `cinema_notification`. Mật khẩu lấy từ secret được cấp; không commit vào tài liệu. Cổng này chọn primary hiện hành, không phải kết nối cố định PostgreSQL trên A. Năm database logic cùng được WAL-replicate trong cụm, không có database tổng để service truy cập chéo. Đã xác minh thông tin runtime của A/B/C trùng nhau theo service và đăng nhập thành công đủ 15 kết nối qua ba proxy: [biên bản](verification/multihost/pgadmin-access-check.json).

## 12. Mở rộng từ 10 lên 15 instance — 29/11/2026

Yêu cầu đã chốt: **mỗi máy chạy đủ Catalog, Seat, Booking/Auth, Payment, Notification**. Đã thêm Seat/Booking/Payment trên A, Notification trên B, Catalog trên C. Không thêm database hoặc chạy lại migration: ba replica cùng service dùng đúng database miền, dữ liệu được PostgreSQL HA sao chép trên ba máy. Ba Nginx có ba upstream cho từng service; script `apps` của Bash/PowerShell khởi động đủ năm service và gateway trên mọi node.

Công cụ `infra/multihost/rollout-all-services.py` chỉ bổ sung instance còn thiếu, dùng image có sẵn đúng kiến trúc tại host đích, kiểm tra readiness trước khi quảng bá backend mới và reload Nginx nhẹ nhàng. Source không đổi quy tắc idempotency, lease/outbox/inbox hay khóa ghế. Việc có ba replica ứng dụng không tạo một primary/hai standby ở tầng Node.js: cả ba ứng dụng cùng phục vụ.


## Cập nhật 30/11/2026: SMTP, VNPay và giám sát tập trung

- Đã đối chiếu: SMTP thông báo/khôi phục mật khẩu và VNPay initiate/IPN/Return/refund đã có từ trước. Bản cập nhật giữ các luồng này, dùng chung cấu hình SMTP có TLS, bổ sung kiểm tra production, sửa chữ ký refund theo trường của VNPay, giữ thời điểm tạo giao dịch khi retry và để Return chỉ điều hướng; IPN cập nhật kết quả. Refund chưa xác nhận được phải chờ đối soát, không tự đánh dấu thành công.
- Trên A, `cinema-monitoring` chạy bốn container Prometheus, Alertmanager, Blackbox và exporter Redis/Sentinel/Kafka; Grafana chạy native macOS bằng LaunchAgent để tránh quá tải Docker VM 4 GB. Dashboard theo dõi 15 app instance và A/B/C; tách tiến trình sống, readiness và khả năng ghi dữ liệu. Cổng chỉ bind loopback: Grafana `http://localhost:13000/d/cinemax-multihost`, Prometheus `http://localhost:19090/alerts`, Alertmanager `http://localhost:19093`. Tài khoản Grafana `cinema-monitor`, mật khẩu riêng tại `infra/monitoring/.env`.
- Alertmanager hiện nhận cảnh báo để xem trên giao diện; **chưa có email/webhook cảnh báo ra ngoài**. Bộ giám sát này chưa HA và mất cùng máy A.
- Chưa có SMTP credentials, VNPay merchant production và HTTPS callback công khai. Chưa nghiệm thu gửi thư/thu tiền/hoàn tiền thật; không đổi cờ thanh toán sang production. URL Tailscale chung là private, không dùng thay public IPN. Listener giới hạn callback tại `127.0.0.1:18444` chưa được publish Internet.
- B/C offline ở thời điểm thực hiện; cụm database không đủ quorum, nên A có thể `/live=200` nhưng `/ready=503`. Không reset database, không ép promote. Việc cập nhật image cho A ghi riêng trong receipt `docs/verification/multihost/integrations-20261130-rollout-a.json`; B/C cần rollout native image khi online rồi mới nghiệm thu nghiệp vụ toàn cụm.
- Hướng dẫn kích hoạt và những bước còn thiếu: [PROVIDERS.md](../infra/multihost/PROVIDERS.md); vận hành/cảnh báo: [monitoring README](../infra/monitoring/README.md).

Kết quả rollout đợt này: năm service trên A đã chạy image `cinema-backend:integrations-20261130-a-arm64`, giữ nguyên environment/database URL; `/live` đã đạt cho cả năm. B/C chưa được thay image khi offline. Kiểm thử backend: 40 ca, 30 đạt, 10 ca tích hợp cần DB/Kafka được skip; không coi các ca skip là nghiệm thu ngân hàng hoặc nghiệp vụ toàn cụm. Dashboard đã kiểm tra qua API, datasource và luồng cảnh báo Prometheus → Alertmanager; xem receipt `integrations-20261130-monitoring.json`.


## SMTP với mock payment — cập nhật 30/11/2026

Quyết định hiện hành của chủ dự án: giữ `PAYMENT_PROVIDER=mock`, `ALLOW_MOCK_PAYMENTS=true`; tạm hoãn merchant VNPay và URL thanh toán công khai. Không đổi logic giữ ghế, thanh toán mock hoặc dữ liệu database.

- Booking và Notification trên A đã nhận secret SMTP qua môi trường chạy, xác thực thành công từ từng container; image, database URL, JWT và các biến ngoài SMTP giữ nguyên. File `secrets/smtp.env` đã được Compose đọc cho các lần khởi động sau.
- `check-providers.js --verify-smtp` theo nhà cung cấp đang chọn; mock không bị báo thiếu merchant. Dùng `--provider vnpay` khi muốn kiểm tra điều kiện production sau này.
- Secret chỉ nằm trong file riêng được Git ignore, không ghi mật khẩu trong tài liệu kế thừa.
- Biên bản: `docs/verification/multihost/smtp-rollout-a.json`, `smtp-preflight.json`, `smtp-self-test.json`. Kết quả gửi kiểm thử phân biệt SMTP chấp nhận và người nhận xác nhận Inbox; không dùng kết quả SMTP để khẳng định checkout nghiệp vụ đã đạt.
- B/C chưa truy cập được trong lần này, cần áp dụng cấu hình tương ứng khi online. Cụm PostgreSQL/etcd vẫn thiếu quorum; chưa nghiệm thu checkout mock → outbox/Kafka → email hoặc khôi phục mật khẩu qua API. Không reset cụm hoặc ép promote.
- Kiểm thử backend: 41 ca, 31 đạt, 10 ca phụ thuộc DB/Kafka được skip, không có ca thất bại.


### Email đặt vé đầy đủ — cập nhật 30/11/2026

Đã thêm mẫu email HTML + text: họ tên, điện thoại, email, phim, ngày giờ chiếu, số lượng/danh sách ghế, tổng tiền, mã đặt vé và trạng thái thanh toán nổi bật. Booking đưa snapshot thông tin vào outbox; Notification render và lấy poster HTTPS từ API Catalog, không đọc chéo database. Không thêm schema, giữ tương thích thông báo text cũ và giữ các trigger xác nhận/hủy hiện hành. Giữ mock payment. Chi tiết và bằng chứng tại `infra/multihost/PROVIDERS.md`, `docs/verification/email/`.

Đã kiểm tra mẫu PAID/UNPAID trên desktop và màn hình 390px, ảnh phim tải được. Kiểm thử tập trung trên PostgreSQL riêng đạt 8/8, gồm pipeline snapshot/inbox/delivery, dedup, tương thích text và worker mất lease không gửi. Bộ kiểm thử thông thường: 44 ca, 33 đạt, 11 ca phụ thuộc hạ tầng được skip; hai ca DB liên quan mẫu email được chạy riêng trong nhóm kiểm thử tập trung nói trên.

Rollout lần này áp dụng trên A, giữ nguyên cấu hình SMTP/database và mock payment. B/C chưa truy cập được; chưa nghiệm thu checkout toàn cụm khi thiếu quorum. Demo mẫu bằng hai file `booking-paid.html`, `booking-unpaid.html`; sau khi cụm hoạt động lại, đặt/thanh toán mock và đối chiếu email với thông tin đơn thực tế. Mẫu preview dùng dữ liệu kiểm thử, không được trình bày như vé thật.


## Khởi động một lệnh và chẩn đoán SERVICE_NOT_READY — 30/11/2026

Entry point: `./start-dev.sh`. Script tự chọn multihost khi có `infra/multihost/.env`, ưu tiên hơn marker `infra/live/.active.json` từ triển khai trước. Lỗi cũ là launcher có thể vào nhầm stack live trong khi cấu hình/dữ liệu hiện hành ở multihost. Có thể chọn profile tường minh bằng `--stack multihost|live|local`; không tự fallback sang profile khác khi cụm lỗi, tránh người dùng tưởng mất dữ liệu do đổi database.

Helper `infra/multihost/start-all.py` mở Docker Desktop trên Mac nếu daemon chưa sẵn sàng, kiểm tra Tailscale/IP, bật các container dữ liệu đã tồn tại và năm app/gateway, shared entry và giám sát đã cài. Giữ nguyên image, môi trường SMTP, các secret, volume và năm database; không tự migrate/build lại backend/bootstrap/force-promote. Thiếu container dữ liệu thì dừng để xử lý provisioning thay vì vô tình tạo cụm rỗng. Nếu frontend dist chưa có, build frontend; multihost dùng Nginx tại cổng 5174 và URL Tailscale hiện hành, không giành cổng 5173 của IDE.

Kiểm tra bằng `./start-dev.sh --status`. Web /health=200 chưa đủ: cần quorum etcd, đúng một Patroni primary, cả năm API trên máy chạy /ready=200, Kafka có leader/ISR tối thiểu 2 và Sentinel xác nhận quorum trước khi báo thành công. Đếm và in readiness toàn bộ 15 app; một host còn thiếu có thể vẫn phục vụ từ hai host còn lại, nhưng phải ghi rõ chưa đủ 15/15.

Nếu có `PORTAINER_PASSWORD` trong process environment, script dùng các Agent đã đăng ký để bật container hiện có trên B/C khi hai máy/Agent truy cập được. Không lưu password vào script/biên bản, không cài lại Agent hay bật máy vật lý từ xa. Nếu không có credential, Docker Desktop trên B/C cần tự khởi động các container theo cấu hình/restart policy hoặc người vận hành bật chúng.

Chẩn đoán thực tế lần này: B/C chưa truy cập được, A là PostgreSQL replica; etcd A trả 503, không quan sát được primary ghi, 0/15 API ready. Kafka trên A cũng thiếu controller quorum, không phải lỗi chỉ ở trang thanh toán. Chủ dự án xác nhận chưa thể bật B/C; vì vậy chưa nghiệm thu thành công luồng khởi động khi đủ cụm. Không reset volume hoặc ép promote A để vượt tình trạng này. Sau khi B/C bật lại Docker/Tailscale, chạy lại đúng lệnh trên; ứng dụng tự retry kết nối database.

Bằng chứng hiện trạng: `docs/verification/multihost/start-dev-status.json`. Kiểm thử launcher: 4 ca kiểm tra điều kiện quorum/primary/readiness, chỉ start container đã dừng đúng project, và không bootstrap nếu thiếu container dữ liệu. Đã chạy thực tế entry point trên A, phân loại đúng lỗi phụ thuộc B/C và trả exit code 2 thay vì báo khởi động thành công giả.


## Admin: thống kê doanh thu và mẫu vận hành — 30/11/2026

Đã bổ sung doanh thu/ghế bán/khách mua duy nhất/tỷ lệ thanh toán-hủy/hoàn tiền theo ngày, biểu đồ doanh thu, xếp hạng phim, bảng tỷ trọng khách và xuất CSV. Mẫu vận hành được loại trừ khỏi doanh thu mặc định. Bổ sung danh sách vé đã thanh toán và giao dịch gần đây; giữ các quy tắc kiểm vé, đối soát/refund hiện có. Ô nhập liệu có placeholder.

Hai chế độ phân biệt rõ: xem 3 vé/giao dịch mẫu chỉ là preview; tạo 3 vé mẫu trong hệ thống gọi luồng giữ ghế + thanh toán mock qua các service và có idempotency. Hiện B/C chưa truy cập được, API tạo mẫu bị middleware SERVICE_NOT_READY chặn trước khi ghi; chưa có 3 bản ghi mới trong database chính. Không coi browser fixture là dữ liệu production. Source/FE và Booking/Payment/Notification đã rollout trên A; B/C chờ online.

Chi tiết định nghĩa chỉ số, thao tác tạo mẫu và giới hạn: `docs/ADMIN_ANALYTICS.md`. Bằng chứng: `docs/verification/admin/` (các ảnh/CSV kiểm thử dùng fixture có đánh dấu).
