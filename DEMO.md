# Demo CineMax — hướng dẫn theo từng kịch bản

Cập nhật 30/11/2026. Dùng cho cụm một Mac A và hai Windows B/C, 15 instance ứng dụng, năm database riêng theo service.

**Cách dùng:** chuẩn bị một lần, chạy KB1 → KB2 → KB3; nếu còn thời gian, thêm KB4 và KB5. Sau mỗi lượt phải khôi phục đủ cụm trước lượt tiếp theo.

Đây là hướng dẫn thao tác và tiêu chí nghiệm thu. KB1 đã được chạy lại ngày 01/12/2026 sau sửa đường truy cập; bằng chứng nằm trong report mới nhất và bản lưu riêng từng lượt. Các bài tắt service/host phải được diễn tập, ghi đúng mô hình lỗi và đo lại thời gian phục hồi. Kết quả cũ được giữ ở [bản lưu lịch sử](docs/DEMO_HISTORY_20261130.md).

## 1. Chuẩn bị trước buổi demo

### 1.1. Các màn hình cần mở

| Màn hình | Địa chỉ / thao tác | Dùng để làm gì |
|---|---|---|
| Website chính | https://cinemax.tail411db8.ts.net | Đặt vé, thanh toán, xem vé; giữ nguyên URL trong KB3 |
| Portainer trên A | https://localhost:9443 | Chọn environment A/B/C, dừng/bật đúng container |
| Grafana trên A | http://localhost:13000/d/cinemax-multihost | Theo dõi instance, primary PostgreSQL, Kafka ISR, Redis |
| Vai trò PostgreSQL | http://100.90.1.98:18080/cluster | Xem node nào đang là leader/primary |
| Gmail của dự án/người vận hành | Hộp thư đã cấu hình nhận vé | Đối chiếu email ở KB4 |

Trong Portainer: chọn environment cần thao tác → **Containers** → lọc theo tên đầy đủ. Các container có tên dạng cinema-lan-a-payment-1. Đừng chọn toàn bộ environment vì có thể còn dự án khác.

**Tài khoản website và tài khoản Portainer là hai tài khoản riêng.** Đăng nhập website bằng tài khoản hiện hành; tài khoản admin đã được gán hộp thư nhận thông báo qua cấu hình SMTP_ADMIN_RECIPIENT. Khách hàng nhận thư qua email đăng ký của họ.

### 1.2. Đúng địa chỉ của ba máy

| Máy | IP Tailscale | URL riêng để kiểm tra | Nhóm container chính |
|---|---|---|---|
| A — Mac | 100.90.1.98 | http://100.90.1.98:5174 | cinema-lan-a |
| B — Windows | 100.89.119.61 | http://100.89.119.61:5174 | cinema-lan-b |
| C — Windows | 100.93.150.22 | http://100.93.150.22:5174 | cinema-lan-c |

Mỗi máy có năm service **catalog, seat, booking, payment, notification**. Cả ba instance của một service cùng phục vụ; không có một Payment primary và hai Payment standby. Nginx ưu tiên instance cùng máy rồi dùng instance trên máy khác khi kết nối cục bộ thất bại.

PostgreSQL có một primary và hai standby. Trong trang /cluster, **leader là primary**. Vai trò thay đổi sau failover; luôn xem trước buổi demo, không mặc định B hoặc C mãi là primary.

### 1.3. Checklist bắt đầu

1. Bật Tailscale và Docker Desktop trên cả A/B/C, giữ máy không sleep trong buổi demo.
2. Trong Portainer, kiểm tra mỗi nhóm cinema-lan có 12 container chạy, thêm một entry riêng cinema-entry-a-1 / b-1 / c-1. Start những container đã Stop ở lượt trước.
3. Trên terminal Mac A, tại thư mục dự án, chạy:

       ./start-dev.sh
       ./start-dev.sh --status

4. Chỉ bắt đầu khi đủ **15/15 API ready**, ba PostgreSQL running, đúng một primary, hai standby streaming; etcd đủ ba node healthy, Redis/Sentinel đủ quorum, Kafka ISR đủ 3 trước thử lỗi. Dashboard có thể cập nhật chậm theo chu kỳ scrape; /health web xanh chưa chứng minh đặt vé được.
5. Chuẩn bị một suất tương lai còn ghế và một tài khoản nhận được email. Đặt/thanh toán thử một đơn để chắc chắn đường nghiệp vụ hoạt động.
6. Ghi lại primary hiện tại và mã một vé đã thanh toán. Chuẩn bị đồng hồ và nơi lưu ảnh/video.
7. Tải lại trình duyệt để dùng bundle mới. Nếu dùng các URL IP khác nhau, đăng nhập trước trên từng URL vì localStorage được tách theo origin. Khi quan sát API/header, mở DevTools → Network, bật Preserve log và Disable cache; lấy request mới làm bằng chứng, tránh đọc header từ trang/asset đã cache.
8. Trước KB3, nên lưu backup năm DB hiện hành từ Mac A:

       NODE_TLS_REJECT_UNAUTHORIZED=1 node backend/scripts/backup-multihost-independent.js

   Backup được lưu trong database/backups/. Đây là dump riêng từng DB, chưa phải một snapshot nguyên tử xuyên năm DB; không dùng nó làm bằng chứng RPO=0.

