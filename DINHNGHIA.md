# Các thành phần phân tán và HA trong CineMax

*Cập nhật ngày 02/12/2026 — tài liệu giải thích kiến trúc và cấu hình của dự án. Primary, leader và trạng thái healthy có thể thay đổi theo từng thời điểm; các ví dụ phân vai bên dưới không phải ảnh chụp trạng thái đang chạy.*

## 1. Điểm cần hiểu trước: không phải thành phần nào cũng có “hai standby”

CineMax phân bố trên ba máy A/B/C. Mỗi máy có năm service nghiệp vụ cùng các thành viên hạ tầng. Khi đủ cụm, có **15 instance ứng dụng**, nhưng mỗi loại hạ tầng sử dụng một cơ chế dự phòng khác nhau.

| Thành phần             | Cách tổ chức trong CineMax                                                                       | Có nên gọi là một chính, hai standby?                                             |
| ------------------------ | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| PostgreSQL/Patroni       | Một primary, hai standby; sao chép cả năm database                                              | Có, đây là cách gọi phù hợp                                                     |
| Redis                    | Một primary, hai replica sao chép dữ liệu                                                       | Có thể diễn giải là dự phòng, nhưng nên gọi đúng là replica                |
| Kafka                    | Ba broker/controller; leader/follower **theo từng partition**, controller quản lý metadata | Không có một broker chính duy nhất cho toàn bộ dữ liệu                         |
| etcd                     | Ba member; một Raft leader, hai follower                                                           | Follower vẫn tham gia đồng thuận, không phải máy chờ thụ động                |
| Sentinel                 | Ba tiến trình cùng giám sát Redis                                                              | Không phải một Sentinel chính và hai Sentinel chờ                                 |
| HAProxy                  | Ba proxy hoạt động trên ba máy                                                                 | Các proxy cùng phục vụ; không bầu primary                                         |
| Nginx                    | Ba gateway hoạt động; mỗi gateway ưu tiên backend local rồi backend dự phòng               | Các gateway cùng phục vụ; `backup` là vai trò của backend trong từng upstream |
| Năm service nghiệp vụ | Ba instance cho mỗi miền Catalog, Seat, Booking/Auth, Payment, Notification                       | Replica ứng dụng cùng hoạt động, không bầu primary cho Payment                  |
| Grafana                  | Một Grafana native trên Mac A                                                                     | Hiện chưa có hai standby hoặc HA cho Grafana                                        |
| Quorum                   | Điều kiện đủ số thành viên đồng ý                                                        | Là nguyên tắc, không phải phần mềm/container                                     |

**Lý do phân bố ba máy:** chịu mất một máy mà vẫn còn replica ứng dụng, bản sao dữ liệu và số thành viên cần thiết để điều phối. Ba bản sao không có nghĩa chịu mất hai máy cho toàn bộ hệ thống.

## 2. Các thuật ngữ thường gặp

| Thuật ngữ     | Ý nghĩa dễ hiểu                                                                | Ví dụ                                                       |
| --------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Instance        | Một bản service đang chạy                                                      | `payment-c`                                                 |
| Replica         | Một bản sao; có thể là bản sao dữ liệu hoặc bản triển khai ứng dụng   | Redis replica; Booking instance B                             |
| Primary         | Node nhận ghi chính của một cụm dữ liệu                                     | PostgreSQL primary, Redis primary                             |
| Standby         | Bản sao theo primary, có khả năng được nâng vai trò khi đủ điều kiện | PostgreSQL standby                                            |
| Leader/follower | Vai trò điều phối hoặc sao chép trong một phạm vi cụ thể                 | Leader của một Kafka partition; etcd Raft leader            |
| Replication     | Truyền dữ liệu sang bản sao                                                    | PostgreSQL WAL, Redis replication                             |
| Failover        | Chuyển phục vụ/vai trò khi thành phần hiện tại gặp lỗi                   | Nâng standby PostgreSQL; đổi backend Payment               |
| Load balancing  | Phân phối request đến nhiều backend                                           | Reverse proxy phân phối API                                 |
| Active-active   | Nhiều instance cùng có thể phục vụ                                           | Ba gateway và các replica ứng dụng                        |
| Active-passive  | Có bên phục vụ chính và bên chờ tiếp quản                                | Cách hình dung đơn giản về primary/standby              |
| Health check    | Kiểm tra tình trạng một thành phần                                           | `/live`, `/ready`, Patroni `/primary`                   |
| Split-brain     | Hai phía cùng cho rằng mình có quyền ghi chính độc quyền                 | Hai PostgreSQL cùng nhận ghi ngoài sự điều phối đúng |
| Failure domain  | Phạm vi có thể mất cùng lúc                                                  | Một máy vật lý chứa nhiều container                     |
| RTO             | Thời gian khôi phục khả năng phục vụ được đo theo một mốc cụ thể    | Từ lúc gây lỗi tới giao dịch mới thành công          |
| RPO             | Mức dữ liệu có thể mất khi phục hồi                                        | Đối chiếu giao dịch đã ACK trước lỗi                 |

