# Đánh giá và bàn giao hệ thống Cinema_Management

> Cập nhật: **30/11/2026**. Tài liệu kế thừa cho contributor; ưu tiên checkpoint database-per-service mới nhất và hồ sơ thực chạy. Các quyết định/giai đoạn ngày 24–28/11 phía dưới là snapshot lịch sử, không thay thế trạng thái sau cutover. Đọc cùng `docs/MULTIHOST_PLAN.md` và runbook trước khi thay đổi luồng nghiệp vụ.

## Đánh giá mức độ hoàn thiện — 30/11/2026, khoảng 17:25 giờ Việt Nam

Ước lượng **80–85% theo mục tiêu đồ án phân tán**, khoảng **60–65% nếu xét vận hành thương mại lâu dài**. Đây là đánh giá theo rubric của reviewer, không phải tỷ lệ được đo tự động. Xem bảng tiêu chí, backlog ưu tiên và điều kiện nghiệm thu tại [COMPLETION_REVIEW.md](docs/COMPLETION_REVIEW.md).

Kiểm tra read-only mới: lần đầu 11/15 API ready, lần sau đã về 15/15 mà không thay cấu hình. B hiện là primary, A/C streaming; mẫu replication chưa xác nhận lag 0. Policy synchronous_mode_strict vẫn false. Chưa quy nguyên nhân readiness dao động hoặc việc admin từng vắng khỏi DB khi thiếu bằng chứng. Các checkpoint primary C/timeline25 và số đo lag0 phía dưới chỉ đúng tại thời điểm ghi nhận trước đó.

Phần cần ưu tiên: nghiệm thu ổn định/failover, partition/fencing, restore/PITR năm DB, mất host qua URL chung, tải/tranh ghế có p95/p99, cảnh báo ra ngoài và dự phòng giám sát. Giữ mock payment theo phạm vi đã chọn; tích hợp ngân hàng thật thuộc bước kinh doanh sau này. Đợt đánh giá này không triển khai hoặc đổi policy chạy.

## Runbook demo theo kịch bản — 30/11/2026

Đã viết lại [DEMO.md](DEMO.md) thành hướng dẫn từng bước: KB1 20 client tranh ghế; KB2 một đến ba instance ứng dụng dừng; KB3 mất một host bằng mô phỏng dự án hoặc shutdown máy thật; KB4 Notification ngừng rồi tiêu thụ Kafka và gửi email; KB5 idempotency. Mỗi bài có điều kiện đạt, bằng chứng và bước khôi phục. KB2 dùng IP A để chứng minh local routing chuyển sang replica khác; KB3 dùng URL chung từ máy còn sống và dừng cả entry nếu mô phỏng host bằng Portainer.

Thêm `infra/multihost/demo-20-clients.sh` bao lại công cụ contention có sẵn: cố định 20 client/ba Booking, giữ report cũ, in bảng 1/19 và lưu snapshot từng lượt. Công cụ gốc chỉ bổ sung tiến độ và tên phim/thời gian trong report, giữ logic tranh ghế/cleanup. Kiểm tra cú pháp Bash/Node và link Markdown đã đạt; đợt cập nhật này không chạy live contention, không dừng service/host hoặc gửi email. Bằng chứng chạy 20 client cũ vẫn có timestamp riêng; các lượt mới phải nghiệm thu lại, đặc biệt full-host qua URL chung.

Runbook cũ được lưu tại [DEMO_HISTORY_20261130.md](docs/DEMO_HISTORY_20261130.md), không dùng các checkpoint cũ thay trạng thái hiện hành.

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

Triển khai cốt lõi multihost/15 instance/năm DB logic/HA hạ tầng/HTTPS TailVIP đã có bằng chứng thực chạy, nhưng chưa hoàn tất nghiệm thu toàn host qua URL mới, partition/fencing, restore phối hợp/PITR và RTO/RPO toàn cục. Merchant/SMTP thật, cảnh báo tập trung/mTLS còn ngoài nghiệm thu production. Các mục cơ bản đã đạt nhưng còn để trong bảng “cần làm” của plan đã được sửa lại để tránh nhầm backlog với công việc triển khai xong.

**Snapshot hiện tại khác lần nghiệm thu online:** B/C được Tailscale báo offline; Agent timeout. A còn web HTTPS 200, nhưng etcd `RAFT NO LEADER`, PG replica và năm service `/ready=503`; tổng 0/15 ready. Cần bật Docker/Tailscale trên B/C rồi chờ quorum/catch-up, không suy ra hệ thống đang phục vụ nghiệp vụ từ HTTP200 của giao diện. [Đối chiếu](docs/verification/multihost/plan-audit-20261130.json), [snapshot](docs/verification/multihost/startup-rollout-status.json). Những số 15 ready/39 running ở checkpoint bên dưới là kết quả tại lúc đã online, không phải trạng thái live của snapshot này.

## URL chung đã hoạt động — 30/11/2026

**`https://cinemax.tail411db8.ts.net` đã phục vụ thật**, không còn ở trạng thái chờ chủ tailnet. C kết nối lại; đã dùng AUTH key có tag để đăng nhập ba Service host trong project `cinema-entry-a/b/c`, xác minh đúng tailnet và HTTPS. Tên chung dùng TailVIP `100.123.128.10`; không trỏ cố định A. Cả ba node đã có chứng chỉ sẵn. Canonical `FRONTEND_URL` lưu trong `.env` ba host và áp dụng lên ba Payment, cùng image/database như trước; các service khác không dùng biến này nên không restart chỉ để đổi biến.

Nghiệp vụ qua URL chung đạt: Catalog barrier, giữ ghế, replay qua ba Booking, một payment, PAID, hủy/hoàn tiền, trả ghế và hai Notification. Provider vẫn mock. Đã đăng nhập bằng trình duyệt một lần rồi SIGKILL các entry để lần lượt chỉ còn A, B, C phục vụ: URL/origin và access token giữ nguyên, `/me=200`, Catalog có 20 phim, WebSocket WSS nhận frame. Bước browser khi đổi entry mất 19,861/18,135/20,223 giây và có timeout đọc tạm thời; không gọi là zero downtime hoặc RTO toàn host.

Lượt browser đầu không đạt do lấy header HTML từ cache và lỗi kết thúc harness; đã giữ biên bản thất bại, sửa phép đo qua `/health` không cache và đóng stdin khi kết thúc. Lượt sau đạt, ba entry/restart policy phục hồi; fixture đã disable. Snapshot cuối: 15 service ready, 36 container chính + 3 entry chạy. Bộ công cụ: 12 pass/1 skip cần Docker fixture. [Tổng hợp](docs/verification/multihost/entry-summary.json), [nghiệp vụ](docs/verification/multihost/entry-flow.json), [browser](docs/verification/multihost/entry-browser.json), [thử entry](docs/verification/multihost/entry-failover.json), [lượt đầu](docs/verification/multihost/entry-failover-attempt1.json), [runbook](infra/multihost/ENTRY_URL.md).

Phạm vi mới là lỗi tầng entry, không tắt hệ điều hành/mất điện hoặc dừng đồng thời cả stack dữ liệu qua URL mới. Chưa có phép đo RTO/RPO toàn host mới, partition/fencing hay merchant/SMTP thật; các bài host-loss 29/11 vẫn là hồ sơ lịch sử riêng.

## Lịch sử sửa xác thực công cụ Portainer — 30/11/2026

Đã xác minh đăng nhập API local bằng `admin` và mật khẩu hiện hành thành công, không reset mật khẩu. Bổ sung `--prompt-password`, `--portainer-user`, `--portainer-url` cho deploy-entry để loại trừ biến môi trường cũ hoặc đích khác; hiển thị nguồn mật khẩu nhưng không hiển thị giá trị. Lỗi 401/422 đăng nhập được báo gọn, có chẩn đoán ký tự ẩn/khoảng trắng khi bị từ chối; không tự biến đổi mật khẩu hoặc thực hiện Docker khi login lỗi. Năm bài client và ba bài CLI/auth mới đạt, gồm buộc nhập lại dù env cũ và kiểm chứng không có request Docker khi bị từ chối. Hướng dẫn ở [ENTRY_URL.md](infra/multihost/ENTRY_URL.md). Tại thời điểm sửa login, URL chung còn chờ chủ tailnet; checkpoint kích hoạt phía trên thay thế trạng thái này.

## Lịch sử chuẩn bị URL chung — trước khi có quyền tailnet

Đã chuẩn bị Tailscale Services trên A/B/C: ba project `cinema-entry-a/b/c`, container Created/chưa đăng nhập, image v1.104.7 native, config và state volume riêng. Đã thử kết nối tới HAProxy bằng image thật và đối chiếu JS/CSS ba web; frontend tương đương. Watcher advertise/drain theo sức khỏe edge đã có test cách ly. Chưa có URL chung active: cần chủ tailnet tạo `svc:cinemax`, bật HTTPS, cấp AUTH key có tag và duyệt host. Chủ dự án xác nhận cần người quản trị hỗ trợ, vì quyền Portainer không đủ. Không thay danh tính Tailscale cá nhân, dừng service chính hay sửa dữ liệu.

URL dự kiến `https://cinemax.tail411db8.ts.net`; nghiệm thu TLS, đăng nhập/checkout, giữ phiên và failover cùng URL còn chờ quyền. [Bàn giao](infra/multihost/ENTRY_URL.md), [prepare](docs/verification/multihost/entry-prepare.json). Không dùng mốc này để tuyên bố đã hoàn thành HA ingress hoặc thay URL demo trước khi kiểm tra thực tế.

## Checkpoint sửa kiểm tra sức khỏe SQL proxy — 29/11/2026

Đã áp dụng cấu hình mới lên A/B/C, không restart PostgreSQL hoặc đổi dữ liệu/quyền sở hữu năm database. Nguyên nhân quan sát trước sửa: HAProxy dùng deadline kiểm tra ngầm 2 giây, trùng ngân sách truy vấn trạng thái Patroni 2 giây; primary trả chậm khiến proxy báo `Layer7 timeout`, không còn backend rồi ngắt các session. Đã đặt SQL `timeout check=10s`, connect 5 giây, chu kỳ 5 giây, fall 3/rise 2; web check 5 giây. Patroni dùng Unix socket nội bộ và ngân sách truy vấn giám sát 5 giây. Giữ nguyên `/primary`, leader lease/quorum và `shutdown-sessions` khi backend thật sự DOWN; không replay transaction.

Triển khai lần lượt B/C/A, chỉ restart proxy và nối lại session giám sát REST của Patroni; [biên bản](docs/verification/multihost/healthcheck-fix-rollout.json) xác nhận PostgreSQL không restart trong đợt áp dụng. Kiểm thử proxy cách ly đạt: primary chậm 3,2 giây vẫn được phục vụ; node bị demote bị loại; khi không còn primary thì không route ghi. Luồng giao dịch qua ba Booking đạt, có một payment, hoàn tiền/trả ghế và hai sự kiện Notification; fixture đã disable. [Nghiệp vụ](docs/verification/multihost/healthcheck-fix-flow.json), [regression](docs/verification/multihost/healthcheck-fix-regression.json).

Theo dõi 601,6 giây: 36 mẫu, 540/540 readiness và 108/108 kiểm tra web đạt; 309 truy vấn trên ba kết nối SQL bền đều đạt, không đứt session. Log ba proxy không có Layer7 timeout hoặc mất toàn backend SQL; Patroni không có statement timeout mới trong cửa sổ. Snapshot mới: B primary timeline12, C sync standby, A async standby, cả hai streaming lag0; Redis/Kafka/etcd đạt kiểm tra. [Tổng hợp nghiệm thu](docs/verification/multihost/healthcheck-fix-summary.json) giữ cả lỗi harness: raw monitor nhầm tiền tố `* L7OK` là lỗi dù primary UP, counter DOWN không tăng và probe đều đạt. Đã sửa cách đọc theo tài liệu HAProxy, giữ raw artifact và ghi rõ diễn giải trong tổng hợp. Đây là quan sát ổn định với B primary, không phải thử host-loss mới hoặc cam kết zero downtime.

## Checkpoint thử lỗi HA theo host — 29/11/2026

Đã chạy năm lượt SIGKILL toàn bộ 12 container CineMax trên một host, lần lượt A/B/C và các lượt thử lại; mỗi lần đều khôi phục đủ cụm trước khi chuyển lượt sau. A/B/C đều có một lượt đạt đủ đặt vé–thanh toán–hủy/hoàn tiền–trả ghế–Notification khi host lỗi còn dừng. Các lượt mất primary đã quan sát PostgreSQL A→C và C→A, Redis A→B và B→A; Kafka ISR2 khi thiếu một broker, ISR3 sau rejoin; etcd còn quorum hai node. Mẫu ACK cũ khớp digest trong cả năm lượt.

