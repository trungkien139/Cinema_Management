# AGENT.md — Sổ tay triển khai CineMax đa máy (Tailscale)

File này để agent (Claude Code) và cả nhóm đọc **đầu tiên** mỗi khi mở phiên mới,
vì agent không nhớ các cuộc chat trước. Cập nhật mục **Nhật ký** và **Checklist** sau mỗi bước.

> Không bao giờ ghi secret (mật khẩu, JWT, …) vào file này. Secret chỉ nằm trong
> `infra/multihost/.env` (đã git-ignore) trên từng máy.

## 1. Bối cảnh

- Dự án: CineMax / Cinema_Management, đồ án môn Phát triển ứng dụng phân tán.
- Mục tiêu: chạy hệ thống trên **3 máy ở 3 nơi khác nhau**, nối bằng **Tailscale**, chịu được **một máy dừng hẳn**.
- Nhánh làm việc: `feature/multihost-tailscale` (nhánh chính: `main`).
- Tài liệu gốc: [docs/MULTIHOST_PLAN.md](docs/MULTIHOST_PLAN.md), hướng dẫn chạy: [infra/multihost/README.md](infra/multihost/README.md).
- Script: Windows `.\infra\multihost\start.ps1 <bước>`, Mac `./infra/multihost/start.sh <bước>`, chạy từ gốc repo.
- Chạy dev 1 máy (không phải multihost): `./start-dev.ps1`, frontend ở `frontend\web` (không phải `frontend`).

## 2. Ba máy

| Vai trò | Người | Máy / OS | Tên Tailscale | IP Tailscale | Chạy |
|---|---|---|---|---|---|
| A | Kiên | Mac ARM | trung-kien-pro | 100.90.1.98 | etcd, Redis+Sentinel, Kafka 1, Catalog, Notification |
| B | (chủ repo, máy này) | Windows | desktop-ehflpud | 100.89.119.61 | etcd, **PostgreSQL primary**, Redis+Sentinel (master ban đầu), Kafka 2, HAProxy+Nginx, Catalog, Seat, Booking, Payment |
| C | Tiến | Windows (repo mới ở `G:\namledit\Cinema_Management`; thư mục cũ `G:\phantan\multihost-tailscale`, `G:\hethongphantan\Cinema_Management` không dùng nữa, chỉ giữ để lấy `.env`) | laptop-bvk4j1ru | 100.93.150.22 | etcd, PostgreSQL standby, Redis+Sentinel, Kafka 3, HAProxy+Nginx, Seat, Booking, Payment, Notification |

- Máy C trước đây là máy Hiệp (IP cũ `100.91.49.103`), đã thay bằng máy Tiến vì máy Hiệp không chạy được.
  Nếu thấy IP cũ ở đâu thì đó là lỗi cấu hình.
- Có một node `proxmox` trong tailnet: **không phải máy của cụm, không được động vào** (proxy/exit node của người khác).

## 3. Quyết định đã chốt (không bàn lại)

- Dùng **Tailscale chạy thẳng trên Windows/Mac**, không dùng VM Linux, không cần chung mạng.
  Máy có thể đổi mạng bất kỳ lúc nào; mạng có double NAT nên nhiều khi Tailscale đi qua relay (~80 ms) — chấp nhận được.
- Không sửa router/mạng vật lý (nhóm không làm được).
- Key expiry của 3 máy trên Tailscale đã tắt.
- 3 máy thuộc **3 tài khoản Tailscale khác nhau** → Taildrop (`tailscale file cp`) **không gửi được**. `.env` được gửi riêng tay (cách 2), không qua Git/nhóm chat công khai.
- PostgreSQL chỉ ở B và C (amd64). Có `synchronous_mode`, tắt `synchronous_mode_strict`.
- Một database `cinema_management`, 5 schema + 5 role.
- Không có VIP: web ở `http://100.89.119.61:5174` (B) hoặc `http://100.93.150.22:5174` (C).

## 4. Quy tắc cho agent

