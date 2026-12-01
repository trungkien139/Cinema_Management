> Bản lưu trước khi viết lại runbook ngày 30/11/2026. Các checkpoint và câu lệnh có thể đã cũ; thực hiện demo theo [DEMO.md hiện hành](../DEMO.md).

# Demo CineMax — HA trên ba máy và nhất quán đặt vé

> Cập nhật: 30/11/2026. Profile đang dùng: `infra/multihost`, ba máy qua Tailscale, 15 instance ứng dụng và năm database nghiệp vụ riêng. Trạng thái vận hành: [MULTIHOST_PLAN](MULTIHOST_PLAN.md). Kịch bản cũ được giữ ở [bản lưu](DEMO_LEGACY_20261124.md).

## Cập nhật thực chạy 30/11/2026: admin và SMTP trên A/B/C

Cả 15 app đã nhận bản cập nhật; xem readiness và role/state PostgreSQL bằng `./start-dev.sh --status` trước khi trình diễn HA. Không tắt host khi replica còn phục hồi. Đợt rollout này xác nhận giao diện/API/SMTP và dữ liệu đồng bộ, không phải một lần đo RTO/RPO khi tắt host mới.

1. Đăng nhập ADMIN tại URL chung. Mở **Tổng quan**, chọn khoảng ngày có 30/11/2026: doanh thu mặc định 510.000 đồng tại checkpoint (có thể thay đổi khi người dùng phát sinh đơn mới). Bật **Bao gồm dữ liệu mẫu** sẽ cộng ba đơn mẫu tổng 540.000 đồng; tắt lại để giữ báo cáo vận hành. Xem biểu đồ, tỷ trọng khách theo phim và xuất CSV.
2. Mở **Kiểm vé**: ba vé Parasite đã BOOKED/PAID từ luồng thật qua các service với Payment mock. Các mã bắt đầu `0deb9996`, `9a6721b9`, `e92435d3`. Nút **Tạo 3 vé mẫu trong hệ thống** trả lại cùng ba ID khi nhấn lại trong ngày; hai lần gọi đồng thời qua B/C đã được kiểm tra không nhân đôi. Mẫu dùng ghế trong kho thật của môi trường mock; không có tiền ngân hàng thật.
3. Mở **Đối soát → Giao dịch gần đây**: đối chiếu ba payment PAID. Không trình bày chúng là giao dịch lỗi cần xử lý. Quét vé chỉ trong khung từ 60 phút trước suất đến hết suất; ở lúc nghiệm thu ba vé chưa đến khung quét nên chưa tạo lịch sử scan thành công cho chúng.
4. Mở Gmail của SMTP_USER: đối chiếu mã đơn, tên/điện thoại/email, phim/poster, suất, ghế, tổng tiền và badge **ĐÃ THANH TOÁN**. Chủ đề/banner dữ liệu mẫu giúp phân biệt với vé khách. SQL trạng thái SENT đã được xác nhận; người demo cần kiểm tra Inbox/Spam. Gmail có thể tự ghi “tôi” khi người gửi/người nhận cùng tài khoản dù header From đã là CineMax.
5. Mở lần lượt web trực tiếp B/C, kiểm tra cùng ba vé/giao dịch; API đã trả 200 ở cả ba đường. Khi PostgreSQL đủ ba instance running và hai replica streaming, mới chuyển sang các bài dừng host bên dưới, luôn khôi phục đủ cụm sau mỗi lượt.

Bằng chứng: `docs/verification/complete-rollout/admin-flow.json` và `acceptance.json`. Không dùng ảnh fixture trong `docs/verification/admin/` để tuyên bố một phép thử trực tiếp.

## 1. Ba điều cần chứng minh

1. Nhiều điểm truy cập cùng bán một kho ghế: một cặp `showtimeId + seatId` chỉ có một chủ giữ ghế hợp lệ; request lặp cùng ý định không tạo thêm đơn/payment.
2. Một host mất toàn bộ thành phần CineMax: hai host còn lại tự duy trì điều phối, tiếp nhận giao dịch qua URL chung khi lớp entry chuyển sang host còn sống và giữ được dữ liệu đã xác nhận trong mẫu kiểm chứng.
3. Host trở lại: PostgreSQL theo WAL/timeline hiện hành, Redis theo primary do Sentinel chọn, Kafka bắt kịp ISR; không phải khởi tạo lại dữ liệu hoặc trả vai trò primary về máy ban đầu.

**Lời dẫn mở đầu:**

“Em sẽ cho nhiều khách tranh cùng một ghế, sau đó ngắt cả tầng ứng dụng và hạ tầng CineMax trên một máy. Phần quan sát gồm thời gian gián đoạn, primary mới, dữ liệu đã được xác nhận trước sự cố và một giao dịch mới trong lúc máy đó vẫn đang ngừng hoạt động.”

## 2. Mô hình dùng trong buổi demo

**URL chính: `https://cinemax.tail411db8.ts.net`**, dùng từ máy client còn kết nối tailnet. Ba URL IP trong bảng là đường dự phòng/chẩn đoán.

