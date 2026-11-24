# Kế hoạch cấu hình CineMax đa máy

**Ngày lập: 24/11/2026. Trạng thái: thiết kế và kế hoạch triển khai, chưa áp dụng lên máy đích.**

Tài liệu dựa trên `infra/live/compose.yml`, cấu hình/client hiện hành và bằng chứng trong `docs/verification/availability/`. Mục tiêu là chuyển từ nhiều container trên một máy sang ba miền lỗi máy chủ độc lập, giữ tính năng và dữ liệu. Không thực hiện đổi cấu hình live, tạo máy, chuyển dữ liệu hay ngắt service trong lượt lập kế hoạch.

## 1. Mục tiêu nghiệm thu

Khi một trong ba máy A/B/C bị tắt, client trên máy thứ tư vẫn truy cập cùng địa chỉ website, có thể tạo đơn, thanh toán bằng provider hiện có, hủy/hoàn và tra cứu lịch sử sau khoảng khôi phục được đo. Ghế không bị bán trùng, replay không tạo thêm payment và các bản ghi đã ACK phải được đối chiếu. Không yêu cầu mọi request đang chạy đều thành công hoặc cam kết zero downtime.

Giữ một website khách hàng/quản trị; năm service vẫn là Catalog, Booking/Auth, Seat, Payment, Notification. Mỗi service có database và role riêng. Năm database tiếp tục nằm trong một cụm PostgreSQL HA, không biến thành năm cụm vật lý hoặc 15 cluster. Primary/leader là vai trò động; không có một máy “center” cố định.

Các mốc khôi phục dự kiến để tổ chức bài thử: HTTP/Redis trong vòng 30 giây, PostgreSQL/Kafka và giao dịch mới trong vòng 60 giây sau một lỗi host. Đây là **mục tiêu chấp nhận ban đầu**, chưa phải kết quả đo hoặc SLA. Phải điều chỉnh theo phần cứng và kết quả rehearsal, không tăng timeout chỉ để che lỗi.

## 2. Giả định và thông tin cần chốt

Phương án chính dùng ba máy Linux độc lập, cùng LAN lớp 2, IP tĩnh hoặc DHCP reservation, cho phép VIP chuyển bằng ARP/VRRP. Dùng Docker Engine + Compose trên từng máy, Keepalived chạy bằng systemd trên hai máy biên; chưa cần đưa Kubernetes hoặc Swarm vào phạm vi đồ án.

Nếu máy đích là macOS/Windows: có thể dùng Linux VM có bridged networking trên **ba máy vật lý khác nhau**. Ba VM trên cùng laptop chỉ chịu lỗi VM. Nếu cloud/VPN không hỗ trợ VIP/ARP, thay tầng VIP bằng load balancer có HA của hạ tầng; không dùng nguyên cấu hình Keepalived rồi coi là đã hoàn thành.

Cấu hình lab khởi điểm đề xuất mỗi máy: 4 vCPU, 8 GB RAM, SSD khoảng 60 GB và đủ phần còn trống cho WAL/Kafka/backup. Đây là ước lượng để dựng thử, chưa phải sizing theo tải. Không lấy các memory limit rất thấp của Docker Desktop hiện tại làm cấu hình mặc định cho máy đích. Phải có client kiểm thử bên ngoài ba host và nơi nhận backup ngoài cụm.

| Đầu vào | Cần cung cấp/chốt trước khi triển khai |
|---|---|
| Máy A/B/C | IP thật, OS/kiến trúc CPU, RAM/CPU/đĩa và failure domain |
| Truy cập | SSH alias/user, đường dẫn khóa hoặc SSH agent đã có; không ghi khóa/mật khẩu vào tài liệu |
| Mạng | CIDR, tên interface LAN trên từng máy, IP VIP còn trống ngoài DHCP, xác nhận VRRP/unicast và gratuitous ARP hoạt động |
| Truy cập web | Hostname, cách client phân giải DNS/hosts, chứng chỉ cho hostname/VIP |
| Fencing PostgreSQL | Watchdog Linux/hypervisor được hỗ trợ hoặc cơ chế fencing ngoài đã kiểm chứng |
| Dữ liệu | Cửa sổ maintenance, vị trí backup ngoài máy, người vận hành và cách bảo quản secret |