Hai lượt ban đầu có HTTP409 ở hủy hoặc GET500 sau hoàn tiền; trạng thái cuối đúng và được giữ nguyên bằng chứng. Công cụ test bổ sung retry GET giới hạn và đối soát cùng booking CANCELLING, không thay logic runtime hoặc thêm replay SQL/transaction. RTO quan sát phụ thuộc vai trò/đường mạng; nhóm mười service ready từ 6,7 đến 158,6 giây ở các lượt full pass. Mẫu ACK là đơn đã hủy/hoàn tiền, chưa là RPO toàn cục hay phép cắt đúng COMMIT.

Bàn giao: 15 service ready, 36 container chạy/policy gốc khôi phục; PostgreSQL A primary timeline11, B/C streaming lag0; Redis A primary, Kafka ISR3. Không còn fixture active hoặc booking fixture chưa kết thúc. [Cách demo và bảng mọi lượt](DEMO.md), [tổng hợp](docs/verification/multihost/ha-hosts-summary.json). Chưa nghiệm thu mất điện máy thật/kernel, partition/fencing, VIP tự chuyển URL, ACK liên tục hoặc restore phối hợp năm DB.

## Checkpoint nghiệm thu ba máy v3 — 29/11/2026

**Đã triển khai và nghiệm thu đủ 15 instance trên A/B/C**, năm database/role đúng theo từng service. Source runtime được xác minh 76 hash trên từng image, dependency JSON/lock tương đương. Bản v3 giữ sửa startup/readiness/client PostgreSQL đã mượn, thêm ngân sách RPC đa máy (hệ số 3), Nginx 90 giây và HAProxy web 120 giây. Các edge/config đã được kiểm tra và áp dụng thật.

Trong thử tải đã phát hiện Docker OOM trên PostgreSQL A ở giới hạn 384 MiB. Đã tăng cả ba node lên 768 MiB bằng cập nhật resource trực tiếp và lưu Compose; bài 20 client chạy đạt sau đó, PG A không restart thêm. Counter/bằng chứng hai lần restart trước khi sửa được giữ nguyên.

Kết quả live: luồng Catalog barrier → giữ ghế → replay cùng booking qua A/B/C → một payment → PAID → hủy/hoàn tiền → trả ghế → hai sự kiện thông báo **đạt**. Hai mươi khách đồng thời qua ba Booking có **một HTTP 201, 19 HTTP 409**; fixture đã hủy/disable. Dừng Payment A: 18/18 lần đọc trạng thái qua ba edge được Payment B/C phục vụ; đã bật A và readiness về 200. Các fixture dở ở đợt trước đã recovery sang FAILED/EXPIRED hoặc CANCELLED/REFUNDED/RELEASED theo nghiệp vụ.

Backend: 23 pass, 10 skip do thiếu fixture tương ứng, 0 fail; startup integration chạy riêng 1 pass, công cụ config 6 pass. Chưa chốt RTO/RPO toàn host, partition/fencing, Redis/Kafka fault injection hoặc restore năm DB. [Kế hoạch hiện hành](docs/MULTIHOST_PLAN.md), [bằng chứng tổng hợp](docs/verification/multihost/startup-rollout-summary.json), [runbook](infra/multihost/STARTUP_RECOVERY.md).

## Lịch sử: checkpoint rollout ba máy v2 — 29/11/2026

**Đã triển khai đủ 15 instance A/B/C**, gồm image ARM64 trên A, image AMD64 đầy đủ trên C và image AMD64 delta trên B. B bị timeout khi truyền image qua relay; công cụ delta đã kiểm tra dependency JSON/lock tương đương và 76 hash source khớp. B/C được cập nhật `.env`, compose/start scripts và thay instance qua Agent; không migration lại dữ liệu. [Biên bản](docs/verification/multihost/startup-recovery-remote.json), [delta B](docs/verification/multihost/startup-rollout-delta-b.json).

Bổ sung xử lý `error` cho PostgreSQL client đang được mượn khỏi pool; log cũ cho thấy client này mất kết nối gây Node thoát dù startup retry đã có. Kiểm thử terminate client trên fixture, phục hồi năm service và 22 bài backend đều đạt, không thêm replay SQL/transaction.

Đã đọc đủ 15 readiness=200, Docker healthy, restart=0 khi ba máy online: [snapshot](docs/verification/multihost/startup-rollout-all-online.json). A primary, C sync standby, B async standby khi kiểm tra; ba proxy chọn primary; Redis đủ ba Sentinel, Kafka đủ ISR 3. Năm database và 20 từ chối CONNECT chéo được giữ nguyên.

**Nghiệm thu chưa hoàn tất:** sau snapshot, C mất liên lạc và B có thời điểm timeout; trạng thái cuối phải xem [JSON mới nhất](docs/verification/multihost/startup-rollout-status.json). Smoke A/C trước đó pass, nhưng lượt v2 replay đủ ba Booking dừng ở payment do conflict khi mạng gián đoạn; fixture đã disable, một booking cần kiểm tra recovery/giải phóng ghế sau khi quorum trở lại. Chưa chốt RTO/RPO, tranh ghế hay fault injection toàn cụm. Hướng dẫn tiếp tục nằm trong [MULTIHOST_PLAN](docs/MULTIHOST_PLAN.md) và [runbook](infra/multihost/STARTUP_RECOVERY.md).

## Lịch sử: checkpoint sửa khởi động và mất quorum — 29/11/2026

B/C hiện tắt hoặc chưa mở Docker/Tailscale; chủ dự án xác nhận chưa thể bật lại. Cấu hình vẫn là 15 instance/năm database độc lập, nhưng **không phải 15 instance đang healthy**. Một A không đủ quorum etcd; PostgreSQL chưa có primary nhận ghi qua proxy ở lần kiểm tra mới nhất.

Đã sửa cơ chế khởi động cho cả năm loại service và **đã triển khai năm instance trên A**: giữ HTTP sống khi DB chưa sẵn sàng, thử lại lỗi kết nối tạm thời theo backoff, chỉ mở nghiệp vụ và worker sau khởi tạo; lỗi cấu hình cố định được báo riêng. Health probe dùng chung lần kiểm tra đang chạy, tránh dồn truy vấn do timeout. Cả năm A có `RestartCount=0` sau hơn 28 phút, `/live=200`, `/ready=503` và API 503 có `Retry-After`. Không đổi readiness thành liveness để che mất DB.

Kiểm thử backend: 22 pass, 10 bài tích hợp bỏ qua do không cấp fixture tương ứng, 0 fail; kiểm thử tích hợp phục hồi được chạy riêng: 1 pass, 0 fail, đủ năm tiến trình service thật qua hai lần mất/kết nối lại DB. Sáu bài kiểm tra công cụ rollout đều pass. Không khởi tạo lại dữ liệu hay ép promote khi thiếu quorum.

B/C chưa được áp dụng image mới vì offline; chuẩn bị sẵn image AMD64 và `deploy-startup-recovery.py`. Cần bật máy, khôi phục quorum, rollout B/C rồi nghiệm thu lại 15 readiness và giao dịch. [Runbook](infra/multihost/STARTUP_RECOVERY.md), [bằng chứng A](docs/verification/multihost/startup-recovery-a.json), [phần còn chờ](docs/verification/multihost/startup-recovery-remote.json), [test tích hợp](docs/verification/multihost/startup-recovery-integration.tap).

## Checkpoint replica ứng dụng — 29/11/2026

Theo yêu cầu mới, mỗi A/B/C chạy đủ năm service, tổng **15 instance ứng dụng**. Đã thêm Seat/Booking/Payment trên A, Notification trên B và Catalog trên C; năm database độc lập giữ nguyên. Ba Nginx phân phối mỗi service qua ba upstream, script start hỗ trợ đầy đủ trên mọi host. [Bằng chứng](docs/verification/multihost/fifteen-instances.json). Con số 10 trong checkpoint cutover phía dưới là lịch sử trước lần mở rộng này.

## Checkpoint database-per-service — 29/11/2026

**Đã chuyển production trên cả A/B/C sang năm database riêng**, đủ 10 instance đặt `INDEPENDENT_DATABASES=true`, dùng `cinema_catalog`, `cinema_seat`, `cinema_booking`, `cinema_payment`, `cinema_notification`. Trước mở ghi đã đối chiếu hash 23 bảng/695 hàng nguồn, khôi phục trigger/sequence và từ chối đủ 20 kết nối chéo role/database. Cả ba PostgreSQL đã có đủ năm database; C primary, A/B standby tại lần kiểm tra. Đã kiểm tra luồng Catalog barrier → giữ ghế → replay qua Booking B/C → payment duy nhất → xác nhận → hoàn tiền/trả ghế → hai sự kiện Notification. Fixture kiểm thử đã bị vô hiệu hóa; bốn tài khoản gốc giữ nguyên password hash và role.

`cinema_management` được giữ làm archive: runtime không được CONNECT, không còn session ứng dụng, mặc định read-only. Không đổi URL ngược về nguồn sau khi target nhận ghi. Cả ba HAProxy/config Windows đã được rollout qua Portainer Agent; không còn mục “chỉ mới ở source trên Mac” cho các thay đổi này. Chưa chạy thử mất host/ép failover trong đợt migration.

Nguồn vận hành: [MULTIHOST_PLAN](docs/MULTIHOST_PLAN.md), [runbook](infra/multihost/INDEPENDENT_DATABASES.md), [bằng chứng](docs/verification/multihost/independent-cutover.json). Các đoạn một DB/năm schema phía dưới là snapshot **trước cutover**, không phải trạng thái hiện hành.

## Checkpoint vận hành multihost — 28/11/2026

Theo yêu cầu bổ sung hạ tầng trên Mac A, profile `infra/multihost` đã mở rộng A chạy PostgreSQL/Patroni (`linux/amd64` giả lập), HAProxy và Nginx. A sao chép từ cụm đang hoạt động; không khởi tạo lại dữ liệu, không chạy bootstrap migration. Tại thời điểm kiểm tra: C primary, B sync standby, A streaming standby; tổng cộng một primary và hai standby. Giữ chính sách `synchronous_node_count=1`, strict tắt; không suy ra cả hai standby đều sync hay RPO luôn bằng 0.

Web A: `http://100.90.1.98:5174`; Patroni A: `:18080`; proxy PostgreSQL A: `:6432`; Nginx A: `:18081` và `:18082`. Cấu hình nguồn HAProxy đã có cả ba PostgreSQL và ba edge. B/C chưa được cập nhật từ phiên làm việc trên Mac; cần áp dụng bản mới trên từng Windows trước khi nghiệm thu chuyển primary sang A qua mọi proxy.

Profile đang chạy vẫn dùng **một database `cinema_management`, năm schema và năm role**, không tự chuyển thành năm database riêng trong lần thêm standby này. Các tài liệu Ver2 mô tả giả định năm database theo yêu cầu trước đó, không thay thế inventory runtime. Hồ sơ và bước bàn giao: [triển khai máy A](docs/verification/multihost/2026-11-28-node-a.md). Các checkpoint/nhận định phía dưới là lịch sử, phải đọc cùng mốc vận hành mới này.

## 1. Quyết định phạm vi và kiến trúc

| Quyết định         | Nội dung đã chốt                                                                                                                                                                                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1 — Một web        | Chủ dự án xác nhận chỉ dùng `frontend/web` cho khách hàng và quản trị. Không tạo app, frontend POS hay POS API riêng. Auth `:4007` và POS `:4002` cũ đã được bỏ.                                                                                                                                                    |
| D2 — Dữ liệu       | PostgreSQL là nguồn sự thật cho tài khoản, Catalog, ghế, booking, payment, outbox và notification. Deployment đang phục vụ đã chuyển sang **PostgreSQL HA và 5 schema/role riêng** tại `infra/live/`; owner API/projection thay truy cập chéo. Dữ liệu nguồn đã backup/restore và đối chiếu19 bảng trước khi mở traffic. `database/docker-compose.yml` giữ làm cấu hình legacy, không dùng để khởi động deployment hiện hành. |
| D3 — Phân quyền    | Auth chuẩn thuộc Booking `:4003`, JWT có `sub/role/ver`. Middleware đối chiếu user/role/token version trong DB. API ghi ghế chỉ nhận xác thực dịch vụ nội bộ; trình duyệt thao tác qua Booking API có JWT.                                                                                                                |
| D4 — Nhất quán     | Xác nhận nhóm ghế atomic trong Seat. Booking commit trạng thái và outbox cùng transaction. Giao dịch xuyên dịch vụ dùng idempotency, khóa nghiệp vụ và recovery; không tuyên bố có distributed transaction xuyên nhiều DB.                                                                                                |
| D5 — Thông báo     | Outbox/Kafka/notification có khả năng gửi lại. Consumer deduplicate `event_id`. SMTP có thể gửi lặp nếu server đã nhận nhưng client mất ACK; không cam kết exactly-once email.                                                                                                                                                |
| D6 — Ngoài phạm vi | Đã bổ sung replica ứng dụng và profile PostgreSQL/Patroni HA có nghiệm thu container trên một host. Offline, AI, app/POS riêng không triển khai; HA toàn host/đa vùng, Redis/Kafka HA và merchant thật còn backlog.                                                                                                                         |

