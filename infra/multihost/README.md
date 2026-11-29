# Profile đa máy qua Tailscale: A (Mac), B và C (Windows)

Kế hoạch gốc: [MULTIHOST_PLAN.md](../../docs/MULTIHOST_PLAN.md). Ba máy ở ba nơi khác nhau, nối với nhau bằng **Tailscale** (tailnet chung, key expiry đã tắt). Mỗi máy chạy Docker Desktop và publish cổng lên máy host. Mọi địa chỉ trong cụm là **IP Tailscale `100.x`**, nên không phụ thuộc mạng Wi-Fi mà máy đang dùng. Khi ba máy ngồi chung một Wi-Fi, Tailscale tự kết nối thẳng và không cần đổi cấu hình.

| Vai trò | Máy | IP Tailscale | Chạy |
|---|---|---|---|
| A | Mac (ARM) | 100.90.1.98 | etcd, Redis + Sentinel, Kafka 1, Catalog, Seat, Booking/Auth, Payment, Notification, PostgreSQL/Patroni (amd64 giả lập), HAProxy + Nginx |
| B | Windows | 100.89.119.61 | etcd, **PostgreSQL (primary ban đầu)**, Redis + Sentinel (primary ban đầu), Kafka 2, HAProxy + Nginx, Catalog, Seat, Booking/Auth, Payment, Notification |
| C | Windows | 100.93.150.22 | etcd, PostgreSQL (standby), Redis + Sentinel, Kafka 3, HAProxy + Nginx, Catalog, Seat, Booking/Auth, Payment, Notification |

**Mỗi máy A/B/C chạy đủ năm service: tổng cộng 15 instance, ba replica mỗi service.**

## Cập nhật khởi động khi DB mất kết nối — 29/11/2026

Đã rollout v3 trên đủ 15 instance A/B/C, source/dependency được đối chiếu bằng 76 hash mỗi host. `.env` mỗi máy giữ tag đúng kiến trúc. Cả năm database/role hiện hành giữ nguyên. Đã nghiệm thu 15 readiness, luồng payment/hủy/hoàn tiền/thông báo qua ba Booking, 20 khách tranh một ghế và dừng Payment A để B/C tiếp tục phục vụ.

Đã sửa mất kết nối client đang mượn từ PostgreSQL pool; nới deadline RPC riêng cho multihost và đồng bộ timeout edge; tăng PostgreSQL từ 384 lên 768 MiB sau khi ghi nhận OOM dưới tải. Đã bổ sung các lượt mất stack theo host, số đo và lỗi HTTP tạm thời trong [DEMO](../../DEMO.md); physical power-off/partition/RPO toàn cục/restore còn chờ. Xem nguồn bằng chứng tại [MULTIHOST_PLAN](../../docs/MULTIHOST_PLAN.md).

[STARTUP_RECOVERY.md](STARTUP_RECOVERY.md) ghi tag hiện hành, lệnh rollout/delta, kiểm tra 15 endpoint và chạy các bài thử theo thứ tự. `/live` chỉ là tiến trình sống; `/ready` kiểm tra điều kiện phục vụ. Giữ volume/config khi bật lại máy, không bootstrap lại dữ liệu.

## Quyết định thiết kế (khác kế hoạch LAN ban đầu)

- **Tailscale thay cho IP LAN.** Không cần sửa router hay cấu hình NAT. Khi không kết nối thẳng được, Tailscale đi qua relay (khoảng 80 ms), nên các timeout đã được nới (etcd 500/5000 ms; Patroni ttl 45 s; Sentinel 30 s; Kafka election 5 s).
- **PostgreSQL/Patroni trên A/B/C**: cùng nền tảng container `linux/amd64`; Mac ARM chạy giả lập. Tổng cộng một primary và hai standby, vai trò thay đổi theo Patroni. Không ép promote khi node còn đang clone/catch-up.
- **Có `synchronous_mode`, tắt `synchronous_mode_strict`.** Commit đã ACK vẫn có trên standby đồng bộ. Khi standby vắng mặt (máy đổi mạng), primary vẫn tiếp tục ghi. Các ghi được chấp nhận khi thiếu standby đồng bộ có thể mất nếu primary lỗi trước khi sao chép kịp. `synchronous_node_count=1` được giữ nguyên: hai standby không đồng nghĩa cả hai luôn ở trạng thái sync.
- **Đã chuyển production sang năm database độc lập ngày 29/11/2026**: `cinema_catalog`, `cinema_seat`, `cinema_booking`, `cinema_payment`, `cinema_notification`; mỗi service dùng database/role tương ứng. `cinema_management` chỉ còn là archive bị chặn đối với runtime. Xem [runbook](INDEPENDENT_DATABASES.md).
- **Ba edge A/B/C, chưa có VIP hay URL tự chuyển.** Web có ở `http://100.90.1.98:5174` (A), `http://100.89.119.61:5174` (B), `http://100.93.150.22:5174` (C). Khi host giữ URL bị tắt, người dùng tự chuyển sang URL còn sống.
- **URL chung đang chờ quyền Tailscale:** đã chuẩn bị thêm `cinema-entry-a/b/c` (Created, chưa start). Xem [ENTRY_URL.md](ENTRY_URL.md) để chủ tailnet tạo service và cấp khóa có tag. `https://cinemax.tail411db8.ts.net` là địa chỉ dự kiến, chưa được nghiệm thu hoặc thay thế ba URL IP.
- **Chưa nghiệm thu watchdog/fencing trên Docker Desktop.** Đã thử mất toàn bộ 12 container CineMax của một host và đo phục hồi trên hai host còn lại; mất điện/kernel hoặc network partition vẫn cần thử riêng. [Demo và bằng chứng](../../DEMO.md).
- Cổng nội bộ `/api/*/internal/` chỉ có ở Nginx `:18082` (tailnet), bị chặn ở web công khai `:5174`.

