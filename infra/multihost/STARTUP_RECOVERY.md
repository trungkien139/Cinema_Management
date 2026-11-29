# Khởi động, phục hồi và nghiệm thu service multihost

Cập nhật 29/11/2026. Profile `cinema-lan-a/b/c`, năm database riêng theo service. Trạng thái và các quyết định hiện hành: [MULTIHOST_PLAN](../../docs/MULTIHOST_PLAN.md).

## Bản phát hành đã triển khai

| Máy | Image | Trạng thái |
|---|---|---|
| A, Mac ARM | `cinema-backend:startup-20261129-v3-arm64` | Đủ năm service |
| B, Windows Linux containers | `cinema-backend:startup-20261129-v3-b-amd64` | Đủ năm service |
| C, Windows Linux containers | `cinema-backend:startup-20261129-v3-amd64` | Đủ năm service |

Đã xác minh 76 hash source và dependency JSON/lock tương đương trên image nền mỗi máy. Mỗi `.env` giữ `BACKEND_IMAGE` riêng; tag/ID image giữa các máy có thể khác nhau theo kiến trúc và image nền. Năm database/role, URL, volume và dữ liệu hiện hành giữ nguyên.

Đã nghiệm thu đủ 15 readiness=200; luồng thanh toán/hủy/hoàn tiền/thông báo qua ba Booking và bài 20 khách tranh cùng ghế đều đạt. Dừng Payment A: 18/18 lần đọc trạng thái qua ba edge được Payment B/C phục vụ; đã bật lại A và readiness về 200. Đây là thử lỗi một replica ứng dụng; Đã có thêm bài mô phỏng mất toàn stack theo host và bảng số đo tại [DEMO](../../DEMO.md); physical power-off, partition/fencing, RPO toàn cục và restore vẫn cần nghiệm thu riêng.

## Hành vi phục hồi

1. HTTP mở trước DB. Mất DB lúc boot không làm Node thoát/restart liên tục; khởi tạo thử lại tuần tự, backoff 1/2/4/8/10 giây giữa các lần thử, ngoài thời gian chờ của từng kết nối.
2. Worker/consumer chỉ bắt đầu sau khởi tạo thành công. Lỗi cố định như sai mật khẩu được báo `startup.status=failed`; sửa cấu hình rồi recreate instance đó.
3. Mỗi dependency chỉ có một probe đang chạy, dùng chung kết quả trong một giây. Readiness 5 giây, HTTP health 8 giây, Docker health 10 giây; timeout không dồn hàng đợi query.
4. Client PostgreSQL đang được mượn khỏi pool có listener riêng. Mất kết nối giữa hai query không làm Node thoát; client lỗi bị loại khi release. Không thêm replay SQL/transaction.
5. Khi chưa đủ dependency bắt buộc, `/api` trả `503 SERVICE_NOT_READY`, `Retry-After: 5`. Khi DB phục hồi, service tự kiểm tra lại.
6. `INTERNAL_HTTP_TIMEOUT_MULTIPLIER=3` riêng cho multihost: deadline HTTP nội bộ 8/10/20 giây thành 24/30/60 giây. Điều kiện idempotency và số lần retry giữ nguyên. Nginx read timeout 90 giây, HAProxy web 120 giây; timeout SQL proxy vẫn 60 giây.
7. PostgreSQL mỗi node có giới hạn RAM 768 MiB. Đã ghi nhận OOM trên A ở 384 MiB khi thử tải; cập nhật resource trực tiếp và lưu Compose, không recreate DB để tăng RAM. Bài 20 client sau đó đạt và không tăng restart count PG A.

| Endpoint/trạng thái | Ý nghĩa |
|---|---|
| `/live=200` | Tiến trình HTTP còn sống |
| `/ready=503`, `waiting_for_database` | Khởi tạo chưa nối được DB; xem attempts/errorCode |
| `/ready=503`, `failed` | Lỗi khởi tạo cố định cần xử lý |
| `/ready=503`, `postgres=unavailable` | DB/kết nối/khả năng ghi đang mất sau khi đã khởi tạo |
| `/ready=200` | DB writable; Seat còn cần Redis; Kafka có thể báo degraded do outbox |
| Docker unhealthy, restart không tăng | Service đang sống nhưng chưa nhận nghiệp vụ; đọc Health log |