## 2. Trạng thái các giai đoạn

| Giai đoạn                         | Trạng thái                                | Kết quả                                                                                                                                   |
| ----------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 — Nối đúng demo               | **Hoàn thành**                      | Catalog → booking cùng ID suất/giá/sơ đồ; bỏ `handlePaid` lỗi; bảo vệ ghi ghế; Kafka listener; đồng bộ checkout/hủy.      |
| 2 — Chịu lỗi và tránh trùng   | **Hoàn thành**                      | Một auth contract; rotation transaction; booking/hold idempotency; outbox; delivery SMTP; recovery/review có audit; lint/browser/CI.      |
| 3 — Một web quản lý nghiệp vụ | **Hoàn thành trong phạm vi D1/D6** | Phòng/sơ đồ ghế; tạo sửa suất và chống trùng phòng; check-in một lần; báo cáo có bộ lọc; cache Catalog có invalidation. |

**Hoàn thành ở đây là hoàn thành phạm vi mã nguồn và các kiểm thử liệt kê bên dưới.** Chưa đồng nghĩa đã kiểm thử merchant VNPay, email khách thật, tải sản xuất hoặc HA.

### 2.1. Lộ trình củng cố hệ thống phân tán — checkpoint hiện hành

| Giai đoạn | Trạng thái trong phạm vi kiểm chứng | Bằng chứng |
|---|---|---|
| 1. Cô lập service | Hoàn thành | phase1: 1.785/1.785 request Catalog/Seat khi Payment lỗi |
| 2. Nhiều replica | Hoàn thành | phase2: 20 client, 1 thắng/19 cạnh tranh, cả hai Booking và Seat |
| 3. Quan sát/phục hồi | Hoàn thành các kiểm thử đã ghi nhận | phase3: correlation toàn chuỗi, event lặp/cũ, lease, readiness, metrics |
| 4. PostgreSQL failover | Đã triển khai trên stack đang phục vụ | Live: primary pg-b, standby pg-a, failover ghi 22,108 giây; xem docs/verification/live/ |
| 5. Schema/role ownership | Đã chuyển DB đang phục vụ | Live: bảo toàn 19 bảng nguồn, 40 thao tác chéo bị từ chối; backup active/restore đạt |

**44/44 backend, 9/9 browser, 2/2 frontend unit; lint/build đạt.** Sau các profile thử, đã cutover thực tế sang `cinema-live`; xem checkpoint triển khai bên dưới và docs/LIVE_DEPLOYMENT.md. Những giới hạn production ở mục 8 vẫn có hiệu lực. Báo cáo theo mẫu: `BaoCaoTongKet.md`; bản Word cập nhật sau triển khai là `BaoCaoTongKet-TrienKhai.docx` (giữ bản đang mở để không ghi đè chỉnh sửa).

## 3. Hệ thống hiện đã làm được gì?

| Phân hệ      | Đã triển khai                                                                                                                                                                                                      | Giới hạn cần biết                                                                                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tài khoản    | Đăng ký/đăng nhập, access+refresh token, đổi/reset mật khẩu, hồ sơ/avatar, admin khóa/mở tài khoản. Password change trả session thay thế; khóa/đổi/reset làm token version cũ không hợp lệ. | Logout thu hồi refresh token được gửi; access token của phiên logout vẫn có thể tồn tại tới hạn. Chưa có MFA, rate limit chuyên biệt hay màn hình quản lý mọi thiết bị. |
| Catalog khách | Phim/sự kiện/suất từ API; cùng showtimeId với admin và Booking; có tải/lỗi/empty state, sơ đồ ghế lấy từ phòng.                                                                                      | Poster/backdrop/trailer/thời lượng/năm phát hành cũ đã được phục hồi qua Catalog API; form admin hiện chưa có đủ ô chỉnh metadata.                                          |
| Quản trị     | Thêm/sửa/ẩn phim; tạo/sửa/ẩn suất; tạo/đổi tên/ẩn phòng, khai báo sơ đồ ghế khi tạo; khách hàng; review; kiểm vé; báo cáo trên cùng SPA.                                                   | Sửa topology phòng đã có lịch sử đặt vé bị từ chối để giữ lịch sử. UI hiện không cung cấp sửa layout phòng cũ; tạo phòng mới nếu cần layout khác.                  |
| Lịch chiếu   | Thời gian bắt đầu/kết thúc, phòng, giá nguyên VND; khóa phòng khi kiểm tra lịch trùng; từ chối thay đổi lịch/giá/phim/phòng của suất đã có đơn còn hiệu lực.                           | Dữ liệu lịch cũ không bị tự dời giờ hoặc tự sửa trùng lịch; cần admin rà soát dữ liệu chuyển đổi.                                                                          |
| Giữ ghế      | Redis NX/PX+Lua lock, optimistic version, history, DB request key và cache idempotency; hold không vượt giờ chiếu; confirm cả nhóm bằng transaction; worker hết hạn.                                       | Tối đa 10 ghế/booking; giá hiện theo suất, chưa phụ thu theo loại ghế.                                                                                                                 |
| Booking        | Server xác minh suất/phim/phòng/ghế đang bán; lấy tên/ngày/giá từ DB; idempotency theo user+key+payload; rollback hold đã lấy khi tạo đơn lỗi.                                                      | Giá snapshot theo lần tạo đơn. Không có giữ chỗ offline; DB/service không sẵn sàng thì không xác nhận bán.                                                                      |
| Payment        | Payment persistent, một payment/booking; mock success/cancel; triển khai VNPay ký URL, kiểm tra Return/IPN, refund/review.                                                                                        | Chưa kết nối merchant thực tế trong lần này. Payment mock chỉ là mô phỏng.                                                                                                            |
| Hủy/refund    | Giữ `CANCELLING`, refund có tham chiếu bền vững, release theo hold gốc, ghi CANCELLED và outbox atomic.                                                                                                      | Không hủy PAYING trực tiếp ở lịch sử; hủy giao dịch tại checkout. Không hủy vé đã check-in hoặc vé BOOKED đã tới giờ chiếu. Chưa có phí/phần trăm hoàn tiền.        |
| Vé/kiểm vé  | QR định danh đơn; admin dán QR/bookingId; DB kiểm tra BOOKED/PAID, cửa sổ 60 phút trước suất tới kết thúc; chỉ check-in một lần, ghi mọi lần quét.                                               | Chưa có tích hợp camera quét mã. QR là định danh, không phải bằng chứng thanh toán độc lập; luôn tra DB. Chưa có vai trò nhân viên riêng ngoài admin.                   |
| Báo cáo      | Lọc ngày chiếu theo `Asia/Ho_Chi_Minh`, phim, phòng; doanh thu vé BOOKED/PAID, tiền đã hoàn, ghế bán và sức chứa.                                                                                     | Không phải sổ kế toán/cashflow theo ngày nhận tiền. Tối đa 500 dòng chi tiết trả về, tổng tính trên toàn bộ bộ lọc; chưa xuất Excel/PDF.                                  |
| Thông báo    | Outbox persistent; Kafka consumer deduplicate; history trong DB; SMTP adapter, retry/backoff/DEAD; admin gửi lại và xem lỗi.                                                                                      | SMTP thiếu cấu hình giữ PENDING/DEAD với lỗi, không giả ghi SENT. Email reset mật khẩu là luồng riêng, chưa có outbox.                                                            |
| Phục hồi     | Worker retry giao dịch treo, bảo toàn requested outcome, xử lý mất response sau Seat/Booking/refund commit; review và xác minh refund có chứng từ/audit.                                                   | Trạng thái VNPay không xác định cần đối soát nhà cung cấp; không tự gửi lại refund mù. Có thể cần admin xử lý REVIEW.                                                      |
| Cache          | Redis TTL 30 giây; khóa cache chứa revision PostgreSQL. Trigger cập nhật revision khi Catalog/phòng/ghế đổi; Redis lỗi thì query DB.                                                                       | Mỗi cache lookup vẫn đọc revision nhỏ từ DB; cache giảm full-list queries, không loại mọi truy vấn DB. Quyết định bán ghế vẫn kiểm tra DB.                                     |
| Vận hành     | Migration trước dev, Dockerfile, Compose, script Windows, test stack cách ly, workflow CI.                                                                                                                         | Đang chạy 7 container ứng dụng cho 5 service (2 Booking/2 Seat), Nginx, 2 PostgreSQL/Patroni, 3 etcd và HAProxy; schema/role riêng đã áp dụng lên dữ liệu đang phục vụ. Redis/Kafka/proxy vẫn đơn lẻ; toàn bộ cùng một host, chưa có dashboard/cảnh báo tập trung.                                   |

## 4. Kiến trúc và hợp đồng contributor phải giữ

```mermaid
flowchart LR
    WEB["Một React SPA: khách + admin"] --> AUTH["Booking/Auth :4003"]
    WEB --> CAT["Catalog :4006"]
    WEB -->|"đọc ghế + Socket.IO"| SEAT["Seat :4001"]
    AUTH -->|"secret nội bộ"| SEAT
    AUTH -->|"initiate/refund/reconcile"| PAY["Payment :4004"]
    PAY -->|"callback nội bộ"| AUTH
    AUTH --> PG[("PostgreSQL dùng chung")]
    CAT --> PG
    SEAT --> PG
    PAY --> PG
    SEAT --> RED[("Redis lock + Pub/Sub")]
    CAT --> RED
    PG --> OUT["Outbox dispatcher"]
    OUT --> KAF["Kafka cinema.notifications"]
    KAF --> NOTIF["Notification :4005"]
    NOTIF --> PG
    NOTIF --> SMTP["SMTP đã cấu hình"]
```

### Endpoint và danh tính

| Nhóm             | Endpoint/hợp đồng                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth chuẩn       | `:4003/api/auth`: register/login/refresh/logout, me, profile/avatar, change/forgot/reset password.                                                                                        |
| Booking khách    | `POST /api/bookings/create` với `{showtimeId, seatIds}` và header `Idempotency-Key`; `/pay`, `/mock-payment`, `/status/:id`, `GET /`, `DELETE /:id`. UserId lấy từ JWT. |
| Callback          | `/api/bookings/internal/payment-confirm`, `/payment-outcome` cần `X-Internal-Service-Secret`; không yêu cầu JWT của trình duyệt.                                               |
| Ghế              | `GET :4001/api/seats/:showtimeId` công khai để đọc. Mọi POST hold/confirm/release/release-booked/release-expired chỉ dùng nội bộ. Không gửi secret vào frontend.             |
| Catalog           | `:4006/api/catalog/movies`, `/events`, `/showtimes`, `/showtimes/:id`; admin movies/showtimes/rooms cần JWT có quyền admin từ DB.                                               |
| Nghiệp vụ admin | `:4003/api/bookings/admin/check-in`, `/reports`, `/review`, `/review/retry`, `/review/verified-refund`; không dùng endpoint admin từ màn khách.                              |
| Notification      | API lịch sử `:4005/api/notifications` yêu cầu secret nội bộ. Web admin đọc qua `/api/bookings/admin/review`; không expose secret.                                              |

### Trạng thái và thứ tự xử lý

- Booking: `PENDING_PAYMENT → PAYING → BOOKED`, hoặc `FAILED/PAYMENT_REVIEW`. Hủy hợp lệ: `PENDING_PAYMENT/BOOKED → CANCELLING → CANCELLED`.
- `PAYING` là đang chờ kết quả, không đồng nghĩa đã trả tiền. Chỉ hiển thị QR hợp lệ khi BOOKED/PAID; check-in vẫn phải tra DB.
- Seat: `AVAILABLE → HELD → BOOKED`; hết hạn/hủy trả AVAILABLE. Giải phóng theo **holdId gốc**, không giải phóng bằng mỗi seatId vì ghế có thể đã được bán lại.
- Confirm nhóm giữ tính all-or-nothing trong transaction Seat. Booking/Payment có thể gián đoạn sau đó; recovery hoàn tất phần còn lại.
- Đọc trạng thái booking không tự đổi PAYING sang FAILED để tránh chạy đua callback. Worker phục hồi đối chiếu payment và giới hạn hold.
- `shared/transaction.js` dùng pool khóa advisory riêng, có giới hạn; không chiếm hết pool query trong lúc chờ lock. Worker có guard không chạy tick chồng nhau trong cùng process.
- Event ID bền vững là `bookingId:eventType`. Ghi outbox trong cùng transaction cập nhật BOOKED/CANCELLED; không quay lại publish fire-and-forget trong request.
- Outbox/email retry tối đa 10 lần, backoff tới 300 giây; sau đó DEAD. Recovery thất bại nhiều lần vào REVIEW. Admin có thể retry sau khi sửa nguyên nhân.
- Chỉ xác nhận refund thủ công khi đã đối chiếu nhà cung cấp; bắt buộc ghi mã chứng từ/ghi chú. Không đổi PAID/REFUNDED theo URL trả về hoặc dữ liệu frontend tự khai.

