# Giám sát tập trung CineMax

## Phạm vi triển khai

Trên máy A, stack `cinema-monitoring` chạy bốn container: Prometheus, Alertmanager, Blackbox exporter và infrastructure exporter. Grafana 13.3.2 chạy trực tiếp trên macOS bằng LaunchAgent `org.cinemax.monitoring.grafana`, sử dụng bản ARM64 chính thức có kiểm tra SHA256, vì Docker VM chỉ có khoảng 4 GB RAM. Theo dõi đủ A/B/C kể cả khi B/C mất kết nối. Đây là giám sát tập trung một máy, **chưa HA**; khi A tắt thì bộ giám sát này cũng tắt. Không thể dùng nó để chứng minh cảnh báo vẫn gửi khi chính A bị mất.

| Giao diện trên A | URL |
|---|---|
| Grafana | http://localhost:13000/d/cinemax-multihost |
| Prometheus / alerts | http://localhost:19090/alerts |
| Alertmanager | http://localhost:19093 |

Các cổng chỉ bind loopback. Tài khoản Grafana: `cinema-monitor`. Mật khẩu sinh ngẫu nhiên nằm tại `infra/monitoring/.env`, khóa `GRAFANA_ADMIN_PASSWORD` (file riêng, không commit). Không dùng tài khoản CineMax hay Portainer để đăng nhập Grafana.

## Khởi động và kiểm tra

Từ thư mục gốc dự án:

```sh
python3 infra/monitoring/render.py
docker compose -f infra/monitoring/compose.yml config --quiet
docker compose -f infra/monitoring/compose.yml up -d
# Trên A: sau khi tải bản macOS ARM64 chính thức vào .runtime/grafana.tar.gz
python3 infra/monitoring/grafana-native.py install
python3 infra/monitoring/verify.py
```

`render.py` không đổi mật khẩu đã có. Không in toàn bộ `docker compose config` vì kết quả chứa mật khẩu. Prometheus/Alertmanager dùng volume riêng; Grafana native lưu dữ liệu trong `.runtime/data` (không commit). Không chạy `down -v` hoặc xóa `.runtime` nếu cần giữ lịch sử.

Bản cấu hình giới hạn retention Prometheus 2 ngày/256 MB; scrape 30 giây. Docker VM trên A hiện chỉ có khoảng 4 GB RAM và còn nhiều stack khác. Grafana/Blackbox cần đủ bộ nhớ Go để tránh GC liên tục; không hạ GOMEMLIMIT xuống sát bộ nhớ nền của tiến trình. Không dừng các stack khác để tạo kết quả kiểm thử giả.

## Đọc kết quả đúng

- `/live`: tiến trình HTTP còn sống; không chứng minh ghi được database.
- `/ready`: PostgreSQL sẵn sàng; Seat còn cần Redis. Khi chưa khởi tạo xong thì trả 503 có chủ đích.
- `/health` web: chỉ cổng web, không phải giao dịch đặt vé thành công.
- Patroni `/primary`: kỳ vọng đúng 1 endpoint trả 200, hai replica trả trạng thái khác 200.
- Kafka: exporter đọc metadata, ISR và min ISR; mở được TCP không đồng nghĩa ghi được sự kiện.
- Sentinel: kiểm tra quorum, không chỉ mở cổng.
- Backlog không đọc được database sẽ được đánh dấu unavailable, không thay bằng 0.
- Panel thống kê dùng truy vấn instant và loại kết quả probe cũ khi scrape hiện tại lỗi, tránh giữ màu xanh từ dữ liệu quá khứ.
- Probe scrape lỗi là **không quan sát được**, không được diễn giải là hệ thống khỏe. Có cảnh báo riêng `CinemaProbeScrapeFailed` và `CinemaMetricsScrapeFailed`.

Khi B/C offline, kỳ vọng cảnh báo host, quorum, database, service readiness và Kafka/Sentinel. A vẫn `/live` 200 nhưng `/ready` 503 nếu mất quorum; không ép promote hoặc reset cụm để làm dashboard xanh.