**Trong lúc đang cố ý dừng thành phần:** dùng Portainer, website và lệnh **./start-dev.sh --status** để quan sát. Lệnh **./start-dev.sh** không có --status có thể bật lại container đang dừng, làm mất điều kiện thử lỗi.

Thanh toán trong các bài này là **Payment mock**, không thu tiền ngân hàng. Đơn tạo thủ công vẫn là dữ liệu nghiệp vụ trong môi trường demo và có thể ảnh hưởng dashboard. Các tài khoản thử của KB1 không dùng để chứng minh gửi email.

## 2. KB1 — 20 client cùng chọn một ghế

**Mục tiêu:** nhiều khách đi qua cả ba Booking replica nhưng chỉ một khách giữ được cùng một ghế của cùng một suất.

### Thao tác

1. Đảm bảo đã đạt checklist 15/15, không dừng service trong bài này.
2. Mở terminal trên Mac A, tại thư mục dự án, chạy một lệnh:

       ./infra/multihost/demo-20-clients.sh

3. Chờ script chuẩn bị 20 tài khoản thử. Sau đó script gửi 20 yêu cầu tạo booking gần đồng thời, với cùng showtimeId và seatId nhưng khách hàng/idempotency key khác nhau.
4. Xem bảng kết quả cuối terminal:

   | Chỉ số | Kết quả cần đạt |
   |---|---:|
   | Số client | 20 |
   | Giữ ghế thành công — HTTP 201 | 1 |
   | Xung đột — HTTP 409 | 19 |
   | Booking replica đã nhận việc | 3 |

5. Mở [report KB1](docs/verification/multihost/startup-rollout-contention.json), kiểm tra **startedAt/completedAt đúng lượt vừa chạy**, passed=true, các instance có booking-a/b/c. Chụp bảng kết quả. File chạy cũng giữ bản sao report cũ và bản riêng cho lượt mới trong docs/verification/demo-manual/.

20 client ở đây là **20 tài khoản và 20 phiên HTTP tự động**, không phải 20 tab dùng chung một tài khoản. Request được chia qua ba Booking A/B/C; không cần mở 20 trình duyệt.

Script gửi qua web gateway `A/B/C:5174` và kiểm tra header phải đúng `booking-a/b/c` cho từng client. Trước khi tạo tài khoản, nó thử cả ba tuyến; nếu gateway chuyển sang replica máy khác thì bài thử dừng, không tính là đã đi qua đủ ba máy. Chế độ chẩn đoán cổng Booking trực tiếp: `MULTIHOST_CONTENTION_TRANSPORT=direct ./infra/multihost/demo-20-clients.sh`. Chế độ này yêu cầu cổng `14003` của cả ba máy truy cập được.

Nếu báo thiếu phản hồi, xem `preflight`, `attempts`, `transportFailures` và `responsesByHost` trong report: mỗi client có máy đích, HTTP status hoặc mã lỗi kết nối. Không coi request timeout là xung đột ghế. Các lượt không đạt cũng được lưu riêng trong `docs/verification/demo-manual/`; script tra lại booking của đúng tài khoản/request key thử để dọn cả trường hợp đã ghi đơn nhưng mất phản hồi.

**Lượt kiểm chứng 01/12/2026, 22:16–22:18 (giờ Việt Nam):** 20/20 phản hồi qua ba gateway: A nhận 7/7, B nhận 7/7, C nhận 6/6; đúng `booking-a/b/c`, 1 HTTP 201 và 19 HTTP 409. Đã tìm đúng một booking fixture, hủy đơn và khóa 20 tài khoản. Lượt lỗi trước đó 14/20 được giữ tại `docs/verification/demo-manual/kb1-failed-20261201-151027.json`; cổng Booking trực tiếp `C:14003` timeout trong khi gateway `C:5174` vẫn trả từ `booking-c`. Việc sửa script không thay đổi firewall hay thuật toán giữ ghế.