### File nguồn chính

| Phần                       | Nơi sửa                                                                                                                                                                                                                                     |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema canonical            | [database/schema.sql](database/schema.sql), chạy bằng [migrate.js](backend/scripts/migrate.js).                                                                                                                                               |
| Inventory + nội bộ + auth | [inventory.js](backend/shared/inventory.js), [security.js](backend/shared/security.js), [auth.js](backend/shared/auth.js).                                                                                                                       |
| Booking/recovery            | [booking.service.js](backend/services/booking-order/src/modules/booking/booking.service.js), [recovery.js](backend/services/booking-order/src/modules/booking/recovery.js).                                                                     |
| Atomic outbox/delivery      | [outbox.js](backend/shared/outbox.js), [delivery.js](backend/services/notification/src/modules/notification/delivery.js).                                                                                                                       |
| Phòng/lịch/cache          | [rooms.controller.js](backend/services/catalog/src/modules/catalog/rooms.controller.js), [showtime.model.js](backend/services/catalog/src/modules/catalog/showtime.model.js), [cache.js](backend/services/catalog/src/modules/catalog/cache.js). |
| Admin một web              | [OperationsPanel.jsx](frontend/web/src/pages/admin/OperationsPanel.jsx), [ReviewPanel.jsx](frontend/web/src/pages/admin/ReviewPanel.jsx).                                                                                                       |
| API client                  | [apiClientFixed.js](frontend/web/src/services/apiClientFixed.js) là implementation chung; `apiClient.js` chỉ re-export. Auth/Booking/Catalog dùng chung refresh promise; `/refresh` không tự refresh chính nó.                      |

## 5. Schema và cách khởi chạy

Các bảng chính: `users`, `refresh_tokens`, `movies`, `events`, `showtimes`, `rooms`, `room_seats`, `seats`, `seat_holds`, `bookings`, `payments`, `outbox`, `notifications`, `notification_errors`, `recovery_jobs`, `payment_attempts`, `ticket_scans`, `catalog_revision`, `catalog_imports`.

- Schema chính nằm trong `database/schema.sql`; migrate chạy với transaction và advisory schema lock. Booking/payment có migration bổ sung cho định dạng cũ.
- `npm run dev` ở backend có `predev` chạy migration trước khi khởi động service. Chạy riêng một service cần migrate trước.
- Các cột thêm dùng `IF NOT EXISTS`; giữ `holds` cũ làm lịch sử và copy sang `seat_holds` khi có. Refresh-token ID dạng SERIAL cũ vẫn được hỗ trợ.
- Booking cũ dùng ID suất tự ghép không được tự động ánh xạ sang UUID Catalog. Cần kế hoạch map dữ liệu lịch sử trước khi kiểm vé/hủy các đơn không còn liên kết suất; không tự đoán lịch/phòng để giải phóng ghế. Các test schema cũ xác nhận tương thích cấu trúc, không chứng minh mọi dữ liệu lịch sử đã được chuyển đúng.
- Không reset volume/DB để chữa migration. Với schema tùy biến ngoài các phiên bản đã biết, sao lưu và thử trên bản sao trước; migration không tự hòa giải mọi lịch cũ trùng nhau.
- Phòng mẫu/sơ đồ mặc định chỉ seed khi tạo phòng lần đầu. Không ghi đè layout admin đã lưu. Suất seed chỉ tạo khi chưa có suất, không tự dời suất quá hạn thành tương lai.

### Khởi động bằng script macOS/Linux

Chạy [start-dev.sh](start-dev.sh) từ bất kỳ thư mục làm việc nào bằng đường dẫn tới script (tại repo: `./start-dev.sh`). Script cần Docker daemon, Compose, Node.js >= 22.12, npm và curl.

- Khởi động PostgreSQL/Redis/Kafka/backend qua Compose; kiểm tra bốn API, Kafka metadata và health của notification trước khi chạy Vite.
- Tạo `database/.env` nếu chưa có; sinh secret nội bộ/admin còn thiếu hoặc còn placeholder. Không ghi đè secret đã cấu hình, không source dotenv như shell code, không in giá trị secret.
- Docker dùng `database/.env`; `backend/.env` dành cho chạy Node trực tiếp. Script không khởi chạy thêm backend Node gây trùng cổng.
- Cài FE bằng `npm ci` nếu dependencies thiếu/không hợp lệ. Vite chạy foreground với strict port đã được chọn trước: mặc định dò 5173–5192 nếu cổng bận; `WEB_PORT=5174 ./start-dev.sh` yêu cầu đúng cổng đó. URL frontend và redirect thanh toán dev luôn dùng cùng cổng được chọn.
- `Ctrl+C` dừng FE; container giữ chạy. Dừng bằng `docker compose -f database/docker-compose.yml stop`, không xóa volume. Không tự kill process đang chiếm cổng.

### Chạy Docker

Tạo `database/.env` từ `.env.example` **nếu chưa có**, điền `INTERNAL_SERVICE_SECRET` và `ADMIN_REG_SECRET`; chỉnh secret JWT trong Compose khi triển khai ngoài máy dev. SMTP là tùy chọn, phải cấu hình nếu cần gửi email.

```sh
docker compose -f database/docker-compose.yml up -d --build
cd frontend/web
npm ci
npm run dev
```

Web mặc định `http://localhost:5173`. Không chạy thêm backend Node trên cùng cổng khi các service Compose đang chạy. Bản local dùng mock payment mặc định; VNPay cần merchant/IPN/config riêng, không dùng cho test tự động hiện tại.

### Chạy backend bằng Node

Chỉ khởi động PostgreSQL/Redis/Kafka bằng Compose; cấu hình `backend/.env` theo [mẫu](backend/.env.example), không đặt `PORT` chung cho mọi service.

```sh
docker compose -f database/docker-compose.yml up -d postgres redis kafka
cd backend
npm ci
npm run dev
```

Frontend có thể đặt `VITE_API_BASE_URL` khi mọi API được reverse proxy về cùng origin; nếu không đặt thì các client dùng localhost theo cổng service. Tham số môi trường này không phải nơi chứa secret.

## 6. Kiểm thử và bằng chứng

| Kiểm tra                                      | Kết quả đã có                                                                                                                                                                                                                                               |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend integration + signature + Kafka + SMTP | Bộ test chạy với PostgreSQL/Redis/Kafka riêng; gồm cạnh tranh ghế, idempotency, khóa tài khoản/rotation, crash response, refund, phòng/lịch/check-in/report và cache. Xem nhật ký tổng kết cuối tài liệu để biết số lượng cuối cùng. |
| Browser Chromium                               | **4 kịch bản đạt**: đặt vé/My Tickets/checkout/QR/refund; admin phòng/suất/report/kiểm vé lỗi; đăng nhập qua form; bảo toàn 20 phim gốc, metadata và suất tương lai.                                                                 |
| Lint/unit/build frontend                       | Đạt; lint `no-undef` bắt lỗi như `handlePaid`; unit kiểm tra refresh đồng thời và giới hạn retry.                                                                                                                                                |
| Docker smoke                                   | Đã build và boot stack cách ly; migration → Catalog → API ghế từ chối request trái quyền → booking idempotent → mock payment → Kafka → notification persistent → refund đạt.                                                                   |
| CI                                             | [verify.yml](.github/workflows/verify.yml) đã có dịch vụ test và các bước kiểm tra; chưa có kết quả chạy remote GitHub Actions trong phiên này.                                                                                                  |
| Không giả định                             | Chưa test merchant VNPay/email khách thật, chưa benchmark sản xuất, chưa kiểm chứng offline/HA. Test SMTP dùng SMTP server cục bộ; không gửi mail ra ngoài.                                                                                       |

### Chạy lại test tích hợp

Từ thư mục gốc, chuẩn bị stack test riêng (cổng 15432/16379/19092):

```sh
docker compose -p cinema-integration -f backend/test/compose.integration.yml up -d --wait
```

Dùng DB/Redis/Kafka **riêng cho test**, apply schema trước. Không đưa URL DB đang sử dụng vào biến `CINEMA_TEST_*`. Nếu thiếu biến, integration/Kafka test sẽ SKIP; SKIP không phải bằng chứng test đã chạy.

```sh
cd backend
CINEMA_TEST_DATABASE_URL=postgresql://postgres:roadmap_test@127.0.0.1:15432/cinema_test \
CINEMA_TEST_REDIS_URL=redis://127.0.0.1:16379 \
CINEMA_TEST_KAFKA_BROKERS=127.0.0.1:19092 npm test
```

```sh
cd frontend/web
npm ci
npm run lint
npm test
npm run build
npx playwright install chromium
CINEMA_TEST_DATABASE_URL=postgresql://postgres:roadmap_test@127.0.0.1:15432/cinema_test \
CINEMA_TEST_REDIS_URL=redis://127.0.0.1:16379 npm run test:e2e
```

Browser fixture dùng cổng `18080/15173`, dữ liệu mẫu và mock, không đọc merchant/email khách để thực hiện thanh toán thật. Backend production và fixture dùng cùng router nghiệp vụ; fixture không thay thế test deploy container.

### Smoke toàn stack cách ly

```sh
docker compose -p cinema-roadmap-smoke -f backend/test/compose.smoke.yml up -d --build
node backend/scripts/smoke.js
docker compose -p cinema-roadmap-smoke -f backend/test/compose.smoke.yml down -v
```

Lệnh `down -v` ở đây **chỉ dành cho project test `cinema-roadmap-smoke`**, không áp dụng lên stack ứng dụng.

## 7. Cập nhật 9 nhận xét ban đầu

| NX                        | Trạng thái mới                                                                                                                                           | Phần chưa làm                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| NX1 — Offline/phục hồi | Có recovery online, idempotency, outbox và review bền vững.                                                                                             | Offline sync chưa làm. Outbox không giải quyết bán ghế offline giữa nhiều nơi mất kết nối.                      |
| NX2 — Một web           | **Đáp ứng quyết định chủ dự án**: một SPA khách/admin; loại bỏ hướng app/POS riêng.                                                   | Không còn đặt POS frontend vào checklist bắt buộc.                                                                    |
| NX3 — PostgreSQL         | Luồng hiện tại dùng PG, migration chung, không còn auth legacy trong danh sách service.                                                              | Chưa có công cụ import MongoDB cũ tự động.                                                                           |
| NX4 — Redis/queue        | Redis lock/cache/realtime; Kafka truyền event, đã có transport test và smoke consumer thực tế.                                                       | Chưa HA/multi-broker.                                                                                                       |
| NX5 — Cache              | Catalog cache TTL+DB revision+trigger invalidation, fallback DB. Test 10 lần đọc cùng revision: 1 full-list load, 9 hit; sau mutation phải đọc lại. | Chưa có số đo hiệu năng sản xuất; vẫn đọc revision mỗi request.                                                  |
| NX6 — Auth               | Một implementation; một JWT contract; kiểm tra active/version; refresh transaction; cùng API client.                                                    | MFA, rate limiting và thu hồi access token theo thiết bị còn backlog.                                                   |
| NX7 — Nhất quán        | Atomic nhóm ghế, atomic outbox, persistent payment, callback, recovery và review; test các ranh giới mất response chính.                             | Không cam kết mọi lỗi mạng/merchant đều tự phục hồi; có trường hợp phải đối soát thủ công.               |
| NX8 — Replication/HA     | Đã có 2 Booking/2 Seat và profile 2 PostgreSQL/Patroni + 3 etcd, failover có ACK journal.                                                                                                    | Lỗi toàn host/partition, fencing phần cứng, backup/PITR drill production, Redis/Kafka/proxy HA.                                                                     |
| NX9 — Bảng nghiệp vụ  | Đã có booking/hold/seat/payment/outbox/notification/recovery/check-in audit.                                                                             | Chưa có partial refund và sổ kế toán chi tiết. Refund full hiện nằm trong payment/booking, không mất khi restart. |

## 8. Backlog cho contributor tiếp theo

**Đây là phần còn thiếu thực sự; không đổi thành “hoàn thành” khi chỉ có skeleton hoặc test mock.**

1. Cấu hình và nghiệm thu VNPay merchant/IPN/refund tại môi trường thử nghiệm, bao gồm timeout và refund không rõ kết quả; có thể thêm API query trạng thái nhà cung cấp thay vì xác minh thủ công.
2. Cấu hình SMTP môi trường thật và quy tắc lưu dữ liệu khách; thêm outbox cho reset mật khẩu nếu cần đảm bảo gửi lại. Theo dõi DEAD/REVIEW, không chạy retry vô hạn.
3. Rate limit auth/reset/hold, giới hạn payload và validation thống nhất; cấu hình CORS/secret production; thu hồi session theo thiết bị/logout ngay nếu có yêu cầu.
4. Hoàn thiện UI thao tác khó dùng: camera quét QR, thông báo lỗi tiếng Việt, phân trang/xuất báo cáo, quản lý metadata phim, vai trò nhân viên, chỉnh layout có version thay vì sửa lịch sử.
5. Đã kiểm chứng nhiều replica, restart, correlation, metrics và readiness. Còn tải dài hạn, tail latency, dashboard/cảnh báo, partition và lỗi toàn host; không suy từ workload nhỏ ra khả năng production.
6. Migration có version/ledger và script import dữ liệu MongoDB nếu còn nhu cầu; kiểm chứng backup/restore trên dữ liệu thật đã được sao lưu.
7. Profile HA database đã nghiệm thu trên một host. Tiếp theo là phân bố failure domain, DCS/network partition, Redis/Kafka/proxy HA và backup/PITR. Offline cần chính sách tránh bán trùng riêng; AI vẫn ngoài phạm vi.

