# Tối ưu độ trễ CineMax — 30/11/2026

Đã áp dụng thực tế trên A/B/C, giữ 15 instance, năm database độc lập, quorum và cơ chế xác nhận giao dịch hiện hành.

## Bằng chứng và nguyên nhân

Tailscale A→B/C đang đi qua DERP (sin/hkg), ping quan sát khoảng 70–160 ms và có dao động. Trước tối ưu, Nginx chia vòng tròn giữa ba IP cho mỗi service: một request có thể đi qua nhiều máy dù máy nhận đã có đủ năm service. Địa chỉ owner API/proxy SQL còn đi qua cổng công bố của host thay vì mạng Docker. Đo kết nối mới SQL có thể mất khoảng 0,7 giây trên đường relay; truy vấn đọc đã có kết nối khoảng 70–150 ms từ A/B, vài ms tại C đang giữ primary. Redis master trên B: ping 2–3 ms cục bộ, 100–200 ms từ A/C tại cửa sổ đo.

Trang admin còn gọi GET danh sách ghế cho mọi suất: 122 request ở bộ dữ liệu đo, cạnh tranh các pool DB chỉ bốn kết nối mỗi service.

## Các thay đổi đã triển khai

- Nginx ưu tiên service cùng mạng Docker; ba cổng service công bố qua Tailscale giữ vai trò dự phòng. Dùng resolver Docker, upstream có vùng nhớ dùng chung và resolve động để theo IP mới khi container bị thay thế. Đã nginx -t trước graceful reload từng gateway. Không bật `non_idempotent` để phát lại POST đã gửi.
- Owner API ưu tiên `gateway:8081`; SQL ưu tiên `haproxy:6432`. Danh sách dự phòng vẫn có đủ A/B/C. Tất cả đường SQL vẫn đi qua HAProxy chọn Patroni primary; không ghi vào standby, không đổi synchronous mode/quorum hoặc tắt khóa.
- DB_IDLE_TIMEOUT_MS=30000: giữ kết nối rảnh 30 giây thay vì 10 giây, dưới timeout TCP 60 giây của proxy. Không tăng số pool/kết nối hoặc tự phát lại SQL bị đứt giữa giao dịch.
- API quản trị POST `/api/bookings/admin/seat-overview`, có bảo vệ ADMIN, mỗi lô tối đa 200 ID. Booking gọi Seat, Seat gọi Catalog lấy layout bằng một truy vấn và đọc trạng thái ghế của chính mình bằng một truy vấn; không đọc chéo database. Ghế chưa có bản ghi vẫn được tính AVAILABLE theo layout, giữ danh sách ghế đã đặt, không tính ghế đã bỏ khỏi layout. Các thao tác giữ ghế/thanh toán vẫn xác minh dữ liệu gốc và khóa như trước.
- Frontend thay 122 GET bằng một request tổng hợp trong bộ dữ liệu hiện tại; tự chia lô nếu trên 200 suất. Không xóa thông tin ghế. Build mới chỉ được công bố sau khi các backend đã sẵn sàng, asset ghi trước, index ghi cuối.
- Bật gzip JSON/JS/CSS (bundle JS hiện tại khoảng 352 KB còn 118 KB trên đường truyền tại kiểm tra), cache dài hạn cho asset có tên hash; index HTML dùng no-cache. Không cache response cá nhân, trạng thái giữ ghế hoặc quyết định thanh toán; kiểm tra catalog_revision hiện hành được giữ nguyên.

## Đo trước/sau

Một máy client Mac, cùng bốn origin (URL chung và IP A/B/C), cùng năm route; một lượt làm nóng rồi sáu lượt đọc nối tiếp cho từng route. Các origin chạy song song. Tổng 120 lượt đo mỗi pha đều HTTP 200; không tạo booking/payment để benchmark. Route sơ đồ ghế được giữ cùng ID giữa hai pha. Giá trị dưới đây là trung vị, không phải p95/SLA hay kiểm thử tải/concurrency.