## Cảnh báo và xử lý

Prometheus đánh giá luật mỗi 15 giây; đa số cảnh báo chờ 30–60 giây để tránh nhiễu ngắn. Alertmanager gom theo alert/node/service và ẩn cảnh báo service khi đã có cảnh báo host tương ứng.

Hiện receiver là `dashboard-only`: xem được cảnh báo trong Alertmanager, **chưa gửi email/webhook ra ngoài** vì chưa có SMTP và địa chỉ nhận. Khi có nhà cung cấp, cấu hình receiver theo [tài liệu Alertmanager](https://prometheus.io/docs/alerting/latest/configuration/), lưu mật khẩu trong file riêng và kiểm tra bằng `amtool check-config` trước khi áp dụng. Không điền mật khẩu vào file được commit.

1. `CinemaHostDown`: kiểm tra nguồn, Docker Desktop, Tailscale, firewall và web edge của máy tương ứng.
2. Quorum/không thấy primary: bật lại ít nhất một máy B/C, kiểm tra etcd/Patroni trước ứng dụng. Không bootstrap mới lên volume cũ.
3. Nhiều primary: dừng thử nghiệm ghi, kiểm tra scope/DCS/fencing và xác định timeline trước khi khôi phục.
4. Kafka không đọc được/ISR thấp: khôi phục broker và controller quorum; giữ outbox để retry.
5. Sentinel thiếu quorum: khôi phục peer, đối chiếu master và link replication trước demo giữ ghế.
6. Async backlog: khôi phục DB/Kafka/SMTP rồi theo dõi tuổi backlog giảm. Không xóa outbox/inbox để hết cảnh báo.
7. Probe/metrics scrape lỗi: kiểm tra exporter, DNS nội bộ Docker, giới hạn RAM/CPU và `/targets` trước khi kết luận máy đích chết.

## Demo

Mở dashboard và Alertmanager, ghi nhận trạng thái ban đầu. Khi cả ba máy đã sẵn sàng, dừng một container service qua Portainer và quan sát readiness của instance đó về 0 trong khi hai instance còn lại phục vụ. Khởi động lại và chờ cảnh báo resolved. Demo tắt một máy cần cả ba máy online từ đầu; xem thêm `DEMO.md`. Không dùng tình trạng B/C đang offline để tuyên bố đã kiểm thử failover giao dịch lần này.

## Grafana native trên Mac A

[Trang tải Grafana OSS 13.3.2 chính thức](https://grafana.com/grafana/download/13.3.2?edition=oss&platform=mac). Script `grafana-native.py` khóa phiên bản và SHA256 của bản Darwin ARM64; không chạy archive sai checksum. Cài mới:

```sh
mkdir -p infra/monitoring/.runtime
curl -fL -o infra/monitoring/.runtime/grafana.tar.gz https://dl.grafana.com/grafana/release/13.3.2/grafana_13.3.2_44555861735_darwin_arm64.tar.gz
python3 infra/monitoring/grafana-native.py install
```

LaunchAgent tự chạy khi người dùng macOS đăng nhập và khởi động lại nếu tiến trình thoát. Đây không phải daemon chạy trước đăng nhập, cũng không phải HA. Xem trạng thái bằng `launchctl print gui/$(id -u)/org.cinemax.monitoring.grafana`; dừng bằng `launchctl bootout gui/$(id -u)/org.cinemax.monitoring.grafana`. Chạy lại lệnh install để bật lại. Log và SQLite nằm trong `.runtime` được bảo vệ bằng quyền thư mục 700.

Grafana container là profile tùy chọn `grafana-docker`, không khởi động mặc định. Chỉ dùng khi Docker có đủ RAM; phải dừng Grafana native trước để tránh trùng cổng. Hai chế độ có SQLite riêng và cùng đọc dashboard provisioned, không dùng đồng thời.
