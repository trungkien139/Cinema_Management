# Đánh giá mức độ hoàn thiện CineMax

Cập nhật ngày 30/11/2026, khoảng 17:25 giờ Việt Nam. Đây là đánh giá kỹ thuật theo phạm vi đã thống nhất, không phải điểm bảo vệ hay phần trăm được đo tự động. Không thay đổi cấu hình chạy trong đợt đánh giá này.

## Kết luận

Ước lượng **80–85% đối với mục tiêu đồ án hệ thống phân tán**, khoảng **60–65% đối với vận hành thương mại lâu dài**. Phần việc còn lại tập trung vào bằng chứng chịu lỗi, phục hồi dữ liệu, kiểm thử tải và vận hành an toàn.

Thanh toán mock phù hợp quyết định của chủ dự án; merchant ngân hàng thật là phần mở rộng khi chuyển sang kinh doanh. Không xem việc giữ mock theo chủ đích là một chức năng bị bỏ dở.

## Cách tính tham khảo cho mục tiêu đồ án

| Nhóm tiêu chí | Trọng số | Mức đạt ước lượng | Điểm quy đổi |
|---|---:|---:|---:|
| Nghiệp vụ và giao diện | 25 | 90% | 22,5 |
| Kiến trúc phân tán thực chạy | 25 | 90% | 22,5 |
| Nhất quán và khả năng chịu lỗi | 20 | 80% | 16 |
| Kiểm thử và hiệu năng | 15 | 80% | 12 |
| Vận hành, bảo mật, bàn giao | 15 | 60% | 9 |
| **Tổng theo rubric này** | **100** | | **82** |

Trọng số này là lựa chọn của reviewer, chưa phải bộ tiêu chí chấm chính thức. Các mục nghiệm thu chưa có bằng chứng được ghi là chưa xác minh, thay vì kết luận chắc chắn rằng chúng chưa từng được triển khai ở đâu khác.

## Những phần đã có bằng chứng

- Một website với phân quyền khách hàng/quản trị; danh mục phim, phòng, lịch chiếu, sơ đồ ghế, đặt vé, thanh toán mock, vé, luồng hủy/hoàn tiền và các API kiểm vé/đối soát. Có analytics, biểu đồ, tỷ trọng khách theo phim, CSV và placeholder nhập liệu.
- Ba máy vật lý qua Tailscale; mỗi máy chạy đủ năm service, tổng 15 instance ứng dụng cùng phục vụ. Năm DB riêng với vai trò sở hữu dữ liệu; giao tiếp qua owner API và sự kiện. Ứng dụng không dùng một DB tổng để đồng bộ.
- Cả năm DB được WAL replication trong một cụm PostgreSQL HA với Patroni/etcd. Đây là database-per-service ở mức DB logic; năm cụm PostgreSQL vật lý riêng là lựa chọn tăng cách ly tài nguyên/failure domain, không phải điều kiện bắt buộc để công nhận mô hình hiện hành.
- Có Redis/Sentinel, Kafka RF3/min ISR2, HAProxy/Nginx đa máy, URL HTTPS chung trong tailnet. Có hồ sơ thử mất stack/container trên từng host và rejoin; có phép thử mất từng entry. Phạm vi từng bài thử được lưu riêng, không gộp thành tuyên bố mất điện/phân vùng mạng đã đạt.
- Chống bán trùng sử dụng dữ liệu/khóa/version ở PostgreSQL, idempotency, transaction outbox, inbox/dedup, lease và recovery. Kafka/SMTP được tách khỏi kết quả HTTP; không tự phát lại SQL hoặc POST có kết quả ghi mơ hồ.
- SMTP thật đã xác thực trên sáu instance Booking/Notification; đã có email nghiệp vụ được SMTP chấp nhận. Email HTML/text có thông tin khách, phim/poster, suất, ghế, tiền, mã đơn và badge thanh toán. SMTP chấp nhận không tự chứng minh người nhận mở Inbox.
- Prometheus, Alertmanager, Grafana và exporter đã vận hành trên A. Có structured log/correlation ID. Có workflow CI kiểm thử backend, frontend, lint/build/E2E trong `.github/workflows/verify.yml`; chưa kiểm tra trạng thái các lần chạy trên GitHub trong đợt này.
- Đã đo và tối ưu API đọc, local routing, pool, gzip và tải admin theo lô. Kiểm tra browser live xác nhận 122 suất được tổng hợp bằng một request. Có phép thử dừng riêng Catalog A và chuyển sang B/C, sau đó trở lại A.

## Hiện trạng kiểm tra lần này

Lần đầu launcher quan sát 11/15 API ready; một số request kiểm tra PostgreSQL/etcd lỗi hoặc timeout. Kiểm tra lại, không sửa/restart cấu hình, đã trở về **15/15 ready**, etcd cả ba node trả 200, Kafka/Sentinel đạt kiểm tra của launcher. Không đủ bằng chứng để quy nguyên nhân mẫu đầu cho một bug hoặc một thao tác thử lỗi của người vận hành.

Primary hiện quan sát là **B**, A/C là replica running. Đọc trực tiếp từ primary thấy `pg-c` streaming/sync và `pg-a` streaming/async; độ lệch replay khoảng 80 KB tại mẫu đo, không phải xác nhận lag bằng 0. Mẫu `pg_stat_replication` còn có một kết nối startup chưa có application_name; không coi đó là standby thứ ba.

Policy DCS đọc lại: synchronous_mode=true, synchronous_node_count=1, **synchronous_mode_strict=false**, maximum_lag_on_failover=1.048.576 byte. Vì vậy chưa có cơ sở cam kết RPO=0 trong mọi tình huống suy giảm. Các vai trò C primary/timeline25 ở checkpoint trước là lịch sử, không phải vai trò cố định của thiết kế.