### Quy tắc cập nhật tài liệu

Sau mỗi thay đổi có ý nghĩa, contributor cần cập nhật: **hành vi mới**, **hợp đồng/API/schema bị ảnh hưởng**, **migration/config**, **test đã chạy và giới hạn**, **phần còn thiếu**. Ghi quyết định mới cùng lý do; không xóa lịch sử quyết định một web. Không giữ song song mô tả cũ và mới mà không ghi rõ snapshot.

## 9. Nhật ký từng giai đoạn

### Giai đoạn 1

- Gộp Catalog vào trang khách; xác minh ID suất/phòng/ghế/giá tại backend; sửa My Tickets, Kafka listener và quyền API ghế.
- Bổ sung fixture và test browser; kết quả tại checkpoint: backend **14 đạt**, Kafka transport **1 đạt**, browser checkout **1 đạt**, build đạt.
- Tài liệu được cập nhật ngay tại checkpoint trước khi bắt đầu giai đoạn 2.

### Giai đoạn 2

- Bỏ auth/POS/component cũ; thêm token version, rotation transaction, idempotency bền vững, outbox/delivery, recovery và UI review/audit.
- Kết quả tại checkpoint: backend **20/20 đạt**, browser checkout **1 đạt**, lint/unit/build đạt; SMTP cục bộ và Kafka broker thật.
- Tài liệu được cập nhật ngay tại checkpoint trước khi bắt đầu giai đoạn 3. SMTP/merchant thật vẫn chưa được nghiệm thu.

### Giai đoạn 3

- Phòng/layout, lịch không chồng giờ, chặn sửa suất đã bán, check-in một lần có log, báo cáo theo giờ Việt Nam, cache invalidation bằng revision DB.
- Bỏ callback/storage/API URL hardcode còn sót trong AuthModal; Auth/Booking/Catalog dùng chung refresh promise. Khóa nghiệp vụ dùng pool riêng để tránh deadlock khi nhiều request đồng thời.
- Nâng các dependency bị audit phát hiện trong phạm vi tương thích đã kiểm thử (Nodemailer, qs, Vite/plugin React); sẽ ghi kết quả audit cuối cùng ở tổng kết kiểm chứng.
- Browser **3/3 đạt**, Docker smoke đầy đủ đạt. Chỉ một web; không triển khai app/POS/offline/HA.

### Tổng kết kiểm chứng các giai đoạn (trước bản phục hồi Catalog)

- Backend: **24/24 đạt** trên DB mới và **24/24 đạt** trên schema PostgreSQL cũ được dựng từ code trước merge; không SKIP. Có test riêng cho 20 thao tác đồng thời trên business pool chỉ 2 kết nối để bắt hồi quy deadlock/pool starvation.
- Frontend unit: **2/2 đạt**, gồm dùng chung refresh giữa Auth/Catalog/Booking và refresh thất bại không gọi lặp. Lint và build Vite 7 đạt.
- Playwright Chromium: **3/3 đạt** trên các router và PostgreSQL/Redis thật trong fixture riêng.
- Docker Node 22: build/boot/migrate và smoke đầy đủ đạt; Kafka consumer thực sự ghi notification vào PostgreSQL. SMTP deliberately không cấu hình ở smoke, không giả ghi SENT.
- `npm audit`: **0 vulnerability được báo cáo** cho backend và frontend tại thời điểm kiểm tra; không phải bảo đảm ứng dụng không còn lỗi bảo mật.
- `git diff --check`, kiểm tra cú pháp backend và các liên kết nội bộ tài liệu đạt. Chưa commit/push; chưa có kết quả CI remote hay nghiệm thu merchant/email khách thật.
- Các container/dữ liệu dùng cho kiểm thử được cách ly khỏi stack ứng dụng và được dọn sau khi xác minh.

### Bổ sung 22/11/2026 — Script khởi động

Thêm `start-dev.sh` có quyền executable và cập nhật README. Kiểm tra cú pháp Bash, `--help` và luồng orchestration bằng dependency stub trong thư mục tạm, gồm tạo cấu hình và chạy lại giữ nguyên secret. Không dùng lượt kiểm tra script để khởi động hoặc sửa cấu hình DB ứng dụng thực tế.

#### Sửa xung đột cổng frontend

Script tự dò cổng trống 5173–5192 khi không chỉ định WEB_PORT; không dừng tiến trình đang dùng cổng (bao gồm tiến trình IDE). Khi chỉ định WEB_PORT, giữ chế độ strict để không tự đổi cổng người dùng yêu cầu. Kiểm tra hồi quy với stub: tự chuyển cổng, đồng bộ FRONTEND_URL/Vite và từ chối cổng explicit đang bận.

### Sửa startup thực tế 22/11/2026 — Port và DB volume cũ

- Xác nhận bằng PID và trạng thái tunnel VS Code: localhost:5173 là **Visual Studio Code Remote SSH Auto Forwarded**, remote `hyperledger_03`, remotePort/localPort đều 5173. Không phải Vite của repo đang chạy ở cổng đó. Muốn đổi live tunnel: trong cửa sổ Remote SSH, mở tab **Ports**, chọn forward 5173 → **Change Local Address Port** → ví dụ 15173. Công cụ phiên này không có quyền điều khiển UI VS Code; không sửa SQLite state hay kill extension host vì sẽ không cập nhật live tunnel đúng cách.
- Tái hiện Docker fail: host 5432 đã bị chiếm. Compose chuyển PostgreSQL host publish mặc định sang **127.0.0.1:55432**, có POSTGRES_PORT override. Nội bộ Docker giữ postgres:5432; volume không bị xóa.
- Sau khi DB chạy, backend lỗi xác thực vì volume thực tế có role **postgres**, không có role cinema. Đã kiểm tra credential cấu hình cũ bằng SELECT 1, rồi đồng bộ riêng `database/.env` với user/database/password hiện có và DOCKER_DATABASE_URL. Không ghi mật khẩu vào tài liệu hoặc Git.
- Compose cho cấu hình POSTGRES_USER/PASSWORD/DB, healthcheck dùng đúng user/database đó. Các mẫu và default kết nối Node dùng host port 55432; backend/.env của người dùng không bị ghi đè.
- `start-dev.sh` báo sớm nếu backend restarting/exited và hiện log cùng hướng dẫn kiểm tra credentials; không chờ vòng readiness dài rồi chỉ báo lỗi cổng chung.
- Kiểm chứng: khởi động lại bằng script thật, kiểm tra health các API, Kafka/notification và HTTP frontend; giữ nguyên dữ liệu trong volume. URL web thực tế được in theo cổng chọn được (5174 khi IDE vẫn giữ 5173).

### Khắc phục thiếu phim sau đổi nguồn dữ liệu — 22/11/2026

**Sai sót và nguyên nhân:** trang khách trước đây có 20 phim trong mảng frontend (Dune: Part Two, Oppenheimer, ...). Khi nối sang Catalog API, phần hiển thị cố định bị bỏ trước khi nhập danh mục đó vào DB. DB cũ chỉ có 5 phim mẫu khác với poster SVG. Model SQL còn thiếu backdrop/trailer/duration/releaseDate, và frontend ghi đè backdrop bằng poster. Đồng thời 25 suất trong DB đều ngày 11/11/2026, bị lọc khỏi danh sách đặt vé tương lai. Các test trước chỉ chứng minh giao dịch chạy với dữ liệu fixture, **chưa chứng minh nội dung phim đang hiển thị được bảo toàn**.

**Đã sửa và áp dụng:**

- Sao lưu DB trước mọi thay đổi dữ liệu: `database/backups/20261122-003511-before-catalog-recovery.dump` (pg_dump custom format, không đưa backup vào Git).
- Khôi phục nguyên bộ 20 phim từ Git vào [catalog.defaults.json](backend/services/catalog/src/modules/catalog/catalog.defaults.json); seed DB mới dùng bộ này, không quay về 5 poster mẫu.
- Thêm backdrop_url/trailer_url/duration/release_date/display_order vào schema và API; frontend dùng backdrop thật khi có. Các phim phục hồi đứng trước dữ liệu mẫu cũ theo thứ tự nguồn trước đây.
- [recover-web-catalog.js](backend/scripts/recover-web-catalog.js) là công cụ phục hồi **chạy chủ động**, không chạy lại trên mỗi startup. Match theo tên, không ghi đè trường đã có hoặc trạng thái ẩn; ID mới có namespace web- để tránh đè movie-1..movie-5. Ghi provenance trong catalog_imports; xung đột được báo thay vì ghi đè.
- Trên DB ứng dụng đã thêm **20 phim**, giữ nguyên **5 phim cũ**, tổng **25 phim**. Đối chiếu dữ liệu đầy đủ trước/sau xác nhận **5 đơn, 25 suất lịch sử và 5 bản ghi phim cũ không thay đổi**.
- Vì môi trường đang dùng mock và ALLOW_MOCK_PAYMENTS=true, đã thêm **25 suất tương lai** có nhãn “Lịch demo phục hồi”, theo giờ Việt Nam và thời lượng phim, không trùng phòng và có khoảng nghỉ. Không dời suất lịch sử; đây là lịch demo, không phải lịch kinh doanh được xác nhận.
- Không bỏ điều kiện từ chối suất quá hạn để che lỗi. Với môi trường thật, admin phải nhập lịch thực; script từ chối sinh lịch demo nếu không bật mock.

**Cách chạy lại (sau backup và migrate):**

```sh
# Chỉ xem những tiêu đề còn thiếu; không sửa DB:
docker compose --env-file database/.env -f database/docker-compose.yml exec -T backend node scripts/recover-web-catalog.js
# Nhập danh mục, không sửa lịch cũ:
docker compose --env-file database/.env -f database/docker-compose.yml exec -T backend node scripts/recover-web-catalog.js --apply
# Chỉ môi trường mock: thêm lịch demo cho phim chưa có suất tương lai:
docker compose --env-file database/.env -f database/docker-compose.yml exec -T backend node scripts/recover-web-catalog.js --apply --with-demo-showtimes
```

**Kiểm thử:** backend **25/25 đạt**, gồm phục hồi idempotent, không đè movie-1 do admin tạo, giữ phim ẩn và trailer tùy chỉnh, giữ nguyên booking/lịch cũ, từ chối tạo lịch demo ngoài mock và không trùng suất. Lint/build frontend đạt; API đang chạy đã kiểm đủ 20 phim cũ có metadata và suất tương lai. Browser **4/4 đạt**, gồm test riêng xác minh 20 phim gốc, poster/backdrop/trailer/thời lượng và suất tương lai, không chỉ kiểm tra happy path thanh toán. Redirect thanh toán được giữ khớp frontend đang chạy ở 5174.

### Tài khoản quản trị cục bộ — 22/11/2026

Theo yêu cầu chủ dự án, đã tạo tài khoản đăng nhập `admin` với quyền `ADMIN`, trạng thái hoạt động trong DB hiện tại. Mật khẩu được băm bcrypt; không lưu mật khẩu vào tài liệu hoặc source, không tự seed tài khoản này trên DB mới. Bản ghi dùng trường định danh `users.email` hiện có để tương thích luồng xác thực; không bổ sung cơ chế đăng nhập song song. Đây là định danh cục bộ, không phải địa chỉ nhận email khôi phục mật khẩu.

Form đăng nhập chấp nhận email hoặc tên tài khoản; form đăng ký và quên mật khẩu vẫn yêu cầu email. Đăng nhập qua Sign in rồi mở nút Admin trong cùng website. Đã kiểm tra API đăng nhập trả 200 và role ADMIN; lint/build frontend đạt.

### Giữ nguyên payment của phamthehiep — 22/11/2026

**Yêu cầu chủ dự án:** xử lý conflict phải giữ tính năng/luồng của các nhánh; không tự thay thế hoặc loại bỏ trang payment QR/thẻ. Không coi việc đổi nội dung/giao diện ngoài yêu cầu là một phần mặc định của gộp conflict.

**Đối chiếu nguồn tại thời điểm khôi phục (trước đợt chỉnh nội dung bên dưới):** `origin/phamthehiep` tại commit `08c72a9` (Add simulated payment and PostgreSQL booking flow). `MockPaymentPage.jsx` và `main.jsx` không có diff so với nhánh này; trang trong ảnh là route `/mock-payment`, không phải PaymentModal. Phần đã tự thay đổi ở lượt triển khai trước là nhãn/nội dung modal dẫn vào payment. Đã trả lại các nhãn và lời dẫn mô phỏng của nhánh gốc; chỉ giữ ref guard ngăn gửi `/pay` trùng và kiểm tra hold hết hạn.