| Máy | Địa chỉ Tailscale | Edge IP dự phòng | Thành phần CineMax |
|---|---|---|---|
| A — Mac ARM | `100.90.1.98` | `http://100.90.1.98:5174` | Năm service; PostgreSQL/Patroni; etcd; Redis/Sentinel; Kafka; HAProxy/Nginx |
| B — Windows | `100.89.119.61` | `http://100.89.119.61:5174` | Cùng 12 thành phần như A |
| C — Windows | `100.93.150.22` | `http://100.93.150.22:5174` | Cùng 12 thành phần như A |

Năm service là Catalog, Seat, Booking/Auth, Payment, Notification. Ba instance của một service cùng nhận việc; tầng ứng dụng không bầu một primary/hai standby. Tầng PostgreSQL có một primary và hai standby, vai trò thay đổi theo thời điểm.

```mermaid
flowchart TB
    U["Khách hàng / Admin\nMột website, nhiều phiên độc lập"]
    E["Ba cổng web A/B/C :5174\nHAProxy HTTP → Nginx"]
    APP["A/B/C: mỗi máy đủ 5 service\n15 instance đang hoạt động"]
    I["Nginx nội bộ A/B/C :18082\nHTTP JSON + service secret"]
    SQL["HAProxy SQL A/B/C :6432\nChọn backend Patroni /primary=200"]
    PG["PostgreSQL + Patroni A/B/C :25432 / :18080\n1 primary + 2 standby, WAL replication\n5 database, role riêng theo service"]
    D["etcd A/B/C\nRaft, quorum 2/3\nPatroni leader lease"]
    R["Redis A/B/C + 3 Sentinel\nKhóa/cache/PubSub, tự đổi primary"]
    K["Kafka A/B/C\nKRaft 3 voter, RF3, min ISR2"]
    V["cinemax.tail411db8.ts.net
TailVIP + 3 Tailscale Service host"]
    U -->|HTTPS / WSS| V
    V -->|Serve kết thúc TLS, HTTP tới HAProxy nội bộ| E
    E -->|HTTP API| APP
    APP -->|HTTP liên dịch vụ| I
    I --> APP
    APP -->|PostgreSQL protocol| SQL
    SQL --> PG
    PG -->|Điều phối qua etcd API| D
    APP -->|RESP / PubSub| R
    APP -->|Outbox / Kafka protocol| K
```

**Dữ liệu nằm ở nhiều nơi vì sao?**

- Năm database `cinema_catalog`, `cinema_seat`, `cinema_booking`, `cinema_payment`, `cinema_notification` tách quyền sở hữu nghiệp vụ; từng service chỉ CONNECT database của mình.
- Cả ba PostgreSQL giữ bản sao của năm database nhờ WAL. Đây là năm database logic trong một cụm PostgreSQL HA, chưa phải năm cụm PostgreSQL vật lý độc lập.
- Kafka sao chép sự kiện giữa ba broker để một broker mất vẫn có hai bản ISR phục vụ ghi theo `min.insync.replicas=2`.
- Redis sao chép dữ liệu cache/khóa; Sentinel phát hiện lỗi và chọn primary mới. PostgreSQL vẫn giữ trạng thái ghế/booking bền vững.
- Các role/leader trong ảnh chụp chỉ có giá trị tại thời điểm chụp. etcd giữ thông tin điều phối; phim, vé và tiền không được lưu thay thế trong etcd.

## 3. Chuẩn bị trước buổi demo

**URL chung đã kích hoạt ngày 30/11:** `https://cinemax.tail411db8.ts.net`, có chứng chỉ TLS hợp lệ; ba project `cinema-entry-a/b/c` đăng nhập bằng tag `tag:cinemax-entry`. Canonical URL đã lưu trên A/B/C và áp dụng vào ba Payment. [Runbook](../infra/multihost/ENTRY_URL.md), [HTTPS](verification/multihost/entry-https.json), [nghiệp vụ qua URL chung](verification/multihost/entry-flow.json). Project entry riêng không nằm trong danh sách 12 container mà công cụ thử host cũ SIGKILL.

**Bổ sung sau sửa proxy ngày 29/11:** cấu hình health check đã áp dụng trên ba máy: SQL HAProxy check 10 giây, Patroni giám sát nội bộ 5 giây qua Unix socket; PostgreSQL không restart trong rollout. Trước sửa từng quan sát primary bị loại nhầm vì deadline 2 giây. Các thời gian trong bảng thử host bên dưới là lịch sử trước bản sửa, chưa phải RTO mới. [Rollout](verification/multihost/healthcheck-fix-rollout.json), [luồng sau sửa](verification/multihost/healthcheck-fix-flow.json), [quan sát ổn định](verification/multihost/healthcheck-fix-observation.json). Chỉ bắt đầu demo khi cụm đã ổn định và kết quả kiểm tra hiện hành đạt.

[Nghiệm thu sau sửa](verification/multihost/healthcheck-fix-summary.json): quan sát 10 phút, 540 readiness/108 web/309 truy vấn SQL đạt, không mất session SQL hoặc Layer7 timeout mới. Primary lúc quan sát là B, timeline12. Tổng hợp giải thích false alarm `* L7OK` của công cụ đọc stats; raw được giữ nguyên. Kết quả này xác nhận cửa sổ ổn định, không thay phép đo mất cả host dưới đây.