Bằng chứng mới: `docs/verification/completion-review/status.json`, `replication.json`, `policy.json`. Snapshot ngắn không thay thế phép đo ổn định dài hạn hoặc kiểm tra toàn bộ dữ liệu.

## Phần cần bổ sung theo mức ưu tiên

| Ưu tiên | Công việc | Điều kiện nghiệm thu cụ thể |
|---|---|---|
| P0 | Kiểm tra ổn định sau failover, làm rõ những đợt readiness suy giảm | Theo dõi liên tục primary, replica lag, proxy backend, readiness, lỗi và correlation ID trong một cửa sổ tải xác định; giải thích được thời điểm đổi vai trò và request thất bại. Điều tra lịch sử tài khoản admin từng vắng khỏi DB hiện hành, không tự quy nguyên nhân cho migration/failover khi chưa có bằng chứng. |
| P1 | Thử network partition/pause và làm rõ fencing | Tách primary khỏi quorum, vẫn giữ đường client cần kiểm chứng; chứng minh node mất quyền lãnh đạo không còn nhận ghi sau giới hạn an toàn, không có hai primary ghi đồng thời. Phân biệt dừng tiến trình với mất mạng bất đối xứng. |
| P1 | Backup tự động và restore/PITR | Có lịch backup, WAL archive nếu triển khai PITR, bản sao ngoài máy gốc và rehearsal trên môi trường cô lập. Khôi phục về một mốc xác định, kiểm tra cả năm DB và bất biến booking–payment–seat; dump từng DB chưa chứng minh snapshot phối hợp xuyên DB. |
| P1 | Nghiệm thu mất toàn host qua URL chung | Dùng client ngoài host lỗi, thử từng A/B/C, giao dịch/ACK trước–trong–sau sự cố, khôi phục đủ cụm sau từng lượt. Đo RTO/RPO riêng cho từng kịch bản; không dùng kết quả thử entry thay cho mất cả host. |
| P1 | Kiểm thử tải và tranh ghế có số liệu | Tăng tải theo khả năng phần cứng, ví dụ 50–100 client trong môi trường kiểm thử, đo throughput, p95/p99, lỗi và saturation. Hai điểm bán tranh một ghế chỉ có một kết quả bán hợp lệ; kiểm tra retry, callback trùng, worker chết và mất phản hồi sau commit. Không gửi hàng loạt thư tới khách thật để benchmark. |
| P2 | Cảnh báo ra ngoài và dự phòng giám sát | Alertmanager gửi được cảnh báo/resolved tới người vận hành. Có observer trên máy khác hoặc đường giám sát độc lập khi A tắt. SMTP nghiệp vụ đã có nhưng receiver cảnh báo vẫn là dashboard-only. |
| P2 | Bàn giao và phát hành có kiểm soát | Chốt cấu hình/inventory, phiên bản image và release manifest; nghiệm thu CI, rollout/rollback đa máy và quy trình migration có backup. Đồng bộ báo cáo/slide với checkpoint cuối, đánh dấu rõ nội dung lịch sử. |
| Trước kinh doanh | Hardening và tích hợp nhà cung cấp thật | Tách credential demo, rà soát quyền/cổng quản trị/secret, rate limiting và audit cho tác vụ nhạy cảm; đánh giá TLS giữa service theo mô hình đe dọa. Tích hợp merchant, callback HTTPS công khai, đối soát/refund thật khi mở rộng phạm vi. |

## Những giới hạn cần trình bày đúng khi bảo vệ

- Hai máy mất đồng thời vượt mức chịu lỗi quorum của thiết kế ba node; chưa có chế độ an toàn bảo đảm toàn bộ nghiệp vụ chỉ với một máy.
- Hai standby không đồng nghĩa cả hai luôn synchronous; strict đang tắt nên độ bền của từng ACK phải được kiểm chứng theo trạng thái cụm.
- Tailscale URL hiện là private trong tailnet, chưa phải cổng khách hàng Internet hoặc endpoint merchant công khai.
- Giám sát hiện vẫn phụ thuộc A; log có correlation ID chưa đồng nghĩa đã có hệ thống trace/log tập trung hoàn chỉnh.
- Số đo hiệu năng là sáu lượt đọc/route sau warmup, chưa phải kiểm thử tải/SLA hoặc số đo checkout ngân hàng thật. Tailscale relay và giới hạn Docker Desktop vẫn ảnh hưởng kết quả.
- HA/replica không thay thế việc chứng minh khôi phục từ backup. Việc đã dựng lại standby thành công không tự chứng minh khả năng phục hồi sau xóa nhầm dữ liệu được nhân bản toàn cụm.

## Thứ tự hoàn thiện khuyến nghị

Chốt baseline ổn định → partition/fencing và mất host qua URL chung → backup/restore có đối chiếu dữ liệu → kiểm thử tải/tranh ghế → cảnh báo/dự phòng giám sát → chuẩn hóa release và tài liệu nghiệm thu. Những bước này tăng độ sâu cho đồ án trực tiếp hơn việc bổ sung thêm màn hình quản trị.

Nguồn đối chiếu: `system-review.md`, `docs/MULTIHOST_PLAN.md`, `DEMO.md`, `docs/PERFORMANCE.md`, `infra/monitoring/README.md`, `.github/workflows/verify.yml`, hồ sơ `docs/verification/multihost/`, `complete-rollout/`, `admin-mail-fix/`, `performance/` và kiểm tra read-only trong đợt đánh giá này.