### Những điều dễ hiểu nhầm

- Bài thử là **giữ/đặt chỗ trước thanh toán**, chưa chứng minh 20 người cùng trả tiền. Chỉ ghế trong cùng showtimeId mới là cùng một tồn kho.
- Script tự chọn một suất còn ghế, in phim/suất/ghế trong report; không bắt buộc luôn là A1.
- Sau kiểm tra, script **hủy đơn thử chưa thanh toán và khóa 20 tài khoản thử**. Vì vậy ghế trở lại trống là đúng. Dữ liệu/audit thử vẫn được giữ.
- Tài khoản thử dùng miền example.invalid; đừng chờ email của chúng. Luồng hủy có thể tạo thông báo cho fixture; ở KB4 hãy lọc đúng booking ID của tài khoản nhận thư thật.
- Nếu có timeout/503 hoặc ít hơn 20 phản hồi, lượt đó **chưa đạt điều kiện 1 thắng/19 xung đột**. Giữ report và kiểm tra cụm; không tính lỗi mạng thành xung đột, không lấy report cũ để trình bày.

**Câu trình bày:**

> “Hai mươi khách tạo hai mươi ý định mua khác nhau, đi qua ba instance. Redis hỗ trợ điều phối cạnh tranh; transaction, khóa, version và ràng buộc PostgreSQL bảo vệ trạng thái ghế bền vững. Kết quả chỉ có một booking giữ ghế thành công.”

**Khôi phục:** script tự xử lý đơn/tài khoản thử khi hoàn tất bình thường. Nếu báo cleanup lỗi hoặc bị đóng terminal giữa chừng, kiểm tra report và đơn thử trước khi chạy lại; hold chưa thanh toán có hạn hết hiệu lực. Không xóa bảng hoặc sửa trực tiếp trạng thái ghế.

## 3. KB2 — Một đến ba instance service bị dừng

**Mục tiêu:** replica còn sống tiếp tục phục vụ. Bài này giữ nguyên PostgreSQL, Redis, Kafka, gateway và entry.

Để buộc request đi vào gateway A rồi kiểm chứng nó chuyển sang replica khác, dùng **http://100.90.1.98:5174** cho KB2. Website vẫn hỗ trợ URL chung; URL IP ở đây giúp bài thử có đường đi rõ ràng. Không dùng URL IP của máy bị tắt trong KB3.

### KB2.1 — Dừng một Payment instance giữa luồng đặt vé

1. Trên website A, chọn phim/ghế, tạo booking và đi tới trang thanh toán có nút **Xác nhận thanh toán**. Ghi mã booking; **chưa bấm nút này**.
2. Trong Portainer environment A, tìm đúng **cinema-lan-a-payment-1** → chọn **Stop**, đợi trạng thái stopped/exited. Giữ Payment B/C chạy.
3. Trở lại chính đơn đang mở, bấm **Xác nhận thanh toán** trước khi hết hạn giữ ghế.
4. Mở **My tickets / Vé của tôi**, đối chiếu cùng booking ID có trạng thái đã thanh toán.
5. Trong Portainer B/C, mở Logs của Payment còn sống, tìm booking ID vừa ghi. Request hoàn tất mock có route /mock/complete; đối chiếu instanceId payment-b/c và outcome 200 cùng thời điểm. Chụp log request tương ứng.
6. **Start Payment A**, chờ healthy/ready; chỉ sau đó chuyển lượt tiếp theo.

**Đạt khi:** Payment A đang stopped, đơn đang giữ vẫn hoàn tất qua Payment B hoặc C, booking ID không bị thay bằng đơn mới.

**Lưu ý bằng chứng:** trình duyệt gọi Booking /pay hoặc /mock-payment rồi Booking gọi Payment nội bộ. Header X-Instance-Id của request này có thể là **booking-a**, không phải payment-b/c. Muốn xác định Payment nào xử lý, xem log Payment theo booking ID và thời điểm; đừng suy luận sai từ header Booking.

### KB2.2 — Dừng ba instance thuộc ba service khác nhau

Sau khi đủ 15/15 trở lại:

1. Trong environment A, chỉ Stop ba container:
   - cinema-lan-a-catalog-1
   - cinema-lan-a-seat-1
   - cinema-lan-a-payment-1
2. Đợi cả ba container mục tiêu stopped/exited. Giữ Booking A, gateway/HAProxy A, toàn bộ hạ tầng dữ liệu và các instance B/C chạy.
3. Trên cùng website A: tải lại phim → mở sơ đồ ghế → tạo đơn mới → thanh toán.
4. Trong DevTools → Network, xem response phim/ghế: X-Instance-Id phải thuộc catalog-b/c và seat-b/c. Với Payment, xem log B/C như KB2.1.
5. Start cả ba container A; đợi trở lại 15/15.