Leader của etcd, controller leader của Kafka, leader partition Kafka, PostgreSQL primary và Redis primary là **các vai trò độc lập**. Chúng không bắt buộc nằm trên cùng một máy.

## 3. Nhìn toàn bộ hệ thống trong một luồng

```mermaid
flowchart TB
    U["Khách hàng / ADMIN"] -->|"HTTPS / WSS"| T["URL chung · Tailscale Services<br/>Ba entry A/B/C"]
    T --> H["HAProxy web A/B/C"]
    H --> N["Nginx A/B/C"]
    N -->|"HTTP JSON"| S["Catalog · Seat · Booking/Auth<br/>Payment · Notification<br/>Ba instance mỗi service"]
    S -->|"SQL qua HAProxy :6432"| P["PostgreSQL / Patroni<br/>Năm database · một primary, hai standby"]
    P <-->|"Lease / metadata điều phối"| E["etcd A/B/C · quorum 2/3"]
    S <-->|"Khóa hỗ trợ / cache / PubSub"| R["Redis primary + hai replica"]
    SE["Ba Sentinel"] -->|"Giám sát / điều phối chuyển primary"| R
    S -->|"Booking outbox"| K["Kafka · ba broker/controller"]
    K -->|"Sự kiện"| NO["Notification · inbox / delivery"]
    NO -->|"SMTP"| M["Email vé / trạng thái đơn"]
    S -.->|"Metrics / probe"| PR["Prometheus / exporter"]
    PR --> G["Grafana trên A"]
```

Sơ đồ gom ba instance thành một khối để dễ đọc. Các mũi tên không có nghĩa service nào cũng truy cập mọi database. Mỗi miền chỉ dùng database/role của mình; giao tiếp liên miền bằng API hoặc sự kiện.

Năm database độc lập là `cinema_catalog`, `cinema_seat`, `cinema_booking`, `cinema_payment`, `cinema_notification`. Chúng cùng nằm trên **một cụm PostgreSQL HA ba node**, chưa phải năm cụm vật lý riêng. Không cần một “database tổng” để đồng bộ: PostgreSQL sao chép bằng WAL; API và sự kiện phối hợp nghiệp vụ giữa các miền.

## 4. Kafka: lưu và phân phối sự kiện để xử lý bất đồng bộ

### 4.1. Vai trò trong CineMax

Kafka nhận sự kiện từ Booking, chẳng hạn `BOOKING_PAID`, để Notification xử lý email sau. Nó giúp tách việc xác nhận giao dịch khỏi thời điểm gửi thư.

Luồng thực tế:

1. Booking ghi trạng thái nghiệp vụ và outbox trong cùng transaction SQL.
2. Worker phát sự kiện vào topic `cinema.notifications`.
3. Sau ACK Kafka, worker đánh dấu outbox `SENT`.
4. Notification tiêu thụ sự kiện, kiểm tra inbox/version và xử lý delivery.
5. Khi SMTP chấp nhận thư, Notification mới có thể ghi nhận gửi thành công.

**Outbox SENT không đồng nghĩa email đã gửi.** Mất Kafka thì publisher giữ lỗi và thử lại theo chính sách hữu hạn; nếu hết số lần thử, sự kiện có thể chuyển `DEAD` và cần xử lý vận hành.

Nguồn trong dự án: [outbox.js](backend/shared/outbox.js), [Kafka producer](backend/services/booking-order/src/config/kafka.js).

### 4.2. Topic, partition, broker và controller

- **Topic:** nhóm sự kiện theo mục đích, ví dụ thông báo.
- **Partition:** một phần của topic, có log và thứ tự riêng.
- **Broker:** máy chủ lưu và phục vụ các partition.
- **Partition leader/follower:** leader phục vụ partition, follower sao chép log.
- **Controller:** quản lý metadata và điều phối leader partition. Cụm KRaft dùng cơ chế riêng cho metadata.