- Bật Tailscale và Docker Desktop trên cả ba máy, tránh sleep trong suốt buổi chạy.
- Mở Portainer trên A, kiểm tra ba environment. Lọc đúng `cinema-lan-a`, `cinema-lan-b`, `cinema-lan-c`; mỗi stack có 12 container. Portainer và Agent nằm ngoài các stack này.
- Mở URL chung và đăng nhập trên URL đó. Giữ nguyên tab khi thử lỗi entry. Ba URL IP chỉ dùng chẩn đoán; chuyển từ IP sang tên chung hoặc giữa các IP có thể cần đăng nhập lại do khác origin.
- Chuẩn bị hai profile trình duyệt độc lập cho hai khách; không dùng hai tab chung `localStorage` để giả làm hai tài khoản.
- Chọn một suất tương lai còn ghế. Ghi `showtimeId`, `seatId`, booking ID và thời điểm ACK từ Network khi trình bày.
- Thanh toán hiện dùng provider cấu hình `mock`. Demo không thu tiền ngân hàng thật; không đưa kết quả này thành nghiệm thu merchant. Bằng chứng Notification là consumer đã lưu sự kiện; chưa kiểm tra email đến hộp thư SMTP thật.

Từ repo trên A, kiểm tra chỉ đọc:

```sh
python3 infra/multihost/verify-startup-recovery.py
node backend/scripts/inspect-multihost-ha.js
```

Công cụ Portainer hỏi mật khẩu trong terminal. Điều kiện bắt đầu: 15 `/ready=200`, ba etcd có quorum, đúng một PostgreSQL primary/hai standby streaming, Redis một primary/hai replica online, ba Sentinel đủ quorum, Kafka ba partition ISR 3. `/live=200` chỉ chứng minh tiến trình sống.

Trước thử lỗi, tạo backup năm database hiện hành bằng `node backend/scripts/backup-multihost-independent.js`. Backup online là snapshot riêng từng DB, chưa phải một snapshot nguyên tử xuyên cả năm DB. Đợt thử này đã lưu [biên bản backup](verification/multihost/ha-backup.json).

Không chạy `start-dev.sh` để chuẩn bị profile multihost; script đó phục vụ deployment khác. Không chạy lại `init`, xóa volume, reset etcd hoặc ép promote để làm giao diện xanh.

## 4. Lịch trình đề xuất — 25–30 phút

| Thời lượng | Phần trình bày | Màn hình bằng chứng |
|---|---|---|
| 2 phút | Mô hình ba máy, năm database, giao thức | Sơ đồ và Portainer |
| 3 phút | Hai khách cùng chọn một ghế | Hai browser, Network |
| 2 phút | 20 client cạnh tranh | Kết quả script: 1 thắng, 19 conflict |
| 2 phút | Dừng một Payment replica | Portainer; request trả từ Payment B/C |
| 3 phút | Giữ URL chung khi đổi entry | Cùng browser/phiên, `/health`, WSS và ba ảnh nghiệm thu |
| 7–10 phút | Một host mất cả 12 thành phần, giao dịch qua hai host còn lại | Portainer, primary mới, ACK journal và booking mới |
| 3 phút | Host quay lại, bản sao theo kịp | Patroni streaming, Redis replica, Kafka ISR 3 |
| 2 phút | Kết quả đo và giới hạn | Bảng nghiệm thu cuối tài liệu |

Chỉ trình bày một host trong buổi bảo vệ nếu thời gian hạn chế. Công cụ tự động hỗ trợ thử lần lượt A/B/C, khôi phục đủ cụm trước lượt kế tiếp.

## 5. Demo chống bán trùng ghế

### Trực quan: hai khách cùng một ghế

1. Hai khách mở cùng một `showtimeId`, chọn A1 và bấm giữ/đặt gần như đồng thời.
2. Khách thắng có booking/hold hợp lệ. Khách còn lại nhận xung đột và cần chọn ghế khác.
3. Tải lại sơ đồ: ghế có trạng thái theo backend. Trạng thái hiển thị cũ ở browser không có quyền quyết định bán ghế.
4. Gửi lại request tạo booking với **cùng Idempotency-Key, cùng body**. Booking ID giữ nguyên. Đổi body với cùng key phải bị từ chối.

### Tự động: 20 khách qua ba Booking

```sh
MULTIHOST_SMOKE_FIXTURE_ACCOUNT=true MULTIHOST_CONTENTION_HOSTS=a,b,c MULTIHOST_CONTENTION_CLIENTS=20 node backend/scripts/verify-multihost-contention.js
```

Trên PowerShell đặt ba biến bằng `$env:TEN_BIEN='gia_tri'`, rồi chạy lệnh `node` tương ứng. Chạy từ root repo đã cài dependency backend.

Kết quả đã đạt ở đợt nghiệm thu ứng dụng: 20 request qua `booking-a/b/c`, một HTTP 201, 19 HTTP 409. Script hủy booking thử và disable 20 tài khoản fixture. [Bằng chứng](verification/multihost/startup-rollout-contention.json).

**Giải thích:** khóa Redis giảm cạnh tranh, transaction/khóa/unique key/version trong PostgreSQL bảo vệ trạng thái bền vững; idempotency gắn các lần gửi lại với cùng ý định. Ghế A1 của hai suất khác nhau là hai tồn kho khác nhau.

## 6. Demo mất một replica Payment

### Dùng giao diện Portainer