## Chuẩn bị (mỗi máy, một lần)

1. Tailscale đã đăng nhập vào tailnet chung. Docker Desktop đang chạy.
2. Firewall: Windows có rule `CineMax-Tailscale` (chỉ nhận từ `100.64.0.0/10`, profile Private) và đã tắt rule Public của `com.docker.backend.exe`. Trên Mac, `BIND_IP` đặt bằng IP Tailscale.
3. Lấy code: `git fetch`, rồi `git switch feature/multihost-tailscale`.
4. Tạo `infra/multihost/.env` từ `.env.example`:
   - **B tạo secret một lần**, rồi gửi riêng cho A và C (ví dụ `tailscale file cp infra/multihost/.env <máy>:`). Không gửi qua Git hay nhóm chat.
   - Sửa phần *Per machine* cho đúng máy:

| Biến | A | B | C |
|---|---|---|---|
| `NODE` | `a` | `b` | `c` |
| `NODE_IP` | `100.90.1.98` | `100.89.119.61` | `100.93.150.22` |
| `BIND_IP` | `100.90.1.98` | `0.0.0.0` | `0.0.0.0` |
| `KAFKA_NODE_ID` | `1` | `2` | `3` |
| `PEER_EDGE_IP` | `100.89.119.61` | `100.93.150.22` | `100.89.119.61` |
| `PEER_EDGE_2_IP` | `100.93.150.22` | `100.90.1.98` | `100.90.1.98` |
| `DB_PROXY_HOSTS` | A,C,B | `IP_B:6432,IP_C:6432,IP_A:6432` | `IP_C:6432,IP_B:6432,IP_A:6432` |
| `INTERNAL_API_PRIMARY` | `100.90.1.98:18082` | `100.89.119.61:18082` | `100.93.150.22:18082` |
| `INTERNAL_API_HOSTS` | A,C,B | `IP_B:18082,IP_C:18082,IP_A:18082` | `IP_C:18082,IP_B:18082,IP_A:18082` |

## Chạy lần đầu (theo đúng thứ tự)

Windows: `.\infra\multihost\start.ps1 <bước>`. Mac: `./infra/multihost/start.sh <bước>`. Chạy từ thư mục gốc repo.

| # | Bước | Máy | Kiểm tra đạt |
|---|---|---|---|
| 1 | `build` | A, B, C | Build xong image và frontend trên cả ba máy |
| 2 | `etcd` | A, B, C, **gần như cùng lúc** | `docker exec cinema-lan-b-etcd-1 etcdctl endpoint health --cluster` báo 3 healthy |
| 3 | `pg` | **B trước** khi tạo cụm mới, rồi C và A | `curl http://100.89.119.61:18080/primary` trả 200. Sau khi C lên: `docker exec cinema-lan-b-pg-1 patronictl -c /etc/patroni.yml list` thấy Leader và Sync Standby |
| 4 | `haproxy` | A, B, C | Kết nối được Postgres qua `IP_B:6432` và `IP_C:6432` |
| 5 | `redis` | **B trước**, rồi A, C | `docker exec cinema-lan-b-sentinel-1 redis-cli -p 26379 sentinel get-master-addr-by-name cinema` trả IP của B |
| 6 | `kafka` | A, B, C | `docker logs cinema-lan-b-kafka-1` không còn lỗi kết nối voter |
| 7 | `init` | **chỉ B, chỉ một lần** | Tạo topic `cinema.notifications` (RF3, min ISR 2) và schema, role |
| 8 | `apps` | A, B, C | `start.ps1 status`: web 5174 và nginx 18082 trả 200 |

Mở web: `http://100.90.1.98:5174`, `http://100.89.119.61:5174` hoặc `http://100.93.150.22:5174`, từ một máy bất kỳ trong tailnet.

## Vận hành

