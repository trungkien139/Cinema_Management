<style>
body, p, li, td, th { font-family: "Times New Roman", serif; font-size: 14pt; line-height: 1.5; }
h1, h2, h3, h4 { font-family: "Times New Roman", serif; font-size: 14pt; }
img { max-width: 100%; height: auto; }
</style>

# HỌC VIỆN CÔNG NGHỆ BƯU CHÍNH VIỄN THÔNG

# TÀI LIỆU PHÂN TÍCH THIẾT KẾ PHẦN MỀM

# HỆ THỐNG QUẢN LÝ RẠP VÀ ĐẶT VÉ XEM PHIM CINEMAX

**Báo cáo tổng kết xây dựng và kiểm chứng hệ thống phân tán**

Ngày lập: **24/11/2026**. Dự án: **Cinema_Management**. Nhánh triển khai: **feature/distributed-hardening**.

## MỤC LỤC

1. PHẦN I. Nghiên cứu, khảo sát yêu cầu.
   - I. Hiện trạng đơn vị
   - II. Hiện trạng thị trường về giải pháp trong và ngoài nước
   - III. Kết luận khảo sát và yêu cầu
2. PHẦN II. Nghiên cứu, phân tích thiết kế hệ thống.
   - I. Kiến trúc tổng thể và danh sách chức năng (Kiến trúc mức cao HLD)
     - 1. Thiết kế kiến trúc mức cao (High-Level Design - HLD)
     - 2. Thành phần và giao thức giao tiếp
     - 3. Danh sách chức năng phần mềm
   - II. Thiết kế chức năng phần mềm
   - III. Thiết kế cơ sở dữ liệu
3. PHẦN III. Xây dựng, phát triển hệ thống.
   - I. Mô tả công nghệ sử dụng
   - II. Mô tả giao diện hệ thống
4. PHẦN IV. Thử nghiệm và đánh giá hệ thống.
   - I. Kiểm thử hệ thống
   - II. Tổng kết triển khai và hướng phát triển
5. Phụ lục A. Từ điển dữ liệu chi tiết.
6. Phụ lục B. Hướng dẫn kiểm chứng và bàn giao.
7. Phụ lục C. Kết quả triển khai trên hệ thống đang phục vụ.
8. Phụ lục D. Thiết kế mở rộng khả dụng và độc lập dữ liệu.
9. Tài liệu tham khảo.

## DANH MỤC THUẬT NGỮ

| Thuật ngữ | Ý nghĩa trong báo cáo |
|---|---|
| Service / instance | Thành phần nghiệp vụ / một bản chạy cụ thể của thành phần đó. |
| Hold | Quyền giữ ghế có thời hạn; chưa phải vé đã thanh toán. |
| Idempotency | Gửi lại cùng yêu cầu nghiệp vụ không tạo thêm tác động tương ứng. |
| Outbox / inbox | Bản ghi phát sự kiện cùng transaction nghiệp vụ / bản ghi nhận có chống lặp. |
| Lease | Quyền xử lý công việc có thời hạn, kèm owner và điều kiện cập nhật. |
| Projection / watermark | Mô hình dữ liệu phục vụ đọc / phiên bản sự kiện đã được áp dụng. |
| ACK / RTO / RPO | Xác nhận thành công / thời gian khôi phục phục vụ / mức mất dữ liệu có thể chấp nhận. |
| HA / DCS | Khả năng sẵn sàng cao / kho điều phối trạng thái cụm và quyền leader. |
| CAS | Cập nhật có điều kiện theo phiên bản đã đọc, phát hiện ghi cạnh tranh. |

# PHẦN I. NGHIÊN CỨU, KHẢO SÁT YÊU CẦU

## I. HIỆN TRẠNG ĐƠN VỊ

### 1. Bối cảnh nghiệp vụ và phạm vi khảo sát

CineMax quản lý danh mục phim, phòng chiếu, sơ đồ ghế, lịch chiếu, đặt vé, thanh toán, kiểm vé và báo cáo vận hành. Khách hàng và quản trị viên sử dụng cùng một website. Các phiên trình duyệt là những điểm truy cập đồng thời vào cùng kho ghế; nhiều cửa sổ truy cập không đồng nghĩa đã có nhiều replica backend.

Cơ sở khảo sát của báo cáo là mã nguồn, cấu hình triển khai, tài liệu `system-review.md`, kịch bản `DEMO.md` và các bộ kiểm thử trong repository. Chưa có dữ liệu phỏng vấn một doanh nghiệp rạp phim, khảo sát mức độ hài lòng hay số liệu doanh thu sản xuất. Vì vậy, các yêu cầu tổ chức dưới đây là phạm vi nghiệp vụ của đồ án; các nhận định về khả năng phục vụ được giới hạn theo môi trường đã đo.

Ở cấu hình ban đầu của đợt củng cố, năm service được chạy bằng supervisor trong một container và dùng chung schema PostgreSQL. Mã nguồn đã có khóa Redis, version ghế, transaction, idempotency, outbox, consumer dedup và recovery. Tuy nhiên, cách triển khai chưa chứng minh được sự độc lập khi một service lỗi. Đọc bảng chéo miền, worker chạy đồng thời, đường gọi refund có callback và kết nối database mất giữa giao dịch là những điểm cần rà soát sâu.

![Hình 1. Kiến trúc triển khai ở điểm xuất phát](docs/report/assets/01-baseline.png)

### 2. Vấn đề cần giải quyết

Yêu cầu quan trọng nhất là một ghế của một suất chiếu không được bán cho hai đơn còn hiệu lực. Giá tiền phải được xác định từ nguồn quản lý lịch chiếu; trình duyệt không có quyền tự quyết định giá hoặc đánh dấu đã thanh toán. Khi mất kết nối, việc không nhận được phản hồi chưa đủ để kết luận giao dịch đã thất bại.

Nghiệp vụ cũng phải giữ được tính liên tục: Payment dừng không làm Catalog và Seat dừng theo; gửi lại request không sinh thêm booking hoặc payment; một sự kiện đến lặp không tạo thêm bản ghi thông báo; sự kiện cũ không làm dữ liệu đọc lùi phiên bản. Những kết quả không rõ từ nhà cung cấp thanh toán cần được đưa vào đối soát thay vì tự động hoàn tiền lại.

### 3. Các bên sử dụng

| Tác nhân | Nhu cầu | Giới hạn quyền |
|---|---|---|
| Khách hàng | Tìm phim, chọn suất/ghế, thanh toán, xem vé, hủy khi được phép, quản lý tài khoản. | Chỉ thao tác đơn của mình; không gọi trực tiếp API ghi ghế bằng quyền người dùng. |
| Quản trị viên | Quản lý danh mục, phòng, lịch, tài khoản; kiểm vé, báo cáo và xử lý ngoại lệ. | Phải có phiên ADMIN còn hiệu lực; xử lý refund thủ công cần bằng chứng. |
| Worker hệ thống | Phát outbox, recovery, gửi thông báo, đồng bộ projection. | Chỉ xử lý công việc đã claim; cập nhật có điều kiện theo owner/version. |
| Cổng thanh toán và SMTP | Xác nhận giao dịch, tiếp nhận thư. | Là phụ thuộc ngoài hệ thống; lỗi và ACK mơ hồ phải được xử lý riêng. |

![Hình 2. Ngữ cảnh và các tác nhân bên ngoài](docs/report/assets/02-context.png)

## II. HIỆN TRẠNG THỊ TRƯỜNG VỀ GIẢI PHÁP TRONG VÀ NGOÀI NƯỚC