1. Environment A → Containers → lọc `cinema-lan-a-payment-1` → **Stop**.
2. Giữ nguyên Payment B/C. Tạo đơn và thanh toán qua website còn sống; quan sát `X-Instance-Id` trong Network hoặc log.
3. Start Payment A; kiểm tra `/ready` về 200 và cả ba replica trở lại healthy.

Công cụ kiểm chứng đã chạy (chỉ đọc một payment fixture đã tồn tại):

```sh
MULTIHOST_ALLOW_SERVICE_FAULT_TEST=true node backend/scripts/verify-multihost-payment-failover.js
```

Kết quả đợt trước: 18/18 lần đọc qua ba edge do Payment B/C phục vụ khi A dừng; A đã khôi phục. [Receipt](verification/multihost/startup-rollout-payment-failover.json). Bài đọc trạng thái này chưa chứng minh một giao dịch tiền đang xử lý luôn hoàn tất xuyên sự cố.

## 7. Demo giữ nguyên URL khi mất entry

Mở **`https://cinemax.tail411db8.ts.net`**, đăng nhập một lần. Mở DevTools → Network, bật Disable cache khi đọc header; hoặc gọi `/health` với `cache: no-store`. Header của HTML cache có thể còn tên gateway cũ, không dùng nó để kết luận request hiện tại vẫn đến host đã dừng.

**Cách thao tác bằng Portainer:** chọn đúng `cinema-entry-X`, Stop container `cinema-entry-X-1` trên host đang phục vụ. Giữ nguyên tab/URL, thử đọc lại danh mục hoặc tải lại trang trong lúc chờ tuyến mới. Không bấm thanh toán lặp khi request trước chưa rõ kết quả. Quan sát `/health` từ host còn sống, vẫn đăng nhập và WebSocket kết nối lại; Start entry và chờ tham gia trước lượt tiếp theo. Stop GUI có drain/graceful nên không lấy thời gian bài SIGKILL làm số đo của thao tác này.

**Bài tự động đã chạy:**

```sh
python3 infra/multihost/test-shared-entry.py --allow-entry-fault
```

Bài này đăng nhập một lần bằng tài khoản fixture, SIGKILL entry (tạm tắt auto restart) để lần lượt chỉ còn A, B, C phục vụ. App/data/Agent vẫn chạy, không thử lỗi toàn host. Cuối bài khôi phục cả ba entry/restart policy, kiểm tra lại phiên và disable fixture. Nếu controller bị kill cứng, xem runbook để restore ba entry; không tắt máy controller giữa bài cố ý chỉ giữ một entry này.

| Entry duy nhất phục vụ | URL/phiên | API và realtime | Thời gian bước browser |
|---|---|---|---|
| A | Giữ nguyên origin và access token | `/me=200`, 20 phim, WSS có frame | 19,861 giây |
| B | Như trên | Như trên | 18,135 giây |
| C | Như trên | Như trên | 20,223 giây |

Thời gian tính từ bước kiểm tra browser sau thao tác entry, gồm tải trang, API và WebSocket; có timeout đọc/GET thử lại. Không phải RTO dữ liệu hoặc RTO toàn host. Chưa thử mất điện/OS cùng toàn bộ data stack qua URL mới. Lượt đầu lấy header HTML cache nên không đạt ở B; đã lưu thất bại, sửa phép đo và harness rồi mới chạy lượt đạt.

Bằng chứng: [entry failover](verification/multihost/entry-failover.json), [browser/phiên](verification/multihost/entry-browser.json), [lượt đầu](verification/multihost/entry-failover-attempt1.json), [39 container sau phục hồi](verification/multihost/entry-final-restoration.json), [runbook](../infra/multihost/ENTRY_URL.md). Ảnh: [A](verification/multihost/entry-browser-only-a.png), [B](verification/multihost/entry-browser-only-b.png), [C](verification/multihost/entry-browser-only-c.png).

## 8. Demo một máy mất toàn bộ thành phần CineMax

### Phạm vi đã tự động hóa

Công cụ gửi `SIGKILL` gần đồng thời tới **12 container của đúng một stack CineMax**, tạm tắt restart policy để host không tự hồi phục ngay; sau thử khôi phục policy và start lại. Tailscale, Portainer/Agent, host vật lý và dự án khác vẫn chạy.

Đây là mô phỏng mất toàn bộ tiến trình CineMax trên một host. Nó không đo mất điện vật lý, kernel treo hoặc network partition/blackhole. Khi trình bày cần nêu đúng phạm vi.

### Diễn tiến ở lượt mất A

```mermaid
sequenceDiagram
    participant KH as Client trên máy còn sống
    participant A as Stack CineMax A
    participant DC as etcd B/C + Patroni
    participant RS as Sentinel B/C
    participant WEB as Edge và service B/C
    participant PG as PostgreSQL C
    KH->>WEB: Giao dịch trước lỗi, nhận ACK
    Note over A: SIGKILL cả 12 container
    DC->>PG: C nhận vai trò primary, timeline mới
    RS->>RS: Chọn Redis B làm primary
    WEB->>PG: SQL proxy chọn primary C
    KH->>WEB: Đọc lại đơn cũ và tạo đơn mới
    WEB-->>KH: Booking/payment qua replica B/C
    Note over A: Start lại stack
    A->>PG: Rejoin, rewind/replay WAL nếu cần
    Note over A,WEB: Đủ cụm, Kafka ISR trở lại 3
```

### Thử bằng công cụ tự động