**Hợp đồng phải giữ:**

- Đặt vé → PaymentModal (thông tin đơn, đếm ngược, nút **Tiếp tục thanh toán** (nhãn hiện tại theo yêu cầu chủ dự án)) → `POST /api/bookings/pay` → URL `/mock-payment?bookingId=...&paymentRef=...`.
- Trang payment hiển thị thông tin đơn, ghế, mã giao dịch, tổng tiền; đủ lựa chọn **Quét mã QR** và **Thẻ ngân hàng**; giao diện và code trang giữ nguyên nhánh phamthehiep.
- Xác nhận/hủy qua `/api/bookings/mock-payment`; chỉ callback đã kiểm chứng mới đánh dấu BOOKED/PAID. Không đánh dấu trả tiền ngay ở modal xác nhận đầu tiên.
- Hết hạn thì nút xác nhận không cho thanh toán; URL thiếu/sai thông tin hiển thị lỗi của trang checkout. Giữ chế độ mô phỏng, không thu thông tin thẻ hoặc trừ tiền thật.
- Không khôi phục các handler `/charge` hoặc `/checkout` cũ song song: luồng chuẩn của chính nhánh phamthehiep là initiate/callback, không phải các handler đó.

**Kiểm chứng:** lint/build đạt; Playwright **9/9 đạt**. Bổ sung [payment.spec.js](frontend/web/e2e/payment.spec.js) với 5 kiểm thử: QR success, card success, cancel không trả tiền/xác nhận ghế, hết hạn vô hiệu nút, URL thiếu booking. Bốn kiểm thử booking/catalog/admin hiện có vẫn đạt. Screenshot QR và thẻ được lưu trong test-results (ignored Git); chỉ dùng tài khoản, DB/Redis fixture riêng, không tạo giao dịch trong DB ứng dụng.


### Hoàn thiện giao diện admin và nội dung thanh toán — 22/11/2026

**Yêu cầu đã thực hiện:** hoàn thiện trang admin trong cùng website, bỏ nhãn phục hồi lịch và dùng nội dung “Thanh toán” trên giao diện. Yêu cầu mới này thay thế việc giữ nguyên câu chữ mô phỏng trong ghi nhận khôi phục payment ở trên; vẫn giữ các chức năng QR/thẻ và luồng xác nhận/hủy/hết hạn.

- Admin có 8 mục: Tổng quan, Phim, Suất chiếu, Phòng chiếu, Khách hàng, Kiểm vé, Báo cáo, Đối soát. Tổng quan dùng số liệu API hiện có, lịch sắp tới và danh mục phim; không thêm số liệu kinh doanh giả.
- Giao diện tối đồng nhất CineMax: thanh điều hướng, bảng dữ liệu, biểu mẫu có nhãn, trạng thái tải/lỗi/danh sách rỗng, tìm phim/khách hàng, trạng thái tài khoản và bố cục thích ứng màn hình nhỏ. Bảng rộng cuộn trong vùng bảng. CSS riêng trong `frontend/web/src/pages/admin/AdminDashboard.css`.
- Giữ thêm/sửa/ẩn phim, thêm/sửa/ẩn suất, tạo/sửa phòng, khóa/mở khách hàng, tình trạng ghế và xem ghế đã đặt, kiểm vé, lọc báo cáo và xử lý đối soát. Các biểu mẫu vận hành được giữ trong một `OperationsPanel`, đổi mục không tạo thêm handler/API song song.
- `PaymentModal.jsx` và `MockPaymentPage.jsx` dùng các nhãn “Thanh toán”, “Tiếp tục thanh toán”, “Xác nhận thanh toán”, “Hủy giao dịch”; bỏ các lời dẫn demo/mô phỏng trên giao diện. Không đổi route, API, provider hoặc cách xử lý tiền. Backend hiện vẫn dùng provider mock theo cấu hình; đổi nội dung không có nghĩa đã tích hợp ngân hàng thật. Contributor phải kiểm tra cấu hình merchant trước khi triển khai thu tiền thật.
- Đã bỏ hậu tố phục hồi trong **25 `showtimes.label` và 2 `bookings.showtime_label`**. Giữ nguyên 50 suất và 7 đơn trong DB tại thời điểm sửa, không đổi lịch/giá/ghế/trạng thái. Bản sao lưu trước thao tác: `database/backups/20261122-012327-before-label-cleanup.dump` (ignored Git). Script recovery cũng chỉ sinh nhãn giờ chiếu để không đưa hậu tố này trở lại khi chạy từ source mới.

**Kiểm chứng:** lint/build frontend đạt; Playwright **9/9 đạt** sau khi cập nhật điều hướng và nhãn thanh toán. Đã kiểm tra trực tiếp giao diện admin với tài khoản thật ở desktop 1440px và điện thoại 390px; cả 8 mục không gây tràn ngang toàn trang. Kiểm thử recovery riêng xác minh giữ nguyên dữ liệu cũ, metadata, không trùng lịch và chạy lại không nhân bản.


### Liên kết database bằng khóa ngoại — 22/11/2026

**Phạm vi yêu cầu:** cập nhật `database/schema.sql` để chủ dự án copy toàn bộ vào pgAdmin Query Tool, chọn DB `cinema_management` và Execute. Chưa áp dụng migration vào DB ứng dụng đang chạy trong lượt này; kết quả bên dưới được kiểm chứng trên DB test và bản sao DB thật. Sau khi chạy, refresh cây database và tạo lại ERD để thấy các đường liên kết.

**Thiết kế đã thực hiện:**

- Script chạy trong transaction, có khóa tránh chạy migration đồng thời và lock timeout 10 giây; không xóa bảng, truncate hay tự tạo dữ liệu cha giả. Nếu có lỗi thực sự, transaction không được commit; chọn Rollback trước khi chạy lại nếu Query Tool đang giữ transaction lỗi.
- Đồng nhất `users.id` và `bookings.booking_id` từ UUID của layout cũ sang TEXT của schema hiện hành, giữ nguyên giá trị ID, để liên kết được với các cột tham chiếu TEXT. Không đổi ID token/hold legacy không liên quan.
- DB mới có **22 FK**; bản sao DB hiện tại có thêm 3 FK cho bảng `holds` legacy, tổng **25 FK**. Không tạo lại bảng holds trên DB mới. Nhận diện FK theo cả cặp bảng/cột để không thêm ràng buộc tương đương khi chạy lại.
- Nhóm liên kết: phim → suất chiếu; phòng → ghế/phim chiếu theo lịch; user → token/đơn/giữ ghế/người kiểm vé; suất → đơn/trạng thái ghế/giữ ghế; hold → trạng thái ghế; đơn → payment/outbox/notification/recovery; payment → lần xử lý; phim → nguồn nhập catalog. Có index ở các cột tham chiếu chính.
- Giữ lịch sử bằng ON DELETE NO ACTION; chỉ refresh token dùng ON DELETE CASCADE theo user. FK `seats.hold_id` được kiểm tra tại COMMIT (`DEFERRABLE INITIALLY DEFERRED`), phù hợp transaction hiện tại ghi con trỏ ghế trước khi thêm hold; không thêm trigger nghiệp vụ vòng lặp.

**Các cột cố ý không ép FK:** `ticket_scans.booking_id` là mã quét gốc, phải lưu được mã không tồn tại để audit TICKET_NOT_FOUND; `scanned_by` vẫn FK tới users. `seat_ids`/`hold_ids` là mảng snapshot, PostgreSQL FK không kiểm tra từng phần tử. Mã giao dịch/hoàn tiền từ nhà cung cấp không phải khóa nội bộ. `events`, `catalog_revision`, `notification_errors` phục vụ nội dung độc lập/cache/payload lỗi, không tự gán liên kết giả.

**Bất biến gửi thông báo:** không thêm FK `notifications.event_id → outbox.event_id`. Dispatcher giữ FOR UPDATE trên outbox trong lúc callback publish/consumer có thể ghi notification bằng connection khác; FK cần khóa trên bản ghi outbox đó có thể gây chờ vòng qua ứng dụng. Giữ event_id làm khóa idempotency độc lập; notification vẫn FK tới booking. Kiểm thử dispatch/dedup/email hiện có đã chạy với schema mới để bảo vệ luồng này.

**Dữ liệu lịch sử cần contributor đối soát:** bản sao hiện tại có 5 booking thiếu suất chiếu, 5 booking có payment_ref không tìm thấy payment, và 9 bản ghi ở mỗi bảng seats/seat_holds/holds thiếu suất chiếu gốc. Script thêm các FK tương ứng dạng NOT VALID, phát WARNING có số lượng, vẫn kiểm soát tham chiếu mới. Tổng **20 FK validated + 5 FK chờ đối soát** trên bản sao DB thật. Không xóa hay đổi các bản ghi này chỉ để ERD hết cảnh báo. Cần phục hồi bản ghi cha từ nguồn đã xác minh hoặc migration được duyệt; sau đó chạy lại schema để tự VALIDATE các FK đã hết vi phạm.

**Kiểm chứng:** đã sao lưu DB hiện tại tại `database/backups/20261122-015052-before-foreign-key-review.dump` (ignored Git), restore vào `cinema_schema_upgrade` ở PostgreSQL test riêng. Đối chiếu số dòng và hash toàn bộ JSON của **19 bảng nghiệp vụ** khớp DB nguồn sau migration và chạy lại; bộ đếm catalog_revision được loại khỏi so sánh vì phục vụ invalidation cache. Bổ sung `backend/test/schema-relationships.test.js` kiểm tra DB mới đủ FK, từ chối tham chiếu mới sai, deferred hold, nhật ký quét mã không tồn tại, upgrade UUID/TEXT, giữ booking lịch sử thiếu cha, không nhân đôi FK và tự validate khi dữ liệu cha được phục hồi. Backend **26/26 đạt** với schema mới đã được áp dụng vào DB test; browser booking/admin/payment **9/9 đạt**.


### Kịch bản thuyết trình tính phân tán — 24/11/2026

Đã bổ sung [DEMO.md](DEMO.md) làm tài liệu trình diễn/bàn giao: lịch trình 20–25 phút, lời dẫn, sơ đồ service, hai phiên độc lập tranh ghế, script 20 client, idempotency, xác nhận nhóm, hết hạn, outbox/Kafka gián đoạn, recovery mất response, kiểm vé/báo cáo và câu hỏi phản biện. Nội dung phân biệt một web/nhiều client với nhiều replica; ghi rõ các service dùng chung PostgreSQL, Docker local gom process vào một container, chưa chứng minh HA/offline/thu tiền ngân hàng thật.

Đã trích đoạn script từ chính DEMO.md để chạy trên stack cách ly `cinema-demo`: 20 client cùng A1 cho đúng 1 tạo đơn thành công và 19 lỗi cạnh tranh 409; replay trả cùng booking, initiate lặp cùng payment, ghế đã bán không bán lại. Chạy lần hai khi Kafka dừng vẫn BOOKED/PAID và lưu outbox PENDING; sau bật lại Kafka, outbox SENT (attempts=2) và notification được consumer ghi bền vững. Mỗi đơn có 1 payment, 1 BOOKING_PAID event, 1 notification; email PENDING/SMTP_NOT_CONFIGURED vì fixture không cấu hình SMTP. Nhật ký ID nằm ở mục 13 của DEMO.md. Chưa chạy lại tất cả các kịch bản/test suite trong lượt soạn tài liệu; không đổi logic ứng dụng, env hoặc dữ liệu DB chính. Đã dừng riêng stack kiểm chứng sau khi hoàn tất.


### Giai đoạn 1 — Tách service và cô lập lỗi — 24/11/2026

**Phạm vi đã hoàn thiện trong repo và stack kiểm chứng riêng:** Compose tách Catalog, Seat, Booking/Auth, Payment và Notification thành 5 container service (Auth vẫn thuộc Booking) và một job migrate; URL nội bộ dùng Docker DNS. Cùng một image, chạy trực tiếp từng service, không qua supervisor local. `start-dev.sh` nhận diện legacy backend theo Compose labels, hỗ trợ chuyển đổi giữ DB/volume và rollback khi bước Compose up lỗi. Stack ứng dụng cũ đang chạy chưa bị chuyển/dừng trong lượt này; chỉ chạy thử trên `cinema-phase1`.

**Migration:** schema SQL là chủ BEGIN/COMMIT và advisory lock; Node runner dùng một connection, không lồng transaction. Upgrade legacy được đưa vào schema canonical. Server Booking/Payment không tự chạy DDL. Test hai migration job đồng thời, rollback khi lỗi và hai process Payment khởi động bằng role DML-only đều đạt.