Một broker có thể làm leader cho partition này và follower cho partition khác. Vì vậy, ba broker không phải một máy luôn xử lý và hai máy luôn ngồi chờ. [Thiết kế Kafka](https://kafka.apache.org/38/design/design/)

### 4.3. Vì sao ba broker và ba bản sao?

Cấu hình dự án:

```text
Broker/controller: 3, phân bố A/B/C
Replication factor: 3
min.insync.replicas: 2
Producer acks: all, trong KafkaJS là -1
```

Với một partition có RF3, có ba bản sao đặt trên ba broker. Khi một broker mất, còn hai bản sao; follower đủ điều kiện có thể tiếp quản leader. Hai broker còn lại cũng cần duy trì điều kiện cho controller và dữ liệu.

**ISR** là tập replica đang theo kịp leader. `min.insync.replicas=2` đặt ngưỡng tối thiểu cho ghi với `acks=all`. Khi ISR có ba replica, ACK chờ tập ISR đó; không diễn giải `acks=all` thành “luôn chỉ chờ đúng hai máy”. Khi ISR xuống dưới hai, cấu hình này không chấp nhận ghi mới kiểu đó. [Cấu hình topic Kafka](https://kafka.apache.org/38/generated/topic_config.html), [giao thức ACK](https://kafka.apache.org/38/design/protocol/)

Nếu chỉ có hai controller voter thì đa số là hai, nên mất một voter sẽ thiếu đa số. Ba voter phù hợp với mục tiêu mất một máy trong lab ba node. [Kafka KRaft](https://kafka.apache.org/38/operations/kraft/)

Có ba broker không tự thay đổi replication factor của topic cũ. Khi demo cần kiểm tra assignment và ISR thực tế của topic, không chỉ đếm container Kafka.

### 4.4. Kafka không làm thay các thành phần nào?

Kafka không bầu PostgreSQL primary, giữ ghế thay Seat hoặc định tuyến HTTP thay Nginx. Nếu cả ba Payment dừng, Kafka không tự mở lại trang thanh toán hay hoàn tất request thanh toán đồng bộ.

Các Notification trong cùng consumer group chia nhau partition, không chủ ý gửi ba email cho một sự kiện. Outbox có thể phát lại sau lỗi, nên inbox/dedup vẫn cần thiết. Cơ chế này không bảo đảm SMTP exactly-once.

**Liên hệ demo:** KB4 thể hiện sự kiện chờ khi Notification dừng; KB3 có thể quan sát ISR và thay đổi leader partition nếu node lỗi thực sự giữ leader đó.

## 5. Redis: trạng thái truy cập nhanh và điều phối hỗ trợ

### 5.1. Vai trò trong CineMax

Trong luồng giữ ghế, Redis hỗ trợ khóa ngắn hạn theo suất/ghế:

```text
seat:<showtimeId>:<seatId>
```

`SET ... NX PX` chỉ tạo khóa nếu chưa tồn tại và gắn thời hạn. Khóa chứa giá trị nhận diện; Lua chỉ xóa khi giá trị vẫn thuộc bên đang giữ, tránh xóa nhầm khóa của request khác.

Redis Pub/Sub còn truyền sự kiện realtime giữa các Seat instance. Redis có thể phục vụ cache, nhưng cache không trở thành dữ liệu quyết định giá hoặc quyền bán ghế.

Nguồn: [hold.service.js](backend/services/seat-management/src/modules/hold/hold.service.js), [realtime publisher](backend/services/seat-management/src/modules/realtime/realtime.publisher.js).

### 5.2. Một primary và hai replica có tác dụng gì?

Primary nhận ghi; hai replica nhận bản sao để có khả năng thay thế. Khi mất một máy, cụm có thể còn một primary và một replica.

Trong cấu hình đã đối chiếu ngày 02/12/2026, Redis có:

```text
min-replicas-to-write = 1
min-replicas-max-lag = 15 giây
```

Đây là điều kiện bảo vệ ghi của Redis: primary cần ít nhất một replica đáp ứng tiêu chí lag. Nó khác quorum Sentinel. Nếu chỉ còn một Redis data node và không còn replica phù hợp, không thể kết luận node đó vẫn nhận ghi theo cấu hình trên.

Redis replication bất đồng bộ; cấu hình min-replicas không biến nó thành commit đồng bộ kiểu PostgreSQL. [Redis replication](https://redis.io/docs/latest/operate/oss_and_stack/management/replication/)

### 5.3. Redis có phải hàng rào cuối cùng chống bán trùng?

**Không.** Sau failover, một khóa đã được primary nhận có thể chưa kịp sang replica. Transaction, trạng thái, version và ràng buộc tại Seat database vẫn phải bảo vệ bất biến một ghế không bị giữ/bán trùng.

Script Redis có AOF `everysec`, nhưng lưu xuống đĩa và sao chép sang replica là hai cơ chế khác nhau. Pub/Sub cũng không phải log bền vững có offset như Kafka; sau reconnect, UI cần đọc lại trạng thái ghế.

**Liên hệ demo:** KB1 kiểm tra tranh ghế; thử Redis HA cần dừng đúng Redis primary và kiểm tra giữ ghế sau chuyển vai trò, không chỉ nhìn Redis `PING` thành công.

## 6. Sentinel: giám sát và điều phối HA cho Redis

Redis lưu dữ liệu; Sentinel theo dõi Redis và hỗ trợ thay primary. Ba Sentinel cùng hoạt động trên A/B/C.

Cấu hình dự án đặt tên cụm Redis là `cinema`, quorum Sentinel là hai. Client Redis dùng danh sách Sentinel để khám phá primary hiện tại thay vì cố định một IP.

Khi Redis primary mất:

1. Các Sentinel đánh giá tình trạng kết nối.
2. Đủ quorum để xác định primary không khả dụng.
3. Sentinel thực hiện thủ tục bầu bên điều phối failover, cần sự cho phép của đa số.
4. Replica phù hợp được nâng thành primary; các replica khác theo primary mới.
5. Client khám phá lại địa chỉ và kết nối lại.

**Quorum phát hiện lỗi và đa số cho phép failover là hai điều kiện riêng.** Với ba Sentinel, quorum hai, cả hai ngưỡng đều có thể là hai nên dễ bị nhầm là một. [Redis Sentinel](https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/)

Ba Sentinel không phải ba bản sao dữ liệu Redis. Chúng cũng không điều phối PostgreSQL, Kafka hoặc Payment. Nguồn dự án: [sentinel-start.sh](infra/multihost/sentinel-start.sh), [Redis client](backend/shared/redis.js).

## 7. etcd: nơi lưu trạng thái điều phối nhất quán

Trong CineMax, etcd lưu thông tin cụm mà Patroni sử dụng, gồm quyền leader/lease và cấu hình điều phối. Nó không lưu bảng phim, ghế, booking hoặc email như một database nghiệp vụ tổng.

Ba member etcd dùng Raft. Một leader điều phối cập nhật, các follower nhận log và tham gia đồng thuận. Cụm cần đa số cho các cập nhật nhất quán. [etcd FAQ](https://etcd.io/docs/v3.5/faq/)

Ví dụ Patroni trên B đang có quyền primary:

1. Patroni B gia hạn lease trong etcd.
2. Nếu B mất và quyền leader hết hiệu lực, node đủ điều kiện có thể tranh quyền theo trạng thái cụm.
3. etcd giúp thống nhất quyền đó; Patroni quản lý việc promote PostgreSQL.
4. HAProxy nhận biết primary qua REST API Patroni.

**etcd không sao chép transaction SQL.** Dữ liệu PostgreSQL được truyền bằng WAL. Raft của etcd thống nhất metadata điều phối, không phải bỏ phiếu cho từng lần đặt vé.

Nguồn dự án: [patroni.yml](infra/multihost/patroni.yml).

## 8. Quorum: điều kiện đủ số thành viên đồng ý

Quorum không phải một service độc lập. Với đa số của N voter:

```text
Đa số = floor(N / 2) + 1
```

| Số voter | Đa số cần có | Số voter có thể mất mà vẫn đủ đa số |
| --------: | ---------------: | --------------------------------------------: |
|         1 |                1 |                                             0 |
|         2 |                2 |                                             0 |
|         3 |                2 |                                             1 |
|         4 |                3 |                                             1 |
|         5 |                3 |                                             2 |

Bảng này áp dụng cho nhóm đồng thuận đa số với membership giữ nguyên; không phải công thức chung cho mọi cơ chế replication. [Quorum etcd](https://etcd.io/docs/v3.5/faq/)

Trong CineMax cần phân biệt:

| Nơi áp dụng  | Cần kiểm tra điều gì?                                                           |
| --------------- | ------------------------------------------------------------------------------------ |
| etcd            | Đa số hai trong ba member để điều phối nhất quán                            |
| Kafka KRaft     | Đa số controller voter cho metadata                                                |
| Kafka partition | Leader, ISR và ngưỡng min ISR cho ghi; không đồng nhất với controller quorum |
| Sentinel        | Quorum phát hiện primary lỗi và đa số cho phép failover                       |
| Redis data      | Primary/replica, lag và `min-replicas-to-write`; không phải nhóm Raft ba Redis |
| HAProxy/Nginx   | Không yêu cầu hai proxy bỏ phiếu mới được xử lý HTTP                      |

Với nhóm đồng thuận Raft, nếu mạng bị chia thành nhóm hai voter và nhóm một voter, phía có đa số mới có điều kiện tiếp tục điều phối. Với PostgreSQL do Patroni quản lý, không ép node phía thiểu số thành primary để cạnh tranh với phía còn lại. Việc cần quorum giúp ưu tiên tính nhất quán; nó không tự làm mọi request thành công khi mạng đang phân hoạch. Redis có cơ chế replication/Sentinel riêng, nên không áp máy móc bảo đảm của Raft cho mọi lần ghi Redis.

## 9. HAProxy: chọn backend còn phù hợp để nhận kết nối

CineMax dùng HAProxy cho hai đường:

| Đường            | Cách dùng                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------- |
| SQL, host port 6432 | Kiểm tra Patroni `/primary`; chuyển kết nối PostgreSQL tới primary đủ điều kiện |
| Web, host port 5174 | Ưu tiên Nginx local; hai Nginx peer được khai báo `backup`                          |

Ba HAProxy trên A/B/C có thể cùng nhận kết nối. Không có bầu HAProxy primary, không có Raft cho ba proxy và không có sao chép WAL giữa các HAProxy.

Health check giúp proxy loại backend không phù hợp rồi nhận lại khi đủ điều kiện. [HAProxy health checks](https://www.haproxy.com/documentation/haproxy-configuration-tutorials/reliability/health-checks/)

Điểm dễ nhầm: `nginx-peer ... backup` trong HAProxy A nghĩa là **backend dự phòng trong cấu hình của A**, không phải toàn bộ HAProxy B bị đặt ở chế độ standby.

HAProxy tìm PostgreSQL primary; Patroni quản lý chuyển vai trò. Khi mất kết nối giữa transaction, HAProxy không tự phát lại `COMMIT` để bảo đảm giao dịch thành công.

Nguồn dự án: [haproxy.cfg](infra/multihost/haproxy.cfg).

## 10. Nginx: phục vụ web và định tuyến HTTP tới các service

Nginx trong CineMax có các nhiệm vụ cụ thể:

- Phục vụ frontend React đã build, asset, gzip và chính sách cache phù hợp.
- Định tuyến `/api/catalog`, `/api/seats`, `/api/bookings`, `/api/payments`.
- Proxy WebSocket cho cập nhật ghế.
- Cung cấp gateway owner API nội bộ trên cổng 18082.
- Ưu tiên service cùng máy qua Docker DNS, sử dụng backend peer khi cần.

`upstream` khai báo nhóm backend; `backup` đánh dấu backend dự phòng trong nhóm. Ba Nginx không cần bầu leader. [Nginx upstream](https://nginx.org/en/docs/http/ngx_http_upstream_module.html)

Ví dụ khi Payment A/B dừng:

```text
Booking A
  → gateway Nginx A
  → không kết nối được Payment local / B
  → Payment C đang phục vụ
```

Cơ chế chuyển backend phải phân biệt kết nối chưa gửi được request với mất phản hồi sau khi đã có thể ghi dữ liệu. Cấu hình không bật retry POST mù qua `non_idempotent`; ứng dụng vẫn cần bookingId/paymentRef/idempotency key để tra cứu và phục hồi.

### Vì sao có cả HAProxy lẫn Nginx?

Hai sản phẩm có khả năng chồng lấn, không bắt buộc mọi hệ thống phải dùng cả hai. Trong dự án này, phân công là:

- HAProxy xử lý lựa chọn backend web và đường SQL dựa trên Patroni.
- Nginx phục vụ frontend, WebSocket, phân tuyến theo URL và owner API.

Phải có HA cho từng tầng quan trọng. Ba Nginx nằm sau một HAProxy duy nhất vẫn còn điểm lỗi tại proxy; ba HAProxy mà client chỉ biết IP của máy đã tắt cũng chưa tạo ra URL tự chuyển.

Nguồn: [nginx.conf.template](infra/multihost/nginx.conf.template), [ENTRY_URL.md](infra/multihost/ENTRY_URL.md).

## 11. Grafana: hiển thị để con người quan sát hệ thống

Grafana cung cấp dashboard và truy vấn nguồn dữ liệu. Trong CineMax, Prometheus thu thập/lưu metrics rồi Grafana đọc để hiển thị. Grafana không thay PostgreSQL lưu booking và không quyết định node nào trở thành primary. [Grafana data sources](https://grafana.com/docs/grafana/latest/datasources/)

Các chỉ số phục vụ demo gồm tình trạng API, Patroni primary, quorum/ISR và backlog. Cần đọc đúng chuỗi quan sát:

```text
Service / probe / exporter → Prometheus → Grafana
                                  ↓
                         Luật cảnh báo / Alertmanager
```

Grafana hiện chạy native trên Mac A, còn Prometheus, Alertmanager và exporter tập trung trên A. **Tầng giám sát này chưa HA.** Nếu A tắt thật, dashboard A có thể mất trong khi nghiệp vụ trên B/C vẫn phục vụ. Khi demo mất A, cần máy quan sát khác với website và API trạng thái còn sống.

Alertmanager hiện dùng receiver `dashboard-only`; ứng dụng có SMTP gửi vé không có nghĩa cảnh báo hạ tầng đã được gửi email/webhook ra ngoài. Dữ liệu metrics là chuỗi được scrape theo kỳ, nên dashboard có độ trễ; mất scrape phải được phân biệt với số liệu khỏe.

Nguồn: [monitoring README](infra/monitoring/README.md), [render.py](infra/monitoring/render.py).

## 12. Vì sao Kafka, Redis, HAProxy và Nginx đều được đặt trên ba máy?

**Cùng có ba bản triển khai, nhưng khác lý do và khác vai trò.**

| Thành phần | Vì sao có thêm bản sao/instance?                                                                | Hai bản có đủ trong mọi trường hợp không?                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Kafka        | Bản sao partition bảo vệ sự kiện; controller cần đa số để điều phối metadata           | Với hai controller voter, mất một sẽ thiếu đa số; min ISR và RF còn quyết định khả năng ghi                              |
| Redis        | Có dữ liệu để tiếp quản; sau mất một máy vẫn có thể còn primary và replica phù hợp | Một primary + một replica có thể dùng trong kiến trúc khác, nhưng CineMax còn ràng buộc Sentinel và min-replicas-to-write |
| HAProxy      | Mất proxy/máy này còn proxy trên máy khác; client có đường đến proxy sống             | Hai proxy có thể đủ cho mục tiêu chịu mất một proxy; ba không phải yêu cầu quorum                                         |
| Nginx        | Mất gateway/máy này vẫn có frontend/API gateway ở nơi khác; mỗi host có đường local    | Hai gateway có thể đủ trong mô hình khác; ba giúp mỗi máy CineMax có tầng web đầy đủ                                   |

Không có quy tắc “mọi phần mềm HA phải có ba node”. Số bản sao phụ thuộc yêu cầu chịu lỗi, dữ liệu, quorum, khả năng truy cập và năng lực sau sự cố.

Ví dụ riêng tầng proxy: nếu backend và cụm dữ liệu vẫn khỏe, một trong ba proxy còn sống có thể phục vụ. Nhưng khi **hai máy vật lý** của CineMax mất, chúng mang theo cả etcd, Kafka, Redis và app; một proxy sống không giải quyết được thiếu quorum hoặc thiếu replica cho ghi.

Ba container nằm cùng một laptop cũng không tạo ra ba failure domain vật lý. Mất laptop sẽ mất cả ba. Dự án phân bố A/B/C để lỗi một máy không lấy đi toàn bộ bản sao.

## 13. Một ví dụ mất máy: ai làm việc gì?

Giả sử trước lỗi: PostgreSQL primary ở B; Redis primary cũng ở B; một partition Kafka có leader ở B. Đây chỉ là ví dụ để dễ theo dõi.

Khi B tắt:

| Thành phần                | Phản ứng mong đợi khi đủ điều kiện                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Tailscale Services / entry  | Client dùng URL chung tiếp cận entry còn phục vụ                                                        |
| HAProxy/Nginx               | Chuyển các kết nối/request có thể chuyển an toàn sang backend còn sống                              |
| PostgreSQL + Patroni + etcd | Duy trì đa số etcd; promote standby PostgreSQL đủ điều kiện nếu primary đã mất                    |
| Redis + Sentinel            | Hai Sentinel còn lại có điều kiện điều phối; nâng replica phù hợp; client khám phá lại primary |
| Kafka                       | Controller điều phối partition bị ảnh hưởng; còn replica theo kịp và đủ min ISR để ghi          |
| App                         | Các instance A/C phục vụ sau hội tụ, kết nối lại và phục hồi theo ID                               |
| Grafana                     | A còn sống thì có thể quan sát; nếu chính A mất thì tầng quan sát A không còn                   |

Khi B trở lại, các thành viên phải tham gia theo trạng thái hiện hành, bắt kịp dữ liệu và được nhận lại vào tuyến phục vụ khi phù hợp. B không mặc nhiên giành lại mọi vai trò chính.

PostgreSQL hiện dùng synchronous mode, một sync standby khi khả dụng và `strict=false`; vì vậy không khẳng định mọi ACK luôn có bản sao đồng bộ. Quyền promote phụ thuộc trạng thái DCS và điều kiện an toàn. [Patroni replication modes](https://patroni.readthedocs.io/en/latest/replication_modes.html)

**Ba hệ thống leader độc lập:** Raft của etcd, controller Kafka và primary Redis/PostgreSQL không tạo thành một cuộc bầu cử chung. Một lượt tắt máy chỉ chứng minh đổi vai trò của thành phần mà máy đó thực sự đang giữ vai trò chính.

## 14. Điều kiện để HA có tác dụng thực tế

Có replica mới là một phần. Phải đồng thời có:

1. Bản sao đúng dữ liệu, đủ điều kiện tiếp quản.
2. Đường mạng và cổng truy cập được giữa các máy/container.
3. Discovery và health check cập nhật đúng backend hiện hành.
4. Client có nhiều endpoint hoặc URL chung, không phụ thuộc IP của máy đã tắt.
5. Deadline, reconnect và retry có kiểm soát; không nhân tác động của request mơ hồ.
6. Đủ quorum, ISR và replica cho từng tầng.
7. Bằng chứng giao dịch chạy được **khi thành phần lỗi vẫn đang dừng**.

Ví dụ vừa gặp trong KB2.3: Payment C vẫn phục vụ trong mạng Docker nhưng Windows không bind được host port 14004. Vì gateway A/B không tiếp cận được cổng đó nên thanh toán lỗi dù có replica. Đã chuyển publish C sang **24004:4004**, cập nhật gateway A/B/C và giữ endpoint Tailscale tương thích `C:14004 → 127.0.0.1:24004` cho công cụ cũ.

Bài học: container `running`, cấu hình có `PortBindings` hoặc web `/health=200` chưa đủ chứng minh toàn bộ luồng sẵn sàng. Phải kiểm tra đường gọi và định danh backend xử lý.

## 15. Gắn từng thành phần với kịch bản bảo vệ

| Kịch bản                     | Thành phần làm rõ                                | Bằng chứng cần nhìn                                                               |
| ------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------- |
| KB1: 20 client tranh một ghế | Seat transaction/version, Redis hỗ trợ, ba Booking | Một hold thành công, 19 conflict; đúng replica và dữ liệu ghế                |
| KB2: dừng app instance        | Nginx/gateway, replica ứng dụng                    | Instance còn lại xử lý cùng booking; log Payment theo ID                         |
| KB3: mất một máy            | Entry, proxy, Patroni/etcd, Redis/Sentinel, Kafka    | URL giữ nguyên; vai trò/ISR/quorum; vé cũ và giao dịch mới khi máy còn tắt |
| KB4: Notification dừng        | Outbox, Kafka, inbox và SMTP                        | Đã PAID trước; sau phục hồi mới gửi thư cùng booking ID                     |
| KB5: gửi lại cùng ý định | Idempotency và phục hồi                           | Cùng key/body/account trả cùng booking ID, không nhân payment                    |
| Redis HA riêng                | Redis primary/replica và Sentinel                   | Primary trước/sau, replica rejoin và giữ ghế tiếp tục được                  |

Dừng Payment A chỉ kiểm tra chuyển replica Payment; nó không kiểm tra Kafka leader hoặc PostgreSQL failover. Xem website vẫn mở cũng chưa chứng minh giữ ghế, ghi database hoặc gửi email hoạt động.

Xem thao tác chi tiết tại [DEMO.md](DEMO.md).

## 16. Các câu trả lời ngắn khi hội đồng hỏi

**Vì sao Kafka cần ba node?**

> Để có ba bản sao sự kiện theo RF3 và duy trì đa số controller khi mất một node. Trong cấu hình min ISR2, hai replica theo kịp còn lại có thể đáp ứng ghi nếu các điều kiện khác vẫn đủ.

**Redis và Kafka cùng lưu dữ liệu, sao cần cả hai?**

> Trong dự án, Redis hỗ trợ truy cập nhanh, khóa ngắn hạn và Pub/Sub; Kafka giữ sự kiện có offset cho xử lý bất đồng bộ. Vai trò khác nhau, không dùng Pub/Sub để thay log gửi thông báo.

**Redis và Sentinel khác nhau thế nào?**

> Redis giữ dữ liệu; Sentinel giám sát và điều phối chuyển primary. Ba Sentinel không phải ba bản sao dữ liệu.

**etcd có phải database tổng của năm service?**

> Không. Nó giữ metadata điều phối của Patroni. Năm database nghiệp vụ nằm trong PostgreSQL; chúng sao chép bằng WAL.

**Ai bầu PostgreSQL primary: HAProxy hay Patroni?**

> Patroni quản lý vai trò theo trạng thái và quyền trong etcd. HAProxy kiểm tra Patroni để chọn đúng đích kết nối.

**HAProxy và Nginx có hai standby không?**

> Ba instance proxy cùng có thể phục vụ. Backend peer được cấu hình backup trong từng tuyến; không có primary chung của ba proxy và không có bầu leader proxy.

**Ba node có chịu mất hai máy không?**

> Không bảo đảm cho CineMax hiện tại. etcd/Kafka có thể thiếu đa số; Redis và PostgreSQL còn các điều kiện ghi. Một app hoặc proxy còn sống chưa đủ.

**Grafana có tự phục hồi hệ thống không?**

> Grafana hiển thị quan sát. Patroni, Sentinel, Kafka và proxy thực hiện các cơ chế phục hồi tương ứng. Tầng giám sát đặt trên A hiện chưa HA.

**Có replica nghĩa là không gián đoạn và không mất dữ liệu?**

> Không tự động. Cần xét replication, quorum, dữ liệu đã ACK, lỗi đang bay và thời gian hội tụ. Phải đo trong đúng mô hình lỗi.

**Điểm nhấn của CineMax là gì?**

> Một website trên ba máy, nhiều replica ứng dụng, năm miền sở hữu dữ liệu và cơ chế chống tác động lặp. HA giữ khả năng phục vụ; transaction, version, idempotency và recovery giữ tính đúng đắn nghiệp vụ.

## 17. Chỉ mục đối chiếu

### Cấu hình và mã nguồn dự án

- [Compose multihost](infra/multihost/compose.yml): vị trí triển khai, port và cấu hình Kafka.
- [HAProxy](infra/multihost/haproxy.cfg): SQL primary check, web local/backup.
- [Nginx](infra/multihost/nginx.conf.template): gateway, HTTP/WebSocket và upstream.
- [Redis bootstrap](infra/multihost/redis-start.sh), [Sentinel bootstrap](infra/multihost/sentinel-start.sh), [Redis client](backend/shared/redis.js).
- [Patroni](infra/multihost/patroni.yml): chính sách điều phối và replication PostgreSQL; bootstrap không tự ghi đè DCS đang hoạt động.
- [Kafka producer](backend/services/booking-order/src/config/kafka.js), [Outbox](backend/shared/outbox.js): ACK, key và phát lại sự kiện.
- [Giám sát](infra/monitoring/README.md), [URL chung](infra/multihost/ENTRY_URL.md).
- [Kế hoạch multihost](docs/MULTIHOST_PLAN.md), [Demo](DEMO.md), [Sửa cổng Payment C](infra/multihost/PAYMENT_PORT_REPAIR.md).

Tài liệu nhà cung cấp được dẫn tại từng phần để giải thích cơ chế. Cấu hình triển khai và kết quả kiểm thử CineMax lấy từ mã nguồn/hồ sơ dự án, không suy ra từ việc một sản phẩm có hỗ trợ HA.
