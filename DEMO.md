# Demo CineMax — HA trên ba máy và nhất quán đặt vé

> Cập nhật: 29/11/2026. Profile đang dùng: `infra/multihost`, ba máy qua Tailscale, 15 instance ứng dụng và năm database nghiệp vụ riêng. Trạng thái vận hành: [MULTIHOST_PLAN](docs/MULTIHOST_PLAN.md). Kịch bản cũ được giữ ở [bản lưu](docs/DEMO_LEGACY_20261124.md).

## 1. Ba điều cần chứng minh

1. Nhiều điểm truy cập cùng bán một kho ghế: một cặp `showtimeId + seatId` chỉ có một chủ giữ ghế hợp lệ; request lặp cùng ý định không tạo thêm đơn/payment.
2. Một host mất toàn bộ thành phần CineMax: hai host còn lại tự duy trì điều phối, tiếp nhận giao dịch qua URL còn sống và giữ được dữ liệu đã xác nhận trong mẫu kiểm chứng.
3. Host trở lại: PostgreSQL theo WAL/timeline hiện hành, Redis theo primary do Sentinel chọn, Kafka bắt kịp ISR; không phải khởi tạo lại dữ liệu hoặc trả vai trò primary về máy ban đầu.

**Lời dẫn mở đầu:**

“Em sẽ cho nhiều khách tranh cùng một ghế, sau đó ngắt cả tầng ứng dụng và hạ tầng CineMax trên một máy. Phần quan sát gồm thời gian gián đoạn, primary mới, dữ liệu đã được xác nhận trước sự cố và một giao dịch mới trong lúc máy đó vẫn đang ngừng hoạt động.”

## 2. Mô hình dùng trong buổi demo

| Máy | Địa chỉ Tailscale | Website | Thành phần CineMax |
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
    U -->|HTTP / WebSocket| E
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

**URL chung hiện còn chờ chủ tailnet:** đã chuẩn bị ba project `cinema-entry-a/b/c`, mỗi project một container Created/chưa đăng nhập. [Các bước kích hoạt](infra/multihost/ENTRY_URL.md) dành cho chủ tailnet và người triển khai. Chưa dùng `https://cinemax.tail411db8.ts.net` để trình bày như tính năng đã chạy; hiện vẫn demo bằng ba URL IP. Khi hoàn tất phải bổ sung bài kiểm tra giữ nguyên URL/phiên trong lúc từng host lỗi. Project entry riêng không nằm trong danh sách 12 container mà công cụ thử host cũ SIGKILL.

**Bổ sung sau sửa proxy ngày 29/11:** cấu hình health check đã áp dụng trên ba máy: SQL HAProxy check 10 giây, Patroni giám sát nội bộ 5 giây qua Unix socket; PostgreSQL không restart trong rollout. Trước sửa từng quan sát primary bị loại nhầm vì deadline 2 giây. Các thời gian trong bảng thử host bên dưới là lịch sử trước bản sửa, chưa phải RTO mới. [Rollout](docs/verification/multihost/healthcheck-fix-rollout.json), [luồng sau sửa](docs/verification/multihost/healthcheck-fix-flow.json), [quan sát ổn định](docs/verification/multihost/healthcheck-fix-observation.json). Chỉ bắt đầu demo khi cụm đã ổn định và kết quả kiểm tra hiện hành đạt.

[Nghiệm thu sau sửa](docs/verification/multihost/healthcheck-fix-summary.json): quan sát 10 phút, 540 readiness/108 web/309 truy vấn SQL đạt, không mất session SQL hoặc Layer7 timeout mới. Primary lúc quan sát là B, timeline12. Tổng hợp giải thích false alarm `* L7OK` của công cụ đọc stats; raw được giữ nguyên. Kết quả này xác nhận cửa sổ ổn định, không thay phép đo mất cả host dưới đây.

- Bật Tailscale và Docker Desktop trên cả ba máy, tránh sleep trong suốt buổi chạy.
- Mở Portainer trên A, kiểm tra ba environment. Lọc đúng `cinema-lan-a`, `cinema-lan-b`, `cinema-lan-c`; mỗi stack có 12 container. Portainer và Agent nằm ngoài các stack này.
- Mở sẵn ba URL web trong ba tab. Nếu đổi từ origin A sang B/C, có thể cần đăng nhập lại vì browser lưu phiên theo origin; dữ liệu tài khoản/vé vẫn ở cụm database.
- Chuẩn bị hai profile trình duyệt độc lập cho hai khách; không dùng hai tab chung `localStorage` để giả làm hai tài khoản.
- Chọn một suất tương lai còn ghế. Ghi `showtimeId`, `seatId`, booking ID và thời điểm ACK từ Network khi trình bày.
- Thanh toán hiện dùng provider cấu hình `mock`. Demo không thu tiền ngân hàng thật; không đưa kết quả này thành nghiệm thu merchant. Bằng chứng Notification là consumer đã lưu sự kiện; chưa kiểm tra email đến hộp thư SMTP thật.