**Đạt khi:** ba container A vẫn stopped trong lúc thực hiện giao dịch; mỗi loại service còn hai instance phục vụ.

### KB2.3 — Dừng hai Payment instance, chỉ còn một

**Cấu hình đã sửa và kiểm chứng ngày 02/12/2026 (giờ Việt Nam):** Payment C chạy cổng **4004 trong container**, publish ra **24004 trên Windows C**. Windows C từ chối bind 14004, kể cả phép thử .NET ngoài Docker. Gateway **A/B/C đều đã được cập nhật sang C:24004**; B đã báo `nginx -t` thành công và reload. C vẫn giữ tuyến **Tailscale Serve TCP C:14004 → 127.0.0.1:24004** để tương thích các công cụ/địa chỉ cũ. Đây là chuyển tiếp riêng trong tailnet, không phải một Payment replica mới.

1. Kiểm tra Catalog, Seat, Booking, Notification, gateway và tầng dữ liệu còn hoạt động. Stop **payment A và payment B**, đợi stopped/exited; giữ **payment C** healthy.
2. Trên Mac A, chạy kiểm tra **chỉ đọc** trước khi tạo giao dịch:

       node backend/scripts/verify-payment-routing.js

   Các dòng kiểm tra phải có **HTTP 200, instance payment-c**: Payment C trực tiếp cổng 24004; gateway A/B/C; địa chỉ tương thích C:14004. Report nằm tại `docs/verification/demo-manual/payment-routing-latest.json`. Phép thử chỉ gọi readiness và tra trạng thái với mã probe, không khởi tạo hay xác nhận thanh toán.
3. Để chứng minh rõ gateway A chuyển tuyến: mở **http://100.90.1.98:5174**. Để trình diễn trải nghiệm người dùng, có thể dùng **https://cinemax.tail411db8.ts.net**; cần xem log theo booking ID vì URL chung có thể chọn entry khác.
4. Chọn suất/ghế đang mở bán, tạo một đơn mới còn thời hạn giữ ghế và ghi booking ID. Bấm xác nhận thanh toán khi A/B Payment vẫn stopped.
5. Trong log Payment C, tìm cùng booking ID, route `/mock/complete` và outcome 200. Trên trang Vé của tôi, xác nhận cùng booking ID đã thanh toán. Header của API Booking có thể vẫn là `booking-a/b/c`, nên không dùng header đó để xác định Payment xử lý.
6. Lưu bằng chứng trước khi bật lại A/B. Sau khi kết thúc bài thử, Start lại Payment A/B và kiểm tra readiness; giữ nguyên PostgreSQL/Redis/Kafka.

**Đạt khi:** Payment A/B không phục vụ, các gateway tới được `payment-c`, giao dịch giữ cùng booking ID và chỉ có một payment.

**Bằng chứng sau sửa:** [probe các đường gọi](docs/verification/demo-manual/payment-routing-latest.json) đã đạt cả năm tuyến. [Luồng qua URL chung](docs/verification/demo-manual/kb23-flow-20261202.json) đạt giữ ghế → khởi tạo payment → xác nhận mock → BOOKED/PAID → kiểm tra đúng một payment. Đơn fixture đã được hủy/hoàn và tài khoản thử đã khóa. Lượt kiểm tra đầu qua IP A đã thanh toán/hủy/hoàn thành công nhưng harness so sánh nhầm `MOCK` với `mock`; bản chưa đạt được giữ tại `kb23-flow-attempt1-20261202.json`, không thay bằng chứng thô.

**Nếu không thanh toán được:**