**HTTP và hủy vé:** HTTP nội bộ có giới hạn agent sockets, deadline bao gồm chờ kết nối, retry opt-in với durable idempotency identity, giữ lỗi business. Refund không tự retry mù. Hủy claim CANCELLING dưới khóa ngắn rồi gọi Payment ngoài khóa Booking; callback payment-outcome quay lại trong lúc chờ refund không còn phải xin khóa đang bị chính caller giữ. Regression test HTTP re-entry đạt. Các cơ chế idempotency, transaction/version, outbox/dedup/recovery hiện có được giữ.

**Shutdown:** dừng nhận HTTP/tick worker, drain công việc đang chạy, đóng agents/Kafka/Redis/DB; Socket.IO được đóng có chủ đích. Stop hook lỗi vẫn thử cleanup các resource còn lại, quá deadline thoát lỗi để recovery xử lý trạng thái bền vững. Compose grace 40 giây, deadline ứng dụng 30 giây.

**Nghiệm thu:** 30 giây trước lỗi, Payment dừng ít nhất 60 giây, 30 giây sau; khoảng 5 GET/giây/endpoint. Bản build cuối: **1.785/1.785 GET** phim/suất/ghế thành công; Payment không sẵn sàng 61.911 ms; lỗi thanh toán **503 sau 34,624 ms**, không báo PAID giả; Catalog/Seat/Booking/Notification không restart. Worker tự reconcile đơn PROCESSING fixture về BOOKED/PAID sau **20.674 ms** từ restart. Hai đơn thử có đúng hai payment. Sau nghiệm thu dừng riêng stack test, cả 5 API service exit 0, không OOM, không xóa volume.

**Kiểm thử:** baseline backend **26/26 → 35/35** (0 fail, 0 skip), frontend unit **2/2 → 2/2**, browser **9/9 → 9/9**, lint/build đạt. Một assertion cũ về notification được giới hạn theo runId để không tính nhầm các bản ghi SENT từ lần test trước. Có giữ raw kết quả lần đo đầu chưa đạt và ghi rõ browser từng timeout khi chạy chồng workload; không bỏ assertion hoặc tăng timeout mẫu để che lỗi.

**Giới hạn:** mới chứng minh lỗi process/container trên một host. Recovery acceptance dùng persisted-state injection vào DB test, không phải merchant thật hoặc cắt mạng thực tế. Vẫn một schema PostgreSQL dùng chung, một Redis/Kafka, chưa HA, chưa load balancer/replica/worker lease/correlation toàn tuyến. Dừng sau commit giai đoạn 1, chỉ sang giai đoạn 2 khi chủ dự án xác nhận.

Tài liệu và bằng chứng: [docs/PHASE1.md](docs/PHASE1.md), [DEMO.md](DEMO.md) mục 14, `docs/verification/phase1/result.json`, `samples.csv`, `phase1-tests.json`, `phase1-shutdown.json`. Chạy lại bằng `backend/test/compose.phase1.yml` với env example riêng và `node backend/scripts/verify-service-isolation.js`.


## Giai đoạn 2 — Nhiều instance và cân bằng tải

Compose tại `infra/proxy/compose.yml` dùng 2 Booking + 2 Seat, Nginx một origin cho API/WebSocket, WebSocket-only có chủ đích. Header X-Instance-Id/X-Seat-Instances và handshake instance.identity phục vụ đối chiếu. Recovery có lease owner/expiry và optimistic claim version; worker chết cho phép claim lại sau expiry. Không bật retry POST mù tại proxy.

```sh
npm run build --prefix frontend/web
docker compose --env-file backend/test/phase1.env.example -p cinema-phase1 -f infra/proxy/compose.yml up -d --build
node backend/test/distributed/verify.js
```

Kết quả raw: `docs/verification/phase2/result.json`. 20 client: 1 thắng/19 HTTP 409, cả hai Booking/Seat được quan sát; replay qua Booking khác cùng booking; một payment; WebSocket hai instance nhận cùng cập nhật; kill Booking sau commit rồi replay không nhân bản; hai worker chỉ một claim; không có ghế bán trùng. Test throughput 40 GET cùng workload trên một/hai instance là phép thử nhỏ trên một máy, không cam kết cải thiện tuyến tính. Bài kill hiện kiểm chứng sau commit đã nhận; không suy rộng thành mọi điểm chết trước commit.

Backend regression 35/35 đạt. PostgreSQL/Redis/Kafka vẫn dùng chung host, chưa HA.

Giai đoạn 2: browser E2E 9/9 đạt sau thay đổi WebSocket-only; frontend/API contract được giữ.


## Giai đoạn 3 — Quan sát và giao thức phục hồi

Đã bổ sung correlationId xuyên HTTP/Kafka và envelope version; log JSON có service/instance/correlation/booking/duration/outcome, che trường nhạy cảm; /live, /ready, /metrics định dạng Prometheus. Kafka suy giảm được phân biệt với DB/Redis bắt buộc cho đường phục vụ tương ứng. Outbox và SMTP claim bằng lease trong transaction ngắn rồi gọi mạng ngoài transaction. Inbox giữ aggregateVersion để bỏ event cũ/nhận lặp.

Protocol và ma trận lỗi: [docs/RECOVERY_PROTOCOL.md](docs/RECOVERY_PROTOCOL.md). Chạy lại trace: `node backend/test/distributed/observe.js` trên stack proxy đã build; dữ liệu `docs/verification/phase3/result.json`. Một booking được lần theo cùng correlation qua Booking, Seat, Payment, outbox và Notification (17 log trong lần ghi nhận). Backend regression 39/39; browser 9/9. Test bao gồm che secret, correlation HTTP, event trùng/sai thứ tự, row lock không giữ khi publish/SMTP, readiness Kafka degraded và Seat thiếu Redis. Những test mất response/kill và hai worker tiếp tục được tham chiếu từ bộ regression/giai đoạn 2; chưa tuyên bố exactly-once email.

## Giai đoạn 4 — PostgreSQL HA theo profile riêng — 24/11/2026

Chủ dự án đã cho phép tiếp tục tất cả giai đoạn, không chờ phê duyệt từng checkpoint. Cụm thử tại `infra/postgres-ha/`: hai PostgreSQL/Patroni, ba etcd quorum và HAProxy endpoint primary. Runtime dùng pool có xử lý idle connection lỗi; transaction/advisory session mất kết nối không bị replay mù. Booking tra lại ID bền vững trước khi giải phóng hold nếu mất ACK INSERT. Profile ứng dụng riêng dùng `cinema_ha`, không chuyển DB đang dùng của chủ dự án.

| Tiêu chí | Kết quả đo | Đánh giá |
|---|---|---|
| Hai lượt async | 30/30 ACK còn sau promote mỗi lượt; RTO 22.636 / 22.230 ms | Đạt phép thử, không kết luận async RPO=0 |
| Hai lượt synchronous | 30/30 ACK còn mỗi lượt; RTO 26.884 / 22.724 ms | Đạt trong failure model đã thử |
| Strict thiếu standby | Không ACK trong 3.004 / 3.005 ms; kết quả commit phía client có thể mơ hồ | Đạt chặn ACK |
| Đổi primary qua API thật | Replay cùng booking ID, đúng 1 dòng, ghi booking mới; 21.140 ms; container ứng dụng không đổi | Đạt |
| Regression backend | 39/39 trước → 40/40 sau; bổ sung kiểm thử mất ACK INSERT | Đạt |

Bằng chứng: `docs/verification/phase4/result.json`, `repeat3/result.json`, `application.json`, journal ACK host. Giữ `repeat2/result.json`: timeout promote vì DCS chưa ghi synchronous standby dù PostgreSQL đã báo sync. Harness đã sửa chờ `/sync`; đây là precondition cần kiểm tra khi đổi chế độ. `application-startup-attempt.json` là lần chạy trước readiness, không phải kết quả nghiệm thu. Mỗi lượt là tập ghi hữu hạn 30 ID, chưa benchmark ghi liên tục dài hạn. Một host, chưa kiểm thử lỗi cả máy, partition/quorum loss; proxy/Redis/Kafka còn đơn lẻ. Cách chạy/giới hạn: `infra/postgres-ha/README.md`. Giai đoạn 5 tiếp tục tách schema/role và hợp đồng owner.


## Giai đoạn 5 — Quyền sở hữu dữ liệu theo miền — checkpoint trước rollout thực tế

Thiết kế trước chuyển đổi: [docs/DATA_OWNERSHIP.md](docs/DATA_OWNERSHIP.md). Đã bổ sung 5 schema/role DML, job di chuyển từng miền có journal và rollback FK; không dùng view hoặc grant bảng chéo để che coupling. Cấu hình cũ tiếp tục phục vụ schema public. Profile mới ở [infra/ownership/README.md](infra/ownership/README.md), DB `cinema_owned` riêng.

Các truy cập chéo được thay bằng Catalog offer/feed, Booking introspection/context/sales guard, Seat sales guard, Payment state/review/verified-refund, Notification list/retry. Booking lưu snapshot phim/phòng/thời gian/giá. Quote có fingerprint cấu hình và expiry; Seat kiểm tra lại trong transaction giữ khóa sales cùng transaction ghi hold, không dùng session khóa tách rời. Catalog khóa cùng key khi sửa; guard kiểm tra cả hold trước khi Booking row xuất hiện. Seat chờ khóa bằng try-lock/rollback để không chiếm hết query pool. Đây vẫn là điều phối trên cùng PostgreSQL, chưa dùng được nguyên trạng khi tách cluster.

Báo cáo dùng reporting_sessions và projection_offsets; Catalog feed có version/sequence bền vững, pull HTTP mỗi 5 giây. Event trùng/cũ bị bỏ qua. Replay xây dữ liệu thay thế trước và publish atomic; không xóa báo cáo cũ khi tải feed lỗi. Giới hạn replay 20.000 event/lượt được báo rõ. Có watermark/syncedAt trong API, chưa có dashboard lag.

| Tiêu chí | Kết quả | Đánh giá |
|---|---|---|
| DB từ chối truy cập chéo | 20 cặp role/miền × SELECT/DELETE = 40 lỗi quyền 42501 | Đạt |
| Đặt/thanh toán/hủy/hoàn tiền | API giữ contract, BOOKED/PAID rồi CANCELLED/REFUNDED; snapshot được lưu | Đạt với mock |
| Quote / hold / sửa lịch | Chặn quote cũ/hết hạn, đổi layout đổi version, chặn sửa khi hold chưa có Booking row | Đạt |
| 20 client trên role mới | 1 HTTP 201 / 19 HTTP 409, cả 2 Booking và 2 Seat | Đạt |
| Kiểm vé | Một ACCEPTED, lần quét lại bị từ chối | Đạt |
| Recovery nhiều worker | Hai worker có tổng claimed=1, Payment PAID và Booking BOOKED qua owner API | Đạt |
| Projection/replay | Event lặp/cũ không đổi báo cáo; replay khớp nguồn, watermark 4925 trong lần acceptance | Đạt |
| Thu hồi phiên | Catalog từ chối token version cũ ngay, HTTP 401 | Đạt |
| Migration/rollback | DB scratch có dữ liệu ở cả 5 miền, số dòng và FK khôi phục khớp | Đạt |
| Regression | 40/40 → 44/44 backend; browser 9/9; frontend unit 2/2; lint/build đạt | Đạt |
| Web qua proxy | Sửa MIME JavaScript, FRONTEND_URL cùng origin; browser thanh toán thật qua UI ra vé BOOKED/PAID, không page error | Đạt |

Bằng chứng `docs/verification/phase5/` giữ cả lần harness sai route/status và lần phát hiện report order không ổn định khi replay; report đã có tie-break showtimeId. Không xóa dữ liệu để test đạt. Giới hạn: cùng host/cluster, shared internal secret, chưa mTLS; merchant/SMTP thật và triển khai trên dữ liệu chủ dự án chưa nghiệm thu. Replica/HA và ownership có thể cấu hình bằng URL nhưng chưa có bài nghiệm thu kết hợp cả hai profile cùng lúc.

### Bổ sung kiểm chứng cuối sau checkpoint

- Phase2/final chạy lại đủ cả hai replica trong workload, bổ sung kill Booking khi INSERT bị chặn trước quan sát commit; replay vẫn một booking/một hold. Kết quả so sánh cũ có header chỉ thấy một instance không dùng kết luận scale. Số liệu mới ở `docs/verification/phase2/final/result.json`.
- Phase4/continuous1 và continuous2 có writer xuyên lỗi: async 56/56 ACK còn mỗi lượt, RTO ACK đầu 18.994/18.452 ms; sync 55/55 ACK còn mỗi lượt, RTO ACK đầu21.815/23.150 ms. RTO bảo thủ19.907–23.173 ms đều trong mục tiêu30s. Có đếm lỗi ghi trong outage; async không được kết luận RPO=0. Giữ raw journal, kết quả cũ và lượt DCS chuyển tiếp thất bại.
- Admin report hiển thị syncedAt của lịch chiếu; bỏ heading bị lặp sai trong select phòng. Browser9/9 được chạy lại sau thay đổi giao diện. Ảnh admin trong báo cáo đợi tải dữ liệu hoàn tất; checkout qua proxy đã click xác nhận tới BOOKED/PAID, không page error.