- Trả lời bằng tiếng Việt, hướng dẫn từng bước, ghi rõ **lệnh chạy trên máy nào**.
- Agent chỉ chạy lệnh được trên **máy B**. Máy A, C: đưa lệnh cho người dùng gửi Kiên / Tiến chạy, rồi kiểm tra lại từ máy B qua IP Tailscale.
- Không đọc/in secret ra màn hình. Khi cần xem `.env` thì che các dòng `PASSWORD`/`SECRET`.
- Không dùng `docker compose down -v`, không xoá volume nếu người dùng chưa đồng ý rõ ràng.
- Không chạy lại `init` khi đã có dữ liệu. Mỗi lần chỉ một máy được tắt/đổi mạng.
- Sau mỗi bước: cập nhật Checklist và Nhật ký bên dưới.

## 5. Lỗi đã gặp và cách xử lý

| Lỗi | Nguyên nhân | Cách xử lý |
|---|---|---|
| `failed to resolve reference docker.io/library/redis:7` (TLS timeout) | Mạng chậm tới Docker Hub | Chạy lại / `docker pull` trước |
| `failed to connect to the docker API at npipe:...dockerDesktopLinuxEngine` | Docker Desktop chưa bật | Mở Docker Desktop, đợi "Engine running" |
| `Get-NetFirewallRule ... 'com.docker.backend.exe' not found` | Docker chưa chạy lần nào nên chưa có rule | Bật Docker Desktop trước rồi chạy lại lệnh firewall |
| `tailscale file cp ... peer is owned by a different user` | 3 máy khác tài khoản | Gửi `.env` bằng cách khác (cách 2) |
| `docker compose build pg` lỗi `apt-get ... exit code 100` | Mạng khi build image Patroni | Build lại khi mạng ổn (lần sau đã CACHED) |
| Máy C: `npm ci` EPERM unlink `esbuild.exe` | Tiến trình `esbuild`/`node` cũ giữ file (ổ `G:`) | Tắt `node.exe`/`esbuild.exe`, xoá `node_modules`, chạy lại `npm ci` |
| `start.ps1` báo `NativeCommandError ... Image ... Building` ngay đầu build | Agent chạy `start.ps1 ... *>&1` (gom stderr) + `ErrorActionPreference=Stop` trong PS 5.1 | Không redirect stderr khi chạy `start.ps1` |
| Bấm đặt vé → **màn hình đen** (web `http://100.x:5174`) | `BookingModal.jsx` gọi `crypto.randomUUID()`, hàm này chỉ có trong secure context (HTTPS/localhost) → TypeError → React unmount cả trang | Đã sửa: hàm `newIntentKey()` dùng `crypto.getRandomValues` khi thiếu `randomUUID`. Sau khi sửa: `cd frontend/web; npm run build` trên **B và C** (dist bind-mount, không cần restart). Bundle mới `index-YMDgNXu0.js` |
| Redis máy C `Connection refused` cổng 16379 | Container Redis/Sentinel máy C chưa lên | Chạy lại `start.ps1 redis` trên C, kiểm tra lại |

## 6. Các giai đoạn — LÀM LẠI TỪ ĐẦU (bắt đầu 2026-11-28)

Ký hiệu: ⬜ chưa làm · ⏳ đang làm · ✅ đạt · ❌ lỗi · — không áp dụng

Mọi lệnh chạy **từ thư mục gốc repo**. Windows (B, C) dùng PowerShell, Mac (A) dùng Terminal.
Viết tắt bên dưới:
- Windows: `S = .\infra\multihost\start.ps1`
- Mac: `S = ./infra/multihost/start.sh`
- `DC = docker compose --env-file infra/multihost/.env -f infra/multihost/compose.yml`

**Nguyên tắc:** xong giai đoạn trước (đủ các máy, kiểm tra đạt) mới sang giai đoạn sau.

