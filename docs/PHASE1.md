# Giai đoạn 1 — Tách service và cô lập lỗi

Ngày kiểm chứng: **24/11/2026**. Nhánh triển khai: `feature/distributed-hardening`, base commit `56e227d`.

## Phạm vi

- Một image Node.js, 5 container chạy trực tiếp Catalog, Seat, Booking/Auth, Payment, Notification.
- Job migration riêng, Docker DNS, bounded HTTP clients và graceful shutdown.
- Sửa vòng chờ refund callback; giữ contract API, idempotency, version/transaction, outbox, dedup và recovery.
- Chưa có load balancer, replica deployment, worker lease xuyên replica, observability toàn tuyến, HA hoặc schema ownership riêng. Không thêm Auth/POS service hoặc AI.

## Migration và khởi động

`database/schema.sql` sở hữu BEGIN/COMMIT và advisory lock. Các upgrade legacy trước đây nằm trong startup đã được đưa vào transaction này. `backend/scripts/migrate.js` dùng một connection chạy toàn bộ SQL, rollback khi lỗi, không tạo transaction lồng. Các module `ensureBookingSchema`/`ensurePaymentSchema` vẫn dùng được cho compatibility fixture; server production không gọi chúng lúc startup.

Compose đợi job `migrate` thành công rồi mới start API; PostgreSQL có healthcheck TCP để tránh coi PostgreSQL tạm thời trong bước init là server sẵn sàng. Chạy migration lại không xóa dữ liệu; dữ liệu lịch sử thiếu cha vẫn được báo theo cơ chế NOT VALID trước đó.

Test có hai migration job đồng thời và lỗi trước COMMIT để chứng minh rollback. Hai process Payment còn được khởi động đồng thời bằng role chỉ có DML: nếu chúng cố ALTER TABLE thì test thất bại. Đây là test startup, chưa phải deployment nhiều replica hoặc bằng chứng tăng throughput.

## HTTP và refund

`backend/shared/http-client.js` dùng keep-alive agent giới hạn mặc định 32 active/total sockets và 8 idle sockets mỗi agent/process. Deadline bao gồm thời gian đợi socket; timeout riêng theo thao tác giữ ở mức 8/10/20 giây. Retry transport tối đa một lần, chỉ bật rõ ràng với Idempotency-Key và trong tổng deadline. Không retry business conflict hoặc tự retry refund khi kết quả chưa rõ. Transport failure trả 503 với mã service phù hợp.

Booking claim CANCELLING trong khóa ngắn rồi thả khóa trước khi gọi Payment. Payment có thể callback `payment-outcome` về Booking trước khi trả lời refund. Cập nhật/refund/release vẫn dùng định danh bền vững và finalize có điều kiện; BOOKING_CANCELLED/outbox cùng transaction. Regression test gọi callback thật qua HTTP trong lúc cancellation đang đợi phản hồi Payment và đòi hoàn thành trong 1,5 giây.

## Shutdown

SIGTERM/SIGINT: ngừng nhận request HTTP, ngừng tick worker, drain request/job đang chạy rồi đóng HTTP agents, Kafka, Redis, DB và advisory-lock pool. Seat đóng Socket.IO để không giữ WebSocket mãi. Worker stop trả promise của công việc đang chạy. Khi stop hook lỗi vẫn thử đóng các resource còn lại và thoát nonzero; quá deadline thì thoát lỗi, để trạng thái bền vững được đối soát khi khởi động lại.

Mặc định shutdown deadline 30 giây và Compose grace 40 giây. Có test request/job đang chạy và test cleanup khi một stop hook thất bại. Không cam kết giữ nguyên response của client đã ngắt kết nối hoặc không cần recovery khi process bị SIGKILL.

## Chạy lại nghiệm thu độc lập

Từ gốc repo, kiểm tra các cổng 25432, 26379, 29092, 24601, 24603, 24604, 24606 đang trống. Không dừng container ngoài dự án để giải phóng cổng. File `backend/test/phase1.env.example` chỉ chứa credential fixture công khai.