```sh
python3 infra/multihost/test-host-ha.py --allow-host-fault --nodes a
```

Thử cả ba lần lượt:

```sh
python3 infra/multihost/test-host-ha.py --allow-host-fault --nodes a,b,c
```

Công cụ thực hiện:

1. Xác minh cả cụm và lưu restart policy riêng trước khi thay đổi.
2. Chạy một giao dịch fixture hoàn chỉnh, ghi ACK và digest trạng thái bền vững vào journal, flush xuống đĩa trước sự cố.
3. Kill cả 12 container của host được chọn; xác nhận chúng đều dừng.
4. Đo khả năng đọc Catalog và readiness của mười service trên hai host còn lại. Kiểm tra primary mới, hai SQL proxy còn sống, Redis/Sentinel và Kafka ISR 2.
5. Đối chiếu booking/payment/hold/notification đã được ACK; sau đó chạy luồng đặt vé–thanh toán–hoàn tiền–thông báo mới trong khi host lỗi vẫn dừng.
6. Khởi động host trở lại; chờ đủ 15 service, PostgreSQL streaming cùng timeline, Redis theo primary hiện hành, Kafka ISR 3. Chỉ sau đó mới sang lượt kế tiếp.

Kết quả có run ID trong `docs/verification/multihost/ha-hosts-*/`. [Lần chạy mới nhất](verification/multihost/ha-hosts-latest.json) trỏ tới report; mỗi lượt có baseline, during-flow, during-infra, rejoined-infra và ACK journal.

### Demo bằng Portainer

1. Chụp trạng thái trước lỗi: 15 service, vị trí PostgreSQL/Redis primary, Kafka ISR 3.
2. Ở environment của host chọn, lọc đúng `cinema-lan-X-`, chọn 12 container và **Stop**. Cách Stop trong GUI thường dừng có thứ tự/graceful, khác bài SIGKILL; không dùng số đo của bài tự động làm thời gian cam kết cho thao tác GUI.
3. Nếu đang dùng URL chung, giữ nguyên `https://cinemax.tail411db8.ts.net` và quan sát lỗi tạm thời/kết nối lại. Nếu đang mở URL IP của host bị dừng, IP đó không tự chuyển; mở URL chung hoặc IP còn sống. Bảng thử host lịch sử bên dưới được đo trước khi có TailVIP; nghiệm thu entry mới có phạm vi riêng.
4. Theo dõi khoảng chuyển tiếp: API có thể trả 503, request đang chạy có thể mất phản hồi. Kiểm tra trạng thái cùng booking trước khi thử lại; không tạo đơn mới để che một kết quả thanh toán chưa rõ.
5. Khi primary/quorum ổn định, mở lại đơn đã ACK, tạo một đơn mới, thanh toán, hủy/hoàn tiền và xem thông báo.
6. Start hạ tầng của host vừa dừng, rồi proxy/ứng dụng. Chờ đủ cụm trước khi tắt host khác.

**Khi A là PostgreSQL và Redis primary trước sự cố:**

- etcd B/C còn 2/3: duy trì quyết định điều phối; Patroni có thể bầu một standby đủ điều kiện thành PostgreSQL primary.
- HAProxy SQL B/C theo Patroni `/primary`; ứng dụng nối lại proxy. Không có thao tác sửa URL database của từng service sau failover.
- Sentinel B/C bầu Redis primary mới; client phát hiện lại master. Trạng thái ghế bền vững vẫn dựa vào PostgreSQL.
- Kafka B/C còn đa số KRaft, topic RF3 có thể ghi khi ISR còn hai; outbox/consumer tiếp tục hoặc retry có kiểm soát.
- Mỗi service còn hai instance; các edge còn sống phân phối request tới replica phục vụ được.

**Khi host quay lại:**

- PostgreSQL có thể rewind/replay WAL và theo timeline mới; thường trở lại standby. Không cần trả quyền primary về máy cũ.
- Redis được Sentinel cấu hình theo master mới; Kafka catch-up về ISR 3.
- Đọc lại vé/booking; đối chiếu ACK journal. Việc container Up chưa đủ, cần readiness và replication bắt kịp.

### Nếu buổi thử bị gián đoạn

Private recovery state nằm ở `infra/multihost/secrets/ha-hosts-<run-id>.json`, đường dẫn được in trong terminal. Khôi phục policy/container bằng:

```sh
python3 infra/multihost/test-host-ha.py --restore infra/multihost/secrets/ha-hosts-<run-id>.json
```

Không dùng `down -v`, xóa lease/initialize của etcd, force-promote hoặc reinitialize database để làm lại demo. Một host dừng vẫn cần hai host còn lại khỏe; không chuyển sang thử host kế tiếp khi cụm chưa hồi phục.

## 9. Cách đọc số đo

| Trường | Ý nghĩa |
|---|---|
| `killBatchMs` | Thời gian gửi và hoàn tất nhóm kill; chưa phải thời gian phục hồi |
| `catalogReadReadyMs` | Lần quan sát các edge còn sống đọc được danh mục, tính từ bắt đầu gây lỗi |
| `allSurvivorServicesReadyMs` | Lần quan sát đủ mười service còn lại ready và Catalog đọc được |
| `infrastructureAndAckVerifiedMs` | Đã kiểm tra hạ tầng còn sống và digest ACK cũ |
| `newBookingAckMs`, `newPaymentAckMs` | Thời gian tới ACK giao dịch mới, gồm kiểm tra hạ tầng và chuẩn bị fixture; là phép đo end-to-end bảo thủ |
| `restoreAndRejoinMs` | Thời gian từ bắt đầu start host tới khi đủ cụm và bản sao bắt kịp |
| `ackSampleUnchanged` | Mẫu booking/payment/hold/notification đã ACK còn nguyên theo digest |