`READINESS_REQUIRE_WRITABLE_DB=true` kiểm tra standby/read-only. `/health` cũ giữ tương thích; dùng `/ready` khi nghiệm thu phục vụ.

## Khi bật lại B/C hoặc sau outage

1. Bật Tailscale và Docker Desktop, giữ máy không sleep. Trong Portainer chọn đúng environment và stack `cinema-lan-a/b/c`. Start container stopped đang có, giữ volume/config.
2. Kiểm tra etcd đủ quorum 2/3, đúng một PostgreSQL primary, standby streaming/catch-up và SQL proxy chọn primary. Kiểm tra thêm Sentinel và Kafka ISR. Không chạy `init`, reset etcd, ép promote hay `down -v` để chữa lỗi kết nối.
3. Từ A chạy kiểm tra chỉ đọc:

   ```sh
   python3 infra/multihost/verify-startup-recovery.py
   ```

   Hỏi mật khẩu Portainer nếu chưa có `PORTAINER_PASSWORD`. Exit 0 khi 15 readiness=200 và ownership đúng; JSON còn ghi Docker health, restart count, image và hạ tầng từng host. Cổng Catalog/Seat/Booking/Payment/Notification lần lượt là 14006/14001/14003/14004/14005.
4. Nếu instance đã đúng bản phát hành, không recreate chỉ để nối DB. Áp dụng lại trên A khi có thay đổi:

   ```sh
   docker compose --env-file infra/multihost/.env -f infra/multihost/compose.yml up -d --no-deps catalog seat booking payment notification
   ```

## Phát hành source mới

Đặt tag mới cho mỗi bản sửa, chuẩn bị image đúng kiến trúc; không đổi tag đang chạy thành source khác. Với dependency không đổi, có thể tạo delta nhỏ từ image đang có bằng container helper mạng `none`:

```sh
python3 infra/multihost/stage-startup-delta.py
```

Mặc định chuẩn bị tag B ở bảng trên. Để chuẩn bị trên A/C, chỉ định `STARTUP_DELTA_NODE=a/c` và `STARTUP_DELTA_IMAGE` đúng tag/kiến trúc. Công cụ từ chối package/lock có nội dung JSON khác; chỉ bỏ qua khác biệt định dạng CRLF. Sau patch phải khớp đủ hash source. Không copy `.env` hay secret vào image. Bản v3 đã dùng delta trên cả ba máy, mỗi gói khoảng 10 KiB.

Triển khai B/C từ A:

```sh
python3 infra/multihost/deploy-startup-recovery.py
```

Script chọn tag delta B nếu đã có; `STARTUP_RECOVERY_IMAGE_B/C` cho phép chỉ định tag mỗi máy. Backup config/inspect vào `secrets`, giữ URL/role/secret, cập nhật `.env` và source config; thay lần lượt instance, kiểm tra liveness, phục hồi instance cũ nếu tạo/start lỗi. Instance đúng tag được giữ nguyên. Host offline ghi `pending`; liveness đạt vẫn phải nghiệm thu readiness và nghiệp vụ.

Với build đầy đủ, dùng Dockerfile chuẩn, save image vào `generated/startup-recovery-v3-amd64.tar.gz` hoặc chỉ định `STARTUP_RECOVERY_ARCHIVE`. Archive này không nằm trong Git và không được giả định đã có trên máy khác. Bản v3 hiện có sẵn dưới dạng image cục bộ trên A/B/C; không yêu cầu archive khi image đích đã có.

Khi thay config edge, `STARTUP_RECOVERY_REFRESH_EDGE=true` sẽ restart HAProxy/Nginx trên B/C sau khi stage file. Thực hiện trước smoke vì restart proxy ngắt kết nối đang đi qua nó. Chỉ cập nhật source file chưa áp dụng timeout mới vào process đang chạy.

## Kiểm thử nghiệp vụ theo thứ tự

Các lệnh dưới tạo tài khoản/booking fixture qua API, rồi hủy/hoàn tiền và disable tài khoản. Giữ ba máy online trong suốt đợt thử; không chạy tranh ghế cùng lúc với smoke sửa Catalog vì sales barrier tạm khóa bán vé.