Đặt vé trực tuyến đã trở thành một hình thức phục vụ phổ biến của rạp phim. Tài liệu công khai của Galaxy Cinema mô tả việc đặt vé trên website và nhận mã QR qua email. Đây là tham chiếu nghiệp vụ phù hợp cho luồng từ giao dịch trực tuyến đến nhận vé điện tử. Tài liệu công khai không đủ để xác định Galaxy sử dụng cơ chế khóa ghế, cấu trúc database hay giao thức recovery cụ thể; báo cáo không suy diễn kiến trúc nội bộ của đơn vị này. [Galaxy Cinema, hệ thống lấy vé QR](https://www.galaxycine.vn/khuyen-mai/trai-nghiem-he-thong-dat-ve-moi-tai-galaxy-cinema/).

Ở phạm vi quốc tế, Vista giới thiệu nền tảng quản lý rạp và các công cụ phục vụ bán vé, vận hành và phân tích. So với một website đặt vé đơn lẻ, cách tiếp cận này cho thấy nhu cầu kết nối thông tin giữa bán vé và vận hành rạp. Thông tin giới thiệu sản phẩm không phải bằng chứng về hiệu năng hoặc SLA trong điều kiện của đồ án, cũng không được dùng để giả định chi phí triển khai. [Vista, thông tin sản phẩm chính thức](https://vista.co/).

| Nhóm giải pháp | Điểm tham chiếu | Ý nghĩa đối với CineMax |
|---|---|---|
| Website của hệ thống rạp | Luồng đặt vé trực tuyến và nhận QR. | Người dùng cần một hành trình xuyên suốt, trạng thái đơn và vé có thể tra cứu lại. |
| Nền tảng quản lý rạp chuyên dụng | Bao quát vận hành, bán vé và dữ liệu quản trị. | Dữ liệu phòng, suất, vé, kiểm vé và báo cáo cần liên kết theo quy tắc nghiệp vụ. |
| Hệ thống tự xây trong đồ án | Chủ động thiết kế, chèn lỗi và quan sát ở từng điểm commit. | Phù hợp mục tiêu học thuật về cạnh tranh, nhất quán và phục hồi; phải tự chịu trách nhiệm kiểm chứng. |

Từ các tham chiếu trên có thể rút ra một yêu cầu thiết kế: hình thức thanh toán và giao diện lựa chọn ghế chỉ là phần người dùng nhìn thấy; chất lượng hệ thống còn nằm ở cách lưu ý định, bảo vệ quyền giữ ghế và giải quyết kết quả không rõ. Đây là nhận định phân tích phục vụ lựa chọn phạm vi, không phải kết luận rằng các giải pháp thương mại thiếu những cơ chế đó.

CineMax không đặt mục tiêu thay thế toàn bộ nền tảng vận hành rạp thương mại. Đồ án tập trung vào một website thống nhất, các service có trách nhiệm rõ và những phép thử có thể chạy lại. Các nội dung như chương trình thành viên, bán đồ ăn, thiết bị tại quầy, tích hợp kế toán và triển khai nhiều vùng chưa nằm trong phạm vi nghiệm thu.

## III. KẾT LUẬN KHẢO SÁT VÀ YÊU CẦU

Hệ thống cần đáp ứng đồng thời ba nhóm yêu cầu: đủ luồng nghiệp vụ đặt vé; bảo vệ các bất biến khi có cạnh tranh; và tạo được bằng chứng vận hành khi có lỗi. Lựa chọn cải tiến trên nền Node.js, PostgreSQL, Redis và Kafka giúp giữ các tính năng đã có, đồng thời làm rõ trách nhiệm từng thành phần.

| Mã | Yêu cầu | Tiêu chí chấp nhận |
|---|---|---|
| FR01 | Tài khoản và phân quyền | Khóa tài khoản hoặc đổi token version làm phiên cũ bị từ chối; Auth thuộc Booking. |
| FR02 | Catalog, phòng, lịch chiếu | Chọn đúng suất/phòng/giá; không sửa cấu hình được bảo vệ bởi booking hoặc hold. |
| FR03 | Đặt vé cạnh tranh | 20 request cùng ghế: một thắng, các request còn lại bị từ chối hợp lệ; xác minh đi qua cả hai replica. |
| FR04 | Thanh toán và hoàn tiền | Một payment/booking; kết quả có định danh; không xác nhận tiền hoặc refund khi chưa rõ. |
| FR05 | Vé và check-in | Chỉ vé BOOKED/PAID trong cửa sổ hợp lệ được dùng; một lần check-in thành công. |
| FR06 | Báo cáo và xử lý ngoại lệ | Tổng hợp đúng trạng thái, hiển thị thời điểm đồng bộ lịch; retry và xác minh có audit. |
| NFR01 | Cô lập lỗi | Catalog/Seat tiếp tục phục vụ khi Payment dừng; không restart liên đới các service. |
| NFR02 | Khả năng phục hồi | Cùng request key không nhân bản tác động; worker có claim/lease; lỗi không tạo vòng chờ vô hạn. |
| NFR03 | Quan sát | Correlation xuyên HTTP/Kafka, log có cấu trúc, readiness theo phụ thuộc và metrics không dùng ID làm label. |
| NFR04 | Ownership | DB từ chối role ngoài miền; thay JOIN chéo bằng API hoặc projection có phiên bản. |
| NFR05 | Failover database | Đo ACK còn lại và RTO khi dừng primary; phân biệt async/sync và giới hạn một host. |

# PHẦN II. NGHIÊN CỨU, PHÂN TÍCH THIẾT KẾ HỆ THỐNG

## I. KIẾN TRÚC TỔNG THỂ VÀ DANH SÁCH CHỨC NĂNG

### 1. Thiết kế kiến trúc mức cao (High-Level Design - HLD)

Kiến trúc mức cao (High-Level Design - HLD) mô tả cấu trúc phân tầng tổng thể, ranh giới dịch vụ và các luồng giao tiếp dữ liệu cốt lõi trong hệ thống quản lý rạp và đặt vé xem phim CineMax. Hệ thống được xây dựng theo kiến trúc Microservices phân tán kết hợp mô hình hướng sự kiện (Event-Driven Architecture), giải quyết triệt để các bài toán đặt vé đồng thời, tính nhất quán tài chính và khả năng phục hồi khi từng thành phần gặp sự cố.

![Hình 3. Sơ đồ kiến trúc mức cao của hệ thống (High-Level Design - HLD)](docs/report/assets/03-architecture.png)

Mô hình kiến trúc tổng thể được phân tách thành các phân tầng chức năng độc lập với định nghĩa và vai trò cụ thể như sau:

- **Tầng Client (Trình duyệt người dùng & Quản trị viên)**: Ứng dụng Single Page Application (SPA) phát triển trên nền tảng React 18 và Vite. Phục vụ hai nhóm tác nhân chính: Khách hàng (tra cứu lịch chiếu, chọn ghế trực quan theo thời gian thực, thanh toán và quản lý vé) và Quản trị viên (quản lý danh mục phim, phòng chiếu, suất chiếu, kiểm soát trạng thái vận hành và đối soát giao dịch). Tương tác với backend thông qua giao thức RESTful API (HTTP/JSON) cho các yêu cầu dữ liệu chuẩn và giao thức WebSocket (Socket.IO) để duy trì kết nối hai chiều nhận cập nhật sơ đồ ghế tức thời.
- **Tầng Biên mạng (Edge Layer)**: Máy chủ Nginx Gateway đóng vai trò Reverse Proxy và phục vụ tệp tĩnh (Static File Server), lắng nghe tại cổng `8080`. Nginx là điểm tiếp nhận duy nhất từ phía mạng ngoài (Single Origin), giúp loại bỏ hoàn toàn các rào cản về Cross-Origin Resource Sharing (CORS), đồng thời che giấu cấu trúc mạng nội bộ. Nginx trực tiếp phân phối tài nguyên web tĩnh và định tuyến phân tải các yêu cầu `/api/*` và `/socket.io/*` đến các microservice tương ứng trong mạng nội bộ Docker.
- **Tầng Dịch vụ nghiệp vụ (Node.js + Express Services)**: Gồm năm microservice nghiệp vụ được đóng gói độc lập trong các container riêng biệt:
  - **Seat Service (:4001)**: Quản lý sơ đồ ghế, trạng thái ghế (`AVAILABLE`, `HELD`, `BOOKED`), và kiểm soát vòng đời của phiên giữ ghế tạm thời (hold TTL). Đóng vai trò Socket.IO Server để phát tán (broadcast) sự kiện thay đổi trạng thái ghế tức thời đến tất cả các client đang theo dõi cùng suất chiếu. Tích hợp trực tiếp với Redis để thực thi khóa phân tán và lưu phiên giữ ghế.
  - **Booking Service (:4003)**: Trung tâm điều phối đơn đặt vé và xác thực người dùng (Auth JWT: Access Token và Refresh Token). Chịu trách nhiệm tạo booking, kiểm tra tính hợp lệ của suất chiếu và giá vé, điều phối giao dịch giữ ghế và khởi tạo thanh toán. Áp dụng mô hình Transactional Outbox: ghi nhận sự kiện nghiệp vụ (`outbox → event`) vào cơ sở dữ liệu trong cùng transaction với booking, bảo đảm tính tin cậy tuyệt đối khi chuyển phát sự kiện sang hàng đợi Kafka.
  - **Payment Service (:4004)**: Tiếp nhận yêu cầu thanh toán từ Booking, tạo giao dịch thanh toán, quản lý hoàn tiền (refund) và đối soát giao dịch (reconciliation). Đảm bảo tính lũy đẳng (idempotency) cho từng giao dịch; xử lý các trạng thái bất định từ cổng thanh toán. Tương tác với cổng thanh toán điện tử VNPay và cập nhật kết quả giao dịch về Booking Service.
  - **Catalog Service (:4006)**: Quản lý danh mục phim, sự kiện, rạp chiếu, phòng chiếu, lịch chiếu và chính sách giá vé. Đóng vai trò là nguồn dữ liệu chuẩn (Source of Truth) cho thông tin bán vé; cung cấp bảng báo giá snapshot kèm phiên bản giá (`priceVersion`) phục vụ kiểm soát tính toàn vẹn khi tạo đơn.
  - **Notification Service (:4005)**: Hoạt động dưới vai trò Kafka Consumer, lắng nghe các sự kiện từ topic `cinema.notifications`. Khi nhận được sự kiện thanh toán thành công hoặc hủy vé, dịch vụ thực hiện khử trùng lặp (Idempotent Consumer qua bảng inbox) và gửi email thông báo xác nhận tới khách hàng thông qua máy chủ SMTP.
- **Tầng Ngoại vi và Dịch vụ Phụ trợ (Ngoài / độc lập)**:
  - **VNPay**: Cổng thanh toán ngoại vi, giao tiếp qua HTTPS với Payment Service, hỗ trợ xác thực tính toàn vẹn giao dịch bằng chữ ký số HMAC SHA512 qua callback URL và webhook IPN.
  - **Fraud API (:8000, FastAPI + XGBoost)**: Dịch vụ trí tuệ nhân tạo độc lập phát hiện bất thường và gian lận đặt vé (phát hiện bot, hành vi gom giữ ghế bất thường). Được biểu diễn bằng **nét đứt** trên sơ đồ để thể hiện đây là thành phần chạy độc lập, chưa can thiệp trực tiếp vào luồng giao dịch đồng bộ chính nhằm bảo toàn độ trễ và tính liên tục của hệ thống lõi.
  - **SMTP Server**: Hạ tầng máy chủ thư điện tử tiếp nhận yêu cầu gửi mail xác nhận vé từ Notification Service.
- **Tầng Dữ liệu và Truyền thông điệp (Tầng dữ liệu và messaging)**:
  - **Redis 7 (:6379)**: Hệ thống lưu trữ dữ liệu in-memory tốc độ cao, đảm nhiệm ba chức năng phân tán trọng yếu: Quản lý khóa phân tán (Distributed Lock) ngăn chặn tình trạng ghi đè cạnh tranh (Race Condition) và đặt trùng ghế (Double Booking); Lưu trữ tạm thời trạng thái giữ ghế có thời hạn (Hold TTL); Đệm dữ liệu truy vấn (Query Cache) cho Catalog và kênh Pub/Sub sự kiện ghế giữa các replica của Seat Service.
  - **Apache Kafka (1 broker, :29092)**: Hàng đợi thông điệp phân tán (Distributed Streaming Event Log) bảo đảm tính bền vững và thứ tự của thông điệp theo partition key (`bookingId`). Đóng vai trò giải phóng liên kết đồng bộ giữa Booking Service và Notification Service, giúp hệ thống không bị nghẽn khi khối lượng thông báo tăng đột biến.
  - **Migrate Job (Chạy DDL một lần `schema.sql`)**: Thể hiện bằng **nét đứt**, biểu thị tác vụ khởi tạo cơ sở dữ liệu ban đầu (Init Container). Job này chỉ thực thi một lần duy nhất khi triển khai hệ thống để kiến tạo cấu trúc bảng, khóa, chỉ mục và phân quyền trên các schema của PostgreSQL, không tham gia vào chu kỳ phục vụ nghiệp vụ thường trực.
- **Cụm Cơ sở dữ liệu độ sẵn sàng cao (PostgreSQL HA · Patroni + etcd)**:
  - **HAProxy (:5432)**: Bộ cân bằng tải và điểm truy cập cơ sở dữ liệu duy nhất cho cả 4 dịch vụ nghiệp vụ (Catalog, Seat, Booking, Payment) và Migrate Job. HAProxy định kỳ thăm dò trạng thái qua REST API của Patroni (cổng 8008, endpoint `/primary`) để luôn định tuyến các thao tác ghi/đọc chính xác đến node Primary hiện hành.
  - **Primary Node (Patroni · Ghi + Đọc)**: Instance PostgreSQL đang nắm quyền lãnh đạo cụm (Master/Leader), tiếp nhận và thực thi các giao dịch ACID từ ứng dụng. Trạng thái Leader được duy trì liên tục qua cơ chế Lease và đồng thuận đa số (Quorum 2/3) của cụm etcd. Dữ liệu thay đổi được sao chép lập tức sang node dự phòng thông qua cơ chế Streaming Replication (WAL log).
  - **Replica Node (Patroni · Dự phòng)**: Instance PostgreSQL hoạt động ở chế độ Standby, nhận luồng WAL từ Primary để duy trì trạng thái đồng bộ dữ liệu. Khi node Primary gặp sự cố, Patroni cùng etcd sẽ tự động kích hoạt tiến trình failover, bầu chọn node Replica này thăng cấp thành Primary mới, đảm bảo tính sẵn sàng cao mà không cần can thiệp thủ công.
- **Quy ước thể hiện trên sơ đồ**:
  - **Đường nét liền (Solid line)**: Các luồng giao tiếp đồng bộ (HTTP/REST, WebSocket, TCP SQL) hoặc bất đồng bộ (Kafka Event) đang vận hành trực tiếp trong luồng nghiệp vụ chuẩn của hệ thống.
  - **Đường nét đứt (Dashed line)**: Các thành phần độc lập trong lộ trình mở rộng (Fraud API) hoặc các tác vụ chỉ kích hoạt một lần duy nhất trong vòng đời triển khai (Migrate Job).

Deployment đang phục vụ dùng project cinema-live: năm schema/role trên cùng database PostgreSQL HA, hai node Patroni, DCS quorum và endpoint primary. Ngoài deployment hiện hành, repository giữ các profile fixture riêng cho kiểm thử và cấu hình legacy schema public. Ownership và HA đã được kết hợp, chuyển dữ liệu thực và nghiệm thu trên stack đang phục vụ ngày 24/11/2026; xem Phụ lục C.

### 2. Thành phần và giao thức giao tiếp

| Nguồn → đích | Giao thức và dữ liệu | Vai trò và điều kiện an toàn |
|---|---|---|
| Trình duyệt → Nginx | HTTP/JSON, JWT Bearer; WebSocket Upgrade cho Socket.IO. | Một origin cho web/API/checkout; TLS chưa được nghiệm thu trong profile local. |
| Nginx → API | HTTP/1.1 qua Docker DNS; Catalog 4006, Seat 4001, Booking 4003, Payment 4004. | Phân phối request; không retry POST mù sau tác động chưa rõ. |
| Booking → Catalog | POST JSON offer; showtimeId/seatIds → snapshot, priceVersion, expiry. | Giá và cấu hình do Catalog quản lý. |
| Booking → Seat | POST JSON hold/confirm/release; secret nội bộ, correlation và định danh. | Quyền giữ ghế và xác nhận nhóm thuộc Seat. |
| Booking → Payment | POST JSON initiate/refund/reconcile/state. | Một payment/booking; refund mơ hồ phải REVIEW. |
| Payment → Booking | POST JSON booking-context/payment-confirm/payment-outcome. | Đọc ngữ cảnh hoặc ghi kết quả có kiểm tra user, amount, paymentRef và trạng thái. |
| Booking → Notification | POST JSON list/retry bằng secret nội bộ. | Review và gửi lại thông báo qua owner, không đọc/ghi bảng Notification trực tiếp. |
| Catalog → Booking/Seat | POST JSON introspection/sales-guard. | Giữ hiệu lực khóa tài khoản, kiểm tra history/hold trước sửa lịch hoặc phòng. |
| Seat → Catalog | POST JSON offer. | Kiểm tra lại quote dưới khóa transaction điều phối bán. |
| Service → PostgreSQL | PostgreSQL wire protocol/TCP 5432; pool hữu hạn. | SQL transaction, unique constraint, version và advisory lock. |
| Seat/Catalog → Redis | RESP/TCP 6379; Pub/Sub cho realtime. | Redis hỗ trợ khóa/cache/phát tin; không thay PostgreSQL làm nguồn sự thật. |
| Booking → Kafka → Notification | Kafka protocol/TCP 29092 nội mạng; envelope JSON. | Outbox, broker ACK, consumer group và dedup. |
| Catalog → Booking projection | Feed sự kiện được pull qua HTTP, cursor version. | Event log bền vững; cập nhật watermark cùng transaction projection. |
| Notification → SMTP | SMTP, tùy cấu hình transport. | Chỉ ghi SENT khi có recipient được chấp nhận; ACK mất vẫn có thể gửi thư lặp. |
| Payment ↔ VNPay | HTTPS, tham số có chữ ký và callback Return/IPN. | Có triển khai kiểm tra chữ ký; chưa nghiệm thu merchant thực tế. |
| HAProxy → Patroni | HTTP GET /primary, cổng 8008. | Chỉ chọn node đang là primary. |
| PostgreSQL primary → standby | Streaming replication WAL. | Chế độ async hoặc synchronous; ACK và khả dụng có đánh đổi khác nhau. |
| Patroni → etcd | etcd v3 API, nội mạng 2379; peer etcd 2380. | Leader lease và quorum 2/3; chưa nghiệm thu network partition nhiều host. |

API nội bộ có deadline, giới hạn socket và truyền correlation header. Shared secret hiện là biện pháp xác thực nội bộ; chưa có mTLS hoặc danh tính riêng cho từng service. Docker DNS giải quyết địa chỉ trong mạng container, không sử dụng localhost để gọi một container khác.

### 3. Danh sách chức năng phần mềm

| TT | Module / Use case | Giao dịch chính | Tác nhân |
|---|---|---|---|
| 1 | UC01 – Tài khoản và phiên | Đăng ký, đăng nhập, refresh, logout, đổi/reset mật khẩu, hồ sơ/avatar, khóa/mở user. | Khách hàng, ADMIN |
| 2 | UC02 – Khám phá Catalog | Xem phim/sự kiện, tìm phim, xem chi tiết, suất chiếu và sơ đồ ghế. | Khách hàng |
| 3 | UC03 – Quản lý phim | Thêm, sửa, ẩn phim và quản lý metadata hiện có. | ADMIN |
| 4 | UC04 – Quản lý phòng | Tạo/sửa phòng, sơ đồ ghế, trạng thái hoạt động. | ADMIN |
| 5 | UC05 – Quản lý suất | Tạo/sửa/ẩn suất, kiểm tra thời gian, giá và trùng lịch phòng. | ADMIN |
| 6 | UC06 – Giữ ghế và tạo đơn | Lấy quote, hold từng ghế, lưu snapshot, replay theo key. | Khách hàng, Booking, Seat |
| 7 | UC07 – Thanh toán | Initiate, checkout, callback/complete và đối soát kết quả. | Khách hàng, Payment |
| 8 | UC08 – Vé của tôi | Tra cứu đơn, trạng thái và QR của vé đã thanh toán. | Khách hàng |
| 9 | UC09 – Hủy và hoàn tiền | Kiểm tra điều kiện, claim hủy, refund, release và phát sự kiện. | Khách hàng, Payment |
| 10 | UC10 – Kiểm vé | Tra QR/bookingId, kiểm tra cửa sổ, ghi một lần check-in và lịch sử quét. | ADMIN |
| 11 | UC11 – Báo cáo | Lọc theo ngày chiếu/phim/phòng, doanh thu, refund và ghế bán. | ADMIN |
| 12 | UC12 – Xử lý ngoại lệ | Xem recovery/outbox/payment/notification, retry, xác minh refund. | ADMIN |
| 13 | UC13 – Sự kiện và thông báo | Dispatch outbox, nhận/dedup, retry/backoff và gửi SMTP. | Worker |
| 14 | UC14 – Projection và phục hồi | Đồng bộ/replay báo cáo; reconcile giao dịch treo; quản lý lease. | Worker, người vận hành |

![Hình 4. Các use case và tác nhân](docs/report/assets/06-usecases.png)

## II. THIẾT KẾ CHỨC NĂNG PHẦN MỀM

### 1. UC01 – Tài khoản, phân quyền và hiệu lực phiên

**Tác nhân chính:** khách hàng hoặc ADMIN. **Tác nhân phụ:** Booking/Auth, PostgreSQL và SMTP đối với reset mật khẩu. **Tiền điều kiện:** thông tin đầu vào hợp lệ; chức năng quản trị yêu cầu token ADMIN còn hiệu lực. **Hậu điều kiện:** tài khoản/phiên được tạo hoặc thay đổi đúng quyền; token bị thu hồi không được sử dụng tiếp theo quy tắc token version.

| Giao dịch | Luồng xử lý và kết quả | Ngoại lệ / yêu cầu phi chức năng |
|---|---|---|
| Đăng ký / đăng nhập | Kiểm tra định danh, mật khẩu, active; trả access/refresh và thông tin user. | Không nâng quyền từ dữ liệu role do khách gửi; đăng ký ADMIN cần secret cấu hình. |
| Refresh | Tra token hash, hạn, revoked/version; rotation trong transaction. | Token bị dùng lại/thu hồi không cấp phiên mới; frontend gom các refresh đồng thời. |
| Đổi/reset mật khẩu | Xác minh điều kiện, đổi hash và version, vô hiệu phiên cũ theo hợp đồng. | Token reset có thời hạn; gửi thư reset chưa đi qua outbox nghiệp vụ. |
| Hồ sơ/avatar | User sửa thông tin được phép của mình. | Không cho sửa role hoặc trạng thái tài khoản qua API hồ sơ. |
| Khóa/mở tài khoản | ADMIN thay active và hiệu lực phiên. | Catalog introspect qua Booking trong mode ownership; không đọc bảng users chéo miền. |
| Logout | Thu hồi refresh token. | Chưa có cơ chế thu hồi riêng từng access token ngay lập tức theo thiết bị. |

JWT dùng `sub`, `role`, `ver`. Kiểm tra chữ ký là bước đầu; hiệu lực tài khoản và token version vẫn được đối chiếu với nguồn Auth. Khi Auth không sẵn sàng, Catalog trả lỗi có kiểm soát thay vì tự cho phép thao tác quản trị bằng dữ liệu cũ.

### 2. UC02–UC05 – Catalog, phòng và suất chiếu

**Tác nhân chính:** khách hàng khi xem; ADMIN khi ghi. **Tiền điều kiện:** ADMIN hợp lệ, phim/phòng tồn tại; suất được mở bán phải có giá dương và khoảng thời gian hợp lệ. **Hậu điều kiện:** dữ liệu Catalog được lưu, cache revision tăng; ở mode ownership, sự kiện snapshot được ghi cùng transaction nguồn.

| Giao dịch | Luồng chính | Ngoại lệ và ràng buộc |
|---|---|---|
| Xem phim/suất/ghế | Đọc danh mục; lọc suất còn mở, phim/phòng active; tải snapshot ghế từ Seat. | Redis cache lỗi có thể đọc PostgreSQL; quyết định bán luôn kiểm tra nguồn hiện hành. |
| Thêm/sửa/ẩn phim | Kiểm tra trường bắt buộc, ghi metadata/trạng thái; ẩn thay vì phá lịch sử. | Không xóa dữ liệu lịch sử để làm danh mục đẹp hơn. |
| Tạo/sửa phòng | Kiểm tra nhãn ghế, không lặp; lưu phòng và sơ đồ cùng transaction. | Sơ đồ có history được bảo vệ; hỏi guard owner trước sửa. |
| Tạo/sửa suất | Kiểm tra phim/phòng, thời gian, giá; khóa phòng để chống lịch chồng nhau. | Từ chối đổi cấu hình có booking/hold bảo vệ; owner API lỗi thì không tiếp tục sửa. |
| Đóng/mở bán | Thay trạng thái active của suất; cấp quote mới theo cấu hình hiện tại. | Đóng bán chặn yêu cầu mới; hold hợp lệ đã cấp vẫn được xử lý theo giao thức hiện có. |

Trong profile cùng cluster, Catalog và Seat phối hợp bằng advisory transaction lock `catalog:sales`. Seat kiểm tra lại offer và ghi hold dưới chính transaction giữ khóa; Catalog sửa suất/phòng cũng giữ khóa này. API guard chỉ đọc dữ liệu owner, không lấy lại khóa điều phối, tránh tạo callback chờ chính khóa đang giữ.

Các lần chờ khóa tại Seat dùng try-lock rồi rollback/release connection trước khi chờ tiếp. Nhờ vậy, request đang chờ không giữ hết query pool làm API guard không còn kết nối để đọc. Lời gọi owner trong transaction điều phối có deadline; đây là đánh đổi có chủ ý của giai đoạn dùng chung PostgreSQL. Khi chuyển sang các cluster độc lập, cơ chế này phải được thay bằng giao thức đóng bán/fencing bền vững giữa các miền.

![Hình 5. Hoạt động quản trị lịch, kiểm vé và đối soát](docs/report/assets/17-admin-activity.png)

### 3. UC06 – Giữ ghế và tạo đơn

**Tác nhân chính:** khách hàng. **Tác nhân phụ:** Booking, Catalog, Seat, Redis và PostgreSQL. **Tiền điều kiện:** phiên hợp lệ, suất mở bán, danh sách ghế không lặp và thuộc phòng. **Hậu điều kiện thành công:** một booking PENDING_PAYMENT lưu đúng snapshot cùng các hold hợp lệ. **Hậu điều kiện thất bại:** không xác nhận bán; các hold lấy được trước lỗi được bù trừ khi kết quả ghi đơn đã được xác định.

1. Booking kiểm tra Idempotency-Key theo user và request hash. Key cùng nội dung trả booking cũ; key khác nội dung bị từ chối.
2. Catalog cấp snapshot, giá, fingerprint `priceVersion` và quote có hạn 30 giây. Fingerprint phản ánh version suất, thời gian, giá, phòng và sơ đồ ghế.
3. Booking gọi Seat giữ từng ghế, truyền quote và định danh giữ ghế. Seat kiểm tra lại dưới khóa transaction điều phối; quote cũ/hết hạn bị từ chối.
4. Redis NX hạn chế cạnh tranh ngắn hạn. PostgreSQL unique key `(showtime_id, seat_id)`, version và transaction bảo vệ trạng thái bền vững.
5. Booking lưu stable bookingId, các hold, giá và snapshot phim/phòng/thời gian. Nếu mất ACK INSERT, tra lại ID trước khi giải phóng hold. DB vẫn không đọc được thì trả kết quả chưa rõ và yêu cầu retry cùng key.

Giữ nhiều ghế được thực hiện theo chuỗi lời gọi, có bù trừ khi lỗi; đó không phải transaction phân tán atomic của toàn bộ bước hold. Xác nhận nhóm hold tại Seat là một SQL transaction riêng: nếu một ghế không đủ điều kiện, cả nhóm không được xác nhận một phần.

![Hình 6. Hoạt động tạo đơn và xử lý ACK chưa rõ](docs/report/assets/10-activity.png)

![Hình 7. Trình tự lấy quote, giữ ghế và lưu booking](docs/report/assets/07-create.png)

### 4. UC07 – Thanh toán

**Tác nhân chính:** khách hàng và cổng thanh toán. **Tiền điều kiện:** booking của user, còn hạn giữ, trạng thái cho phép trả tiền. **Hậu điều kiện:** chỉ có một payment cho booking; đơn BOOKED/PAID chỉ xuất hiện sau khi kết quả thanh toán được chấp nhận và nhóm ghế đã được xác nhận.

Booking claim PAYING rồi gọi Payment initiate. Payment đọc booking-context qua owner API trong mode ownership; không JOIN trực tiếp Booking. Số tiền, chủ đơn và trạng thái phải phù hợp. Unique booking_id ở miền Payment hạn chế tạo giao dịch trùng.

Với provider mock, trang checkout giữ lựa chọn QR/thẻ và có thao tác xác nhận/hủy. Đây là dữ liệu thanh toán kiểm thử, không thực hiện chuyển tiền ngân hàng. Với VNPay, mã nguồn có tạo URL ký, xác minh Return/IPN và xử lý outcome; môi trường merchant thật chưa được nghiệm thu. Hai phạm vi này được phân biệt trong đánh giá mặc dù giao diện dùng nhãn “Thanh toán”.

Payment callback Booking theo paymentRef; Booking kiểm tra amount/user/state, yêu cầu Seat confirm nhóm hold, rồi commit trạng thái đơn cùng outbox. Nếu Payment mất response sau khi Booking commit, recovery tra trạng thái và reconcile theo định danh; không tạo lần thu tiền mới chỉ vì chưa nhận được phản hồi.

![Hình 8. Trình tự thanh toán và xác nhận vé](docs/report/assets/08-payment.png)

### 5. UC08–UC09 – Vé, hủy và hoàn tiền

**Tác nhân chính:** khách hàng. **Tiền điều kiện:** đơn thuộc user; hủy vé BOOKED chỉ khi chưa check-in và chưa tới giờ chiếu. **Hậu điều kiện:** vé đã trả tiền có thể tra cứu lại; hủy hoàn tất chỉ sau khi refund/release được xác nhận.

Trang “My tickets” lấy trạng thái từ Booking; QR chỉ là định danh để tra cứu đơn, không phải bằng chứng độc lập thay cho kiểm tra trạng thái. Đơn chưa trả tiền không được trình bày như vé hợp lệ.

Luồng hủy claim CANCELLING trong khóa ngắn, sau đó nhả booking lock trước lời gọi refund. Payment có thể callback Booking mà không chờ chính khóa do Booking đang giữ. Sau khi refund được xác nhận, Booking lưu kết quả, giải phóng ghế theo hold gốc và commit CANCELLED cùng outbox.

Timeout hoàn tiền không đồng nghĩa nhà cung cấp chưa xử lý. Refund có trạng thái trung gian và tham chiếu bền vững; REVIEW yêu cầu đối soát hoặc bằng chứng xác minh. Các retry không được phát sinh một yêu cầu hoàn tiền mới không có kiểm soát.

![Hình 9. Trình tự hủy và hoàn tiền](docs/report/assets/09-refund.png)

### 6. UC10 – Kiểm vé

**Tác nhân chính:** ADMIN. **Tiền điều kiện:** token ADMIN hợp lệ, có bookingId/QR. **Hậu điều kiện:** một lần chấp nhận check-in; mọi lần quét đều được audit theo kết quả.

Booking kiểm tra BOOKED/PAID, chưa check-in, thời gian từ 60 phút trước giờ chiếu đến khi kết thúc suất. Trong mode ownership, thời gian được lấy từ snapshot của Booking. Khóa nghiệp vụ và transaction bảo vệ việc kiểm tra/cập nhật đồng thời. QR không tồn tại, vé đã dùng, chưa trả tiền hoặc ngoài cửa sổ bị từ chối. `ticket_scans.booking_id` giữ nguyên định danh quét để ghi được cả QR không tồn tại; không đặt FK khiến thao tác audit này thất bại.

### 7. UC11 – Báo cáo vận hành

**Tác nhân chính:** ADMIN. **Tiền điều kiện:** bộ lọc ngày/phim/phòng hợp lệ. **Hậu điều kiện:** trả tổng hợp và tối đa 500 dòng chi tiết, kèm trạng thái đồng bộ lịch trong mode ownership.

Doanh thu được tổng hợp từ đơn BOOKED/PAID; tiền hoàn từ trạng thái REFUNDED; số ghế bán tính trên các đơn đủ điều kiện. Ngày lọc là ngày chiếu theo `Asia/Ho_Chi_Minh`, không phải ngày ngân hàng nhận tiền. Vì thế đây là báo cáo vận hành, chưa phải sổ kế toán hay báo cáo dòng tiền.

Mode ownership dùng `reporting_sessions` trong miền Booking thay JOIN bảng Catalog. Catalog lưu event có sequence và snapshot, worker pull mỗi 5 giây. Upsert chỉ nhận version mới hơn; offset và dữ liệu được commit cùng transaction. Watermark và syncedAt cho biết dữ liệu Catalog đã được áp dụng đến đâu. Phần đơn trong báo cáo vẫn được tổng hợp từ dữ liệu Booking hiện hành; toàn bộ báo cáo không phải snapshot phân tán tại một thời điểm duy nhất.

Replay tải đủ feed trước khi thay dữ liệu đọc rồi publish trong transaction. Fetch lỗi hoặc vượt giới hạn 20.000 event không được xóa báo cáo đang có. Thứ tự kết quả có tie-break showtimeId để so sánh ổn định khi nhiều suất cùng giờ.

![Hình 10. Nguồn sự kiện, projection và replay báo cáo](docs/report/assets/14-projection.png)

### 8. UC12–UC14 – Ngoại lệ, recovery và thông báo

**Tác nhân chính:** worker hoặc ADMIN. **Tiền điều kiện:** có công việc pending/đủ tuổi xử lý, hoặc thao tác quản trị hợp lệ. **Hậu điều kiện:** công việc hội tụ sang DONE/SENT hoặc được đưa REVIEW/DEAD có nguyên nhân, không retry vô hạn.

| Giao dịch | Thiết kế | Điều kiện dừng / xử lý ngoại lệ |
|---|---|---|
| Recovery booking | Chọn candidate, claim lease owner/until, đọc trạng thái Payment và reconcile. | Worker khác không claim lại cùng phiên bản đang xử lý; sau ngưỡng lỗi chuyển REVIEW. |
| Dispatch outbox | SKIP LOCKED và lease trong transaction ngắn; publish ngoài transaction. | Mất ACK có thể phát lại; cập nhật SENT có điều kiện lease owner. |
| Nhận sự kiện | EventId chống lặp, aggregateVersion chống dữ liệu cũ đến sau. | Bỏ qua event đã xử lý/cũ; event sai cấu trúc được lưu lỗi. |
| SMTP delivery | Claim ngắn, gọi transport ngoài transaction, ghi accepted/error. | Retry/backoff hữu hạn; chưa cấu hình SMTP không được giả SENT. |
| Admin retry | Gửi lại outbox/notification hoặc công việc phục hồi đúng owner. | Không thay kết quả tiền bằng nút retry chung. |
| Xác minh refund | Payment ghi kết quả và payment_attempts có evidence/adminId; Booking cập nhật và tiếp tục release. | Không nhận chứng từ rỗng; kết quả nhà cung cấp chưa rõ vẫn cần đối soát. |

PROCESSING quá tuổi nhưng không có kết quả/ý định bền vững được chuyển sang REVIEW; Booking chuyển PAYMENT_REVIEW và giữ tiền ở trạng thái chưa xác nhận. Nhánh này không polling vô hạn và không tự gán PAID.

Event envelope chứa eventId, eventType, aggregateId, aggregateVersion, schemaVersion, correlationId và causationId; giữ các trường tương thích đang dùng. Booking commit outbox cùng transaction nghiệp vụ. Notification ghi inbox trước khi commit Kafka offset. Cơ chế này hướng đến tác động idempotent, không tuyên bố truyền tin exactly-once toàn hệ thống; đặc biệt SMTP có thể đã nhận thư trước khi client mất ACK.

![Hình 11. Outbox, Kafka và nhận thông báo](docs/report/assets/13-events.png)

![Hình 12. Claim và phục hồi qua Payment owner](docs/report/assets/15-recovery.png)

### 9. Trạng thái và bất biến xuyên service

![Hình 13. Vòng đời booking](docs/report/assets/11-booking-state.png)

![Hình 14. Trạng thái Payment và vòng đời Seat/hold](docs/report/assets/12-payment-hold-state.png)

| Bất biến | Nơi thực thi | Giới hạn cần hiểu |
|---|---|---|
| Một trạng thái ghế cho một suất/ghế | Unique key và version tại Seat. | Redis lock chỉ là lớp hỗ trợ, không phải bằng chứng duy nhất. |
| Một payment cho một booking | Unique booking_id tại Payment và kiểm tra request. | Không thay thế đối soát tiền với merchant. |
| Replay booking không sinh đơn mới | User/key, request hash và stable bookingId. | Client phải giữ nguyên key cho cùng ý định. |
| Confirm nhóm không một phần | Transaction trong Seat. | Toàn bộ chuỗi Booking–Payment–Seat vẫn là giao thức phục hồi nhiều bước. |
| Đơn và sự kiện không tách rời commit | Transaction Booking + outbox. | Publish có thể trễ/lặp, consumer phải dedup. |
| Dữ liệu đọc không lùi phiên bản | Version của aggregate và projection. | Projection có độ trễ; cần xem watermark. |
| Không dùng một vé hai lần | Kiểm tra/cập nhật check-in dưới khóa và transaction. | Chưa có thiết bị kiểm vé offline độc lập. |

## III. THIẾT KẾ CƠ SỞ DỮ LIỆU

### 1. Các cơ sở dữ liệu và quyền sở hữu

Deployment hiện hành đã chuyển 23 bảng nghiệp vụ/kỹ thuật vào năm schema với năm role trên database cinema_management trong cụm PostgreSQL HA. Cấu hình public được giữ cho legacy và fixture. Đây là biên quyền truy cập trên cùng cluster, chưa phải năm database hoặc năm failure domain độc lập. Bảng legacy `holds`, nếu có, được xếp vào Seat; không được tạo lại chỉ để tăng số lượng bảng.

![Hình 15. Schema, role và đường trao đổi dữ liệu](docs/report/assets/04-ownership.png)

| Schema | Role runtime | Bảng do miền quản lý |
|---|---|---|
| catalog | cinema_catalog | movies, events, rooms, room_seats, showtimes, catalog_revision, catalog_imports, catalog_events. |
| seat | cinema_seat | seats, seat_holds. |
| booking | cinema_booking | users, refresh_tokens, bookings, outbox, recovery_jobs, ticket_scans, reporting_sessions, projection_offsets. |
| payment | cinema_payment | payments, payment_attempts. |
| notification | cinema_notification | notifications, notification_aggregates, notification_errors. |

Role runtime có quyền DML/sequence trong schema của mình; không sở hữu quyền DDL và không có grant bảng ngoài miền. Migration dùng đặc quyền riêng, có journal từng miền. Không dùng view xuyên schema để duy trì JOIN chéo dưới một tên khác. Foreign key nội miền được giữ; tham chiếu liên miền trở thành định danh logic, hợp đồng API/event và quy tắc reconcile.

### 2. Mô hình quan hệ

![Hình 16. ERD tổng quan và tham chiếu logic liên miền](docs/report/assets/16-erd.png)

Đường quan hệ logic liên miền không phải FK đang cưỡng chế trong profile ownership. Chẳng hạn booking giữ showtimeId và snapshot Catalog; Payment giữ bookingId nhưng xác minh qua Booking API. Việc này làm rõ owner, đồng thời chuyển trách nhiệm xử lý thiếu/trễ dữ liệu sang giao thức ứng dụng. Không thể chỉ gỡ FK rồi mặc nhiên coi các ràng buộc nghiệp vụ đã được bảo đảm.

![Hình 17. ERD chi tiết Catalog](docs/report/assets/18-erd-catalog.png)

![Hình 18. ERD chi tiết Booking/Auth và mô hình đọc](docs/report/assets/19-erd-booking.png)

![Hình 19. ERD Seat, Payment và Notification](docs/report/assets/20-erd-seat-payment-notification.png)

### 3. Thiết kế lưu trữ và chỉ mục

Các định danh nghiệp vụ như bookingId/paymentRef/holdId được giữ bền vững để truy vấn lại kết quả. Các cột trạng thái có CHECK phù hợp vòng đời, số tiền dương và các unique key phục vụ idempotency. Chỉ mục theo user/thời gian, suất, hạn hold, công việc pending và tham chiếu thanh toán hỗ trợ các đường truy vấn chính. Sự tồn tại của chỉ mục chưa đủ để kết luận đáp ứng tải sản xuất; còn cần phân tích kế hoạch truy vấn và tải dài hạn.

Snapshot Booking lưu thời gian suất, phim/phòng và giá đã nhận. `priceVersion` là tham chiếu quote; không lấy giá mới từ Catalog để tự thay đổi số tiền đơn cũ. `payment_sync_pending` giúp worker tìm đơn đã BOOKED nhưng Payment còn cần đồng bộ, tránh đọc JOIN chéo và tránh chỉ quét mãi những đơn cũ đã xong.

Outbox, recovery và delivery lưu owner/until để nhiều worker phối hợp. Lease là quyền xử lý tạm thời; cập nhật cuối phải kiểm tra owner, vì một worker chậm có thể tiếp tục chạy sau khi hết lease. Khoảng trống giữa publish và ghi SENT được xử lý bằng consumer dedup, không bằng cam kết rằng sự kiện chỉ được gửi một lần.

### 4. Migration và rollback

Canonical `database/schema.sql` sở hữu BEGIN/COMMIT và advisory migration lock; Node runner không bọc thêm transaction lồng. Service startup chỉ kiểm tra kết nối và chạy DML cần thiết, không tranh DDL. Điều này cho phép khởi động nhiều replica mà không để mỗi process tự sửa schema.

Ownership được chuẩn bị khi dừng ghi: thêm snapshot, feed và projection; chuyển lần lượt Catalog, Seat, Booking, Payment, Notification. Mỗi bước có transaction và journal. Rollback theo thứ tự ngược, trả bảng về public và khôi phục FK chéo khi mọi miền đã trở lại. Các cột bổ sung được giữ để không xóa dữ liệu. Không chạy canonical public migration giữa một database đang split.

Kiểm thử migration dùng database scratch có dữ liệu ở cả năm miền, kiểm tra quyền và rollback. Sau đó đã áp dụng lên deployment thực: backup/restore, đối chiếu 19 bảng nguồn và chuyển ownership trước khi mở traffic. Backup active sau chuyển đổi được restore riêng và so sánh 27 bảng gồm dữ liệu miền và quản trị triển khai. Kế hoạch backup và rollback phải tiếp tục bảo toàn các giao dịch mới sau cutover.

### 5. Thiết kế PostgreSQL failover

![Hình 20. Profile PostgreSQL/Patroni và DCS quorum](docs/report/assets/05-ha.png)

Hai node PostgreSQL do Patroni quản lý, ba etcd tạo quorum và HAProxy chọn primary qua REST health. Ứng dụng giữ một endpoint thay vì ghi trực tiếp vào node cố định. Mất kết nối được pool xử lý; transaction hoặc advisory session bị mất không được tự replay mọi tác động.

Async ưu tiên tiến độ ghi nhưng có thể mất giao dịch đã ACK nếu WAL chưa tới replica. Synchronous yêu cầu xác nhận replica theo cấu hình, đổi lại có thể chặn ghi khi thiếu standby. DCS phải ghi nhận đúng synchronous standby trước khi kỳ vọng promote tự động; chỉ quan sát `pg_stat_replication` chưa đủ. Thiết kế này phù hợp nguyên tắc điều phối được Patroni công bố. [Patroni, replication modes](https://patroni.readthedocs.io/en/latest/replication_modes.html).

Một timeout lúc commit không chứng minh rollback. Đối với Booking, hành động tiếp theo là tra stable ID và dùng lại cùng request key. Profile chưa có watchdog phần cứng, chưa kiểm chứng partition/quorum loss và vẫn chạy trên một host; vì vậy kết quả chỉ chứng minh failover trong failure model đã thực hiện.

### 6. Thiết kế chi tiết bảng

Phụ lục A liệt kê đầy đủ 23 bảng và 198 cột của profile ownership, lấy từ `information_schema` và `pg_constraint`. Mỗi trường có kiểu, nullability, default và thông tin khóa/ràng buộc thực tế. Dữ liệu trích xuất tại `docs/report/data-dictionary.json` là nguồn kiểm tra lại, không phải sơ đồ dự kiến chưa tạo trong database.

# PHẦN III. XÂY DỰNG, PHÁT TRIỂN HỆ THỐNG

## I. MÔ TẢ CÔNG NGHỆ SỬ DỤNG

| Lớp | Công nghệ | Cách sử dụng trong dự án |
|---|---|---|
| Web | React 18, Vite 7, Axios, Socket.IO client. | Một SPA khách hàng/admin, API client thống nhất, refresh đồng thời được gom. |
| Backend | Node.js 22 trong container, Express, npm workspaces. | Năm service; dùng chung thư viện kỹ thuật, không tạo Auth service riêng. |
| Dữ liệu | PostgreSQL 16, node-postgres. | Transaction, unique/version, migration job, snapshot, outbox và role ownership. |
| Điều phối nhanh | Redis 7, ioredis. | Khóa có TTL/token, cache Catalog và Pub/Sub realtime giữa Seat replica. |
| Sự kiện | Apache Kafka 3.8, KafkaJS. | Sự kiện booking tới Notification; một broker trong các fixture. |
| Proxy | Nginx 1.28. | Một origin, cân bằng Booking/Seat, WebSocket-only, đúng MIME cho static module. |
| HA database | Patroni 4.1.5, etcd 3.5, HAProxy 3.0. | Cụm HA đang phục vụ và profile kiểm thử riêng; có giới hạn bộ nhớ cho host chia sẻ. |
| Kiểm thử | node:test, Playwright và harness Node.js. | Regression, nhiều client/replica, fault injection, ACK journal và evidence JSON/CSV. |
| Tài liệu | Markdown, Mermaid, DOCX. | Sơ đồ có nguồn sửa được; bản Word đặt Times New Roman 14, giãn dòng 1,5. |

Không phát triển ứng dụng mobile hoặc POS riêng trong phạm vi này. HTTP local chưa đại diện cho cấu hình bảo mật production. Phiên bản chính xác của dependency JavaScript được kiểm tra qua lockfile; việc dùng cùng một image backend không khiến các container trở lại một vòng đời supervisor chung.

### 1. Tổ chức mã nguồn và cấu hình

| Vị trí | Trách nhiệm |
|---|---|
| frontend/web | Giao diện người dùng, quản trị, checkout và kiểm thử trình duyệt. |
| backend/services/catalog | Phim, sự kiện, phòng, suất, cache, quote và feed snapshot. |
| backend/services/seat-management | Kho ghế, hold/confirm/release và realtime. |
| backend/services/booking-order | Auth, booking, outbox, recovery, review, check-in và reporting projection. |
| backend/services/payment | Giao dịch, mock/VNPay, callback, refund, reconcile và audit. |
| backend/services/notification | Kafka consumer, inbox/dedup, delivery và lịch sử lỗi. |
| backend/shared | HTTP deadline, transaction/lock, lifecycle, correlation/metrics và hợp đồng domain. |
| backend/scripts | Migration, bootstrap, kiểm thử failover và công cụ vận hành. |
| database / infra | Schema canonical, Compose mặc định, proxy, HA và ownership profile. |
| docs/verification | Kết quả có thể đối chiếu theo từng giai đoạn. |

Biến môi trường thực không được đưa vào commit. Các file fixture.env.example chứa giá trị công khai dành riêng database thử, không phải secret triển khai. Service giao tiếp bằng tên DNS trong Docker; frontend production đi qua origin hiện tại, không mặc định gọi các cổng nội bộ riêng rẽ.

### 2. Vòng đời, timeout và khả năng quan sát

SIGTERM làm service ngừng nhận request mới, dừng/đợi worker và đóng tài nguyên. Thời hạn shutdown mặc định 30 giây và grace của Compose dài hơn. Worker publish/SMTP không giữ row lock trong thời gian gọi mạng. Các khóa nghiệp vụ không được kéo dài qua refund HTTP có callback quay lại cùng booking.

Structured log mang service, instanceId, correlationId, bookingId khi có, duration và outcome; khóa chứa token/secret/PII được che. Correlation đi qua HTTP header, envelope và header Kafka. ID nghiệp vụ phục vụ log, không làm label metric có cardinality cao.

`/live` phản ánh process còn sống; `/ready` kiểm tra khả năng thực hiện chức năng với phụ thuộc. Booking có DB nhưng Kafka mất kết nối vẫn có thể nhận đơn an toàn và giữ outbox; trạng thái Kafka được báo degraded. Seat thiếu Redis không được coi là ready. `/metrics` cung cấp bộ đếm HTTP, conflict, retry, histogram độ trễ, pending/tuổi outbox hoặc notification và backlog recovery. Chưa có hệ thống dashboard/cảnh báo tập trung hoặc trace collector đầy đủ.

## II. MÔ TẢ GIAO DIỆN HỆ THỐNG

### 1. Trang chủ và lựa chọn phim

Trang chủ hiển thị danh mục, tìm kiếm và hành động đặt vé. Chi tiết phim đưa người dùng tới suất chiếu có định danh Catalog, sơ đồ ghế và giá từ nguồn backend. Khi không có suất mở bán, giao diện phải thể hiện đúng trạng thái thay vì tạo một lịch giả để cho phép thanh toán.

![Hình 21. Trang chủ chụp từ profile kiểm thử đang chạy](docs/report/assets/ui-home.png)

### 2. Trang quản trị

Các mục tổng quan, phim, suất chiếu, phòng, khách hàng, kiểm vé, báo cáo và đối soát nằm trong cùng website. API tiếp tục kiểm tra role/phiên, không dựa vào việc ẩn nút trên giao diện. Báo cáo trong mode ownership hiển thị thời điểm lịch chiếu được đồng bộ để người vận hành đánh giá độ mới dữ liệu.

![Hình 22. Giao diện quản trị và dữ liệu vận hành](docs/report/assets/ui-admin.png)

### 3. Checkout

Trang thanh toán giữ thông tin đơn, phim, suất, ghế, tham chiếu giao dịch, tổng tiền, thời gian giữ ghế và lựa chọn QR/thẻ. Khi hold hết hạn, không được xác nhận thành công. Lựa chọn giao diện không thay thế việc backend xác minh trạng thái và số tiền.

![Hình 23. Checkout trên cùng origin, provider kiểm thử](docs/report/assets/ui-payment.png)

### 4. Vé sau thanh toán

Sau khi giao dịch được xác nhận, người dùng trở lại lịch sử vé có trạng thái từ backend và QR định danh. Ảnh chụp dưới đây được tạo từ một luồng click thanh toán thực trong trình duyệt của profile thử; không phải ảnh thiết kế. Dữ liệu và giao dịch đều thuộc fixture, không phải doanh thu của rạp thực tế.

![Hình 24. Vé BOOKED/PAID sau thao tác xác nhận](docs/report/assets/ui-ticket.png)

# PHẦN IV. THỬ NGHIỆM VÀ ĐÁNH GIÁ HỆ THỐNG

## I. KIỂM THỬ HỆ THỐNG

### 1. Mục đích, công cụ và môi trường

Kiểm thử đánh giá luồng nghiệp vụ, bất biến cạnh tranh, khả năng phục hồi và mức độc lập vận hành. Baseline được lấy trước khi sửa; các giai đoạn có commit và checkpoint riêng. Các bằng chứng JSON/CSV được lưu cùng repository để tránh dựa vào ảnh terminal hoặc mô tả không thể chạy lại.

Môi trường là một máy macOS với Docker Desktop; VM Docker ghi nhận khoảng 3,8 GiB RAM trong lần kiểm tra. Các stack kiểm thử chạy lần lượt, có database/port riêng, vì máy còn các workload khác. Do đó số liệu độ trễ không đại diện cho một môi trường benchmark chuyên dụng. Không xóa volume hay chuyển schema database đang phục vụ của chủ dự án để lấy kết quả đẹp.

Công cụ thực tế gồm node:test, Playwright, harness HTTP/WebSocket Node.js, Docker Compose và SQL qua node-postgres/psql. Không sử dụng JMeter hoặc báo cáo tải giả định từ công cụ không chạy. Fault injection gồm dừng/kill container, phản hồi bị mất, trạng thái xử lý được chèn có chủ đích ở DB test, event lặp/cũ và primary failover.

### 2. Kịch bản kiểm thử chức năng và phân tán

| Mã | Kịch bản | Kết quả mong đợi |
|---|---|---|
| T01 | Luồng đăng ký/đăng nhập/refresh/khóa user. | Đúng quyền, rotation, phiên cũ bị từ chối. |
| T02 | Chọn ghế ngoài phòng, giá từ client hoặc suất không bán. | Không tạo đơn sai; giá/suất do Catalog quyết định. |
| T03 | 20 client cùng một ghế qua hai Booking/hai Seat. | Một HTTP 201, 19 HTTP 409; không lấy 5xx làm bằng chứng tránh trùng. |
| T04 | Replay key qua replica khác, initiate đồng thời. | Cùng bookingId, cùng paymentRef, một payment row. |
| T05 | Kill Booking sau commit, retry cùng key. | Đơn không nhân đôi, tuyến phục vụ phục hồi. |
| T06 | Hai recovery worker cùng một giao dịch. | Tổng số claim thành công là một. |
| T07 | Hai client Socket.IO ở hai Seat replica. | Nhận cập nhật qua Redis Pub/Sub; reconnect tải lại snapshot. |
| T08 | Dừng Payment khoảng 60 giây, vẫn đọc Catalog/Seat. | Không restart liên đới; payment lỗi có kiểm soát, phục hồi khi bật lại. |
| T09 | Mất ACK sau INSERT Booking, Seat confirm hoặc refund. | Tra cứu/reconcile trước tác động tiếp; không nhân bản xử lý tiền. |
| T10 | Event lặp hoặc version cũ tới sau. | Không nhân bản inbox, không lùi projection. |
| T11 | Quét một vé hai lần, vé sai/ngoài giờ. | Một lần hợp lệ, các lần sai được audit và từ chối. |
| T12 | Async/sync failover dưới tải ghi liên tục. | Đo RTO, đếm ID đã ACK bị thiếu; sync strict không trả ACK khi thiếu standby. |
| T13 | Role đọc/xóa bảng ngoài miền. | PostgreSQL từ chối bằng lỗi quyền. |
| T14 | Quote cũ/hết hạn, layout đổi, hold trước Booking row. | Không giữ theo quote cũ, không sửa cấu hình đang được bảo vệ. |
| T15 | Replay toàn bộ feed báo cáo, rollback từng miền. | Tổng khớp nguồn, dữ liệu/FK phục hồi theo thiết kế. |
| T16 | Trình duyệt qua Nginx, checkout cùng origin. | JavaScript tải đúng MIME, trả vé BOOKED/PAID, không page error. |

### 3. Báo cáo tổng hợp kiểm thử chức năng

| Checkpoint | Backend pass/fail | Browser pass/fail | Ghi chú |
|---|---|---|---|
| Baseline 56e227d | 26 / 0 | 9 / 0 | Trước củng cố phân tán. |
| Sau giai đoạn 1 | 35 / 0 | 9 / 0 | Cô lập container, vòng đời, deadline và refund. |
| Sau giai đoạn 2 | 35 / 0 | 9 / 0 | Harness nhiều replica được ghi riêng. |
| Sau giai đoạn 3 | 39 / 0 | 9 / 0 | Quan sát và giao thức phục hồi. |
| Sau giai đoạn 4 | 40 / 0 | 9 / 0 ở checkpoint trước | Bổ sung mất ACK INSERT. |
| Sau giai đoạn 5 | 44 / 0 | 9 / 0 | Không SKIP; frontend unit 2/2, lint/build đạt. |

Bộ backend bổ sung các kiểm tra shutdown/migration, deadline/retry, callback refund quay lại Booking, claim lease, che dữ liệu nhạy cảm, event ordering, transaction không giữ row lock lúc publish/SMTP, mất ACK INSERT và ownership/rollback. Bộ trình duyệt tiếp tục giữ trang checkout đã phục hồi từ nhánh tính năng, gồm QR/thẻ, hủy, hết hạn và trang mở thiếu tham số.

Profile ownership có 10 nhóm kiểm thử HTTP riêng, ngoài 44 kiểm thử regression backend. Các nhóm này không được cộng lẫn thành một số “test pass” lớn hơn mà không giải thích đơn vị đếm. Luồng browser qua proxy được ghi riêng tại `docs/verification/phase5/ui.json`.

### 4. Kết quả cô lập lỗi và độ trễ

| Endpoint | Trước lỗi: n / p95 ms | Trong lỗi: n / p95 ms | Sau lỗi: n / p95 ms | Thành công |
|---|---|---|---|---|
| movies | 149 / 207,662 | 297 / 205,724 | 149 / 192,016 | 100% |
| showtimes | 149 / 207,483 | 297 / 205,451 | 149 / 191,922 | 100% |
| seats | 149 / 206,350 | 297 / 204,186 | 149 / 191,211 | 100% |


Tổng 1.785/1.785 request đọc thành công trong workload trước/trong/sau sự cố. Payment không sẵn sàng khoảng 61,911 giây; request thanh toán lúc tắt trả HTTP 503 sau 34,624 ms. Recovery hội tụ sau 20,674 giây tính từ restart. Đây là thử trạng thái PROCESSING được chèn vào DB fixture và worker reconcile tự chạy, không phải giao dịch ngân hàng hoặc phép cắt mạng merchant thực tế.

Các container Catalog, Seat, Booking và Notification giữ nguyên ID/startedAt trong bài nghiệm thu. Trên host chia sẻ, Kafka của stack chính được quan sát có restart count=2 tại lần kiểm tra cuối; không có Docker event lịch sử đủ để quy nguyên nhân. Backend, PostgreSQL và Redis chính có restart count=0 tại cùng thời điểm. Chi tiết ở [audit runtime](docs/verification/host-runtime.json). Kết quả này không được dùng để tuyên bố mọi workload khác trên máy không bị ảnh hưởng.

### 5. Kết quả cạnh tranh, failover instance và realtime

| Phép thử | Kết quả quan sát |
|---|---|
| Tranh ghế | 20 client, 1 thắng / 19 HTTP 409; cả hai Booking và Seat; duplicateSoldSeats=0. |
| Replay và initiate | Cùng bookingId khi qua replica khác; hai initiate trả cùng paymentRef, một payment row. |
| Kill sau commit | Retry vẫn một booking; tuyến phục vụ phục hồi 249 ms. |
| Kill khi INSERT còn bị chặn | 1 booking / 1 hold sau retry; HTTP của request bị gián đoạn: 0. Không giả định phía server chắc chắn rollback. |
| Realtime giữa hai Seat | Client ở seat-2, seat-1; độ trễ từ thao tác tới nhận event [481, 482] ms; độ lệch giữa client 1 ms. |
| Hai worker recovery | Tổng claimed=1; lease_runs=1. |
| Một Booking: 40 GET | 512,82 request/s, p95 70,866 ms; instance quan sát: booking-1; DB snapshot {"sessions" : 15, "active" : 1, "waiting" : 0} . |
| Hai Booking: 40 GET | 666,67 request/s, p95 53,542 ms; instance quan sát: booking-2, booking-1; DB snapshot {"sessions" : 38, "active" : 1, "waiting" : 0} . |

Nguồn: `docs/verification/phase2/final/result.json`. Lượt so sánh trước đó có cấu hình hai instance nhưng header chỉ quan sát một instance trong workload; lượt đó không được dùng làm bằng chứng scale. Harness đã đợi tuyến ổn định và bắt buộc thấy cả hai instance trước khi chấp nhận phép so sánh.


So sánh một và hai replica là workload nhỏ gồm 40 request. Snapshot số session DB chưa phải chuỗi đo saturation đầy đủ. Khi đánh giá scale, phải kiểm tra header chứng minh request thật sự qua cả hai instance, cùng workload và điều kiện ổn định; không suy ra tuyến tính chỉ từ một lần throughput tăng. Các request đang bay lúc container bị kill có thể lỗi; tiêu chí là retry cùng định danh không tạo thêm tác động.

### 6. Kết quả PostgreSQL failover dưới tải ghi liên tục

| Lượt | Chế độ | ACK trước promote | Thiếu sau promote | RTO ACK đầu ms | RTO bảo thủ ms | Lỗi ghi trong outage |
|---|---|---|---|---|---|---|
| 1 | async | 56 | 0 | 18.994 | 22.225 | 736 |
| 1 | sync | 55 | 0 | 21.815 | 22.920 | 671 |
| 2 | async | 56 | 0 | 18.452 | 19.907 | 649 |
| 2 | sync | 55 | 0 | 23.150 | 23.173 | 696 |

Mục tiêu RTO ban đầu ≤30 giây đạt ở các lượt này. Strict standby loss không trả ACK trong khoảng 3 giây quan sát theo deadline client. Nguồn: `docs/verification/phase4/continuous1/` và `continuous2/`, gồm result.json và acknowledged.jsonl.


Journal ACK được ghi trên host. Tập ID so sánh được chốt trước khi quan sát promote; writer vẫn chạy xuyên thời gian dừng primary và dùng lại pending ID khi chưa biết kết quả. Cột RTO đầu tiên là thời gian đến ACK được quan sát sau khi nhận diện primary mới; cột RTO bảo thủ tính tới ghi xác nhận sau khi node cũ rejoin. Lỗi ghi trong outage là lỗi được ghi nhận, không được tính thành ACK hoặc bỏ qua để tăng tỷ lệ thành công.

Trong bốn lượt ghi liên tục trên, không thiếu ID đã ACK thuộc tập so sánh. Điều đó không chứng minh async có RPO bằng không trong mọi sự cố. Replica bị pause vẫn có thể nhận WAL đã đệm khi tiếp tục trước promote. Hai node và ba DCS đều chung một máy; chưa có kiểm thử mất máy, mất đĩa, network partition hoặc mất quorum thực tế.

Một lượt chuyển chế độ trước đó bị timeout promote vì DCS chưa ghi nhận synchronous standby. Bằng chứng thất bại được giữ tại `phase4/repeat2/result.json`; harness hiện kiểm tra cả PostgreSQL và khóa `/sync`. Sync strict không trả ACK khi thiếu standby, nhưng timeout/cancel phía client vẫn có thể để lại commit tại primary. [PostgreSQL 16, streaming/synchronous replication](https://www.postgresql.org/docs/16/warm-standby.html).

Kiểm thử API ứng dụng qua endpoint HA đạt replay cùng bookingId, đúng một dòng và tạo được đơn mới sau chuyển primary trong 21,140 giây; container ứng dụng không restart. Đây là bài riêng với async, không chèn replication lag, khác bài probe database ở bảng trên.

### 7. Kết quả ownership, hợp đồng và báo cáo

40 phép SELECT/DELETE ở 20 cặp role/miền bị DB từ chối. API dùng role riêng vẫn hoàn tất đặt–thanh toán–hủy–hoàn tiền, lưu snapshot, check-in một lần và review qua owner. 20 request tranh ghế ở mode mới tiếp tục đạt một thành công/19 cạnh tranh qua cả hai Booking/Seat.

Các phép thử quote xác nhận từ chối version cũ/hết hạn, thay layout làm đổi fingerprint và hold đã commit trước Booking row vẫn chặn sửa lịch. Hai worker recovery có tổng claimed=1, Payment PAID và Booking BOOKED. Token version bị thu hồi làm Catalog trả 401 qua introspection.

Projection giữ nguyên khi event lặp/cũ tới lại; replay đầy đủ khớp dữ liệu nguồn tại thời điểm kiểm tra. Lần acceptance ghi watermark 4925 và tổng doanh thu nguồn/report 960.000 VND trong fixture lúc đo; đây là số liệu kiểm thử tại checkpoint, không phải tổng doanh thu hiện tại hoặc doanh thu thực tế. Migration scratch có một dòng nguồn ở mỗi miền, rollback giữ số dòng và khôi phục FK.

### 8. Đánh giá mức đáp ứng và giới hạn

| Nội dung | Kết luận có bằng chứng | Phần chưa được chứng minh |
|---|---|---|
| Tính phân tán ở tầng ứng dụng | Container riêng, nhiều replica, proxy, HTTP/Kafka/Redis và lỗi process được kiểm thử. | Độc lập tài nguyên trên nhiều máy hoặc nhiều vùng. |
| Chống bán trùng | Đạt các bài cạnh tranh và replay được liệt kê; SQL/định danh bảo vệ bất biến. | Mọi lịch lỗi mạng, offline hoặc bán khi mất liên lạc giữa các điểm độc lập. |
| Phục hồi và quan sát | Có lease, outbox, version, correlation, readiness và metrics. | SLA production, collector/dashboard/alert và tải dài hạn. |
| HA database | Tự đổi primary trong mô hình dừng container, đo ACK/RTO, strict standby loss. | Toàn hệ thống HA; Redis, Kafka và proxy còn đơn lẻ. |
| Ownership | Quyền DB chặn chéo miền và các hợp đồng thay JOIN chạy được. | Độc lập vật lý, giao dịch qua các PostgreSQL cluster khác nhau. |
| Thanh toán/thư | Mock, kiểm thử chữ ký và SMTP adapter đạt phạm vi đã mô tả. | Merchant VNPay thực, refund thực, email khách hàng và exactly-once delivery. |
| Triển khai | Đã cutover dữ liệu thực, kết hợp ownership/HA, kiểm tra restart và restore. | Chưa chứng minh disaster recovery mất toàn máy hoặc toàn bộ secret. |

## II. TỔNG KẾT TRIỂN KHAI VÀ HƯỚNG PHÁT TRIỂN

### 1. Kết quả thực hiện

Đợt củng cố đã chuyển từ mô hình gom process sang năm service có vòng đời độc lập; chuẩn hóa migration, deadline, shutdown và đường refund; kiểm chứng hai Booking/hai Seat qua proxy; bổ sung correlation, readiness, metrics, lease và giao thức phục hồi; xây profile PostgreSQL failover; và triển khai biên quyền dữ liệu theo miền cùng API/projection thay truy cập chéo.

Tính phân tán được thể hiện ở nơi ra quyết định và xử lý lỗi: Seat sở hữu ghế, Payment sở hữu tiền, Booking điều phối trạng thái đơn, Catalog sở hữu cấu hình bán và Notification sở hữu lịch sử nhận/gửi. Những trạng thái trung gian có chủ đích cùng cơ chế tra cứu lại quan trọng hơn việc tăng số container. Một điểm phục vụ có thể bị lỗi trong khi các điểm khác vẫn hoạt động, nhưng hệ thống chỉ xác nhận kết quả khi đủ điều kiện nghiệp vụ.

### 2. Công việc ưu tiên tiếp theo

| Ưu tiên | Công việc | Điều kiện hoàn thành |
|---|---|---|
| 1 | Merchant VNPay/SMTP thật và đối soát. | Chạy kết quả thành công, thất bại, callback lặp, timeout/refund mơ hồ trên môi trường được cấp. |
| 2 | Bảo mật vận hành. | TLS/mTLS, secret riêng, rate limit, audit quyền, CORS và quy tắc lưu PII được kiểm tra. |
| 3 | Chịu lỗi toàn hệ thống. | Tách failure domain, HA Redis/Kafka/proxy, fencing và thử partition/quorum loss. |
| 4 | PITR và khôi phục khi mất host. | Rollout/restore trên cụm hiện hành đã đạt; tiếp tục WAL archive, restore sang host mới và bảo quản secret. |
| 5 | Tải và quan sát dài hạn. | Workload đại diện, p99, pool saturation theo thời gian, cảnh báo backlog/lag và retry. |
| 6 | Độc lập cluster theo miền. | Thay khóa sales dùng chung bằng giao thức publish/close/fencing và kiểm thử hợp đồng khi mất liên lạc. |
| 7 | Hoàn thiện nghiệp vụ vận hành. | Camera QR, phân trang/xuất báo cáo, nhân viên riêng và partial refund theo yêu cầu xác nhận. |

Báo cáo nghiệm thu phần mã nguồn và các phép thử đã nêu. Các giới hạn được giữ như điều kiện thiết kế cho giai đoạn tiếp theo, không được thay bằng tuyên bố sẵn sàng sản xuất khi chưa có bằng chứng tương ứng.

# PHỤ LỤC A. TỪ ĐIỂN DỮ LIỆU CHI TIẾT

Nguồn trích xuất: PostgreSQL catalog của profile ownership; không đưa dữ liệu người dùng hoặc secret vào phụ lục. PK: khóa chính; FK: khóa ngoại nội miền; UNIQUE: ràng buộc duy nhất. Các tham chiếu liên miền dạng text không được đánh nhãn FK nếu database không cưỡng chế.

## A.1. Bảng booking.bookings

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `booking_id` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh đơn đặt vé. |
| `user_id` | `text`; NOT NULL; Không khai báo DEFAULT; FK. Định danh người dùng liên quan. |
| `movie_title` | `text`; NOT NULL; Không khai báo DEFAULT. Tên phim lưu cùng suất hoặc snapshot đơn. |
| `showtime_id` | `text`; NOT NULL; Không khai báo DEFAULT. Định danh suất chiếu. |
| `showtime_label` | `text`; NOT NULL; Không khai báo DEFAULT. Nhãn suất được snapshot vào đơn. |
| `show_date` | `integer`; NOT NULL; Không khai báo DEFAULT. Ngày chiếu snapshot theo múi giờ nghiệp vụ. |
| `show_month` | `integer`; NOT NULL; Không khai báo DEFAULT. Tháng chiếu snapshot. |
| `show_year` | `integer`; NOT NULL; Không khai báo DEFAULT. Năm chiếu snapshot. |
| `seat_ids` | `text[]`; NOT NULL; Không khai báo DEFAULT. Danh sách ghế của đơn. |
| `seat_price` | `integer`; NOT NULL; Không khai báo DEFAULT. Đơn giá ghế. |
| `total_amount` | `integer`; NOT NULL; Không khai báo DEFAULT. Tổng tiền snapshot của đơn. |
| `hold_ids` | `text[]`; NOT NULL; DEFAULT '{}'::text[]. Tập hold cấu thành đơn. |
| `hold_expires_at` | `timestamp with time zone`; NOT NULL; Không khai báo DEFAULT. Thời điểm hết quyền giữ ghế. |
| `booking_status` | `text`; NOT NULL; DEFAULT 'PENDING_PAYMENT'::text. Trạng thái vòng đời đơn. |
| `payment_status` | `text`; NOT NULL; DEFAULT 'UNPAID'::text. Trạng thái tiền nhìn từ Booking. |
| `payment_ref` | `text`; Cho phép NULL; Không khai báo DEFAULT. Tham chiếu giao dịch thanh toán. |
| `refund_ref` | `text`; Cho phép NULL; Không khai báo DEFAULT. Tham chiếu hoàn tiền nhìn từ Booking. |
| `refunded_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm xác nhận hoàn tiền. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |
| `updated_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm cập nhật gần nhất. |
| `request_key` | `text`; Cho phép NULL; Không khai báo DEFAULT. Key idempotency của yêu cầu. |
| `request_hash` | `text`; Cho phép NULL; Không khai báo DEFAULT. Hash nội dung để phát hiện dùng lại key sai ý định. |
| `checked_in_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm chấp nhận kiểm vé. |
| `checked_in_by` | `text`; Cho phép NULL; Không khai báo DEFAULT; FK. Tài khoản quản trị thực hiện kiểm vé. |
| `event_version` | `integer`; NOT NULL; DEFAULT 0. Phiên bản nguồn đã áp dụng vào bản ghi đọc. |
| `show_starts_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm bắt đầu suất được snapshot vào đơn. |
| `show_ends_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm kết thúc suất được snapshot vào đơn. |
| `snapshot_movie_id` | `text`; Cho phép NULL; Không khai báo DEFAULT. Định danh phim tại lúc tạo đơn. |
| `snapshot_room_id` | `text`; Cho phép NULL; Không khai báo DEFAULT. Định danh phòng tại lúc tạo đơn. |
| `snapshot_room_name` | `text`; Cho phép NULL; Không khai báo DEFAULT. Tên phòng tại lúc tạo đơn. |
| `snapshot_cinema_name` | `text`; Cho phép NULL; Không khai báo DEFAULT. Tên rạp tại lúc tạo đơn. |
| `price_version` | `text`; Cho phép NULL; Không khai báo DEFAULT. Fingerprint quote được lưu tại lúc đặt. |
| `payment_sync_pending` | `boolean`; NOT NULL; DEFAULT false. Đơn cần tiếp tục đồng bộ trạng thái Payment. |

Ràng buộc của bảng:

- `CHECK ((booking_status = ANY (ARRAY['PENDING_PAYMENT'::text, 'PAYING'::text, 'BOOKED'::text, 'FAILED'::text, 'PAYMENT_REVIEW'::text, 'CANCELLING'::text, 'CANCELLED'::text])))`.
- `FOREIGN KEY (checked_in_by) REFERENCES booking.users(id)`.
- `CHECK ((payment_status = ANY (ARRAY['UNPAID'::text, 'PAID'::text, 'REFUNDED'::text])))`.
- `PRIMARY KEY (booking_id)`.
- `CHECK ((seat_price > 0))`.
- `CHECK ((total_amount > 0))`.
- `FOREIGN KEY (user_id) REFERENCES booking.users(id)`.

## A.2. Bảng booking.outbox

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `event_id` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh sự kiện; dùng làm khóa chống lặp ở outbox/inbox. |
| `booking_id` | `text`; NOT NULL; Không khai báo DEFAULT; FK. Định danh đơn đặt vé. |
| `event_type` | `text`; NOT NULL; Không khai báo DEFAULT. Loại sự kiện nghiệp vụ. |
| `payload` | `jsonb`; NOT NULL; Không khai báo DEFAULT. Nội dung JSON của sự kiện hoặc snapshot. |
| `status` | `text`; NOT NULL; DEFAULT 'PENDING'::text. Trạng thái theo CHECK của từng bảng. |
| `attempts` | `integer`; NOT NULL; DEFAULT 0. Số lần xử lý hoặc gửi đã thử. |
| `next_attempt_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm sớm nhất được thử lại. |
| `last_error` | `text`; Cho phép NULL; Không khai báo DEFAULT. Lỗi gần nhất để retry/đối soát. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |
| `sent_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm ghi nhận gửi thành công. |
| `lease_owner` | `text`; Cho phép NULL; Không khai báo DEFAULT. Worker đang có quyền xử lý. |
| `lease_until` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm hết lease. |

Ràng buộc của bảng:

- `FOREIGN KEY (booking_id) REFERENCES booking.bookings(booking_id)`.
- `PRIMARY KEY (event_id)`.
- `CHECK ((status = ANY (ARRAY['PENDING'::text, 'SENT'::text, 'DEAD'::text])))`.

## A.3. Bảng booking.projection_offsets

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `name` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Tên đối tượng hoặc tên luồng projection. |
| `last_version` | `bigint`; NOT NULL; DEFAULT 0. Watermark phiên bản đã xử lý. |
| `synced_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm kiểm tra/đồng bộ projection gần nhất. |

Ràng buộc của bảng:

- `PRIMARY KEY (name)`.

## A.4. Bảng booking.recovery_jobs

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `booking_id` | `text`; NOT NULL; Không khai báo DEFAULT; FK, PK. Định danh đơn đặt vé. |
| `attempts` | `integer`; NOT NULL; DEFAULT 0. Số lần xử lý hoặc gửi đã thử. |
| `next_attempt_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm sớm nhất được thử lại. |
| `status` | `text`; NOT NULL; DEFAULT 'PENDING'::text. Trạng thái theo CHECK của từng bảng. |
| `last_error` | `text`; Cho phép NULL; Không khai báo DEFAULT. Lỗi gần nhất để retry/đối soát. |
| `updated_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm cập nhật gần nhất. |
| `lease_owner` | `text`; Cho phép NULL; Không khai báo DEFAULT. Worker đang có quyền xử lý. |
| `lease_until` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm hết lease. |
| `lease_runs` | `integer`; NOT NULL; DEFAULT 0. Số lần claim công việc. |

Ràng buộc của bảng:

- `FOREIGN KEY (booking_id) REFERENCES booking.bookings(booking_id)`.
- `PRIMARY KEY (booking_id)`.
- `CHECK ((status = ANY (ARRAY['PENDING'::text, 'DONE'::text, 'REVIEW'::text])))`.

## A.5. Bảng booking.refresh_tokens

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `id` | `text`; NOT NULL; DEFAULT gen_random_uuid(); PK. Định danh bản ghi trong bảng. |
| `token_hash` | `text`; NOT NULL; Không khai báo DEFAULT; UNIQUE. Hash refresh token. |
| `user_id` | `text`; NOT NULL; Không khai báo DEFAULT; FK. Định danh người dùng liên quan. |
| `expires_at` | `timestamp with time zone`; NOT NULL; Không khai báo DEFAULT. Thời điểm hết hiệu lực. |
| `revoked` | `boolean`; NOT NULL; DEFAULT false. Token đã bị thu hồi. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |
| `updated_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm cập nhật gần nhất. |
| `token_version` | `integer`; NOT NULL; DEFAULT 0. Version hiệu lực phiên tài khoản. |

Ràng buộc của bảng:

- `PRIMARY KEY (id)`.
- `UNIQUE (token_hash)`.
- `FOREIGN KEY (user_id) REFERENCES booking.users(id) ON DELETE CASCADE`.

## A.6. Bảng booking.reporting_sessions

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `showtime_id` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh suất chiếu. |
| `event_version` | `bigint`; NOT NULL; Không khai báo DEFAULT. Phiên bản nguồn đã áp dụng vào bản ghi đọc. |
| `payload` | `jsonb`; NOT NULL; Không khai báo DEFAULT. Nội dung JSON của sự kiện hoặc snapshot. |
| `deleted` | `boolean`; NOT NULL; DEFAULT false. Tombstone đánh dấu dữ liệu nguồn đã xóa khỏi mô hình đọc. |

Ràng buộc của bảng:

- `PRIMARY KEY (showtime_id)`.

## A.7. Bảng booking.ticket_scans

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `id` | `bigint`; NOT NULL; IDENTITY BY DEFAULT; PK. Định danh bản ghi trong bảng. |
| `booking_id` | `text`; NOT NULL; Không khai báo DEFAULT. Định danh đơn đặt vé. |
| `scanned_by` | `text`; NOT NULL; Không khai báo DEFAULT; FK. Tài khoản thực hiện quét. |
| `result` | `text`; NOT NULL; Không khai báo DEFAULT. Kết quả lần quét kiểm vé. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |

Ràng buộc của bảng:

- `PRIMARY KEY (id)`.
- `FOREIGN KEY (scanned_by) REFERENCES booking.users(id)`.

## A.8. Bảng booking.users

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `id` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh bản ghi trong bảng. |
| `full_name` | `text`; NOT NULL; Không khai báo DEFAULT. Tên hiển thị người dùng. |
| `email` | `text`; NOT NULL; Không khai báo DEFAULT; UNIQUE. Địa chỉ email tài khoản. |
| `phone` | `text`; NOT NULL; DEFAULT ''::text. Số điện thoại hồ sơ. |
| `avatar_url` | `text`; NOT NULL; DEFAULT ''::text. Đường dẫn ảnh đại diện. |
| `active` | `boolean`; NOT NULL; DEFAULT true. Trạng thái cho phép sử dụng/hiển thị. |
| `password_reset_token_hash` | `text`; NOT NULL; DEFAULT ''::text. Hash token reset, không lưu token rõ. |
| `password_reset_expires_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Hạn token reset mật khẩu. |
| `password_hash` | `text`; NOT NULL; Không khai báo DEFAULT. Mật khẩu đã băm, không phải mật khẩu rõ. |
| `role` | `text`; NOT NULL; DEFAULT 'CUSTOMER'::text. Vai trò CUSTOMER hoặc ADMIN. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |
| `updated_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm cập nhật gần nhất. |
| `token_version` | `integer`; NOT NULL; DEFAULT 0. Version hiệu lực phiên tài khoản. |

Ràng buộc của bảng:

- `UNIQUE (email)`.
- `PRIMARY KEY (id)`.
- `CHECK ((role = ANY (ARRAY['CUSTOMER'::text, 'ADMIN'::text])))`.

## A.9. Bảng catalog.catalog_events

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `event_id` | `bigint`; NOT NULL; DEFAULT nextval('catalog.catalog_events_event_id_seq'::regclass); PK. Định danh sự kiện; dùng làm khóa chống lặp ở outbox/inbox. |
| `showtime_id` | `text`; NOT NULL; Không khai báo DEFAULT. Định danh suất chiếu. |
| `payload` | `jsonb`; NOT NULL; Không khai báo DEFAULT. Nội dung JSON của sự kiện hoặc snapshot. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |

Ràng buộc của bảng:

- `PRIMARY KEY (event_id)`.

## A.10. Bảng catalog.catalog_imports

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `source_key` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh nguồn nhập hoặc vị trí sự kiện lỗi. |
| `movie_id` | `text`; NOT NULL; Không khai báo DEFAULT; FK. Định danh phim. |
| `source_data` | `jsonb`; NOT NULL; Không khai báo DEFAULT. Dữ liệu nguồn Catalog được lưu vết. |
| `imported_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm nhập dữ liệu Catalog. |

Ràng buộc của bảng:

- `FOREIGN KEY (movie_id) REFERENCES catalog.movies(movie_id)`.
- `PRIMARY KEY (source_key)`.

## A.11. Bảng catalog.catalog_revision

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `id` | `integer`; NOT NULL; Không khai báo DEFAULT; PK. Định danh bản ghi trong bảng. |
| `version` | `bigint`; NOT NULL; DEFAULT 0. Version dùng cho CAS hoặc invalidation cache. |

Ràng buộc của bảng:

- `CHECK ((id = 1))`.
- `PRIMARY KEY (id)`.

## A.12. Bảng catalog.events

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `event_id` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh sự kiện; dùng làm khóa chống lặp ở outbox/inbox. |
| `title` | `text`; NOT NULL; Không khai báo DEFAULT. Tiêu đề phim/sự kiện. |
| `count` | `text`; NOT NULL; Không khai báo DEFAULT. Thông tin số lượng hiển thị của nhóm sự kiện. |
| `banner` | `text`; NOT NULL; Không khai báo DEFAULT. Ảnh/banner hiển thị sự kiện. |
| `active` | `boolean`; NOT NULL; DEFAULT true. Trạng thái cho phép sử dụng/hiển thị. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |
| `updated_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm cập nhật gần nhất. |

Ràng buộc của bảng:

- `PRIMARY KEY (event_id)`.

## A.13. Bảng catalog.movies

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `movie_id` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh phim. |
| `title` | `text`; NOT NULL; Không khai báo DEFAULT. Tiêu đề phim/sự kiện. |
| `genre` | `text`; NOT NULL; Không khai báo DEFAULT. Thể loại phim. |
| `rating` | `text`; NOT NULL; Không khai báo DEFAULT. Thông tin đánh giá phim hiển thị. |
| `poster` | `text`; NOT NULL; Không khai báo DEFAULT. Đường dẫn poster. |
| `showtime_key` | `text`; NOT NULL; Không khai báo DEFAULT; UNIQUE. Khóa phân nhóm/liên kết Catalog hiện có. |
| `active` | `boolean`; NOT NULL; DEFAULT true. Trạng thái cho phép sử dụng/hiển thị. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |
| `updated_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm cập nhật gần nhất. |
| `backdrop_url` | `text`; NOT NULL; DEFAULT ''::text. Ảnh nền phim. |
| `trailer_url` | `text`; NOT NULL; DEFAULT ''::text. Đường dẫn trailer. |
| `duration` | `text`; NOT NULL; DEFAULT ''::text. Thông tin thời lượng phim. |
| `release_date` | `text`; NOT NULL; DEFAULT ''::text. Thông tin ngày phát hành phim. |
| `display_order` | `integer`; NOT NULL; DEFAULT 1000. Thứ tự hiển thị trong danh mục. |

Ràng buộc của bảng:

- `PRIMARY KEY (movie_id)`.
- `UNIQUE (showtime_key)`.

## A.14. Bảng catalog.room_seats

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `room_id` | `text`; NOT NULL; Không khai báo DEFAULT; PK, FK. Định danh phòng. |
| `seat_id` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Nhãn ghế trong suất/phòng. |
| `seat_type` | `text`; NOT NULL; DEFAULT 'STANDARD'::text. Loại ghế trong sơ đồ phòng. |

Ràng buộc của bảng:

- `PRIMARY KEY (room_id, seat_id)`.
- `FOREIGN KEY (room_id) REFERENCES catalog.rooms(room_id)`.

## A.15. Bảng catalog.rooms

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `room_id` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh phòng. |
| `cinema_name` | `text`; NOT NULL; Không khai báo DEFAULT. Tên rạp hiển thị. |
| `name` | `text`; NOT NULL; Không khai báo DEFAULT. Tên đối tượng hoặc tên luồng projection. |
| `active` | `boolean`; NOT NULL; DEFAULT true. Trạng thái cho phép sử dụng/hiển thị. |

Ràng buộc của bảng:

- `PRIMARY KEY (room_id)`.

## A.16. Bảng catalog.showtimes

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `showtime_id` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh suất chiếu. |
| `movie_id` | `text`; NOT NULL; Không khai báo DEFAULT; FK. Định danh phim. |
| `movie_title` | `text`; NOT NULL; Không khai báo DEFAULT. Tên phim lưu cùng suất hoặc snapshot đơn. |
| `showtime_key` | `text`; NOT NULL; Không khai báo DEFAULT. Khóa phân nhóm/liên kết Catalog hiện có. |
| `label` | `text`; NOT NULL; Không khai báo DEFAULT. Nhãn suất chiếu. |
| `starts_at` | `timestamp with time zone`; NOT NULL; Không khai báo DEFAULT. Thời điểm bắt đầu suất. |
| `seat_price` | `numeric(12,2)`; NOT NULL; Không khai báo DEFAULT. Đơn giá ghế. |
| `active` | `boolean`; NOT NULL; DEFAULT true. Trạng thái cho phép sử dụng/hiển thị. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |
| `updated_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm cập nhật gần nhất. |
| `room_id` | `text`; NOT NULL; DEFAULT 'room-main'::text; FK. Định danh phòng. |
| `ends_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm kết thúc suất. |
| `quote_version` | `bigint`; NOT NULL; DEFAULT 1. Version cấu hình suất, thành phần của fingerprint quote. |

Ràng buộc của bảng:

- `FOREIGN KEY (movie_id) REFERENCES catalog.movies(movie_id)`.
- `PRIMARY KEY (showtime_id)`.
- `FOREIGN KEY (room_id) REFERENCES catalog.rooms(room_id)`.

## A.17. Bảng notification.notification_aggregates

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `booking_id` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh đơn đặt vé. |
| `last_version` | `integer`; NOT NULL; Không khai báo DEFAULT. Watermark phiên bản đã xử lý. |

Ràng buộc của bảng:

- `PRIMARY KEY (booking_id)`.

## A.18. Bảng notification.notification_errors

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `source_key` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh nguồn nhập hoặc vị trí sự kiện lỗi. |
| `payload` | `text`; NOT NULL; Không khai báo DEFAULT. Nội dung JSON của sự kiện hoặc snapshot. |
| `error` | `text`; NOT NULL; Không khai báo DEFAULT. Nguyên nhân sự kiện không hợp lệ. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |

Ràng buộc của bảng:

- `PRIMARY KEY (source_key)`.

## A.19. Bảng notification.notifications

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `event_id` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh sự kiện; dùng làm khóa chống lặp ở outbox/inbox. |
| `booking_id` | `text`; NOT NULL; Không khai báo DEFAULT. Định danh đơn đặt vé. |
| `recipient` | `text`; NOT NULL; Không khai báo DEFAULT. Địa chỉ nhận thông báo. |
| `subject` | `text`; NOT NULL; Không khai báo DEFAULT. Tiêu đề thông báo. |
| `content` | `text`; NOT NULL; Không khai báo DEFAULT. Nội dung thông báo. |
| `status` | `text`; NOT NULL; DEFAULT 'PENDING'::text. Trạng thái theo CHECK của từng bảng. |
| `attempts` | `integer`; NOT NULL; DEFAULT 0. Số lần xử lý hoặc gửi đã thử. |
| `next_attempt_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm sớm nhất được thử lại. |
| `last_error` | `text`; Cho phép NULL; Không khai báo DEFAULT. Lỗi gần nhất để retry/đối soát. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |
| `sent_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm ghi nhận gửi thành công. |
| `delivery_owner` | `text`; Cho phép NULL; Không khai báo DEFAULT. Định danh worker đang claim delivery. |
| `delivery_lease_until` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Hạn quyền xử lý delivery. |

Ràng buộc của bảng:

- `PRIMARY KEY (event_id)`.
- `CHECK ((status = ANY (ARRAY['PENDING'::text, 'SENT'::text, 'DEAD'::text])))`.

## A.20. Bảng payment.payment_attempts

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `id` | `bigint`; NOT NULL; IDENTITY BY DEFAULT; PK. Định danh bản ghi trong bảng. |
| `payment_ref` | `text`; NOT NULL; Không khai báo DEFAULT; FK. Tham chiếu giao dịch thanh toán. |
| `outcome` | `text`; NOT NULL; Không khai báo DEFAULT. Kết quả của lần xử lý được audit. |
| `details` | `jsonb`; NOT NULL; DEFAULT '{}'::jsonb. Dữ liệu audit bổ sung, có thể chứa bằng chứng xử lý. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |

Ràng buộc của bảng:

- `FOREIGN KEY (payment_ref) REFERENCES payment.payments(payment_ref)`.
- `PRIMARY KEY (id)`.

## A.21. Bảng payment.payments

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `payment_ref` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Tham chiếu giao dịch thanh toán. |
| `booking_id` | `text`; NOT NULL; Không khai báo DEFAULT; UNIQUE. Định danh đơn đặt vé. |
| `user_id` | `text`; NOT NULL; Không khai báo DEFAULT. Định danh người dùng liên quan. |
| `amount` | `integer`; NOT NULL; Không khai báo DEFAULT. Số tiền giao dịch theo đơn vị VND. |
| `provider` | `text`; NOT NULL; DEFAULT 'VNPAY'::text. Nhà cung cấp hoặc provider kiểm thử. |
| `provider_txn_ref` | `text`; Cho phép NULL; Không khai báo DEFAULT. Tham chiếu gửi sang nhà cung cấp. |
| `provider_transaction_no` | `text`; Cho phép NULL; Không khai báo DEFAULT. Mã giao dịch tại nhà cung cấp. |
| `provider_paid_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm trả tiền được nhà cung cấp ghi nhận. |
| `processing_started_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm claim xử lý thanh toán. |
| `refund_request_id` | `text`; Cho phép NULL; Không khai báo DEFAULT. Định danh bền vững của yêu cầu hoàn tiền. |
| `refunded_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm xác nhận hoàn tiền. |
| `status` | `text`; NOT NULL; Không khai báo DEFAULT. Trạng thái theo CHECK của từng bảng. |
| `expires_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm hết hiệu lực. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |
| `updated_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm cập nhật gần nhất. |
| `requested_outcome` | `text`; Cho phép NULL; Không khai báo DEFAULT. Ý định kết quả đã claim, không bị đổi bởi retry khác. |
| `provider_payload` | `jsonb`; Cho phép NULL; Không khai báo DEFAULT. Payload dùng đối soát kết quả provider. |

Ràng buộc của bảng:

- `CHECK ((amount > 0))`.
- `UNIQUE (booking_id)`.
- `PRIMARY KEY (payment_ref)`.
- `CHECK ((status = ANY (ARRAY['PENDING'::text, 'PROCESSING'::text, 'PAID'::text, 'FAILED'::text, 'REFUND_PENDING'::text, 'REFUNDED'::text, 'REVIEW'::text])))`.

## A.22. Bảng seat.seat_holds

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `hold_id` | `text`; NOT NULL; Không khai báo DEFAULT; PK. Định danh hold gốc. |
| `showtime_id` | `text`; NOT NULL; Không khai báo DEFAULT; FK. Định danh suất chiếu. |
| `seat_id` | `text`; NOT NULL; Không khai báo DEFAULT; FK. Nhãn ghế trong suất/phòng. |
| `user_id` | `text`; NOT NULL; Không khai báo DEFAULT. Định danh người dùng liên quan. |
| `status` | `text`; NOT NULL; DEFAULT 'ACTIVE'::text. Trạng thái theo CHECK của từng bảng. |
| `expires_at` | `timestamp with time zone`; NOT NULL; Không khai báo DEFAULT. Thời điểm hết hiệu lực. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |
| `updated_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm cập nhật gần nhất. |
| `request_key` | `text`; Cho phép NULL; Không khai báo DEFAULT. Key idempotency của yêu cầu. |

Ràng buộc của bảng:

- `PRIMARY KEY (hold_id)`.
- `FOREIGN KEY (showtime_id, seat_id) REFERENCES seat.seats(showtime_id, seat_id)`.
- `CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'CONFIRMED'::text, 'EXPIRED'::text, 'RELEASED'::text])))`.

## A.23. Bảng seat.seats

| Trường | Định nghĩa và ý nghĩa |
|---|---|
| `id` | `bigint`; NOT NULL; IDENTITY BY DEFAULT; PK. Định danh bản ghi trong bảng. |
| `showtime_id` | `text`; NOT NULL; Không khai báo DEFAULT; UNIQUE. Định danh suất chiếu. |
| `seat_id` | `text`; NOT NULL; Không khai báo DEFAULT; UNIQUE. Nhãn ghế trong suất/phòng. |
| `status` | `text`; NOT NULL; DEFAULT 'AVAILABLE'::text. Trạng thái theo CHECK của từng bảng. |
| `hold_id` | `text`; Cho phép NULL; Không khai báo DEFAULT; FK. Định danh hold gốc. |
| `held_by` | `text`; Cho phép NULL; Không khai báo DEFAULT. Tài khoản đang giữ ghế. |
| `hold_expires_at` | `timestamp with time zone`; Cho phép NULL; Không khai báo DEFAULT. Thời điểm hết quyền giữ ghế. |
| `version` | `integer`; NOT NULL; DEFAULT 0. Version dùng cho CAS hoặc invalidation cache. |
| `created_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm tạo bản ghi. |
| `updated_at` | `timestamp with time zone`; NOT NULL; DEFAULT now(). Thời điểm cập nhật gần nhất. |

Ràng buộc của bảng:

- `FOREIGN KEY (hold_id) REFERENCES seat.seat_holds(hold_id) DEFERRABLE INITIALLY DEFERRED`.
- `PRIMARY KEY (id)`.
- `UNIQUE (showtime_id, seat_id)`.
- `CHECK ((status = ANY (ARRAY['AVAILABLE'::text, 'HELD'::text, 'BOOKED'::text])))`.

# PHỤ LỤC B. HƯỚNG DẪN KIỂM CHỨNG VÀ BÀN GIAO

## B.1. Chọn đúng profile

| Cấu hình | Mục đích | Đầu vào và lưu ý |
|---|---|---|
| start-dev.sh / infra/live/start.sh | Khởi động deployment HA/ownership đang active. | Giữ dữ liệu đã chuyển; đợi DB và standby, migration marker, rồi API; không recreate PG thường ngày. |
| database/docker-compose.yml | Cấu hình legacy và tham chiếu tương thích. | Không chạy up trực tiếp để thay deployment live đang phục vụ. |
| infra/proxy/compose.yml | Hai Booking/hai Seat và một origin cho kiểm thử phân tán. | Dùng backend/test/phase1.env.example, project cinema-phase1, web 24800. |
| infra/postgres-ha/compose.yml | Cụm Patroni/etcd/HAProxy thử failover. | Endpoint PostgreSQL 26432; database thử, không thay DB chính. |
| infra/ownership/compose.yml | Role/schema và owner API/projection. | Dùng fixture.env.example, project cinema-owned, web 34800, DB 35432. |

Không dùng mật khẩu fixture cho dữ liệu thật. Khi kết thúc các bài thử chỉ stop stack, giữ volume. Sau phiên nghiệm thu, các stack fixture được dừng để trả tài nguyên; website dự án đang dùng không bị đổi database theo các profile này.

## B.2. Lệnh chạy lại

Bộ regression cần hạ tầng test riêng và các biến môi trường được mô tả tại tài liệu repository:

```sh
docker compose -p cinema-integration -f backend/test/compose.integration.yml up -d --wait
CINEMA_TEST_DATABASE_URL=postgresql://postgres:roadmap_test@127.0.0.1:15432/cinema_test CINEMA_TEST_REDIS_URL=redis://127.0.0.1:16379 CINEMA_TEST_KAFKA_BROKERS=127.0.0.1:19092 npm test --prefix backend
CINEMA_TEST_DATABASE_URL=postgresql://postgres:roadmap_test@127.0.0.1:15432/cinema_test CINEMA_TEST_REDIS_URL=redis://127.0.0.1:16379 CINEMA_TEST_KAFKA_BROKERS=127.0.0.1:19092 npm run test:e2e --prefix frontend/web
npm run lint --prefix frontend/web
npm test --prefix frontend/web
npm run build --prefix frontend/web
```

Các URI trên chỉ là fixture công khai. Chạy các stack nặng lần lượt trên máy có ít RAM. Tham khảo README từng profile để tạo database HA, bootstrap ownership và dừng đúng project.

```sh
node backend/test/distributed/verify.js docs/verification/phase2/rerun
node backend/test/distributed/observe.js
node backend/scripts/verify-postgres-ha.js docs/verification/phase4/rerun
node backend/scripts/verify-ha-application.js
node backend/test/distributed/ownership.js
node backend/scripts/capture-report-ui.js
```

## B.3. Chỉ mục bằng chứng

| Đường dẫn | Nội dung |
|---|---|
| docs/verification/phase1/result.json và samples.csv | Tải Catalog/Seat trước/trong/sau Payment lỗi, recovery, container identity. |
| docs/verification/phase2/final/result.json | Cạnh tranh, replay, kill trước/sau quan sát commit, realtime và workload có xác nhận replica. |
| docs/verification/phase3/result.json | Correlation toàn chuỗi, structured log và metrics thu được. |
| docs/verification/phase4/continuous1 và continuous2 | Tải ghi xuyên failover, ACK journal và RTO. |
| docs/verification/phase4/application.json | API reconnect, replay booking và container ứng dụng giữ nguyên. |
| docs/verification/phase4/repeat2/result.json | Lượt chuyển chế độ chưa đủ điều kiện DCS, không xóa bằng chứng lỗi. |
| docs/verification/phase5/result.json và final-after-review/result.json | Mười nhóm HTTP contract/ownership test; lượt cuối thêm nhánh tiền chưa rõ sang REVIEW. |
| docs/verification/phase5/backend-tests.txt và browser-tests.txt | Regression thực tế, không cộng nhầm harness vào test runner. |
| docs/verification/phase5/ui.json | Thanh toán qua UI một origin, trạng thái cuối và page errors. |
| docs/report/data-dictionary.json | Kiểu cột, khóa và ràng buộc từ PostgreSQL catalog. |
| docs/report/diagrams | Nguồn Mermaid của 20 sơ đồ; PNG tương ứng ở assets. |

## B.4. Tài liệu cần cập nhật khi đóng góp

`system-review.md` là chỉ mục trạng thái và quyết định mới nhất; các checkpoint cũ được giữ như lịch sử. `DEMO.md` hướng dẫn trình diễn và đối chiếu chứng cứ. `docs/RECOVERY_PROTOCOL.md` quy định trạng thái, owner, retry và REVIEW. `docs/DATA_OWNERSHIP.md` cùng README các profile nêu biên dữ liệu và migration/rollback.

Contributor cần cập nhật hành vi, contract, migration/config, test thực chạy và giới hạn sau mỗi thay đổi có ý nghĩa. Không đổi kiến trúc một web thành nhiều ứng dụng chỉ để thể hiện số lượng thành phần; không chạy canonical schema public trên database đang split; không thay watermark bằng thời gian hiện tại nếu chưa kiểm tra nguồn.

# PHỤ LỤC C. TRIỂN KHAI TRÊN HỆ THỐNG ĐANG PHỤC VỤ

## C.1. Cấu hình đã kích hoạt

Từ ngày 24/11/2026, website tại **http://localhost:5174** được Nginx phục vụ trong project cinema-live. Năm service nghiệp vụ chạy bằng bảy container ứng dụng: Catalog, Booking/Auth hai instance, Seat hai instance, Payment và Notification. Redis/Kafka cũ được giữ; backend gộp và PostgreSQL đơn lẻ cũ đã dừng, volume vẫn tồn tại để đối chiếu.

Database cinema_management tại **127.0.0.1:55432** đi qua HAProxy tới primary của cụm hai PostgreSQL/Patroni. Ba etcd giữ DCS quorum. Synchronous strict đã bật, có standby đồng bộ. Runtime dùng role theo miền, không dùng quyền quản trị chung. Toàn bộ vẫn ở một Docker host; đây chưa phải chịu lỗi mất cả máy.

## C.2. Chuyển dữ liệu và nghiệm thu thực tế

| Nội dung | Bằng chứng và kết quả |
|---|---|
| Bản sao nguồn | Backup snapshot, khôi phục thử và khôi phục cuối đều khớp 19 bảng. |
| Sau chuyển ownership | Các cột gốc giữ nguyên; chỉ catalog_revision được loại rõ khỏi hash vì là bộ đếm cache. |
| Dữ liệu trước cutover | 20 phim, 5 suất cũ đã qua; DB đang chạy chưa có tài khoản/booking. Các dữ liệu này được giữ nguyên. |
| Thiết lập truy cập | Tạo admin theo yêu cầu trước; thêm 60 suất tương lai cho 20 phim, giữ 5 suất cũ. |
| Web và giao dịch | Login form, Admin, checkout cùng origin, BOOKED/PAID rồi CANCELLED/REFUNDED; một payment và ghế được trả lại. Provider giữ mock, không chuyển tiền ngân hàng. |
| Quyền runtime | 40 phép SELECT/DELETE chéo miền bị từ chối 42501 trên role đang dùng. |
| Chuyển primary | pg-a sang pg-b sau 19,553 giây; ghi xác nhận phục hồi 22,108 giây; 5/5 probe ACK còn, bảy instance ứng dụng không restart trong bài thử. |
| Khả dụng trong failover | 75 mẫu HTTP: 11 thành công và 64 unavailable; không diễn giải thành zero-downtime. |
| Backup active | Restore riêng và khớp 27 bảng (23 bảng miền, 4 bảng quản trị), kiểm tra lại quyền role. |
| Khởi động lại | Warm start giữ ID/startedAt PostgreSQL; cold stop/start đã chạy qua start-dev.sh và giữ dữ liệu, tài khoản, trạng thái đơn. |
| Chặn DB trống | Migration từ chối DB không có import marker, không tạo bảng hoặc seed dữ liệu trống. |

Lượt thử lệnh start ban đầu phát hiện build image PostgreSQL khiến hai node bị recreate và migration chạy sớm. Script hiện chỉ build image ứng dụng, start hạ tầng bằng no-recreate, đợi primary/standby, chạy migration rồi mới mở API. HAProxy dùng DNS resolver và reload master-worker. Lỗi và cách khắc phục này được ghi nhận để contributor không lặp lại.

Bản sao trước cutover và bản sao active nằm trong database/backups với quyền truy cập riêng, không đưa secret lên Git. Đơn checkout nghiệm thu được giữ làm audit ở trạng thái đã hủy/hoàn. Sau khi đã mở traffic, không chuyển lại DB cũ mà bỏ các ghi mới trên cụm HA.

## C.3. Vận hành và đối chiếu

```sh
./start-dev.sh
node backend/scripts/check-live.js
node backend/scripts/backup-live.js
```

Hướng dẫn chi tiết: [LIVE_DEPLOYMENT.md](docs/LIVE_DEPLOYMENT.md). Bằng chứng thực tế nằm tại [cutover](docs/verification/live/cutover.json), [checkout](docs/verification/live/flow.json), [login form](docs/verification/live/browser-login.json), [failover](docs/verification/live/failover.json), [restore active](docs/verification/live/active-backup-restore.json), [cold start](docs/verification/live/cold-start.json) và [chặn DB trống](docs/verification/live/startup-safety.json).

Báo cáo chính được cập nhật vào BaoCaoTongKet.docx theo nguồn Markdown, định dạng Times New Roman 14. Bản tệp trước khi thay thế được lưu riêng để có thể đối chiếu và phục hồi.

# PHỤ LỤC D. THIẾT KẾ MỞ RỘNG KHẢ DỤNG VÀ ĐỘC LẬP DỮ LIỆU

## D.1. Phân định trạng thái nghiệm thu

Tại thời điểm lập phụ lục, hệ thống đang phục vụ có bảy container ứng dụng, hai PostgreSQL/Patroni và ba etcd trên cùng máy. Redis, Kafka, Nginx và HAProxy còn đơn lẻ. Việc có mã nguồn hoặc cấu hình triển khai chưa được coi là hoàn thành vận hành. Kết quả được phân loại theo ba mức: đã phục vụ trên dữ liệu dự án; đã kiểm chứng trong môi trường riêng; hoặc mới ở bước thiết kế.

| Hạng mục | Trạng thái đã xác nhận | Điều kiện còn thiếu |
|---|---|---|
| Năm service và replica Booking/Seat | Đang phục vụ trên dữ liệu dự án. | Phân bố replica sang các máy độc lập. |
| PostgreSQL HA | Đã chuyển primary, kiểm tra ACK và phục hồi kết nối trên stack đang phục vụ. | Kiểm chứng mất host và mất mạng giữa các node. |
| Quyền sở hữu dữ liệu | Năm schema/role, từ chối truy cập chéo. | Năm database độc lập và loại bỏ khóa điều phối liên miền phụ thuộc cùng database. |
| Redis HA | Chưa kích hoạt; Redis hiện một node. | Replica, ba Sentinel, client nhận diện primary, thử chuyển primary và kiểm tra không bán trùng. |
| Kafka HA | Chưa kích hoạt; broker/controller hiện một node. | Quorum controller, replica dữ liệu, min ISR, chuyển topic/offset và kiểm tra phục hồi consumer. |
| Nginx/HAProxy HA | Chưa kích hoạt; mỗi loại một container. | Hai đường phục vụ và cơ chế chuyển điểm truy cập không có một proxy đơn lẻ phía trước. |
| Backup | Đã khôi phục bản sao active và đối chiếu dữ liệu. | Lịch sao lưu, bản sao ngoài host, WAL/PITR và phục hồi mất cả cụm. |
| Thanh toán và email | Thanh toán dùng mock; SMTP chưa cấu hình. | Merchant/IPN/refund thực và SMTP có xác thực. |
| Quan sát | Log, correlation và endpoint metrics có trong service. | Hệ thống thu thập, dashboard và cảnh báo tập trung. |

## D.2. Phân bố theo miền lỗi

Thiết kế đích sử dụng tối thiểu ba máy độc lập. Ba thành viên etcd, Sentinel và Kafka controller được bố trí khác máy để một máy dừng không làm mất đa số. Các replica của cùng service và các bản sao PostgreSQL không được đặt chung một miền lỗi. Mỗi máy phải có địa chỉ ổn định, đồng bộ thời gian, dung lượng đĩa phù hợp và chính sách truy cập mạng nội bộ. Các máy ảo cùng nằm trên một laptop chỉ chứng minh lỗi máy ảo; không chứng minh chịu lỗi laptop hoặc nguồn điện chung.

![Hình 25. Thiết kế đích đa máy; chưa được nghiệm thu trên các host độc lập](docs/report/assets/21-multihost-target.png)

HTTPS từ trình duyệt đi qua VIP do hai node biên quản lý hoặc bộ cân bằng tải bên ngoài có dự phòng. Hai Nginx phục vụ cùng phiên bản frontend, chuyển HTTP JSON và WebSocket tới các replica ứng dụng. Hai HAProxy database kiểm tra Patroni trước khi route PostgreSQL; client phải có đường chuyển endpoint. Việc đặt thêm một HAProxy duy nhất trước hai Nginx chỉ chuyển điểm lỗi sang HAProxy, chưa tạo HA đầu cuối. VRRP/VIP cần được xác nhận phù hợp mạng của các máy đích; mạng cloud có thể yêu cầu load balancer hoặc cơ chế chuyển IP của nhà cung cấp.

| Kết nối | Giao thức | Kiểm soát cần áp dụng |
|---|---|---|
| Trình duyệt → biên | HTTPS và WSS | Chứng chỉ hợp lệ, thời hạn kết nối và kiểm tra origin. |
| Nginx → service; service → owner API | HTTP JSON, tiến tới TLS nội bộ | Deadline, xác thực service, correlation và retry có điều kiện. |
| Service → database riêng | PostgreSQL wire protocol/TCP | Role theo miền, search_path riêng, không cấp CONNECT tới database khác. |
| Seat/Catalog → Redis primary | RESP; Sentinel khám phá primary | Timeout hữu hạn, tự kết nối lại, DB kiểm tra trạng thái ghế khi cache mất. |
| Booking → Kafka → Notification | Kafka protocol/TCP | acks=all, replication factor 3, min.insync.replicas=2, inbox dedup. |
| PostgreSQL → standby | Streaming replication | Kiểm tra lag, synchronous policy và quyền replication riêng. |
| Patroni → etcd; Sentinel → Redis | HTTP nội bộ; RESP | Ba thành viên khác máy, giới hạn truy cập mạng và kiểm tra quorum. |

## D.3. Redis, Kafka và tính đúng đắn khi chuyển primary

Redis sử dụng một primary, hai replica và ba Sentinel. Client lấy primary từ Sentinel thay vì giữ địa chỉ Redis cố định. Redis chỉ hỗ trợ cache, khóa hỗ trợ và Pub/Sub; tính đúng đắn cuối cùng của ghế phải do transaction, version và ràng buộc trong Seat database bảo vệ. Sentinel không biến replication bất đồng bộ thành lưu trữ nhất quán mạnh; khóa hoặc dữ liệu đã ACK vẫn có thể mất khi chuyển primary. Cần kiểm thử tranh ghế đồng thời trong khoảng chuyển primary, không chỉ kiểm tra PING thành công. [Redis Sentinel](https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/).

Kafka cần cả quorum metadata và bản sao dữ liệu topic. Ba broker không tự bảo đảm topic cũ đã có ba replica. Phải kiểm tra assignment, ISR, topic nội bộ và offset consumer, cấu hình acks=all và min ISR phù hợp. Việc chuyển từ cụm KRaft một controller sang quorum mới phải có kế hoạch bảo toàn sự kiện và offset; không format lại volume đang có dữ liệu. Outbox chỉ được đánh dấu SENT sau ACK; consumer ghi inbox và tác động nghiệp vụ trong cùng transaction. [Apache Kafka, KRaft](https://kafka.apache.org/38/operations/kraft/).

## D.4. Tách database và giao thức thay thế khóa chung

Mỗi miền có database riêng: Catalog lưu phim, phòng và lịch; Seat lưu ghế và hold; Booking lưu tài khoản, đơn, outbox và projection báo cáo; Payment lưu giao dịch, refund và đối soát; Notification lưu inbox và delivery. Schema và khóa ngoại nội miền được giữ. Tham chiếu liên miền dùng ID và snapshot; truy cập qua owner API hoặc sự kiện, không dùng dblink, FDW hay quyền quản trị để JOIN chéo.

Điểm phải thay đổi trước khi chuyển dữ liệu là khóa catalog:sales. PostgreSQL advisory lock chỉ có tác dụng trong phạm vi database tương ứng. Giữ nguyên cùng tên khóa trong hai database khác nhau không còn bảo vệ thao tác sửa lịch cạnh tranh với tạo hold. Giao thức đích đặt hàng rào bán tại Seat: Catalog ghi operation bền vững, yêu cầu Seat chặn nhận hold mới, thực hiện thay đổi sau khi kiểm tra hold/booking, ghi kết quả operation cùng transaction, rồi giải phóng hàng rào. Seat kiểm tra hàng rào trong chính transaction ghi hold. Khi mất response hoặc process dừng giữa chừng, hàng rào không tự hết hạn để mở bán khi kết quả Catalog chưa rõ; việc phục hồi chỉ dựa trên kết quả operation đã commit hoặc đã hủy có chứng cứ.

Chuyển dữ liệu cần maintenance ngắn: đóng nhận ghi, đợi request đang chạy kết thúc, chụp snapshot, khôi phục từng miền, đối chiếu count/hash, áp dụng quyền CONNECT, cấu hình URL từng service rồi kiểm tra giao dịch. Giữ database nguồn ở trạng thái đối chiếu; khi đã mở ghi mới, không chuyển ngược về bản nguồn cũ vì sẽ bỏ lại giao dịch mới. Báo cáo chỉ ghi nhận tách database hoàn thành sau khi các service thực sự dùng database riêng và thử tranh chấp sửa lịch/giữ ghế đạt.

## D.5. Tiêu chí nghiệm thu mở rộng

| Phép thử | Kết quả bắt buộc ghi nhận |
|---|---|
| Dừng Redis primary | Bầu primary mới, client tự kết nối lại, không có ghế bán trùng; ghi thời gian gián đoạn. |
| Dừng một Kafka broker/controller | Quorum và ISR còn đủ, outbox tiếp tục hoặc giữ PENDING đúng quy tắc, consumer không tạo tác động lặp. |
| Dừng một Nginx hoặc HAProxy | Điểm truy cập vẫn phục vụ qua node còn lại; WebSocket có thể reconnect, booking không bị nhân bản. |
| Mất một máy | Đo từ phía client ở ngoài máy lỗi; xác nhận quorum, primary, replica ứng dụng và endpoint vẫn truy cập được. |
| Mất response khi sửa lịch | Hàng rào giữ đúng trạng thái; không dùng quote cũ để tạo hold; có đường phục hồi hữu hạn và audit. |
| Tách database | Mỗi service báo đúng current_database; truy cập database khác bị từ chối; dữ liệu trước/sau khớp và checkout/hoàn tiền hoạt động. |

Các phép thử cần ghi thời điểm lỗi, thời gian phục hồi, số ACK trước lỗi, ID dữ liệu đối chiếu và lỗi quan sát được. Không dùng số container, việc khởi động thành công hoặc ảnh dashboard thay cho bằng chứng chịu lỗi.

# TÀI LIỆU THAM KHẢO

1. Tài liệu mẫu của dự án, `Mẫu PTTK.docx`: bố cục bốn phần, danh sách chức năng, thiết kế giao dịch, CSDL, công nghệ, giao diện và kiểm thử.
2. Mã nguồn và lockfile Cinema_Management; `system-review.md`, `DEMO.md`, các checkpoint và bằng chứng trong `docs/verification/`.
3. [Galaxy Cinema – Hệ thống lấy vé QR](https://www.galaxycine.vn/khuyen-mai/trai-nghiem-he-thong-dat-ve-moi-tai-galaxy-cinema/). Truy cập ngày 24/11/2026.
4. [Vista – Thông tin giải pháp chính thức](https://vista.co/). Truy cập ngày 24/11/2026.
5. [Patroni – Replication modes](https://patroni.readthedocs.io/en/latest/replication_modes.html). Truy cập ngày 24/11/2026.
6. [PostgreSQL 16 – Log-shipping standby servers](https://www.postgresql.org/docs/16/warm-standby.html). Truy cập ngày 24/11/2026.