- Chạy probe ở bước 2 để biết lỗi nằm ở cổng C, gateway nào hoặc sai instance. `State=running` và `HostConfig.PortBindings` chưa chứng minh Windows đã publish cổng thành công.
- Với lỗi bind `forbidden by its access permissions`, kiểm tra dải cổng Windows và thử bind bằng .NET. Nếu Windows từ chối cả ngoài Docker thì mở thêm firewall đơn thuần không giải quyết được. Khi đổi host port, phải cập nhật Docker, firewall, upstream và giám sát tương ứng.
- Bộ sửa cổng: `infra/multihost/repair-payment-port.ps1` cùng `repair-payment-port.js`, chạy trên C bằng PowerShell Admin, `-HostPort 24004`. Bộ sửa giữ nguyên image/env/network, sao lưu trước thay đổi và chỉ tạo lại Payment C. `-GatewayOnly` trên B chỉ cập nhật tuyến tới C, không thay đổi Payment B.
- Tuyến tương thích được cấu hình trên **Tailscale native của Windows C** bằng `tailscale serve --bg --tcp=14004 tcp://127.0.0.1:24004`. Kiểm tra bằng `tailscale serve status`. Tuyến này hiện được giữ cho tương thích; các gateway chính đã dùng cổng mới.
- Hiện giữ tuyến tương thích trong buổi demo; probe kiểm tra cả địa chỉ cũ. Nếu về sau bỏ bằng `tailscale serve --tcp=14004 off`, phải cập nhật các công cụ còn dùng 14004 và phép kiểm tra endpoint cũ trước. Không dùng lệnh reset toàn bộ cấu hình Serve.
- Nếu đơn đã hết hold trong lúc sửa mạng, dùng đơn mới còn hạn cho lượt nghiệm thu. Không kéo dài hold hoặc ép trạng thái PAID bằng SQL.

| Tình huống | Có thể kỳ vọng tiếp tục thanh toán? |
|---|---|
| Dừng Payment A | Có, qua B/C khi các phụ thuộc sẵn sàng |
| Dừng Catalog A + Seat A + Payment A | Có, mỗi loại vẫn còn B/C |
| Dừng Payment A + Payment B | Có, còn Payment C |
| Dừng cả Payment A + B + C | Không còn instance Payment phục vụ; phải khôi phục Payment |

Không dùng Kafka để giải thích rằng cả ba Payment mất mà mọi request thanh toán đồng bộ vẫn thành công. Request đang xử lý đúng lúc lỗi có thể mất phản hồi; trước khi thử lại phải xem **cùng booking ID**, không tạo đơn mới để che kết quả chưa rõ.

**Câu trình bày:**

> “Các replica ứng dụng cùng hoạt động. Gateway định tuyến sang instance còn sống khi kết nối tới instance cục bộ thất bại. Đây là chuyển tuyến, không phải bầu leader cho Payment. Trạng thái nghiệp vụ được lưu bền vững nên không phụ thuộc bộ nhớ của một container.”

## 4. KB3 — Một máy A/B/C ngừng hoạt động

**Mục tiêu:** kiểm chứng cả tầng ứng dụng, dữ liệu và URL chung khi một máy ngừng hoạt động.

### 4.1. Chọn máy bị tắt và máy quan sát

| Máy bị tắt | Máy nên mở website để quan sát | Lưu ý |
|---|---|---|
| A | B hoặc C | Portainer/Grafana trên A cũng mất nếu A tắt thật |
| B | A hoặc C | Có thể tiếp tục dùng Portainer/Grafana A |
| C | A hoặc B | Có thể tiếp tục dùng Portainer/Grafana A |

**Không tắt hai máy cùng lúc.** Cụm ba node cần ít nhất hai node cho quorum của các thành phần tương ứng. Chọn máy đang giữ PostgreSQL primary để trình diễn failover dữ liệu rõ nhất; xác định bằng /cluster trước thử.

Nếu thời gian hạn chế, demo một máy primary trước. Muốn thử lần lượt A → B → C, phải phục hồi đủ cụm và xác định lại primary giữa các lượt.

### 4.2. Trước sự cố — làm ngay trên máy quan sát còn sống

1. Mở **https://cinemax.tail411db8.ts.net**, đăng nhập và giữ nguyên tab/URL này.
2. Tạo một đơn, thanh toán xong và ghi **booking ID, phim, ghế, trạng thái**. Đây là dữ liệu đã được ứng dụng xác nhận trước sự cố.
3. Mở /cluster trên một máy sẽ còn sống, ví dụ:
   - http://100.90.1.98:18080/cluster
   - http://100.89.119.61:18080/cluster
   - http://100.93.150.22:18080/cluster
4. Chụp primary/standby và dashboard ban đầu; ghi node lỗi dự định. Có thể mở /patroni trên từng standby để xem state=running, replication_state=streaming. Chờ các replica streaming và dữ liệu kiểm chứng theo kịp trước khi tắt.

### 4.3. Gây lỗi — chọn một cách

**Cách dễ lặp lại bằng Portainer, chỉ tác động dự án CineMax:**

1. Ở environment của máy chọn, lọc **cinema-lan-x-** tương ứng a/b/c.
2. Chọn đúng **12 container** của nhóm này → Stop.
3. Tìm riêng **cinema-entry-x-1** → Stop. Entry nằm ngoài nhóm 12 container.
4. Kiểm tra cả 13 container mục tiêu đã stopped và vẫn giữ chúng dừng trong bước tiếp theo.