- Xem trạng thái: `start.ps1 status` hoặc `start.sh status`.
- Dừng: `start.ps1 stop`. Lệnh này **giữ dữ liệu**. Không dùng `docker compose down -v`.
- **Mỗi lần chỉ một máy được tắt hoặc đổi mạng.** Hai máy vắng cùng lúc thì etcd mất quorum và cụm dừng ghi. Đây là hành vi đúng, không phải lỗi.
- Không chạy lại `init` khi đã có dữ liệu.
- Không clone hay copy volume giữa các máy. Máy mới phải tự join bằng `etcd`/`pg` của chính nó.

## Khắc phục HAProxy không tìm thấy cấu hình

Nếu config đã đọc được nhưng log có primary `Layer7 timeout`/`no server available`, xem [runbook kiểm tra SQL proxy](STARTUP_RECOVERY.md#sql-proxy-chập-chờn-dù-postgresql-vẫn-sống). Bản sửa 29/11 đã rollout A/B/C: SQL check 10 giây, Patroni dùng Unix socket/ngân sách giám sát 5 giây. Không tắt leader check hoặc reset database để làm health xanh.

Lỗi `Could not open configuration file /usr/local/etc/haproxy/haproxy.cfg` nghĩa là HAProxy chưa đọc được file cấu hình trong container. Image `haproxy:3.0-alpine` cần cấu hình của dự án được mount vào; chỉ tạo container từ image trong Portainer chưa đủ.

Trên **máy B hoặc C đang lỗi**, cập nhật các file `compose.yml`, `start.ps1` và `haproxy.cfg` trong thư mục này. Tại thư mục gốc repo, chạy PowerShell:

```powershell
Test-Path -PathType Leaf .\infra\multihost\haproxy.cfg
.\infra\multihost\start.ps1 haproxy
```

`Test-Path` phải trả `True`. Script mới kiểm tra cấu hình trong container trước, sau đó chỉ tạo lại service HAProxy. Không chạy `init`, không xóa volume database. Việc thay HAProxy có thể ngắt kết nối đi qua proxy đó; thao tác lần lượt từng máy, giữ edge còn lại hoạt động.

Compose dùng bind mount với `create_host_path: false`: nếu thiếu file, báo lỗi ngay thay vì tự tạo thư mục tên `haproxy.cfg`. Nếu đường dẫn đó đã là thư mục do lần chạy cũ tạo, xác nhận nội dung trước khi thay bằng file cấu hình từ repo. Không tạo file rỗng để vượt qua kiểm tra.

Trong Portainer, chọn đúng container `cinema-lan-b-haproxy-1` hoặc `cinema-lan-c-haproxy-1`, xem **Inspect → Mounts**: phải có nguồn file trên chính máy Windows đó và đích `/usr/local/etc/haproxy/haproxy.cfg`, chỉ đọc. Đường dẫn trên Mac không thay thế được đường dẫn trên Windows. Container được tạo riêng qua **Add container** không tự nhận mount hay biến môi trường từ Compose; dùng script của dự án để dựng đúng service.

## Nâng cấp ba PostgreSQL và ba edge — 28/11/2026

Cấu hình nguồn đã cho phép A chạy `pg`, `haproxy` và `gateway`. A phải join cụm Patroni có sẵn trong etcd; `start.sh pg`/`start.ps1 pg` trên A kiểm tra khóa initialize trước khi tạo container. Không chạy `init`, không xóa volume, không tạo một cụm mới để thay cụm đang phục vụ. Nginx/HAProxy chạy native ARM; riêng PostgreSQL/Patroni chạy amd64 để tương thích physical replication với B/C.

**Hướng dẫn rollout đã áp dụng trong đợt cutover 29/11; không cần chạy lại nếu không có thay đổi**: đồng bộ `compose.yml`, `haproxy.cfg`, hai script start và README; bổ sung `PEER_EDGE_2_IP=100.90.1.98` trong `.env`, thêm `100.90.1.98:6432` vào `DB_PROXY_HOSTS` và `100.90.1.98:18082` vào `INTERNAL_API_HOSTS`. Chạy `start.ps1 haproxy` lần lượt từng máy để proxy biết `pg-a`; sau đó `start.ps1 apps` để app nhận danh sách failover mới. Không rebuild/recreate PostgreSQL B/C chỉ để thêm một standby.

Cả ba HAProxy đã được cập nhật có pg-a/b/c trong đợt cutover. Chưa ép failover sang A trong đợt chuyển database này. Hồ sơ trạng thái và kiểm tra thực tế nằm trong `docs/verification/multihost/`.

## Database-per-service sau cutover

Runtime cả ba máy đặt `INDEPENDENT_DATABASES=true` và năm biến `CATALOG_DATABASE_NAME=cinema_catalog`, `SEAT_DATABASE_NAME=cinema_seat`, `BOOKING_DATABASE_NAME=cinema_booking`, `PAYMENT_DATABASE_NAME=cinema_payment`, `NOTIFICATION_DATABASE_NAME=cinema_notification`. Không đổi flag hoặc URL riêng một host. [Runbook và kết quả](INDEPENDENT_DATABASES.md).