### Giai đoạn 0 — Chuẩn bị (mỗi máy)
| # | Việc | Lệnh | A | B | C |
|---|---|---|---|---|---|
| 0.1 | Tailscale online, thấy đủ 3 máy | `tailscale status` (B ping A, C: relay hkg ~76 ms) | ✅ | ✅ | ✅ |
| 0.2 | Docker Desktop đang chạy | `docker info` không lỗi | ✅ | ✅ | ✅ |
| 0.3 | Đúng nhánh, code mới nhất | `git fetch` → `git switch feature/multihost-tailscale` → `git pull` | ✅ | ✅ | ✅ |
| 0.4 | `.env` đúng máy | Xem `NODE`, `NODE_IP`, `BIND_IP`, `KAFKA_NODE_ID`, `IP_A/B/C` (bảng trong README). **`IP_C` phải là `100.93.150.22`** | ✅ | ✅ | ✅ |
| 0.5 | Secret giống nhau trên 3 máy | So 16 ký tự đầu SHA-256 của 6 dòng secret (không in secret). Hash đúng: **`4A223E954C44A0BA`** | ✅ | ✅ | ✅ |
| 0.6 | Firewall | Windows: rule `CineMax-Tailscale` (Private, từ `100.64.0.0/10`), card Tailscale = Private, rule Public của `com.docker.backend.exe` tắt. **C phải có cổng 14005** (notification). Mac: `BIND_IP` = IP Tailscale | ✅ | ✅ | ✅ (C không có rule Docker nào → đúng) |

### Giai đoạn 1 — Dọn sạch cụm cũ (cả 3 máy, TRƯỚC khi ai chạy etcd)
⚠ Xoá vĩnh viễn dữ liệu cụm cũ (`cinema-lan-*`). Chỉ ảnh hưởng project `cinema-lan-<máy>`, không đụng container khác.
Phải dọn **đủ 3 máy** rồi mới chạy lại, nếu không etcd/Patroni sẽ lẫn dữ liệu cũ và không ghép được cụm.

| # | Việc | Lệnh | A | B | C |
|---|---|---|---|---|---|
| 1.1 | Dừng và xoá container + volume | `DC down -v --remove-orphans` | ✅ | ✅ | ✅ |
| 1.2 | Kiểm tra đã sạch | `docker volume ls` không còn `cinema-lan-*`; `docker ps -a` không còn `cinema-lan-*` | ✅ | ✅ (agent kiểm tra) | ✅ |

### Giai đoạn 2 — Build
| # | Việc | Lệnh | A | B | C |
|---|---|---|---|---|---|
| 2.1 | Build image backend (+ Patroni và frontend trên B, C) | `S build` | ✅ (báo) | ✅ | ✅ (báo) |

Frontend đúng khi ra `index-BfTE0JQi.js` và `index-CKYtS9f9.css` (B đã ra đúng 2 tên này; C phải trùng).

Đạt khi: không có lỗi, B và C in ra `✓ built`. Nếu lỗi `apt-get`/mạng thì chạy lại. Nếu C lỗi EPERM `esbuild.exe`, xem mục 5.

### Giai đoạn 3 — etcd (cả 3 máy, cách nhau dưới 1 phút)
| # | Việc | Lệnh | A | B | C |
|---|---|---|---|---|---|
| 3.1 | Chạy etcd | `S etcd` | ✅ | ✅ | ✅ |
| 3.2 | Kiểm tra (trên B) | `docker exec cinema-lan-b-etcd-1 etcdctl endpoint health --cluster` → 3 `is healthy` | — | ✅ (leader etcd-b, term 2) | — |

### Giai đoạn 4 — PostgreSQL / Patroni (B trước, rồi C)
| # | Việc | Lệnh | A | B | C |
|---|---|---|---|---|---|
| 4.1 | Chạy pg trên B, đợi thành primary | `S pg` → `curl.exe http://100.89.119.61:18080/primary` trả 200 | — | ✅ (Leader, TL 1) | — |
| 4.2 | Chạy pg trên C | `S pg` | — | — | ✅ |
| 4.3 | Kiểm tra (trên B) | `docker exec cinema-lan-b-pg-1 patronictl -c /etc/patroni.yml list` → pg-b **Leader**, pg-c **Sync Standby**, lag 0 | — | ✅ | — |

Ghi chú: `start.ps1 pg` trên C chỉ in `Created` (không có `Started`) nhưng container vẫn chạy; pg-c lên `Replica` trước, ~30–60 s sau mới thành `Sync Standby`.

### Giai đoạn 5 — HAProxy (B, C)
| # | Việc | Lệnh | A | B | C |
|---|---|---|---|---|---|
| 5.1 | Chạy HAProxy | `S haproxy` | — | ✅ | ✅ |
| 5.2 | Kiểm tra | Kết nối Postgres qua `100.89.119.61:6432` và `100.93.150.22:6432` đều vào primary | — | ✅ (`f`) | ✅ (`f`, thấy `pg-c:sync`) |