Cách này mô phỏng mất app/data/entry CineMax trên một host; hệ điều hành, Docker, Tailscale host, Agent và các dự án khác còn chạy. Khi mô phỏng A theo cách này, Portainer/Grafana A có thể vẫn xem được. Không gọi đây là bằng chứng mất điện cả máy.

**Cách chứng minh máy thật ngừng hoạt động:**

Sau diễn tập ổn định bằng cách trên, chọn máy cần tắt và dùng **Shut down / Tắt máy** của hệ điều hành. Để máy đó tắt trong lúc thực hiện bước 4.4. Đây là thử mất host có kiểm soát; shutdown có thể dừng dịch vụ trật tự, chưa tương đương mất điện đột ngột. Không chỉ tắt tab trình duyệt hoặc chỉ ngắt Wi-Fi rồi gọi đó là cùng một loại lỗi; mất mạng bất đối xứng thuộc bài partition/fencing riêng.

### 4.4. Trong lúc máy lỗi vẫn đang dừng

1. Bấm giờ từ lúc gây lỗi. Giữ nguyên URL chung, thử tải lại danh mục bằng F5 nếu kết nối cũ đã hỏng.
2. Quan sát khoảng hội tụ: có thể có timeout/503 tạm thời. Không khẳng định zero downtime; đo thời gian thực tế tới khi API và giao dịch hoạt động lại.
3. Tải lại /cluster trên máy sống:
   - Nếu máy bị tắt là primary, một standby đủ điều kiện phải trở thành leader.
   - Nếu tắt standby, primary có thể giữ nguyên.
4. Mở **Vé của tôi**, đối chiếu đơn đã ghi ở bước 4.2.
5. **Khi máy lỗi còn dừng**, tạo một đơn khác và thanh toán qua cùng URL chung. Ghi booking ID mới.
6. Nếu Grafana A còn sống, quan sát:
   - 10 instance ứng dụng trên hai máy sống sẵn sàng; không cần đủ 15 trong lúc đang thử lỗi.
   - etcd còn quorum 2/3, tức còn đủ đa số để điều phối.
   - Redis còn master phục vụ; nếu mất master, Sentinel chọn master mới.
   - Kafka ISR thường từ 3 xuống 2: còn hai bản sao đang theo kịp; RF cấu hình vẫn là 3, min ISR vẫn là 2.
7. Chụp/video website, primary mới, container/máy lỗi và mã hai đơn. Nếu A tắt thật, dùng website và /cluster từ B/C; không kỳ vọng dashboard đặt trên A vẫn hoạt động.

**Đạt khi:** URL không đổi, đọc được dữ liệu kiểm chứng trước sự cố, tạo/thanh toán được đơn mới khi máy lỗi còn tắt, và các thành phần còn sống đủ điều kiện ghi.

Nếu phải đổi sang IP B/C để cứu bài demo, ghi rõ **đường IP dự phòng hoạt động**, chưa kết luận failover của URL chung đạt. Nếu chưa tạo được giao dịch trong lúc host còn dừng, chưa hoàn thành nghiệm thu KB3.

### 4.5. Bật máy trở lại

Nếu tắt máy thật: bật nguồn → đăng nhập hệ điều hành → bật Tailscale và Docker Desktop. Kiểm tra container tự lên; Start những container còn dừng.

Nếu Stop bằng Portainer, bật theo nhóm:

1. etcd của host vừa dừng.
2. pg, redis, sentinel, kafka của host đó.
3. haproxy, gateway và năm service ứng dụng.
4. entry của host đó.

Sau đó chờ:

- Trở lại 15/15 API ready.
- PostgreSQL có đúng một primary, hai standby streaming; dữ liệu theo kịp. Máy cũ có thể trở lại làm standby, không phải giành lại primary.
- Redis replica nối lại master hiện hành; Kafka ISR trở lại 3, Sentinel đủ quorum.
- Mở lại cả hai booking ID để đối chiếu.

Replica bắt kịp WAL có thể mất vài phút hoặc lâu hơn qua relay. Container Up chưa đủ chứng minh đã phục hồi. Không chạy init, xóa volume hoặc ép promote để làm dashboard xanh.

**Câu trình bày:**

> “Hai máy còn lại giữ quorum. Patroni/etcd điều phối vai trò PostgreSQL, HAProxy tìm primary, Sentinel quản lý Redis, Kafka duy trì bản sao sự kiện, còn các replica ứng dụng tiếp tục phục vụ. Khi node trở lại, nó theo dữ liệu và vai trò hiện hành của cụm.”