Từ repo trên A, kiểm tra chỉ đọc:

```sh
python3 infra/multihost/verify-startup-recovery.py
node backend/scripts/inspect-multihost-ha.js
```

Công cụ Portainer hỏi mật khẩu trong terminal. Điều kiện bắt đầu: 15 `/ready=200`, ba etcd có quorum, đúng một PostgreSQL primary/hai standby streaming, Redis một primary/hai replica online, ba Sentinel đủ quorum, Kafka ba partition ISR 3. `/live=200` chỉ chứng minh tiến trình sống.

Trước thử lỗi, tạo backup năm database hiện hành bằng `node backend/scripts/backup-multihost-independent.js`. Backup online là snapshot riêng từng DB, chưa phải một snapshot nguyên tử xuyên cả năm DB. Đợt thử này đã lưu [biên bản backup](docs/verification/multihost/ha-backup.json).

Không chạy `start-dev.sh` để chuẩn bị profile multihost; script đó phục vụ deployment khác. Không chạy lại `init`, xóa volume, reset etcd hoặc ép promote để làm giao diện xanh.

## 4. Lịch trình đề xuất — 20–25 phút

| Thời lượng | Phần trình bày | Màn hình bằng chứng |
|---|---|---|
| 2 phút | Mô hình ba máy, năm database, giao thức | Sơ đồ và Portainer |
| 3 phút | Hai khách cùng chọn một ghế | Hai browser, Network |
| 2 phút | 20 client cạnh tranh | Kết quả script: 1 thắng, 19 conflict |
| 2 phút | Dừng một Payment replica | Portainer; request trả từ Payment B/C |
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

Kết quả đã đạt ở đợt nghiệm thu ứng dụng: 20 request qua `booking-a/b/c`, một HTTP 201, 19 HTTP 409. Script hủy booking thử và disable 20 tài khoản fixture. [Bằng chứng](docs/verification/multihost/startup-rollout-contention.json).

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

Kết quả đợt trước: 18/18 lần đọc qua ba edge do Payment B/C phục vụ khi A dừng; A đã khôi phục. [Receipt](docs/verification/multihost/startup-rollout-payment-failover.json). Bài đọc trạng thái này chưa chứng minh một giao dịch tiền đang xử lý luôn hoàn tất xuyên sự cố.

## 7. Demo một máy mất toàn bộ thành phần CineMax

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

Kết quả có run ID trong `docs/verification/multihost/ha-hosts-*/`. [Lần chạy mới nhất](docs/verification/multihost/ha-hosts-latest.json) trỏ tới report; mỗi lượt có baseline, during-flow, during-infra, rejoined-infra và ACK journal.

### Demo bằng Portainer

1. Chụp trạng thái trước lỗi: 15 service, vị trí PostgreSQL/Redis primary, Kafka ISR 3.
2. Ở environment của host chọn, lọc đúng `cinema-lan-X-`, chọn 12 container và **Stop**. Cách Stop trong GUI thường dừng có thứ tự/graceful, khác bài SIGKILL; không dùng số đo của bài tự động làm thời gian cam kết cho thao tác GUI.
3. Nếu URL đang mở nằm trên host bị dừng, nó sẽ không truy cập được. **Chuyển sang URL B hoặc C còn sống**; chưa có VIP/URL bên ngoài tự chuyển host.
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

## 8. Cách đọc số đo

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

## 9. Kết quả chạy thực tế — 29/11/2026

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
- **Ứng dụng/edge:** còn mười service trên hai host. Website của host đã dừng không truy cập được; URL của host sống tiếp tục phục vụ. Không có VIP tự đổi origin cho browser.

### Hai lỗi tạm thời cần trình bày trung thực

- **B1:** đặt vé/thanh toán thành công, request hủy đầu tiên trả 409; kiểm tra sau xác nhận `CANCELLED/REFUNDED/RELEASED`. Test client được bổ sung đối soát trạng thái và chỉ tiếp tục cùng thao tác hủy khi đơn còn `CANCELLING`.
- **C1:** đặt vé/thanh toán/hoàn tiền thành công, bước GET sơ đồ ghế trả 500 `Connection terminated unexpectedly`. Kiểm tra sau thấy ghế `AVAILABLE`, hold `RELEASED`, hai sự kiện Notification được lưu sau đó. Lượt này chưa hoàn tất mọi bước kiểm chứng khi C còn dừng. Test client bổ sung tối đa ba lần retry **GET**; không thêm retry mù cho thao tác ghi hay replay SQL/transaction.
- Khi demo bằng browser gặp lỗi tương tự, tải lại/đọc trạng thái **cùng booking** trước khi thao tác tiếp. Các kết quả full pass của công cụ dùng chính sách retry/đối soát nói trên; chúng không có nghĩa mọi request đầu tiên đều HTTP 200.