Inventory ví dụ: [inventory.example.json](../infra/multihost/inventory.example.json). Các IP `192.168.50.*`, hostname và SSH alias là **ví dụ**, không khẳng định đây là các máy sẵn có. File có trạng thái design-only và không chứa secret.

## 3. Phân bố thành phần

| Thành phần | Máy A — cinema-a | Máy B — cinema-b | Máy C — cinema-c |
|---|---|---|---|
| IP ví dụ | 192.168.50.11 | 192.168.50.12 | 192.168.50.13 |
| PostgreSQL/Patroni | pg-a | pg-b | pg-c |
| etcd | etcd-a | etcd-b | etcd-c |
| Kafka broker/controller | ID 1 | ID 2 | ID 3 |
| Redis + Sentinel | redis-a + sentinel-a | redis-b + sentinel-b | redis-c + sentinel-c |
| Nginx + HAProxy | Có | Có | Không bắt buộc |
| Keepalived | Có | Có | Không |
| Catalog | catalog-a | — | catalog-c |
| Booking/Auth | booking-a | booking-b | — |
| Seat | seat-a | seat-b | — |
| Payment | payment-a | — | payment-c |
| Notification | — | notification-b | notification-c |

Tổng cộng mười instance ứng dụng: mỗi service hai instance nằm khác máy. PostgreSQL trên cả ba máy chứa bản sao cả năm database. Không có yêu cầu mọi máy phải chạy đủ năm service.

```mermaid
flowchart TB
  U["Client ngoài cụm"] -->|"HTTPS / WSS"| V["cinema.test → VIP 192.168.50.10"]
  V --> E["HAProxy A hoặc B → Nginx A/B"]
  E --> A["Máy A: Catalog / Booking / Seat / Payment"]
  E --> B["Máy B: Booking / Seat / Notification"]
  E --> C["Máy C: Catalog / Payment / Notification"]
  A & B & C -->|"SQL qua HAProxy A/B:6432"| P["PostgreSQL A/B/C: 1 primary, 2 standby; 5 database"]
  A & B & C -->|"RESP + Sentinel"| R["Redis A/B/C + 3 Sentinel"]
  A & B & C -->|"Kafka protocol"| K["Kafka A/B/C: RF3 / min ISR2"]
  D["etcd A/B/C: quorum 2/3"] -->|"DCS / leader lease"| P
```

Sơ đồ là thiết kế đích. Việc đặt nhãn A/B/C không chứng minh đã có ba failure domain cho tới khi kiểm tra inventory và thử tắt host.

## 4. Mạng, định tuyến và cổng