| API qua URL chung | Trước (ms) | Sau (ms) | Giảm |
|---|---:|---:|---:|
| Health | 116 | 254 | -119.0% |
| Danh sách phim | 948 | 328 | 65.4% |
| Suất chiếu | 720 | 327 | 54.6% |
| Sơ đồ ghế | 930 | 104 | 88.8% |
| Thống kê admin | 476 | 114 | 76.1% |

Health qua URL chung không nhanh hơn trong cửa sổ này (116→254 ms); dao động mạng vẫn tồn tại. Các API đọc đo được giảm khoảng 55–89% qua URL chung, không suy rộng thành mọi request hoặc toàn bộ checkout. Số liệu từng máy, min/max và mọi mẫu được giữ trong `docs/verification/performance/before.json`, `after.json`, `comparison.json`.

## Kiểm chứng chức năng

- API tổng hợp trả đủ 122 suất; so sánh ba suất với GET ghế hiện hành, tổng/đã đặt/đang giữ/trống/danh sách ghế đã đặt khớp. Không có token trả 401, danh sách ID sai trả 400.
- Browser dùng dữ liệu live: admin sẵn dữ liệu sau khoảng 2,1 giây ở lần đo, một request tổng hợp, không có GET ghế theo từng suất. Chưa đo thời gian render admin trước thay đổi nên không suy ra phần trăm giảm thời gian toàn trang. `browser-attempt1.json` giữ lỗi harness chọn nhầm bảng Analytics thay cho bảng suất chiếu; đã sửa locator và kiểm tra lại, không sửa ứng dụng để vượt kiểm thử.
- Hai ca unit tổng hợp ghế và bốn ca email đạt; một ca email cần DB kiểm thử riêng được skip. Mười ca HTTP/SQL failover đạt, bao gồm không phát lại kết quả ghi mơ hồ. ESLint và Vite production build đạt.
- Đã đối chiếu 84 file source trong mỗi image native, 15/15 API ready, 6/6 SMTP auth, PostgreSQL đủ ba instance và dữ liệu kiểm chứng năm DB khớp; không phát sinh email kiểm thử hoặc giao dịch mới trong nghiệm thu hiệu năng.
- Đã dừng riêng Catalog A: GET danh sách phim qua gateway A được B phục vụ (lượt đầu 3.809 ms, bao gồm phát hiện kết nối lỗi); owner-API POST đọc offer được C phục vụ (264 ms). Sau khi bật lại, route trở về Catalog A. Không gửi POST tài chính để thử lỗi. Xem `local-service-fallback.json`; đây không phải lượt thử tắt cả host mới.

## Vận hành và giới hạn

Khởi động vẫn dùng `./start-dev.sh`; kiểm tra bằng `./start-dev.sh --status`. Tải lại tab đang mở để nhận JavaScript mới. Cấu hình thật và image tag từng host đã lưu trong `.env` của host, secret và database URL/JWT được giữ nguyên. Có snapshot cấu hình trước thay thế và rollback từng container khi readiness không đạt; không rollback dữ liệu giao dịch.

Tailscale relay vẫn là giới hạn lớn khi các máy phải trao đổi nhiều lượt; muốn hạ tiếp độ trễ mạng cần kiểm tra khả năng direct connection/NAT/firewall trên máy vật lý hoặc dùng LAN. Không đánh đổi quorum, synchronous replication hoặc an toàn chống bán trùng lấy số đo đẹp. Giám sát tập trung vẫn chạy trên A; không tuyên bố đã bổ sung HA cho tầng giám sát.

Tham chiếu kỹ thuật: [NGINX upstream — resolve/zone/backup](https://nginx.org/en/docs/http/ngx_http_upstream_module.html). Runtime đang dùng Nginx 1.28 hỗ trợ resolve trong bản OSS; cấu hình được kiểm tra trực tiếp trước reload.
