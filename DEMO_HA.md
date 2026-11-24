# Demo HA theo trạng thái thực tế — 24/11/2026

Đối chiếu `BaoCaoTongKet.docx` với runtime `cinema-live`. Các dòng trong bảng D.1 còn ghi Redis/Kafka/proxy “chưa kích hoạt” là snapshot trước đợt triển khai mới, không phản ánh trạng thái hiện tại. Không ghi đè bản Word chủ dự án đang chỉnh sửa trong lượt đối chiếu này.

## 1. Có bao nhiêu bản dự phòng?

| Nhóm | Trạng thái tại lần kiểm tra | Cách dự phòng |
|---|---|---|
| PostgreSQL | pg-b primary; pg-a streaming, sync_standby | Một standby đồng bộ, sao chép cả năm database; strict synchronous cần một standby mới ACK ghi. |
| Redis | redis-a primary; redis-b/c replica online; ba Sentinel cùng xác nhận primary | Hai replica dữ liệu; Sentinel quorum bầu primary mới. Vai trò có thể đổi sau mỗi demo. |
| Kafka | Ba broker/controller, topic nghiệp vụ và offset có RF=3, ISR=3 | Hai bản sao theo mỗi partition; min ISR=2, producer acks=all. Các broker đều hoạt động, không phải hai máy standby toàn cục. |
| Nginx | gateway và gateway-2 cùng phục vụ | Active-active qua HAProxy; một instance lỗi thì route sang instance còn lại. |
| HAProxy | db-primary và db-primary-2 cùng chạy | 5174 và 25174 là hai endpoint web; database có 55432/55433 và client failover. Chưa có VIP tự chuyển endpoint web. |
| etcd | Ba thành viên; etcd3 leader tại thời điểm kiểm tra, hai follower | Raft quorum 2/3 phục vụ Patroni; không chứa năm database nghiệp vụ. |
| Ứng dụng | Hai Booking, hai Seat | Replica active-active; Catalog/Payment/Notification vẫn mỗi loại một instance. |

Có **một PostgreSQL standby và hai Redis replica**, tức ba node dự phòng dữ liệu theo nghĩa primary/standby. Kafka, etcd và các replica HTTP có cơ chế khác, không cộng tất cả thành một số “standby” chung. Năm nhóm hạ tầng có cấu hình dự phòng không đồng nghĩa toàn hệ thống đã HA đầu cuối.

**Giới hạn:** tất cả vẫn cùng một Docker host. PostgreSQL chỉ có hai data node; khi mất một node, chế độ strict có thể chặn ghi, kể cả sau khi standby đã lên primary. Mất cả host thì toàn bộ stack dừng. HAProxy chưa có VIP nên phải đổi sang endpoint phụ nếu proxy giữ cổng 5174 bị dừng.

## 2. Chuẩn bị (2 phút)

Chạy tại thư mục gốc dự án:

```sh
node backend/scripts/check-live.js
node backend/scripts/check-availability-live.js
node backend/scripts/backup-live.js
```

Mở hai trình duyệt tại `http://localhost:5174`, đăng nhập tài khoản thử đã có, chọn suất còn ở tương lai và ghế còn trống. Lưu một bookingId để đối chiếu sau demo. Cổng phụ là `http://localhost:25174`.

Mở terminal giám sát độc lập:

```sh
while true; do
  date '+%H:%M:%S'
  curl --max-time 3 -sS -o /dev/null -w 'HTTP %{http_code}\n' \
    http://localhost:5174/api/catalog/movies
  sleep 1
done
```

Mỗi lần chỉ dừng một thành phần, khởi động lại và chờ đồng bộ trước khi sang bài tiếp theo. Dùng `docker stop`/`docker start`, không dùng `down -v`.

## 3. Demo Nginx: giữ nguyên URL (2 phút)

Xem Nginx nào đang nhận request:

```sh
curl -sS -D - -o /dev/null http://localhost:5174/api/catalog/movies | rg -i '^HTTP|^X-Gateway'
```

Dừng một Nginx:

```sh
docker stop cinema-live-gateway-1
```

Refresh trang phim, gọi lại lệnh xem header, thử xem ghế. Kết quả cần thấy: cổng 5174 vẫn phục vụ qua gateway-2 sau thời gian health check; header X-Gateway chỉ node còn sống. Có thể có lỗi ngắn lúc chuyển tuyến; không trình bày thành zero downtime. Lần nghiệm thu trước có một mẫu unavailable rồi 11 mẫu HTTP 200.

Khôi phục:

```sh
docker start cinema-live-gateway-1
node backend/scripts/check-availability-live.js
```

Lời dẫn: “Tệp web và định tuyến được phục vụ bởi hai Nginx. Một process dừng không làm mất toàn bộ đường phục vụ HTTP.”

## 4. Demo Redis: đổi primary và tiếp tục tranh ghế (3 phút)

Xác định primary ngay trước khi dừng, không dùng tên cũ từ báo cáo:

```sh
docker exec cinema-live-sentinel-a-1 redis-cli -p 26379 SENTINEL get-master-addr-by-name cinema
```

Nếu kết quả là redis-a, thực hiện:

```sh
docker stop cinema-live-redis-a-1
```

Nếu primary là redis-b/c, thay tên container tương ứng. Gọi lại lệnh Sentinel để thấy primary đổi. Chờ node mới nhận ghi rồi thử hai trình duyệt cùng một ghế: một bên giữ thành công, bên còn lại bị từ chối. Cơ chế chốt quyền sở hữu cuối cùng vẫn là transaction/version tại Seat database, không chỉ Redis lock.

Khởi động lại đúng node đã dừng, ví dụ:

```sh
docker start cinema-live-redis-a-1
node backend/scripts/check-availability-live.js
```

Node cũ trở lại làm replica nếu Sentinel đã chọn primary khác. Lần nghiệm thu ghi nhận chuyển primary và hoàn tất bài 20 client/1 thắng/19 xung đột trong khoảng 6,77 giây tổng phép đo; số này bao gồm thao tác kiểm chứng, không phải RTO thuần của Sentinel.

## 5. Demo Kafka: một broker/controller dừng (3 phút)

Chọn và dừng một broker, ví dụ:

```sh
docker stop cinema-live-kafka-c-1
```

Thực hiện đặt vé, thanh toán trên giao diện và tra cứu lại vé. Trong cấu hình ba replica/min ISR=2, hai broker còn lại có thể tiếp tục nhận ACK khi các partition đủ ISR và quorum controller còn đa số. Nếu c vừa là controller leader, sẽ có bước bầu controller mới; nếu không thì đây là thử mất một voter/broker.

Dùng terminal host để quan sát controller và partition:

```sh
node - <<'JS'
const { Kafka, logLevel } = require('./backend/node_modules/kafkajs');
(async () => {
  const admin = new Kafka({
    brokers: ['127.0.0.1:19092','127.0.0.1:19093','127.0.0.1:19094'],
    logLevel: logLevel.NOTHING,
  }).admin();
  try {
    await admin.connect();
    console.log(JSON.stringify(await admin.describeCluster(), null, 2));
    console.log(JSON.stringify(await admin.fetchTopicMetadata({ topics: ['cinema.notifications'] }), null, 2));
  } finally { await admin.disconnect(); }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
JS
```

Cần thấy partition chuyển leader nếu cần, ISR còn ít nhất hai. Khi broker trở lại, chờ ISR về ba. Hủy/hoàn đơn thử theo nghiệp vụ để trả ghế; giữ audit.

```sh
docker start cinema-live-kafka-c-1
node backend/scripts/check-availability-live.js
```

Không dùng email nhận được làm tiêu chí: SMTP hiện chưa cấu hình. Tiêu chí là trạng thái đơn, outbox và notification trong hệ thống. Thanh toán hiện là provider mock.

## 6. Demo HAProxy: chỉ rõ giới hạn endpoint (2 phút)

Mở sẵn cả hai URL 5174 và 25174. Thực hiện:

```sh
docker stop cinema-live-db-primary-1
```

5174 có thể không truy cập được vì proxy giữ cổng đó đã dừng. Chuyển sang `http://localhost:25174`, mở danh sách phim và tạo/hủy một đơn thử. Ứng dụng có đường kết nối database qua db-primary-2.

```sh
docker start cinema-live-db-primary-1
node backend/scripts/check-availability-live.js
```

Lời dẫn: “Đã có proxy dự phòng và client DB failover. URL web chưa có VIP hoặc load balancer dự phòng bên ngoài, nên chưa tự chuyển điểm truy cập cho trình duyệt.”

## 7. Demo PostgreSQL: đổi vai trò, không hứa ghi liên tục

Xem role và trạng thái đồng bộ:

```sh
curl -sS http://127.0.0.1:18008/cluster | python3 -m json.tool
curl -sS http://127.0.0.1:18008/config | python3 -m json.tool
```

Trong cấu hình đang kiểm tra: pg-b là primary, pg-a là sync_standby; synchronous_mode=true, synchronous_mode_strict=true, synchronous_node_count=1.

Nếu chủ động dừng primary, có thể quan sát standby lên primary mới, nhưng node mới một mình vẫn thiếu standby đồng bộ nên thao tác ghi có thể chờ. Khởi động lại node cũ để nó đồng bộ theo primary mới; chờ thấy sync_standby rồi mới đặt vé lại. Giữ nguyên cấu hình strict trong demo.

Lần nghiệm thu PostgreSQL trước đo promote khoảng 19,55 giây và ghi phục hồi khoảng 22,11 giây, có khởi động lại node cũ ngay sau promote. Không dùng kết quả đó để tuyên bố có thể bỏ hẳn một trong hai PostgreSQL mà vẫn tiếp tục ghi vô thời hạn. Muốn nghiệm thu mất một host và vẫn ghi với sync, cần thêm PostgreSQL data node thứ ba, phân bố trên các host độc lập và kiểm thử chính sách promote/đồng bộ.

## 8. Bài tự động đã có

```sh
LIVE_SMOKE_ADMIN_PASSWORD=1 node backend/scripts/verify-availability-failover.js
```

Bài này chủ động ngắt Redis primary, một Nginx, HAProxy chính và một Kafka controller/broker. Nó tạo các đơn kiểm chứng, checkout bằng mock, hủy/hoàn và ghi audit; không xóa dữ liệu nghiệp vụ. Script có đường khôi phục các container đã dừng khi chạy tới phần kết thúc; để bài chạy xong rồi kiểm tra lại sức khỏe. Nó không thử mất cả host và không bao gồm PostgreSQL failover.

Kết quả mới được ghi vào `docs/verification/availability/failover.json`. Bài PostgreSQL và các số đo trước nằm riêng ở `docs/verification/live/`. Đọc model lỗi và điều kiện phục hồi thay vì chỉ nhìn passed=true.

## 9. Câu kết khi bảo vệ

“Hệ thống đã chứng minh dự phòng và phục hồi ở mức process/container, đồng thời giữ bất biến một ghế không bán trùng. Hiện còn một miền lỗi vật lý; chưa có HA toàn host, VIP đầu cuối hoặc ba PostgreSQL data node để duy trì ghi đồng bộ khi mất một node.”