Lệnh kiểm tra (chạy bằng Bash tool trên B, không in mật khẩu):
`docker exec cinema-lan-b-pg-1 sh -c "PGPASSWORD=\"\$PATRONI_SUPERUSER_PASSWORD\" psql -h <IP> -p 6432 -U \"\$PATRONI_SUPERUSER_USERNAME\" -d postgres -Atc \"select pg_is_in_recovery()\""` → `f`

### Giai đoạn 6 — Redis + Sentinel (B trước, rồi A, C)
| # | Việc | Lệnh | A | B | C |
|---|---|---|---|---|---|
| 6.1 | Chạy trên B | `S redis` | — | ✅ (master) | — |
| 6.2 | Chạy trên A và C | `S redis` | ✅ | — | ✅ |
| 6.3 | Kiểm tra (trên B) | `docker exec cinema-lan-b-sentinel-1 redis-cli -p 26379 sentinel get-master-addr-by-name cinema` → `100.89.119.61`; `docker exec cinema-lan-b-redis-1 redis-cli -p 6379 info replication` → 2 replica online (trong container là cổng **6379**, 16379 là cổng host) | — | ✅ (2 replica online, 3 Sentinel → B) | — |

### Giai đoạn 7 — Kafka (cả 3 máy)
| # | Việc | Lệnh | A | B | C |
|---|---|---|---|---|---|
| 7.1 | Chạy Kafka | `S kafka` | ✅ | ✅ | ✅ |
| 7.2 | Kiểm tra (trên B) | `docker exec cinema-lan-b-kafka-1 /opt/kafka/bin/kafka-metadata-quorum.sh --bootstrap-server 100.89.119.61:29092 describe --replication` → 3 node, lag 0 | — | ✅ (leader node 2) | — |

### Giai đoạn 8 — Khởi tạo dữ liệu (CHỈ máy B, CHỈ 1 lần)
| # | Việc | Lệnh | A | B | C |
|---|---|---|---|---|---|
| 8.1 | Tạo topic Kafka + schema/role DB | `S init` | — | ✅ **ĐÃ CHẠY 2026-11-28 — KHÔNG CHẠY LẠI** | — |

Đạt khi: topic `cinema.notifications` (RF 3, min ISR 2) được tạo và bootstrap chạy xong không lỗi.

### Giai đoạn 9 — Chạy các service ứng dụng
| # | Việc | Lệnh | A | B | C |
|---|---|---|---|---|---|
| 9.1 | Chạy app của máy | `S apps` (A: catalog, notification · B: catalog, seat, booking, payment, gateway · C: seat, booking, payment, notification, gateway) | ✅ | ✅ | ✅ |
| 9.2 | Kiểm tra | `S status` → web `:5174` và nginx `:18082` = HTTP 200 (B, C) | ✅ (14006, 14005 = 200) | ✅ (4/4 HTTP 200) | ✅ (14001/3/4/5, 5174, 18082 = 200) |

Máy A: `status` in `patroni/web/nginx = HTTP 000` là **bình thường** (A không chạy pg, HAProxy, Nginx); chỉ cần `etcd health = 200`.
Kiểm tra đầu-cuối: `curl http://<IP_B|IP_C>:5174/api/catalog/movies` → 200 có danh sách phim (đã đạt trên cả B và C).
| 9.3 | Mở web | `http://100.89.119.61:5174` và `http://100.93.150.22:5174` | ⬜ | ⬜ | ⬜ |

### Giai đoạn 10 — Kiểm thử chịu lỗi (demo)
| # | Việc | Đạt khi | Trạng thái |
|---|---|---|---|
| 10.1 | Đặt vé thử qua web B và web C | Đặt + thanh toán mock thành công trên cả 2 | ⬜ |
| 10.2 | Tắt máy C (`S stop` trên C) | Web B vẫn đặt vé được | ⬜ |
| 10.3 | Dừng PostgreSQL B (`docker stop cinema-lan-b-pg-1`) | pg-c lên Leader, web C vẫn ghi được | ⬜ |
| 10.4 | Dừng Redis master | Sentinel bầu master mới | ⬜ |
| 10.5 | Bật lại máy/service đã tắt | Tự join lại cụm làm replica/standby | ⬜ |