Mỗi host dùng `network_mode: host` cho profile Linux để tránh NAT và địa chỉ replica không truy cập được giữa các máy. Mỗi instance cùng loại dùng cùng port trên host khác nhau. Không dùng `ports:` cùng host networking. Docker bridge và tên `catalog`, `kafka-a`, `db-primary` trong một Compose project không tự tồn tại trên máy khác. [Docker host networking](https://docs.docker.com/engine/network/drivers/host/).

Tên `cinema-a/b/c` phải phân giải trong **cả host và container** bằng DNS nội bộ có dự phòng hoặc `extra_hosts` được render từ inventory. Docker không tự kế thừa các mục `/etc/hosts` của host. [Docker networking](https://docs.docker.com/engine/network).

| Cổng/giao thức đích | Luồng được phép | Công dụng |
|---|---|---|
| TCP 443 | Client → VIP hoặc hai edge | Web/API/WebSocket, TLS terminate ở HAProxy |
| TCP 80 | Client → edge, nếu bật | Chỉ redirect HTTPS |
| TCP 8080 | A/B → A/B | HAProxy → Nginx; không mở cho client thông thường |
| TCP 8081 | A/B/C → A/B | Owner API qua hai internal proxy, chặn mạng ngoài |
| TCP 4001/4003/4004/4005/4006 | Proxy A/B và các tác vụ health được cấp quyền → host ứng dụng | Seat/Booking/Payment/Notification/Catalog |
| TCP 6432 | Service, migrator, máy quản trị được cấp quyền → A/B | HAProxy tới PostgreSQL primary |
| TCP 5432 | A/B/C, hai proxy và tác vụ backup được cấp quyền | PostgreSQL replication và kết nối backend |
| TCP 8008 | A/B/C và proxy | Patroni API/health; không public |
| TCP 2379/2380 | A/B/C | etcd client API / peer Raft |
| TCP 6379/26379 | A/B/C | Redis data/replication / Sentinel |
| TCP 29092/9093 | A/B/C và tác vụ quản trị được cấp quyền | Kafka broker / KRaft controller |
| IP protocol 112 | Hai edge, giới hạn đúng peer | VRRP unicast; **không phải TCP/UDP port 112** |
| TCP 22 | Máy vận hành → host | SSH |

Không expose Docker daemon ra Internet. Host networking phải đi cùng firewall trên host; không dựa vào network isolation của Docker bridge. Điểm web thống nhất là `https://cinema.test`; máy khách phân giải hostname này về VIP bằng DNS hoặc hosts. Tên `.test` chỉ cho lab; merchant công khai cần hostname/callback truy cập được theo yêu cầu nhà cung cấp.

Lab LAN ban đầu có thể dùng HTTP cho owner API nội mạng bị giới hạn nguồn; TLS web không tự mã hóa các đoạn nội mạng. Nếu mạng liên máy không tin cậy, phải thêm TLS/VPN và nghiệm thu chứng chỉ trước chuyển dữ liệu; không tuyên bố đã có mTLS với code hiện tại.

## 5. Cấu hình theo tầng

### 5.1. PostgreSQL, Patroni và etcd

- Mỗi host một PostgreSQL 16/Patroni với tên member, `connect_address` và data directory riêng; ba member cùng scope/cluster đích. Ba etcd có tên và client/peer URL theo IP/hostname routable, data directory riêng.
- Cụm đích mới dùng namespace/scope và cluster token riêng với cụm laptop. Không trỏ ứng dụng cũ vào DCS mới, không format lại volume nguồn hoặc dùng lẫn hai bootstrap.
- Bật `synchronous_mode=true`, `synchronous_mode_strict=true`, `synchronous_node_count=1`, `synchronous_commit=on`, `check_timeline=true`. Có một synchronous standby được Patroni quản lý và một standby bổ sung; khi lỗi, Patroni chỉ promote node đủ điều kiện an toàn. Cần ba data node để có thể duy trì ghi đồng bộ sau một lỗi host, có thời gian tái cấu hình được đo. [Patroni replication modes](https://patroni.readthedocs.io/en/latest/replication_modes.html).
- Bật `use_pg_rewind`, checksums, replication slots và giới hạn/giám sát WAL retention. Mất WAL cần base backup/reinitialize có kiểm soát; node quay lại không tự giành primary.
- `bootstrap.dcs` chỉ áp dụng khi bootstrap. Với cụm đã tồn tại phải cập nhật DCS qua Patroni và đọc lại `/config`; không chỉ sửa YAML rồi nghĩ policy đã đổi. File live hiện ghi bootstrap synchronous_mode=false trong khi runtime đã bật strict, nên phải loại bỏ sự lệch này trong profile mới.
- Chốt watchdog/fencing trước nghiệm thu network partition. Nếu không có `/dev/watchdog` được hỗ trợ, không đặt `mode=required` rồi triển khai một cấu hình không thể khởi động; cần phương án fencing khác hoặc ghi rõ giới hạn. Không để primary cô lập tiếp tục nhận ghi trong khi node mới đã tiếp quản.
- Giữ năm database/role hiện hành, quyền CONNECT riêng và các marker migration đã nhập. `cinema_management` cũ chỉ là archive đối chiếu; dữ liệu đích phải lấy từ năm database **đang được ghi**, không lấy archive cũ.

### 5.2. Redis/Sentinel

- Một Redis mỗi máy, cùng ba Sentinel, quorum 2; announce địa chỉ host thật và port 6379/26379, không announce Docker IP/loopback. Mỗi Redis/Sentinel có volume ghi được để lưu cấu hình sau failover.
- Cấu hình cả ba node với AOF, chính sách memory rõ ràng, `min-replicas-to-write=1`, `min-replicas-max-lag=5`. Primary ban đầu do bootstrap quyết định; sau failover vai trò động, startup không tự ép tất cả về A.
- `REDIS_SENTINELS=cinema-a:26379,cinema-b:26379,cinema-c:26379`, `REDIS_MASTER_NAME=cinema`. Thêm hỗ trợ credential/TLS Sentinel/Redis nếu chính sách mạng yêu cầu; client hiện mới có cấu hình discovery, không được coi là đã hỗ trợ đầy đủ mọi tùy chọn bảo mật.
- Mất Redis có thể mất cache/khóa/Pub-Sub do replication bất đồng bộ. Transaction/version trong Seat DB vẫn bảo vệ ghế. Client reconnect phải tải lại snapshot ghế; không hứa nhận đủ mọi Pub/Sub event. [Redis Sentinel](https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/).

### 5.3. Kafka

- Ba broker/controller kết hợp, ID 1/2/3, một ID cụm đích mới. Cùng voter list `1@cinema-a:9093,2@cinema-b:9093,3@cinema-c:9093` cho Kafka 3.8 được kiểm chứng hiện tại. Không nâng version Kafka đồng thời với cutover topology.
- Broker từng node bind 29092, advertise `cinema-a:29092`, `cinema-b:29092`, `cinema-c:29092` tương ứng. `KAFKA_BROKERS` của ứng dụng chứa đủ ba địa chỉ. Không còn quảng bá `127.0.0.1`, vì client trên máy khác sẽ kết nối nhầm chính nó.
- RF=3, min ISR=2, acks=all; kiểm tra cả `cinema.notifications`, `__consumer_offsets` và topic nội bộ liên quan, không chỉ default config. Tắt unclean leader election; không format volume đã có dữ liệu. [Kafka broker configuration](https://kafka.apache.org/38/configuration/broker-configs/).
- Chốt heap/buffer/limit phù hợp máy đích. Lỗi khởi động do buffer log cleaner vượt heap đã từng xảy ra ở lab; không dùng cấu hình tối thiểu 128 MB heap làm cam kết tải thực tế.
- Nếu tạo cluster đích mới, cần nhập log nghiệp vụ và chuyển consumer offset theo mapping, không giả định offset hai cụm luôn bằng nhau. Giữ thứ tự trong partition, key/value/header/timestamp/tombstone, cấu hình retention/cleanup và kiểm tra hash nội dung, không chỉ đếm bản ghi.

### 5.4. HAProxy, Nginx và VIP

- HAProxy và Nginx trên A/B. HAProxy có listener web 443, internal API 8081 và PostgreSQL 6432; PostgreSQL backend chỉ nhận node Patroni báo `/primary`.
- Hai Nginx cùng frontend artifact/digest. Backend Catalog A/C, Booking A/B, Seat A/B, Payment A/C, Notification B/C. Internal listener phải có route Notification; không giữ URL direct một Notification như hiện tại.
- Keepalived A/B quản lý một VIP, VRID không trùng LAN, ưu tiên khác nhau và track process/health HAProxy. VIP phải chuyển khi edge/host thật sự lỗi. VRRP không phải Raft; tình huống partition VIP cần thử riêng, không suy từ việc stop một container. [Keepalived configuration](https://www.keepalived.org/documentation/keepalived-conf/).
- Public listener không mở đường internal owner API cho client thường. WebSocket Upgrade, timeouts và reconnect giữ đúng hợp đồng; không retry POST có kết quả chưa rõ chỉ để che lỗi chuyển tuyến.
- DB client dùng hai endpoint proxy cố định A/B, không cần phụ thuộc VIP để tiếp cận database. Internal HTTP cũng có hai endpoint A/B; không đặt một proxy duy nhất trước toàn bộ đường dự phòng.

### 5.5. Ứng dụng và worker

Ví dụ các biến cấu hình đích (chỉ mô tả, chưa áp dụng):

```dotenv
DATA_OWNERSHIP=true
INDEPENDENT_DATABASES=true
FRONTEND_URL=https://cinema.test
DATABASE_FAILOVER_HOSTS=cinema-a:6432,cinema-b:6432
REDIS_SENTINELS=cinema-a:26379,cinema-b:26379,cinema-c:26379
REDIS_MASTER_NAME=cinema
KAFKA_BROKERS=cinema-a:29092,cinema-b:29092,cinema-c:29092
INTERNAL_HTTP_FAILOVER_HOSTS=cinema-a:8081,cinema-b:8081
CATALOG_SERVICE_BASE_URL=http://cinema-a:8081
BOOKING_SERVICE_BASE_URL=http://cinema-a:8081
SEAT_SERVICE_BASE_URL=http://cinema-a:8081
PAYMENT_SERVICE_BASE_URL=http://cinema-a:8081
NOTIFICATION_SERVICE_BASE_URL=http://cinema-a:8081
DB_POOL_MAX=4
```

`DATABASE_URL` từng service trỏ đúng database/role của nó qua proxy, chẳng hạn database `cinema_booking`; không dùng một URL quản trị chung. Secret trong file riêng 0600 hoặc secret store, giữ nguyên JWT/internal identity và mật khẩu role đã sử dụng để tránh vô hiệu phiên hoặc lệch grant. Không in URL có password khi render/deploy. `INSTANCE_ID` duy nhất theo host/service. Payment giữ mock và SMTP giữ trạng thái hiện có; tích hợp merchant/email là mốc khác.

Code phải sửa trước cutover:

| Vị trí | Thay đổi cần làm | Điều kiện kiểm chứng |
|---|---|---|
| `backend/shared/http-client.js` | Bỏ guard tên cố định gateway/db-primary; endpoint được cấp từ cấu hình được kiểm tra và giới hạn | Connection refused/DNS fail có thể sang endpoint còn lại; timeout/reset sau tác động không replay mù |
| `backend/shared/database.js`, `transaction.js` | Kiểm tra pool failover với hostname đa máy, thêm cấu hình max lock pool | Không replay COMMIT/query mơ hồ; không vượt connection budget |
| `backend/shared/redis.js` | Discovery địa chỉ thật, timeout/reconnect; bổ sung auth/TLS nếu bật | Command + publish + subscribe theo primary mới, tải lại snapshot |
| `infra/live/nginx.conf` hoặc template mới | Upstream hai instance cho đủ năm service và route internal | Mất host chứa Catalog/Payment/Notification vẫn còn đường phục vụ |
| Worker Catalog/Payment/Notification | Kiểm tra startup và chạy đồng thời hai instance | Migration không chạy chồng, claim/lease/inbox/idempotency không tạo tác động lặp |
| `backend/shared/sales-barrier.js` và owner API | Giữ giao thức journal/barrier khi timeout/partition liên máy | Không mở bán bằng TTL khi Catalog chưa có kết quả terminal |
| `backend/scripts/*live*.js`, startup | Bỏ giả định Docker socket, container name, loopback và compose một host | Nhận inventory/SSH/Docker context đích; trạng thái thu từ ba host thật |

Connection budget dự kiến: 10 instance × 2 proxy pool × 4 business connection = 80; nếu mọi instance có thêm 2 lock connection/proxy thì tối đa thêm 40. Chọn max_connections khoảng 160 để có dự phòng vận hành, rồi đo lại. `DB_LOCK_POOL_MAX=2` là **biến cần bổ sung**, chưa có trong code hiện tại. Không chỉ giảm DB_POOL_MAX rồi bỏ qua pool khóa.

## 6. File và tự động hóa cần tạo ở bước triển khai

Giữ `infra/live` là profile local đang phục vụ. Tạo profile đa máy riêng, không biến lệnh start laptop thành lệnh quản lý toàn cụm.

| Đường dẫn dự kiến | Trách nhiệm |
|---|---|
| `infra/multihost/inventory.json` | Inventory thật, ignored Git; xác thực IP, interface, failure domain, role phân bố |
| `infra/multihost/templates/` | Compose per-host, Patroni, etcd, Redis/Sentinel, Kafka, Nginx, HAProxy, Keepalived |
| `infra/multihost/render.*` | Render theo inventory; không in secret; từ chối ba node trùng host/IP, VIP trùng node |
| `infra/multihost/preflight.*` | Kiểm tra OS/network/port/DNS/disk/clock/fencing/VIP; chỉ đọc trước khi deploy |
| `infra/multihost/deploy.*` | Deploy theo tầng, giới hạn phạm vi từng host, rolling stateful node; không down-v |
| `infra/multihost/verify.*` | Đọc sức khỏe trên cả ba host từ máy ngoài cụm, ghi ACK journal và kết quả lỗi |
| `docs/verification/multihost/` | Manifest artifact, backup/restore, metrics, sự kiện host down/rejoin và giới hạn |

Mỗi host chạy Compose riêng, không dựa `depends_on` xuyên host. Một migrator có khóa/ledger chạy trước ứng dụng; service runtime không nhận superuser URL. Đóng gói image và frontend một lần, phát cùng digest cho các host; kiểm tra CPU architecture trước để không mang image ARM chỉ chạy trên laptop sang host x86 không tương thích.

## 7. Các giai đoạn và cổng nghiệm thu

| Giai đoạn | Công việc | Điều kiện xong |
|---|---|---|
| G0 — Chốt hạ tầng | Điền inventory thật, OS/SSH, VIP, DNS, chứng chỉ, fencing và maintenance | Ba failure domain được xác nhận, preflight đạt; chưa đổi live |
| G1 — Mạng và profile | Render cấu hình, tạo volumes/permission, mở đúng cổng, phát artifact | Mỗi host/container truy cập đúng địa chỉ; Kafka/Sentinel advertise không có loopback |
| G2 — Cụm dữ liệu đích | Ba etcd, ba PostgreSQL, ba Redis/Sentinel, ba Kafka | Quorum 2/3; PG standby đủ; Kafka ISR3; Redis hai replica; backup có thể phục hồi |
| G3 — Ứng dụng và edge | Mười app instance, hai proxy/Nginx, VIP, HTTPS | Một hostname phục vụ; đủ hai instance cho mỗi service; không singleton HTTP còn sót |
| G4 — Rehearsal dữ liệu | Restore bản sao vào môi trường đích cô lập; ứng dụng/worker chưa phát tác động ngoài | Count/hash/sequence/ACL/marker khớp; mapping Kafka offset được kiểm chứng |
| G5 — Cutover | Maintenance, dừng writer nguồn, sao lưu cuối, import cuối, mở đích | Chủ đơn/ghế/payment/outbox/inbox/projection khớp, checkout/hủy đạt, chỉ đích nhận ghi |
| G6 — Thử lỗi host | Mất A, khôi phục A; rồi B; rồi C; thử endpoint, quorum và rejoin | Client ngoài cụm vẫn dùng cùng URL và tạo giao dịch sau khôi phục; ACK được đối chiếu |
| G7 — Bàn giao | Backup ngoài máy, startup rolling, evidence, cập nhật báo cáo/demo/slides | Kết luận chỉ dựa kết quả thực tế, contributor có thể chạy lại |

Chưa đánh dấu hoàn thành G0–G7 khi mới có tài liệu này. Thông tin máy đích là đầu vào bắt buộc của G0; không cần chờ phê duyệt lại những việc đã được cho phép khi đủ đầu vào.

## 8. Chuyển dữ liệu và rollback

1. Lấy backup từ **năm database đang hoạt động** cùng role/grant, schema, sequence, journal/barrier, outbox/inbox, projection và metadata migration. Lưu cấu hình bí mật riêng và sao lưu ngoài máy. Backup từng DB online không tạo một snapshot MVCC chung xuyên năm DB.
2. Rehearsal trên bản sao, không mở SMTP/merchant và không cho worker đích xử lý song song nguồn. Kiểm tra backend version, trigger/function, current_database, search_path, quyền CONNECT và sequence sau restore.
3. Tại cutover đóng nhận ghi ở edge, đợi request đang chạy kết thúc và dừng toàn bộ writer/worker nguồn. Chụp backup cuối khi nguồn đã đứng yên; ghi số lượng/hash từ chính snapshot đó, không dùng số dòng ghi trong báo cáo làm baseline.
4. Export sự kiện Kafka nguồn và committed consumer offset sau khi producer/consumer nguồn dừng. Import cụm đích, đối chiếu byte nội dung theo partition và mapping offset; giữ eventId, aggregateVersion và source identity cần thiết cho dedup. Một event có thể được phát lại nếu mất ACK; inbox phải loại tác động lặp.
5. Redis là dữ liệu hỗ trợ: có thể copy có kiểm soát hoặc khởi tạo lại cache theo phương án đã thử. Hold đang hiệu lực được kiểm tra từ Seat DB và giờ hết hạn gốc; không gia hạn hold vì chuyển máy. Không lấy Redis làm nguồn để dựng lại ghế BOOKED.
6. Bật sync policy đích, kiểm chứng DCS và standby, chạy migrator đích, sau đó ứng dụng/worker và mở VIP. Cập nhật FRONTEND_URL, URL thanh toán mock, cookie/CORS và chứng chỉ đúng hostname; giữ auth secrets để không reset phiên tùy tiện. Đổi từ localhost sang hostname mới làm localStorage thuộc origin khác, nên người dùng có thể cần đăng nhập lại; không hứa tự chuyển session trình duyệt.
7. Ghi mốc mở ghi đích. Trước mốc này có thể quay nguồn nếu kiểm tra không có ghi đích. Sau mốc này không bật nguồn cũ rồi đổi DNS ngược; phải sửa tiếp hoặc reverse migration bảo toàn các ghi mới trong maintenance mới.

Không chạy lại controller `deploy-live.js` hoặc `split-live-databases.js` để nhập từ archive cũ. Công cụ hiện có hardcode loopback/container local ở nhiều chỗ, cần làm phiên bản inventory-aware trước khi dùng với máy đích. Lưu backup cũ và volumes nguồn; không dùng `down -v` để “làm sạch” khi rehearsal lỗi.

## 9. Ma trận kiểm thử đa máy

| Phép thử | Quan sát bắt buộc | Tiêu chí |
|---|---|---|
| Client ngoài cụm | DNS → VIP, TLS, API và WebSocket | Cùng hostname trước/sau lỗi, không đổi URL thủ công |
| Tắt A; sau hồi phục tắt B; rồi C | Host thực sự không truy cập được, leader/replica/quorum, lỗi HTTP và thời gian phục hồi | Mỗi lần mất một host; còn một instance mỗi service; trở lại nhận giao dịch trong mục tiêu đã chốt |
| Tắt host chứa PG primary | ACK journal bên ngoài, Patroni primary mới, sync standby còn lại | Chỉ một primary được phép ghi; không mất ID đã ACK trong mô hình lỗi đã thử |
| Mất synchronous standby | Thời gian reconfigure sang standby còn lại | Ghi có thể chờ ngắn rồi tiếp tục; không tắt strict để test đạt |
| Mất Redis primary | Sentinel thống nhất primary, reconnect, hai client/20 client cùng ghế | Một chủ sở hữu hợp lệ; không suy khóa Redis là nhất quán mạnh |
| Mất Kafka controller/broker | Quorum, partition leader, ISR, outbox và inbox | ISR còn đủ, ACK hợp lệ, không nhân đôi tác động; thiếu ISR thì giữ PENDING đúng quy tắc |
| Mất edge giữ VIP | VRRP/ARP, client ngoài cụm, HTTP và WSS reconnect | VIP chuyển thật, client không đổi cổng; request mơ hồ được tra cứu bằng ID |
| Mất mạng một host | Fencing, majority/minority và VIP | Không split-brain SQL; phía không đủ điều kiện có thể từ chối ghi, không hứa luôn khả dụng dưới mọi partition |
| Rejoin | Timeline/WAL, pg_rewind hoặc base backup, ISR và Redis replica | Node cũ theo primary mới, không tự ghi dữ liệu rẽ nhánh hoặc tự giành primary |
| Sửa lịch đồng thời giữ ghế | Quote version, sales journal/barrier, timeout giữa hai service | Không hold theo quote cũ, không mở barrier khi operation chưa terminal |
| Replay/worker đồng thời | Booking/payment/refund/event identity, lease | Không thêm payment/refund/notification do failover hoặc retry |
| Restore ngoài cụm | Backup + secret/role có đủ để dựng lại | Phục hồi được, có số đo RTO/RPO riêng với HA, không chỉ backup thành công |

ACK journal phải lưu ở client ngoài host đang bị tắt. Ghi lỗi/timeout/response lẫn thành công; không loại mẫu unavailable khỏi thống kê. Thử từng lỗi sau khi cụm phục hồi đầy đủ; không dừng hai host khi đang tuyên bố thử chịu lỗi một host.

## 10. Bàn giao và điều kiện còn thiếu

Sau mỗi giai đoạn cập nhật `system-review.md`: phạm vi đã chạy, config/migration, evidence, rủi ro còn lại. Chỉ sau G6/G7 mới sửa kết luận báo cáo/slides thành HA đa máy đã nghiệm thu. Kết quả HA của etcd, Kafka, Redis và PostgreSQL là các cơ chế riêng, không có một cuộc bầu leader Raft chung cho toàn hệ thống.

Hiện đã có kế hoạch, inventory ví dụ và danh sách thay đổi cụ thể. Cần thông tin IP/OS/SSH, LAN/VIP và failure domain thật để tạo cấu hình đích và triển khai. Không có các thông tin đó thì không thể khẳng định đã phân bố workload ra nhiều máy, dù Compose render thành công.