Bộ kiểm thử chờ hai giây giữa các đợt probe; mỗi đợt còn chịu thời gian request/timeout riêng. Ghi số đo theo lần chạy; không khẳng định mọi request đang chạy đều thành công hoặc RTO luôn cố định. Bài thử đối chiếu mẫu đã ACK trước lỗi và tạo mới sau chuyển vai trò; chưa cắt đúng cửa sổ COMMIT của request đang chạy. RPO quan sát bằng 0 đối với mẫu journal không phải bảo đảm RPO bằng 0 cho mọi transaction: cấu hình hiện tại giữ `synchronous_mode_strict=false`.

## 10. Kết quả chạy thực tế — 29/11/2026

Đã chạy **năm lượt**, mỗi lượt kill đúng 12 container trên một host, khôi phục đủ cụm trước lượt sau. A/B/C đều có ít nhất một lượt đạt đầy đủ nghiệp vụ trong lúc host đó vẫn dừng. Hai lượt ban đầu gặp lỗi HTTP tạm thời được giữ nguyên, không xóa khỏi hồ sơ.

| Lượt | Vai trò trước → sau lỗi | 10 service ready (giây) | ACK booking mới (giây) | Khôi phục đủ cụm (giây) | Kết quả client |
|---|---|---:|---:|---:|---|
| A1 | PG A→C; Redis A→B | 158.6 | 187.3 | 40.1 | Đạt toàn luồng |
| B1 | PG C→C; Redis B→A | 34.1 | 106.3 | 31.1 | Hủy trả 409; trạng thái cuối đúng |
| B2 | PG C→C; Redis A→A | 6.7 | 82.4 | 14.8 | Đạt toàn luồng |
| C1 | PG C→A; Redis A→A | 66.7 | 103.4 | 61.4 | GET ghế trả 500 sau hoàn tiền; đọc sau đúng |
| C2 | PG A→A; Redis A→A | 10.3 | 50.1 | 13.4 | Đạt toàn luồng |

Các số đo là một lần quan sát trên mạng Tailscale và cấu hình hiện hành. Cột ACK booking gồm kiểm tra hạ tầng và chuẩn bị fixture; không dùng nó như thời gian bầu leader thuần túy. Ví dụ A1: Catalog đọc lại được sau 67,3 giây, đủ mười service ready sau 158,6 giây; đây là gián đoạn đo được, không phải zero downtime.

### Các lớp HA đã quan sát

- **PostgreSQL/Patroni + etcd:** mất A primary thì C lên primary; sau đó mất C primary thì A lên primary, timeline tăng. Mẫu ACK trước lỗi giữ nguyên digest trong cả năm lượt; các host trở lại streaming cùng timeline, lag replay về 0 ở checkpoint kiểm tra.
- **Redis/Sentinel:** mất Redis primary A thì B lên primary; ở lượt B1, mất primary B thì A lên primary. Sau rejoin, một master/hai replica online và ba Sentinel đủ quorum.
- **Kafka:** mỗi lúc mất một host, topic thông báo còn RF3 trong cấu hình, ISR thực tế 2, `min.insync.replicas` vẫn 2. Khi host trở lại, ISR về 3. Các lượt full pass đã nhận đủ hai sự kiện trong Notification database khi host lỗi còn dừng.
- **Ứng dụng/edge:** khi mất một host, còn mười service trên hai host. IP web của host đã dừng không truy cập được. URL chung dùng TailVIP/entry để định tuyến tới host còn sống; chứng cứ mới thử mất entry, còn bảng mất stack chính là lịch sử trước triển khai TailVIP.

### Hai lỗi tạm thời cần trình bày trung thực

- **B1:** đặt vé/thanh toán thành công, request hủy đầu tiên trả 409; kiểm tra sau xác nhận `CANCELLED/REFUNDED/RELEASED`. Test client được bổ sung đối soát trạng thái và chỉ tiếp tục cùng thao tác hủy khi đơn còn `CANCELLING`.
- **C1:** đặt vé/thanh toán/hoàn tiền thành công, bước GET sơ đồ ghế trả 500 `Connection terminated unexpectedly`. Kiểm tra sau thấy ghế `AVAILABLE`, hold `RELEASED`, hai sự kiện Notification được lưu sau đó. Lượt này chưa hoàn tất mọi bước kiểm chứng khi C còn dừng. Test client bổ sung tối đa ba lần retry **GET**; không thêm retry mù cho thao tác ghi hay replay SQL/transaction.
- Khi demo bằng browser gặp lỗi tương tự, tải lại/đọc trạng thái **cùng booking** trước khi thao tác tiếp. Các kết quả full pass của công cụ dùng chính sách retry/đối soát nói trên; chúng không có nghĩa mọi request đầu tiên đều HTTP 200.

### Bằng chứng và trạng thái bàn giao