Mỗi lần chỉ tắt **một** máy. Tắt 2 máy cùng lúc thì etcd mất quorum, cụm dừng ghi (đúng thiết kế).

## 6a. Rà soát "chạy 3 máy có ngon như 1 máy không" (2026-11-28)

**Đã ổn (không cần sửa):** DB tự chuyển host (`DATABASE_FAILOVER_HOSTS` + HAProxy `/primary`); Redis qua Sentinel;
realtime ghế fan-out qua Redis pub/sub (`RealtimePublisher`) nên seat-B/seat-C đều nhận; job nền có khoá phân tán
(recovery lease, notification `SKIP LOCKED`, hold `SET NX` + advisory lock); hết hạn giữ ghế quét DB bằng `NOW()`;
cache catalog trong Redis; không lưu file cục bộ; frontend gọi API theo `location.origin`; Nginx không retry POST;
đồng hồ 3 máy lệch < 1 s. E2E qua web C: đăng ký → giữ ghế → đặt → mock pay → BOOKED/PAID (~10 s do relay).

**Đã sửa (chưa commit):**
1. `BookingModal.jsx` — `crypto.randomUUID` không có trên HTTP → màn hình đen. (frontend B, C)
2. `CustomerHomePage.jsx` — popup trailer không đóng khi bấm Book. (frontend B, C)
3. `PaymentModal.jsx` — mock payment luôn nhảy sang `FRONTEND_URL` (web B) dù đang ở web C → mất đăng nhập
   (localStorage theo origin), và chết nếu B down. Giờ ở lại edge đang mở. (frontend B, C)
4. `catalog/src/server.js` — seed suất chiếu bọc `withLock("catalog:seed")`, tránh A và B cùng sinh lịch trùng khi DB
   trống. (backend: cần `build` + `apps` trên **A và B**; chỉ quan trọng khi init lại từ đầu)

**Chưa sửa / cần quyết định:**
- Email: `SMTP_NOT_CONFIGURED` → notification `PENDING` rồi `DEAD`. Bản 1 máy cũng vậy. Muốn gửi mail thật phải thêm
  `SMTP_*` vào compose multihost + `.env` (ví dụ Gmail app password).
- LAN-2 (một URL tự chuyển) — ngoài phạm vi.
- Dữ liệu test E2E: user `e2e-*@example.test`, 1 vé ghế A10 phim Dune.

## 6b. Lưu ý khi agent chạy lệnh bằng Bash tool (Git Bash) trên B

Đặt `export MSYS_NO_PATHCONV=1` trước `docker exec ... /etc/...` hoặc `/opt/...`, nếu không Git Bash đổi thành
`C:/Program Files/Git/...` và lệnh lỗi.

## 7. Nhật ký

- **2026-11-24** — Chuyển sang `master`, chạy được bản dev 1 máy. Chọn Tailscale cho multihost.
  Cài Tailscale, tắt key expiry, cấu hình firewall. Taildrop không gửi được `.env` (khác tài khoản) → dùng cách 2.
  Build `pg` lỗi `apt-get`.
- **2026-11-25** — Thay máy C bằng máy Tiến (`100.93.150.22`). Sửa lỗi `npm ci` EPERM trên C.
  Đạt: build (3 máy), etcd (3 healthy, leader etcd-c), PostgreSQL (pg-b Leader, pg-c Sync Standby, lag 0),
  HAProxy (B, C), Redis + Sentinel (master B, replica A và C). Chưa làm: Kafka, init, apps.
- **2026-11-28** — Bắt đầu **làm lại từ đầu**. Tạo file này. Hiện trạng máy B: Tailscale ổn, máy C online,
  máy A offline 2 ngày. Bật Docker trên B → container cụm cũ (`cinema-lan-b-*`: etcd, pg, haproxy, redis,
  sentinel, kafka) tự chạy lại, volume dữ liệu cũ còn nguyên. etcd **mất quorum** (cả 3 endpoint unhealthy)
  vì chỉ có B chạy. Chờ quyết định: giữ dữ liệu cũ hay xoá volume trên cả 3 máy để làm sạch từ đầu.