```sh
docker compose --env-file backend/test/phase1.env.example -p cinema-phase1 -f backend/test/compose.phase1.yml up -d --build
node backend/scripts/verify-service-isolation.js
```

Harness kiểm tra ownership project trước khi dừng Payment, tự tạo room/suất/tài khoản fixture. Nó chạy 30 giây trước lỗi, dừng Payment ít nhất 60 giây, rồi đo 30 giây sau khi Payment sẵn sàng; phát khoảng 5 GET/giây cho mỗi endpoint movies/showtimes/seats. Thời gian tổng khoảng 2–4 phút, có thể dài hơn do recovery backoff. Chạy tuần tự với backend/browser tests để tránh tranh CPU/RAM của máy thuyết trình.

Kết quả: `docs/verification/phase1/result.json` và `samples.csv`. p95 tính bằng nearest-rank trên toàn bộ mẫu của từng endpoint/giai đoạn, bao gồm cả mẫu lỗi nếu có; timeout mẫu là 2 giây. Số request thực tế được ghi lại, không mặc định số mẫu lý tưởng.

Trong thời gian Payment tắt, harness kiểm tra thanh toán nhận 503 trong deadline và booking chưa BOOKED/PAID. Một payment fixture được đặt PROCESSING/requested_outcome=SUCCESS bằng SQL để kiểm chứng recovery sau restart. **Đây là persisted-state injection trên DB test, không phải một giao dịch ngân hàng thật hoặc thử cắt mạng thực tế.** Worker recovery hiện có phải tự gọi reconcile để hội tụ; harness không gọi reconcile thủ công. Cửa sổ quan sát tối đa 120 giây do retry có backoff, không sửa backoff nghiệp vụ để làm đẹp kết quả.

Sau khi đo, chạy lệnh sau để giữ nguyên dữ liệu nhưng dừng stack test:

```sh
docker compose --env-file backend/test/phase1.env.example -p cinema-phase1 -f backend/test/compose.phase1.yml stop
```

## Kết quả và lần chạy chưa đạt

Kết quả cuối và các chỉ số cụ thể nằm trong `verification/phase1/result.json`; tổng hợp baseline/tests nằm trong `verification/phase1-tests.json`.

- `phase1-attempt1`: giữ nguyên lần đo chưa đạt. Trong lúc chạy chồng browser tests có 42/45/44 mẫu GET thất bại lần lượt ở movies/showtimes/seats; chưa đủ cơ sở quy toàn bộ nguyên nhân cho một service. Observation recovery khi đó chỉ 30 giây và quá ngắn cho backoff; trạng thái sau đó vẫn tự hội tụ. Không đổi timeout mẫu để bỏ qua lỗi này.
- `phase1-attempt2`: chạy tuần tự đã đạt toàn bộ 1.788 GET, payment lỗi có kiểm soát, không restart service khác, recovery tự động. Sau đó bổ sung cleanup-error regression test và rebuild image cuối, nên đo thêm lượt cuối ở `phase1` thay vì dùng kết quả của image trước để đại diện toàn bộ code cuối.
- Browser E2E từng có một lần timeout điều hướng khi chạy chồng phép đo; chạy lại riêng và toàn bộ suite tuần tự đều đạt. Không tăng timeout E2E hoặc bỏ assertion để che lỗi.

## Chuyển stack ứng dụng và rollback

Trong lượt kiểm chứng, stack chính `cinema-backend` cũ và DB ứng dụng không bị dừng/chuyển đổi. Để chuyển bằng mã mới:

```sh
./start-dev.sh
```

Script xác minh labels của legacy `cinema-backend` thuộc đúng checkout trước khi dừng nó. PostgreSQL/volume hiện hữu được giữ nguyên. Nếu Compose rollout thất bại ngay trong bước up, script dừng API mới và chạy lại legacy backend. Nếu lỗi xảy ra ở bước kiểm tra API sau up, dùng logs để chẩn đoán; không có tuyên bố rollback tự động mọi lỗi.