- [Tổng hợp tất cả lượt và giới hạn](verification/multihost/ha-hosts-summary.json).
- [Run A1/B1](verification/multihost/ha-hosts-20261129T113145Z-0fea9e/report.json), [run B2/C1](verification/multihost/ha-hosts-20261129T114023Z-b4367f/report.json), [run C2](verification/multihost/ha-hosts-20261129T114735Z-912563/report.json). ACK journal và snapshot nằm cùng thư mục từng run.
- [Hạ tầng cuối](verification/multihost/ha-final-infrastructure.json), [36 container và restart policy đã khôi phục](verification/multihost/ha-final-restoration.json), [dọn fixture](verification/multihost/ha-final-fixtures.json).

Kết thúc đợt thử: **15/15 service ready**, PostgreSQL A primary/timeline 11 và B/C streaming, Redis A primary, Kafka ISR 3/3/3. Cả 36 container CineMax chạy và restart policy gốc được phục hồi; không còn tài khoản fixture active hoặc booking fixture chưa kết thúc.

Mẫu journal tự động là booking đã hủy/hoàn tiền cùng payment, hold đã trả và event ID tương ứng. Nó chứng minh độ bền của mẫu đã ACK; chưa đại diện cho vé đang `BOOKED`, luồng ghi liên tục hoặc request bị cắt đúng lúc COMMIT. Nếu demo một vé còn hiệu lực, chuẩn bị thêm một đơn `BOOKED/PAID`, giữ tab trạng thái trước/sau và ghi rõ đây là phép thử bổ sung.

## 11. Câu hỏi bảo vệ và giới hạn

- **Có một máy center không?** Portainer A quản trị, không nằm trên đường bắt buộc của giao dịch. URL chung do Tailscale Services định tuyến tới entry A/B/C, không trỏ cố định A. Ba IP dự phòng vẫn phụ thuộc máy giữ IP; lớp Tailscale/DNS là một phụ thuộc hạ tầng bên ngoài.
- **Năm database có phải một database tổng không?** Năm database logic/role riêng theo service, được sao chép trong cùng một cụm PostgreSQL vật lý. Owner API và sự kiện đồng bộ nghiệp vụ, WAL sao chép dữ liệu giữa node.
- **Raft đồng bộ phim/vé không?** etcd Raft điều phối lease; Kafka có KRaft riêng; PostgreSQL truyền WAL. Đây là các cơ chế khác nhau.
- **Tắt Payment thì Kafka tự mở lại trang thanh toán?** Request mới có thể được replica còn sống phục vụ. Kafka vận chuyển sự kiện đã được hệ thống ghi vào outbox; không giữ mọi request HTTP hoặc tự mở trang browser.
- **Vì sao API có thể lỗi một lúc khi còn hai máy?** Cần thời gian phát hiện lỗi, bầu leader, chọn proxy/backend và nối lại. Trạng thái trung gian/idempotency/recovery xử lý kết quả mơ hồ.
- **Hai máy cùng sập?** Cụm ba thành viên thường không còn quorum cho các lớp điều phối tương ứng. Hệ thống phải từ chối ghi khi không thể bảo đảm điều kiện phục vụ; không lấy cached UI làm chứng cứ bán vé thành công.
- **Mất mạng một phía đã an toàn tuyệt đối chưa?** Chưa nghiệm thu partition/fencing/watchdog trên Docker Desktop. Kết quả fail-stop một host không thay thế bài đó.
- **Đã production-ready chưa?** Còn cần rehearsal restore phối hợp năm DB, tải dài hạn, partition/fencing, ingress/VIP ngoài host lỗi, bảo mật vận hành và merchant thật.

## 12. Kết thúc demo

Đưa cụm về đủ ba host trước khi bàn giao: 15 service ready, đúng một PostgreSQL primary/hai standby streaming, Redis một primary/hai replica, ba Sentinel đủ quorum, Kafka ISR 3. Các fixture của script phải được hủy/hoàn tiền hoặc recovery về trạng thái cuối; tài khoản fixture bị disable. Giữ report, ACK journal và backup; không xóa lịch sử thử lỗi để chỉ còn ảnh chụp healthy.


## Cập nhật 30/11/2026: SMTP, VNPay và giám sát tập trung

- Đã đối chiếu: SMTP thông báo/khôi phục mật khẩu và VNPay initiate/IPN/Return/refund đã có từ trước. Bản cập nhật giữ các luồng này, dùng chung cấu hình SMTP có TLS, bổ sung kiểm tra production, sửa chữ ký refund theo trường của VNPay, giữ thời điểm tạo giao dịch khi retry và để Return chỉ điều hướng; IPN cập nhật kết quả. Refund chưa xác nhận được phải chờ đối soát, không tự đánh dấu thành công.
- Trên A, `cinema-monitoring` chạy bốn container Prometheus, Alertmanager, Blackbox và exporter Redis/Sentinel/Kafka; Grafana chạy native macOS bằng LaunchAgent để tránh quá tải Docker VM 4 GB. Dashboard theo dõi 15 app instance và A/B/C; tách tiến trình sống, readiness và khả năng ghi dữ liệu. Cổng chỉ bind loopback: Grafana `http://localhost:13000/d/cinemax-multihost`, Prometheus `http://localhost:19090/alerts`, Alertmanager `http://localhost:19093`. Tài khoản Grafana `cinema-monitor`, mật khẩu riêng tại `infra/monitoring/.env`.
- Alertmanager hiện nhận cảnh báo để xem trên giao diện; **chưa có email/webhook cảnh báo ra ngoài**. Bộ giám sát này chưa HA và mất cùng máy A.
- Chưa có SMTP credentials, VNPay merchant production và HTTPS callback công khai. Chưa nghiệm thu gửi thư/thu tiền/hoàn tiền thật; không đổi cờ thanh toán sang production. URL Tailscale chung là private, không dùng thay public IPN. Listener giới hạn callback tại `127.0.0.1:18444` chưa được publish Internet.
- B/C offline ở thời điểm thực hiện; cụm database không đủ quorum, nên A có thể `/live=200` nhưng `/ready=503`. Không reset database, không ép promote. Việc cập nhật image cho A ghi riêng trong receipt `docs/verification/multihost/integrations-20261130-rollout-a.json`; B/C cần rollout native image khi online rồi mới nghiệm thu nghiệp vụ toàn cụm.
- Hướng dẫn kích hoạt và những bước còn thiếu: [PROVIDERS.md](../infra/multihost/PROVIDERS.md); vận hành/cảnh báo: [monitoring README](../infra/monitoring/README.md).