### Chặn vòng polling không có cơ sở quyết định

Kiểm thử cuối bổ sung tình huống PROCESSING đã cũ nhưng thiếu cả requested_outcome/provider_payload. Payment chuyển REVIEW, Booking PAYMENT_REVIEW/UNPAID và recovery job REVIEW; không phát lại tiền, không polling vô hạn. So sánh phiên bản timestamp giữ microsecond qua TEXT, tránh guard không bao giờ match khi JavaScript Date cắt microsecond. Regression cuối **44/44**; lượt test phát hiện guard sai được giữ ở `phase5/review-before-timestamp-fix.txt`, không phải evidence nghiệm thu. Profile ownership chạy lại tại `phase5/final-after-review/`.

Kiểm tra runtime cuối: backend/PostgreSQL/Redis của stack chính restart=0; Kafka chính restart=2, startedAt 2026-11-23T21:52:58Z. Chưa có event lịch sử đủ xác định nguyên nhân; không tuyên bố host chia sẻ không bị ảnh hưởng. Các stack fixture đều đã stop, không xóa volume hoặc chuyển schema DB chính. Evidence `docs/verification/host-runtime.json`.


## Checkpoint triển khai thực tế — 24/11/2026

Trạng thái hiện hành ưu tiên checkpoint này so với các snapshot trước ghi “chưa rollout”. Stack `cinema-live` đã phục vụ tại **http://localhost:5174**, PostgreSQL qua endpoint **127.0.0.1:55432/cinema_management**. `start-dev.sh` nhận diện deployment đang active và gọi `infra/live/start.sh`; frontend là Nginx trong Docker, không phải Vite chạy tạm. Cổng 5173 của IDE không bị đổi.

- 5 service độc lập,7 container ứng dụng: Catalog, Booking/Auth×2, Seat×2, Payment, Notification. Dùng HTTP DNS nội bộ và owner role thực, không chạy supervisor gộp. Container backend/PG legacy đã stop, giữ nguyên volume để đối chiếu.
- 2 PostgreSQL/Patroni và3 etcd; HAProxy có Docker DNS resolver. Synchronous strict đã bật và có standby đồng bộ. API hiện dùng chính cụm này, không phải DB fixture.
- 19 bảng nguồn backup theo snapshot, restore thử và restore cuối khớp count/hash. Sau migration, mọi cột gốc giữ nguyên ngoài bộ đếm cache được loại rõ. Trước cutover:20 phim,5 suất hết hạn,0 user/booking. Đã thiết lập admin theo yêu cầu trước và thêm60 suất mới; không xóa/sửa5 suất cũ.
- Login form và Admin thật đạt; checkout cùng origin tới BOOKED/PAID rồi hủy/hoàn CANCELLED/REFUNDED,1 payment, ghế vềAVAILABLE. Provider vẫn mock theo cấu hình trước; không có chuyển tiền ngân hàng. Đơn kiểm tra giữ làm audit.
- 40 thao tác chéo miền bị42501 trên role live. Failover pg-a→pg-b: promote19,553 giây; ghi phục hồi22,108 giây;5/5 ACK còn,7 instance ứng dụng không restart trong bài thử. HTTP có giai đoạn unavailable, không tuyên bố zero downtime.
- Backup active đã restore đối chiếu27 bảng (23 bảng miền+4quản trị), kiểm tra role/grant. Backup cùng secrets.env nằm trong thư mục ignored quyền riêng, không commit secret.
- Lần kiểm thử start-dev ban đầu phát hiện build/recreatePG đồng thời và migration chạy sớm. Đã sửa khởi động theo giai đoạn, chỉ build image ứng dụng, không recreatePG khi start thường ngày; đợi DB+standby rồi migration rồi API. Warm start đã kiểm chứng giữ nguyên ID/startedAt của2PG. Cold restart được ghi riêng trong evidence.

Hướng dẫn vận hành/rollback: [docs/LIVE_DEPLOYMENT.md](docs/LIVE_DEPLOYMENT.md). Evidence: `docs/verification/live/`. Không bật lại DB legacy để thay DB mới sau khi đã có ghi mới; ưu tiên sửa tiếp/backup hiện hành để không mất giao dịch. Mọi giới hạn một-host, Redis/Kafka/proxy đơn lẻ, merchant/SMTP thực, TLS và PITR chưa nghiệm thu vẫn có hiệu lực.

## Checkpoint mở rộng hạ tầng và slide bảo vệ — 24/11/2026

Checkpoint này thay thế mô tả Redis/Kafka/proxy đơn lẻ và một database logic trong các snapshot trước. Đã chuyển dữ liệu sang `cinema_catalog`, `cinema_seat`, `cinema_booking`, `cinema_payment`, `cinema_notification` trên cụm PostgreSQL HA hiện hành; dữ liệu năm miền khớp hash khi nhập, mỗi service sử dụng database/role riêng. 20 kết nối sang database miền khác bị từ chối. Source database cũ được giữ để đối chiếu, không phải nơi service đang ghi.

Redis hiện có ba node dữ liệu, ba Sentinel; Kafka có ba broker/controller KRaft, topic RF=3/min ISR=2; hai Nginx và hai HAProxy đã chạy. Thử lỗi thực tế ghi tại `docs/verification/availability/failover.json`: Redis chuyển primary, sau đó 20 client một thắng/19 xung đột; Nginx có một mẫu unavailable trước khi route sang node còn lại; HAProxy chính dừng thì endpoint phụ 25174 và kết nối DB dự phòng vẫn tạo/hủy đơn; một Kafka voter dừng vẫn ACK với ISR tối thiểu 2 và checkout/hoàn tiền đạt. Không tuyên bố zero downtime hoặc endpoint web tự chuyển bằng VIP.

Khóa `catalog:sales` dùng chung trước đây đã được thay ở chế độ independent bằng journal Catalog + barrier Seat bền vững. Kiểm chứng intent đang thực thi không bị recovery hủy, intent bỏ dở phải ghi ABORTED trước mở bán, quote cũ bị từ chối và giữ ghế chặn sửa giá. Bằng chứng tại `sales-barrier.json`; đây gồm thử trạng thái/transaction có kiểm soát, không được diễn giải thành mọi tình huống lỗi mạng đã nghiệm thu.

**Còn thiếu bắt buộc để gọi là HA đa máy:** IP/SSH và các máy đích độc lập, phân bố quorum/replica, VIP hoặc load balancer dự phòng, thử mất host từ client ngoài cụm. Hiện chỉ một failure domain; năm database vẫn chung một cụm PostgreSQL vật lý. Merchant, SMTP, TLS, backup ngoài máy và PITR chưa hoàn tất.

Đã tạo `CineMax_BaoVe_16Slides.pptx` theo báo cáo và evidence hiện hành: 16 trang, sơ đồ native chỉnh sửa được, Speaker Notes cho từng trang. Nguồn tái tạo và kiểm tra ở `docs/slides/`; không thay đổi các phần báo cáo chủ dự án đang chỉnh sửa chỉ để xuất slide.

## Kế hoạch chuyển sang đa máy — snapshot Linux trước lựa chọn LAN Mac/Windows — 24/11/2026

Đã lập [MULTIHOST_PLAN.md](docs/MULTIHOST_PLAN.md) cùng inventory thiết kế tại `infra/multihost/inventory.example.json`. Phương án: ba host Linux độc lập trong LAN; mỗi host một PostgreSQL/Patroni, etcd, Kafka broker/controller và Redis/Sentinel; hai instance cho đủ năm service đặt khác host; hai Nginx/HAProxy và VIP Keepalived trên hai edge. Năm database logic tiếp tục được replication trong cùng một cụm PostgreSQL ba data node.

Đã chỉ rõ thay đổi bắt buộc: địa chỉ routable và Kafka advertised listeners, Redis announce, bỏ guard HTTP failover theo tên container cố định, upstream cho Catalog/Payment/Notification replica, connection budget và các script inventory-aware. Lộ trình G0–G7 bao gồm preflight, rehearsal, freeze writer/worker nguồn, chuyển dữ liệu đang được ghi, rollback có mốc và thử lỗi từng host từ client ngoài cụm.

**Trạng thái: mới lập kế hoạch; chưa triển khai đa máy.** Chưa có inventory IP/OS/SSH/VIP/fencing thực. Không thay đổi runtime local, di chuyển dữ liệu hoặc đánh dấu HA toàn host đã hoàn thành trong lượt này. IP trong tài liệu là ví dụ, không phải máy đã được cấp phát.

## Điều chỉnh kế hoạch: 1 Mac + 2 Windows qua IP LAN — 24/11/2026

Theo yêu cầu mới, [MULTIHOST_PLAN.md](docs/MULTIHOST_PLAN.md) và inventory mẫu đã chuyển sang Docker Desktop trên Mac A/Windows B/Windows C, dùng bridge cục bộ và publish cổng lên IP LAN vật lý. Không tạo VM Ubuntu riêng; nêu rõ Docker Desktop/WSL 2 vẫn dùng Linux ảo hóa nội bộ.

Có hướng dẫn riêng cho Mac (máy workspace ARM64, 16 GiB), Windows B/C (cần xác minh CPU/OS/RAM), IP reservation, firewall, port mapping/announce, tài nguyên, PowerShell và kiểm tra full-mesh từ container. Đặt hai edge B/C; Catalog A/B, Booking B/C, Seat B/C, Payment B/C, Notification A/C. Bỏ Keepalived/VIP Linux khỏi phạm vi cấu hình Desktop. LAN-1 nghiệm thu endpoint còn sống; LAN-2 một URL web tự chuyển vẫn cần giải pháp router/LB có dự phòng được kiểm chứng.

PostgreSQL physical replication không được mặc định trộn ARM64 và AMD64. Thiết kế đích yêu cầu ba PG cùng image linux/amd64, Mac chạy qua emulation và phải rehearsal; nguồn ARM chuyển logic dump/restore. Nếu Mac không đạt thì chưa hoàn thành mục tiêu ba data node. Fencing/partition trên Desktop chưa được nghiệm thu.

**Đây là cập nhật kế hoạch, chưa áp dụng cấu hình lên ba máy.** Chưa đổi IP/firewall/Docker settings, không di chuyển dữ liệu, không đổi stack `cinema-live`. Chưa có thông tin thực của hai Windows/IP LAN; mọi địa chỉ mẫu vẫn là ví dụ.


## Cập nhật 30/11/2026: SMTP, VNPay và giám sát tập trung

- Đã đối chiếu: SMTP thông báo/khôi phục mật khẩu và VNPay initiate/IPN/Return/refund đã có từ trước. Bản cập nhật giữ các luồng này, dùng chung cấu hình SMTP có TLS, bổ sung kiểm tra production, sửa chữ ký refund theo trường của VNPay, giữ thời điểm tạo giao dịch khi retry và để Return chỉ điều hướng; IPN cập nhật kết quả. Refund chưa xác nhận được phải chờ đối soát, không tự đánh dấu thành công.
- Trên A, `cinema-monitoring` chạy bốn container Prometheus, Alertmanager, Blackbox và exporter Redis/Sentinel/Kafka; Grafana chạy native macOS bằng LaunchAgent để tránh quá tải Docker VM 4 GB. Dashboard theo dõi 15 app instance và A/B/C; tách tiến trình sống, readiness và khả năng ghi dữ liệu. Cổng chỉ bind loopback: Grafana `http://localhost:13000/d/cinemax-multihost`, Prometheus `http://localhost:19090/alerts`, Alertmanager `http://localhost:19093`. Tài khoản Grafana `cinema-monitor`, mật khẩu riêng tại `infra/monitoring/.env`.
- Alertmanager hiện nhận cảnh báo để xem trên giao diện; **chưa có email/webhook cảnh báo ra ngoài**. Bộ giám sát này chưa HA và mất cùng máy A.
- Chưa có SMTP credentials, VNPay merchant production và HTTPS callback công khai. Chưa nghiệm thu gửi thư/thu tiền/hoàn tiền thật; không đổi cờ thanh toán sang production. URL Tailscale chung là private, không dùng thay public IPN. Listener giới hạn callback tại `127.0.0.1:18444` chưa được publish Internet.
- B/C offline ở thời điểm thực hiện; cụm database không đủ quorum, nên A có thể `/live=200` nhưng `/ready=503`. Không reset database, không ép promote. Việc cập nhật image cho A ghi riêng trong receipt `docs/verification/multihost/integrations-20261130-rollout-a.json`; B/C cần rollout native image khi online rồi mới nghiệm thu nghiệp vụ toàn cụm.
- Hướng dẫn kích hoạt và những bước còn thiếu: [PROVIDERS.md](infra/multihost/PROVIDERS.md); vận hành/cảnh báo: [monitoring README](infra/monitoring/README.md).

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