```sh
MULTIHOST_SMOKE_FIXTURE_ACCOUNT=true MULTIHOST_EXPECTED_REPLICAS=3 MULTIHOST_SMOKE_REPORT=docs/verification/multihost/startup-rollout-flow-v3.json node backend/scripts/verify-multihost-independent.js
MULTIHOST_SMOKE_FIXTURE_ACCOUNT=true MULTIHOST_CONTENTION_HOSTS=a,b,c MULTIHOST_CONTENTION_CLIENTS=20 node backend/scripts/verify-multihost-contention.js
MULTIHOST_ALLOW_SERVICE_FAULT_TEST=true node backend/scripts/verify-multihost-payment-failover.js
```

Lệnh cuối dừng đúng `cinema-lan-a-payment-1`, chỉ đọc payment fixture đã có qua ba edge nội bộ, rồi start và kiểm tra readiness lại trong finally. Không dừng PostgreSQL, Redis, Kafka hay toàn host trong bài này. Kết quả một replica không thay thế bài chịu lỗi toàn host/RTO/RPO.

Backend có 33 bài: 23 pass, 10 skip do thiếu fixture tương ứng, 0 fail. Startup integration chạy riêng: 1 pass, gồm năm process qua mất/kết nối lại DB và ngắt client đang mượn; Kafka tắt trong fixture. Sáu bài công cụ config pass. Kết quả live và giới hạn được tổng hợp tại [startup-rollout-summary.json](../../docs/verification/multihost/startup-rollout-summary.json).

## Bài thử mất toàn stack trên một host

Từ A: `python3 infra/multihost/test-host-ha.py --allow-host-fault --nodes a,b,c`. Mỗi lượt dừng cưỡng bức 12 container project, kiểm tra hai host còn lại, đối chiếu mẫu ACK và chạy giao dịch mới, rồi khôi phục policy/start host và chờ đủ cụm. Không dừng Portainer/Agent hay project khác. Hướng dẫn GUI, phạm vi mô phỏng, bảng mọi lượt và lỗi HTTP tạm thời nằm trong [DEMO.md](../../DEMO.md). Nếu bị ngắt, dùng `--restore <private-state-file>` như hướng dẫn trong DEMO.

## SQL proxy chập chờn dù PostgreSQL vẫn sống

Đợt 29/11 đã sửa deadline health check trên cả ba máy: HAProxy SQL check 10 giây/connect 5 giây/inter 5 giây/fall 3/rise 2, web check 5 giây; Patroni giám sát qua Unix socket với statement timeout 5 giây. Trước đó primary chậm trên đường mạng/CPU có thể vượt 2 giây và bị cả ba proxy loại nhầm. Giữ nguyên leader lease/quorum và `/primary`, không đổi sang `/live` hoặc bỏ writable DB check.

`python3 infra/multihost/apply-healthcheck-fix.py` áp dụng lần lượt B/C/A, backup/validate config, reload Patroni, chỉ nối lại session `Patroni restapi` và restart proxy. Có gián đoạn kết nối qua proxy đang restart; chạy ngoài giao dịch demo. PostgreSQL không restart; không gọi công cụ này lặp lại khi chỉ muốn xem trạng thái. Trên Windows, helper bảo toàn quyền đọc file bind mount.

Theo dõi chỉ đọc: `python3 infra/multihost/monitor-proxy-health.py` (mặc định 600 giây; nhập mật khẩu Portainer trong terminal). JSON ghi từng mẫu 15 readiness, ba web và backend SQL. Chẩn đoán tại console container HAProxy: `wget -qO- 'http://127.0.0.1:8404/stats;csv'`. Không mở cổng 8404 ra mạng. Standby trả 503 là đúng; primary mới là backend phải UP. Các kết quả cuối ở `docs/verification/multihost/healthcheck-fix-*.json`.

Regression độc lập: `HA_PROXY_DOCKER_TEST=1 python3 -m unittest discover -s infra/multihost -p test_haproxy_health.py`. Fixture dùng peer giả và container tạm, không kết nối database đang phục vụ. Không coi các thời gian failover của cấu hình cũ là phép đo sau sửa.

Nếu sửa file cấu hình trực tiếp trong checkout A trước khi triển khai, lưu bản trước sửa ra thư mục riêng và đặt `HEALTH_FIX_ORIGINAL_A_ROLLBACK` tới thư mục đó để rollback A dùng đúng snapshot. Không tái dùng snapshot từ đợt cũ.