Rollback vận hành về container cũ khi cần (chỉ khi container đó vẫn tồn tại và thuộc dự án):

```sh
docker compose --env-file database/.env -f database/docker-compose.yml stop catalog seat-management booking-order payment notification
docker start cinema-backend
```

Không đổi `.env` thật trong commit. Giữ host API mặc định để frontend hiện tại tiếp tục dùng cùng contract/cổng. Các biến host port phục vụ stack test; nếu tùy biến cổng API của web local thì phải cấu hình truy cập frontend tương ứng. Giai đoạn này chưa thêm unified proxy.

## Giới hạn bằng chứng

Các test chỉ chứng minh process/container isolation trên một máy. DB, Redis, Kafka và host vẫn có điểm lỗi đơn. Test refund callback dùng adapter fixture, chưa kiểm chứng merchant VNPay thật. Kết quả latency là trên máy đang chạy nhiều workload khác, không phải benchmark sản xuất hoặc SLO cam kết. Stage 2 phải kiểm chứng cạnh tranh qua nhiều instance riêng.


## Tổng hợp nghiệm thu bản build cuối

| Tiêu chí | Số liệu thực tế | Kết quả |
| --- | --- | --- |
| GET movies trước/trong/sau lỗi | 149/297/149 request; p95 207,662 / 205,724 / 192,016 ms | Đạt, 0 lỗi |
| GET showtimes trước/trong/sau lỗi | 149/297/149 request; p95 207,483 / 205,451 / 191,922 ms | Đạt, 0 lỗi |
| GET seats trước/trong/sau lỗi | 149/297/149 request; p95 206,350 / 204,186 / 191,211 ms | Đạt, 0 lỗi |
| Payment không sẵn sàng ít nhất 60 giây | 61.911 ms tới khi API sẵn sàng lại; stop mất 307 ms, exit 0 | Đạt |
| Thanh toán lúc Payment tắt | HTTP 503 PAYMENT_SERVICE_UNAVAILABLE sau 34,624 ms; không BOOKED/PAID giả | Đạt |
| Không restart lan truyền | Catalog/Seat/Booking/Notification cùng container ID, StartedAt, restart count 0 trước/sau | Đạt |
| Recovery tự động sau bật lại Payment | BOOKED/PAID sau 20.674 ms từ lệnh restart, gồm backoff; không manual reconcile | Đạt |
| Không nhân bản payment trong 2 đơn thử | 2 payment, 2 booking cuối BOOKED/PAID | Đạt |
| Shutdown toàn bộ 5 service sau phép đo | Cả 5 exit 0, không OOM; không xóa volume | Đạt |
| Backend tests | Baseline 26/26 → 35/35, fail 0, skip 0 | Đạt |
| Frontend unit / browser | Baseline 2/2 và 9/9 → 2/2 và 9/9 | Đạt |
| Lint/build, shell/config | Lint/build đạt; bash syntax và Compose config đạt | Đạt |

Tổng 1.785/1.785 GET thành công. Raw samples/metadata: [result.json](verification/phase1/result.json), [samples.csv](verification/phase1/samples.csv), [test results](verification/phase1-tests.json), [shutdown](verification/phase1-shutdown.json). Tỷ lệ và latency chỉ áp dụng cho workload/máy thử được mô tả, không phải cam kết công suất hệ thống.


**Quan sát vận hành cuối lượt:** backend legacy và PostgreSQL ứng dụng có restart count 0; Kafka ứng dụng đang có restart count 1. Không có bằng chứng đủ từ Docker events để xác định nguyên nhân lần restart này. Harness chỉ phát lệnh stop/start tới Payment thuộc cinema-phase1, không phát lệnh dừng Kafka ứng dụng. Vì các workload vẫn chung host/Docker VM, không suy từ kết quả fixture rằng mọi workload khác trên máy hoàn toàn không bị ảnh hưởng.