**Giới hạn cần nói đúng:** policy hiện có một synchronous standby khi khả dụng và synchronous_mode_strict=false. Bài này kiểm tra dữ liệu ACK đã chọn, không tự chứng minh RPO bằng 0 trong mọi tình huống. URL chung và lớp dữ liệu phải được nghiệm thu cùng nhau trong lượt mới; số đo host-loss cũ chưa thay thế bước đó.

## 5. KB4 — Notification tạm dừng, sự kiện chờ rồi email được gửi

**Nên thêm nếu còn thời gian:** bài này làm rõ vai trò Kafka và sự khác biệt giữa xử lý đồng bộ với xử lý bất đồng bộ.

1. Khôi phục đủ cụm trước bài này. Dùng tài khoản có email nhận thật, ví dụ admin đã gán SMTP_ADMIN_RECIPIENT.
2. Trong Portainer, Stop **notification A, B và C**, đợi cả ba stopped/exited. Giữ Booking, Payment, Kafka và database hoạt động.
3. Trên website, đặt/thanh toán một vé. Ghi booking ID và kiểm tra vé đã thanh toán; email tương ứng chưa được worker gửi trong lúc cả ba Notification dừng.
4. Đừng dùng sự xuất hiện của vé hoặc Outbox SENT làm bằng chứng email đã gửi. Outbox SENT chỉ là Kafka đã nhận. Tab Đối soát hiện gọi Notification nên có thể báo không tải được khi cả ba instance này dừng.
5. Start **một Notification**, chẳng hạn notification-b-1.
6. Chờ consumer xử lý sự kiện đã lưu trong Kafka. Sau đó mở Đối soát, lọc/tìm đúng booking ID, kiểm tra Notification SENT và Gmail Inbox/Spam có thư cùng mã đơn.
7. Start hai Notification còn lại, chờ đủ 15/15.

**Đạt khi:** đơn thanh toán tồn tại trong lúc Notification dừng; sau khi consumer trở lại, email cho cùng đơn được gửi mà không đặt/thanh toán lại.

**Câu trình bày:**

> “Booking ghi sự kiện vào outbox cùng transaction nghiệp vụ. Publisher đưa sự kiện vào Kafka; Notification có thể tạm ngừng rồi tiếp tục tiêu thụ. Việc gửi email được tách khỏi thời điểm khách hoàn tất thanh toán.”

Đối chiếu bằng đúng booking ID và event, tránh nhầm thư cũ. Cơ chế gửi email là at-least-once; dedup sự kiện/inbox không đồng nghĩa cam kết SMTP exactly-once trong mọi cửa sổ crash.

## 6. KB5 — Gửi lặp một yêu cầu, không sinh thêm booking

**Nên thêm để giải thích retry an toàn:** khác KB1, đây là cùng một ý định mua được gửi lại.

1. Khôi phục đủ cụm. Mở DevTools → Network → bật Preserve log.
2. Tạo một booking mới; tìm request **POST /api/bookings/create**.
3. Ghi booking ID trong response và Idempotency-Key trong request headers.
4. Nếu trình duyệt có **Replay XHR**, gửi lại chính request đó hai hoặc ba lần ngay trong cùng phiên. Giữ nguyên tài khoản, body và key.
5. Đối chiếu các response: cùng booking ID. HTTP vẫn có thể là 201; tiêu chí là không có booking/hold mới cho cùng ý định, không chỉ nhìn mã HTTP.
6. Thanh toán đúng đơn đó một lần, kiểm tra mục vé/giao dịch chỉ có một đơn tương ứng. Có thể hủy đơn thử qua giao diện sau bài nếu cần.

Nếu trình duyệt không hỗ trợ Replay XHR, bỏ phần thao tác này và trình bày cơ chế bằng mã nguồn/bằng chứng kiểm thử; không thay bằng nhiều lần bấm nút vốn bị frontend chặn, rồi kết luận server đã được thử idempotency.

**Câu trình bày:**

> “KB1 là nhiều khách cạnh tranh một tồn kho; KB5 là một khách gửi lại cùng ý định khi mạng chập chờn. Hai vấn đề cần hai lớp bảo vệ khác nhau: kiểm soát cạnh tranh và idempotency.”

## 7. Lịch demo ngắn và bằng chứng cần lưu