- **2026-11-28** — Bắt đầu Giai đoạn 0. Máy B đạt đủ 0.1–0.6 (Docker 29.7.2, đúng nhánh, `.env` đúng, firewall đúng).
  A và C đã online trên Tailscale. Đã gửi lệnh kiểm tra cho Kiên (A) và Tiến (C), đang chờ kết quả.
- **2026-11-28** — Máy C clone repo mới ở `G:\hethongphantan\Cinema_Management`, đã pull tới `85e9020` nhưng vào nhánh
  `master` local. Đã hướng dẫn: `git switch feature/multihost-tailscale`, `git branch -f master origin/master`,
  copy `.env` từ thư mục cũ. Chờ kết quả kiểm tra 0.2–0.6 của C và toàn bộ Giai đoạn 0 của A.
- **2026-11-28** — Máy C clone lại sạch ở `G:\namledit\Cinema_Management` (nhánh đúng, `85e9020`), copy `.env` từ
  `G:\phantan\multihost-tailscale`. **C đạt toàn bộ Giai đoạn 0** (Docker 29.1.5, `.env` đúng, hash secret khớp B,
  firewall đủ cổng gồm 14005). Còn chờ máy A.
- **2026-11-28** — Người dùng báo máy A đạt Giai đoạn 0 (agent không tự xem được output của A). **Giai đoạn 0 xong cả 3 máy.**
  Sang Giai đoạn 1 (dọn sạch cụm cũ).
- **2026-11-28** — **Giai đoạn 1 xong cả 3 máy** (người dùng tự chạy `down -v` trên B; agent xác nhận B không còn
  container/volume/network `cinema-lan-*`; A, C do người dùng báo). Lưu ý: lệnh xoá do agent chạy bị auto mode chặn,
  cần người dùng xác nhận rõ hoặc tự chạy. Sang Giai đoạn 2 (build). Còn nợ: A gửi `IP_C`, `replace-me`, hash.
- **2026-11-28 ~22:46–23:00** — GĐ 2–8 xong: etcd 3 healthy; pg-b Leader + pg-c Sync Standby; HAProxy B, C → primary;
  Redis master B + 2 replica, 3 Sentinel đồng ý; Kafka 3 voter; `init` đã chạy (topic RF3 minISR2, DB 5 schema).
  GĐ 9: B `apps` xong, status 4/4 HTTP 200. Chờ A, C chạy `apps`.
- **2026-11-28 ~23:10** — **Người dùng tắt/bật lại máy B → failover thật, tự phục hồi đúng** (tương đương 10.2/10.5):
  - etcd: leader chuyển sang **etcd-c** (term 3), B vào lại cụm.
  - PostgreSQL: **pg-c thành Leader (TL 2)**, pg-b tự quay lại làm **Sync Standby**, lag 0.
  - Redis: Sentinel bầu **A (100.90.1.98) làm master**, B và C là replica online.
  - Kafka: leader quorum chuyển sang node 3 (C), cả 3 lag 0.
  - HAProxy B và C đều trỏ đúng primary mới; web `:5174` và nginx `:18082` trên B, C đều HTTP 200.
  - Container trên B tự chạy lại sau reboot (restart policy), không cần chạy lại `start.ps1`.
  - Vai trò **không tự trả về B** — đúng thiết kế. Không cần chuyển lại trừ khi muốn demo từ đầu.
- **2026-11-28** — GĐ 9 xong cả 3 máy (API `/api/catalog/movies` qua web B, C đều 200). GĐ 10: bấm đặt vé → màn hình đen.
  Nguyên nhân `crypto.randomUUID` trên HTTP không bảo mật. Đã sửa `BookingModal.jsx` + build lại frontend trên B
  (chưa commit). Máy C cần nhận bản sửa rồi `npm run build`.
- **2026-11-28** — Sửa lỗi UI: bấm "Book tickets" trong popup chi tiết/trailer (`MovieDetailModal`) thì popup không đóng,
  đè lên `BookingModal`. Sửa `handleBookNow` trong `CustomerHomePage.jsx` gọi `setSelectedMovie(null)`. Build lại trên B,
  bundle mới `index-DS1A5evk.js`. Cả 2 sửa frontend **chưa commit**; máy C chưa có.