### Demo dashboard và callback

1. Mở Grafana và Alertmanager trên A; xem ready instance, host, primary, ISR Kafka và Sentinel quorum. Khi B/C offline, giải thích rõ cảnh báo mất quorum; web trả 200 không đồng nghĩa đặt vé được.
2. Khi cả ba máy online và 15/15 ready, dừng một Payment instance bằng Portainer. Quan sát instance đó mất readiness, hai Payment còn lại phục vụ và cảnh báo được tạo; bật lại, chờ resolved. Không tắt hai máy cùng lúc rồi tuyên bố hệ thống vẫn ghi bình thường.
3. Trình bày callback Return chỉ điều hướng, IPN kiểm tra chữ ký/số tiền và cập nhật; dùng kiểm thử cục bộ để chứng minh callback giả bị từ chối. Không gọi đây là giao dịch ngân hàng thật khi chưa có merchant.
4. Với SMTP chưa cấu hình, cho xem công cụ preflight báo thiếu cấu hình và hàng đợi retry; chỉ demo thư đến sau khi có tài khoản cùng địa chỉ thử được chỉ định.

Kết quả rollout đợt này: năm service trên A đã chạy image `cinema-backend:integrations-20261130-a-arm64`, giữ nguyên environment/database URL; `/live` đã đạt cho cả năm. B/C chưa được thay image khi offline. Kiểm thử backend: 40 ca, 30 đạt, 10 ca tích hợp cần DB/Kafka được skip; không coi các ca skip là nghiệm thu ngân hàng hoặc nghiệp vụ toàn cụm. Dashboard đã kiểm tra qua API, datasource và luồng cảnh báo Prometheus → Alertmanager; xem receipt `integrations-20261130-monitoring.json`.


## SMTP với mock payment — cập nhật 30/11/2026

Quyết định hiện hành của chủ dự án: giữ `PAYMENT_PROVIDER=mock`, `ALLOW_MOCK_PAYMENTS=true`; tạm hoãn merchant VNPay và URL thanh toán công khai. Không đổi logic giữ ghế, thanh toán mock hoặc dữ liệu database.

- Booking và Notification trên A đã nhận secret SMTP qua môi trường chạy, xác thực thành công từ từng container; image, database URL, JWT và các biến ngoài SMTP giữ nguyên. File `secrets/smtp.env` đã được Compose đọc cho các lần khởi động sau.
- `check-providers.js --verify-smtp` theo nhà cung cấp đang chọn; mock không bị báo thiếu merchant. Dùng `--provider vnpay` khi muốn kiểm tra điều kiện production sau này.
- Secret chỉ nằm trong file riêng được Git ignore, không ghi mật khẩu trong tài liệu kế thừa.
- Biên bản: `docs/verification/multihost/smtp-rollout-a.json`, `smtp-preflight.json`, `smtp-self-test.json`. Kết quả gửi kiểm thử phân biệt SMTP chấp nhận và người nhận xác nhận Inbox; không dùng kết quả SMTP để khẳng định checkout nghiệp vụ đã đạt.
- B/C chưa truy cập được trong lần này, cần áp dụng cấu hình tương ứng khi online. Cụm PostgreSQL/etcd vẫn thiếu quorum; chưa nghiệm thu checkout mock → outbox/Kafka → email hoặc khôi phục mật khẩu qua API. Không reset cụm hoặc ép promote.
- Kiểm thử backend: 41 ca, 31 đạt, 10 ca phụ thuộc DB/Kafka được skip, không có ca thất bại.

Cách demo SMTP trên A: mở Inbox/Spam của địa chỉ SMTP_USER để tìm thư có tiêu đề **CineMax — Kiểm tra gửi email SMTP**. Khi muốn chủ động gửi thêm, chạy `NODE_TLS_REJECT_UNAUTHORIZED=1 node backend/scripts/test-smtp.js --self`; mỗi lần chạy gửi một email về chính tài khoản gửi. Sau khi B/C online và cụm đủ quorum, đặt vé và thanh toán mock, kiểm tra thông báo thật tương ứng; không tuyên bố thư kiểm tra kỹ thuật là email xác nhận một giao dịch đặt vé.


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