| Thời gian gợi ý | Kịch bản | Ảnh/bằng chứng chính |
|---|---|---|
| 2 phút | Chuẩn bị, sơ đồ ba máy và vai trò | Portainer, /cluster, URL chung |
| 2–3 phút | KB1 — 20 client | Bảng 1/19, report mới, ba Booking instance |
| 4–5 phút | KB2 — chọn 2.1 và 2.2 | Container stopped, cùng booking thanh toán, log B/C |
| 6–10 phút hoặc hơn | KB3 — một host | Host/13 container dừng, primary, URL không đổi, đơn trước/sau lỗi |
| 2–3 phút | KB4 — queue/email phục hồi | Notification dừng, vé PAID, sau đó email cùng booking ID |
| 1–2 phút | KB5 — request lặp | Key giữ nguyên, booking ID giữ nguyên |

Đây là lịch trình, không phải cam kết RTO. Nếu chỉ có 15–20 phút, chọn KB1 + KB2.1 + một lượt KB3 + KB4; diễn tập để biết thời gian rejoin thực tế. Đừng bắt đầu lượt lỗi mới khi lượt cũ chưa hồi phục.

Mỗi lượt lưu một dòng:

| Lượt | Thành phần bị dừng | Primary trước → sau | Đơn trước lỗi còn đúng? | Đơn mới khi lỗi còn dừng? | Thời gian hồi phục đo được | Đã khôi phục đủ cụm? |
|---|---|---|---|---|---|---|
| KB3 — A/B/C | Điền máy và cách gây lỗi | Điền kết quả thực | Có/Không + ID | Có/Không + ID | Tự đo | Có/Không |

Có thể lưu ảnh/video và ghi chú vào docs/verification/demo-manual/. Giữ cả lượt chưa đạt và nguyên nhân; không dùng ảnh healthy từ lượt cũ thay cho kết quả mới.

## 8. Nếu gặp lỗi trong lúc trình bày

| Hiện tượng | Cách xử lý |
|---|---|
| Website hiện nhưng API SERVICE_NOT_READY | Kiểm tra quorum, primary, dependency và đúng các node còn sống; không lấy web /health=200 làm kết luận nghiệp vụ đã sẵn sàng |
| Sau Stop, container tự chạy lại | Quan sát trạng thái thực trong Portainer; thao tác Stop để giữ lỗi, đừng chỉ kill một tiến trình có restart policy |
| Thanh toán mất phản hồi | Xem lại cùng booking ID trước khi thử lại; có thể giao dịch đã commit |
| Hold hết hạn | Xác nhận đơn cũ đã kết thúc rồi tạo đơn mới; không sửa TTL/database để làm bài nhìn thành công |
| Email chưa đến | Đối chiếu booking ID, Outbox → Kafka → Notification → SMTP; SENT của Notification mới là SMTP chấp nhận, kiểm tra thêm Spam |
| Primary chuyển nhưng web chưa phục hồi | Kiểm tra SQL proxy, gateway, entry và request mới; vai trò DB đổi chưa chứng minh toàn luồng đã sẵn sàng |
| A tắt, Portainer/Grafana không vào được | Quan sát từ B/C bằng URL chung và /cluster; hai công cụ quản trị trên A hiện không HA |
| Sau khi bật lại chỉ thấy Up/starting | Chờ /ready, streaming, Redis link và ISR3 trước lượt kế tiếp |

## 9. Ba câu trả lời để chốt phần phân tán

- **Dữ liệu nào ở nhiều nơi?** Cả năm DB được sao chép bằng WAL trên ba PostgreSQL trong một cụm HA; Kafka sao chép sự kiện; Redis có replica. Mỗi service vẫn sở hữu database riêng.
- **Có máy center bắt buộc không?** A đang đặt công cụ quản trị/giám sát, nhưng giao dịch có các instance và đường vào trên B/C. Việc Portainer/Grafana mất khi A tắt là giới hạn của tầng quản trị, cần trình bày riêng.
- **Có phải tắt service nào Kafka cũng xử lý thay không?** Gateway chuyển sang instance còn sống cho lời gọi đồng bộ; Kafka lưu/vận chuyển sự kiện đã được ghi vào pipeline. Kafka không chạy thay Payment và không tự mở trang thanh toán trong trình duyệt.

Kết thúc buổi demo: Start lại mọi thành phần đã dừng, kiểm tra đủ cụm và đối chiếu các đơn thử. Hủy/hoàn tiền qua luồng giao diện nếu cần; giữ audit, không xóa dữ liệu để che kết quả chưa đạt.

Tài liệu đối chiếu: [MULTIHOST_PLAN](docs/MULTIHOST_PLAN.md), [đánh giá hoàn thiện](docs/COMPLETION_REVIEW.md), [hiệu năng](docs/PERFORMANCE.md), [URL chung](infra/multihost/ENTRY_URL.md), [bản lưu demo và nghiệm thu cũ](docs/DEMO_HISTORY_20261130.md).
