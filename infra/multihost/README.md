# Profile đa máy qua Tailscale: A (Mac), B và C (Windows)

Kế hoạch gốc: [MULTIHOST_PLAN.md](../../docs/MULTIHOST_PLAN.md). Ba máy ở ba nơi khác nhau, nối với nhau bằng **Tailscale** (tailnet chung, key expiry đã tắt). Mỗi máy chạy Docker Desktop và publish cổng lên máy host. Mọi địa chỉ trong cụm là **IP Tailscale `100.x`**, nên không phụ thuộc mạng Wi-Fi mà máy đang dùng. Khi ba máy ngồi chung một Wi-Fi, Tailscale tự kết nối thẳng và không cần đổi cấu hình.

| Vai trò | Máy | IP Tailscale | Chạy |
|---|---|---|---|
| A | Mac (ARM) | 100.90.1.98 | etcd, Redis + Sentinel, Kafka 1, Catalog, Notification |
| B | Windows | 100.89.119.61 | etcd, **PostgreSQL (primary ban đầu)**, Redis + Sentinel (primary ban đầu), Kafka 2, HAProxy + Nginx, Catalog, Seat, Booking, Payment |
| C | Windows | 100.93.150.22 | etcd, PostgreSQL (standby), Redis + Sentinel, Kafka 3, HAProxy + Nginx, Seat, Booking, Payment, Notification |

Mỗi service có 2 instance trên 2 máy khác nhau.

## Quyết định thiết kế (khác kế hoạch LAN ban đầu)

- **Tailscale thay cho IP LAN.** Không cần sửa router hay cấu hình NAT. Khi không kết nối thẳng được, Tailscale đi qua relay (khoảng 80 ms), nên các timeout đã được nới (etcd 500/5000 ms; Patroni ttl 45 s; Sentinel 30 s; Kafka election 5 s).
- **PostgreSQL chỉ chạy trên B và C** (cùng kiến trúc amd64). Mac ARM không chạy PostgreSQL.
- **Có `synchronous_mode`, tắt `synchronous_mode_strict`.** Commit đã ACK vẫn có trên standby đồng bộ. Khi standby vắng mặt (máy đổi mạng), primary vẫn tiếp tục ghi. Chỉ mất dữ liệu nếu máy thứ hai cũng hỏng trước khi standby đồng bộ lại.
- **Một database `cinema_management` với 5 schema và 5 role riêng** (`scripts/bootstrap-ownership.js`). Profile này không dùng chế độ 5 database độc lập, vì chế độ đó cần import từ dữ liệu live.
- **Không có VIP hay URL tự chuyển.** Web có ở `http://100.89.119.61:5174` (B) và `http://100.93.150.22:5174` (C). Khi B chết, người dùng phải tự đổi sang C (mức LAN-1).
- **Không có watchdog hay fencing** trên Docker Desktop. Chỉ cam kết chịu được *một máy dừng hẳn*. Mất mạng một phía (partition) chưa được cam kết.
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
| `PEER_EDGE_IP` | (không dùng) | `100.93.150.22` | `100.89.119.61` |
| `DB_PROXY_HOSTS` | B,C | `IP_B:6432,IP_C:6432` | `IP_C:6432,IP_B:6432` |
| `INTERNAL_API_PRIMARY` | IP_B:18082 | `100.89.119.61:18082` | `100.93.150.22:18082` |
| `INTERNAL_API_HOSTS` | B,C | `IP_B:18082,IP_C:18082` | `IP_C:18082,IP_B:18082` |

## Chạy lần đầu (theo đúng thứ tự)

Windows: `.\infra\multihost\start.ps1 <bước>`. Mac: `./infra/multihost/start.sh <bước>`. Chạy từ thư mục gốc repo.

| # | Bước | Máy | Kiểm tra đạt |
|---|---|---|---|
| 1 | `build` | A, B, C | Build xong image (B và C build cả frontend) |
| 2 | `etcd` | A, B, C, **gần như cùng lúc** | `docker exec cinema-lan-b-etcd-1 etcdctl endpoint health --cluster` báo 3 healthy |
| 3 | `pg` | **B trước**, rồi C | `curl http://100.89.119.61:18080/primary` trả 200. Sau khi C lên: `docker exec cinema-lan-b-pg-1 patronictl -c /etc/patroni.yml list` thấy Leader và Sync Standby |
| 4 | `haproxy` | B, C | Kết nối được Postgres qua `IP_B:6432` và `IP_C:6432` |
| 5 | `redis` | **B trước**, rồi A, C | `docker exec cinema-lan-b-sentinel-1 redis-cli -p 26379 sentinel get-master-addr-by-name cinema` trả IP của B |
| 6 | `kafka` | A, B, C | `docker logs cinema-lan-b-kafka-1` không còn lỗi kết nối voter |
| 7 | `init` | **chỉ B, chỉ một lần** | Tạo topic `cinema.notifications` (RF3, min ISR 2) và schema, role |
| 8 | `apps` | A, B, C | `start.ps1 status`: web 5174 và nginx 18082 trả 200 |

Mở web: `http://100.89.119.61:5174` hoặc `http://100.93.150.22:5174`, từ một máy bất kỳ trong tailnet.

## Vận hành

- Xem trạng thái: `start.ps1 status` hoặc `start.sh status`.
- Dừng: `start.ps1 stop`. Lệnh này **giữ dữ liệu**. Không dùng `docker compose down -v`.
- **Mỗi lần chỉ một máy được tắt hoặc đổi mạng.** Hai máy vắng cùng lúc thì etcd mất quorum và cụm dừng ghi. Đây là hành vi đúng, không phải lỗi.
- Không chạy lại `init` khi đã có dữ liệu.
- Không clone hay copy volume giữa các máy. Máy mới phải tự join bằng `etcd`/`pg` của chính nó.