### Bằng chứng và trạng thái bàn giao

- [Tổng hợp tất cả lượt và giới hạn](docs/verification/multihost/ha-hosts-summary.json).
- [Run A1/B1](docs/verification/multihost/ha-hosts-20261129T113145Z-0fea9e/report.json), [run B2/C1](docs/verification/multihost/ha-hosts-20261129T114023Z-b4367f/report.json), [run C2](docs/verification/multihost/ha-hosts-20261129T114735Z-912563/report.json). ACK journal và snapshot nằm cùng thư mục từng run.
- [Hạ tầng cuối](docs/verification/multihost/ha-final-infrastructure.json), [36 container và restart policy đã khôi phục](docs/verification/multihost/ha-final-restoration.json), [dọn fixture](docs/verification/multihost/ha-final-fixtures.json).

Kết thúc đợt thử: **15/15 service ready**, PostgreSQL A primary/timeline 11 và B/C streaming, Redis A primary, Kafka ISR 3/3/3. Cả 36 container CineMax chạy và restart policy gốc được phục hồi; không còn tài khoản fixture active hoặc booking fixture chưa kết thúc.

Mẫu journal tự động là booking đã hủy/hoàn tiền cùng payment, hold đã trả và event ID tương ứng. Nó chứng minh độ bền của mẫu đã ACK; chưa đại diện cho vé đang `BOOKED`, luồng ghi liên tục hoặc request bị cắt đúng lúc COMMIT. Nếu demo một vé còn hiệu lực, chuẩn bị thêm một đơn `BOOKED/PAID`, giữ tab trạng thái trước/sau và ghi rõ đây là phép thử bổ sung.

## 10. Câu hỏi bảo vệ và giới hạn

- **Có một máy center không?** Portainer A quản trị, không nằm trên đường bắt buộc của giao dịch. Website có ba edge; từng URL vẫn phụ thuộc host giữ URL đó.
- **Năm database có phải một database tổng không?** Năm database logic/role riêng theo service, được sao chép trong cùng một cụm PostgreSQL vật lý. Owner API và sự kiện đồng bộ nghiệp vụ, WAL sao chép dữ liệu giữa node.
- **Raft đồng bộ phim/vé không?** etcd Raft điều phối lease; Kafka có KRaft riêng; PostgreSQL truyền WAL. Đây là các cơ chế khác nhau.
- **Tắt Payment thì Kafka tự mở lại trang thanh toán?** Request mới có thể được replica còn sống phục vụ. Kafka vận chuyển sự kiện đã được hệ thống ghi vào outbox; không giữ mọi request HTTP hoặc tự mở trang browser.
- **Vì sao API có thể lỗi một lúc khi còn hai máy?** Cần thời gian phát hiện lỗi, bầu leader, chọn proxy/backend và nối lại. Trạng thái trung gian/idempotency/recovery xử lý kết quả mơ hồ.
- **Hai máy cùng sập?** Cụm ba thành viên thường không còn quorum cho các lớp điều phối tương ứng. Hệ thống phải từ chối ghi khi không thể bảo đảm điều kiện phục vụ; không lấy cached UI làm chứng cứ bán vé thành công.
- **Mất mạng một phía đã an toàn tuyệt đối chưa?** Chưa nghiệm thu partition/fencing/watchdog trên Docker Desktop. Kết quả fail-stop một host không thay thế bài đó.
- **Đã production-ready chưa?** Còn cần rehearsal restore phối hợp năm DB, tải dài hạn, partition/fencing, ingress/VIP ngoài host lỗi, bảo mật vận hành và merchant thật.

## 11. Kết thúc demo

Đưa cụm về đủ ba host trước khi bàn giao: 15 service ready, đúng một PostgreSQL primary/hai standby streaming, Redis một primary/hai replica, ba Sentinel đủ quorum, Kafka ISR 3. Các fixture của script phải được hủy/hoàn tiền hoặc recovery về trạng thái cuối; tài khoản fixture bị disable. Giữ report, ACK journal và backup; không xóa lịch sử thử lỗi để chỉ còn ảnh chụp healthy.
