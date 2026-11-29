> BẢN LƯU LỊCH SỬ — chụp trước khi cập nhật ngày 29/11/2026. Các địa chỉ LAN ví dụ, mô hình database và trạng thái triển khai bên dưới không phải cấu hình hiện hành. Xem [MULTIHOST_PLAN.md](MULTIHOST_PLAN.md) để vận hành.

# Kế hoạch CineMax đa máy — 1 Mac và 2 Windows qua IP LAN

**Cập nhật: 24/11/2026. Trạng thái: kế hoạch cấu hình, chưa triển khai trên máy đích.**

> **Cập nhật 28/11/2026 — nâng cấp máy A:** cấu hình multihost đã mở rộng thêm PostgreSQL/Patroni AMD64, HAProxy và Nginx trên Mac A. A join cụm đang có, không bootstrap lại. Theo kiểm tra tại thời điểm cập nhật: pg-c là primary, pg-b là sync standby, pg-a streaming standby; xem [hồ sơ triển khai](verification/multihost/2026-11-28-node-a.md). B/C cần áp dụng cấu hình HAProxy mới có backend pg-a trước khi nghiệm thu A lên primary qua mọi proxy. Snapshot 25/11 và các bảng LAN phía dưới là lịch sử/kế hoạch, không thay thế trạng thái này.

> **Cập nhật 25/11/2026: chuyển sang Tailscale.** Ba máy hiện ở ba nơi khác nhau và thường đổi mạng, nên cụm dùng IP Tailscale `100.x` thay cho IP LAN. Mạng giữa các máy đã kiểm chứng (giai đoạn 1–2, container gọi chéo đủ 6 chiều, hiện đi qua relay khoảng 80 ms). Cấu hình chạy được nằm ở [infra/multihost/](../infra/multihost/README.md). Các điểm khác so với tài liệu dưới đây: PostgreSQL chỉ chạy trên B và C, `synchronous_mode_strict` tắt, dùng một database với 5 schema/role, timeout đã nới. Các phần về IP LAN, DHCP reservation và LAN-2 bên dưới chỉ còn dùng khi gom ba máy về chung một mạng.

Phương án hiện hành dùng **địa chỉ LAN của ba máy vật lý**: Mac A, Windows B và Windows C. Không dựng VM Ubuntu bằng UTM, VirtualBox, Hyper-V Manager hoặc một OS khách do người vận hành tự quản lý. Các service tiếp tục đóng gói bằng Docker, chạy trong Docker Desktop trên từng máy và publish cổng lên IP LAN của máy đó.

**Giới hạn cần hiểu đúng:** Docker Desktop chạy Linux containers bằng môi trường Linux ảo hóa nội bộ; Windows thường dùng backend WSL 2. Phương án này không tạo thêm VM riêng, nhưng không phải “không có bất kỳ lớp ảo hóa nào”. Nếu cấm cả backend của Docker Desktop/WSL 2 thì stack Linux-container hiện tại không đáp ứng; phải thiết kế lại cách cài native từng thành phần, ngoài phạm vi kế hoạch này. [Docker Desktop Windows](https://docs.docker.com/desktop/setup/install/windows-install/), [WSL backend](https://docs.docker.com/desktop/features/wsl/).

Kế hoạch này thay thế phương án ba Linux host + Keepalived/VIP trước đây. Không đổi cấu hình live, IP hệ điều hành, firewall hoặc dữ liệu trong lượt sửa tài liệu.

## 1. Mục tiêu và mức HA được nghiệm thu

Giữ một website, năm service và năm database/role riêng. Phân bố replica trên ba laptop/máy tính khác nhau để khi một máy hoặc Docker Desktop trên máy đó dừng, các thành phần còn lại có thể phục hồi phục vụ. Không có máy “center” cố định.

| Mức | Nội dung | Tiêu chí |
|---|---|---|
| LAN-1 — Đa máy và dự phòng dữ liệu/service | Ba host qua IP LAN, PostgreSQL/etcd/Kafka/Redis và mỗi service có replica khác host | Mất một host: quorum còn đủ; chỉ một PG primary được phép ghi; endpoint web còn sống có thể tạo giao dịch sau thời gian phục hồi đo được |
| LAN-2 — Một URL web tự phục hồi | Điểm vào có health check và dự phòng ở tầng router/load balancer hoặc cơ chế tương đương được kiểm chứng | Cùng hostname tiếp tục dùng được khi host giữ endpoint lỗi, không sửa hosts/đổi URL thủ công |

**LAN-1 là phạm vi cấu hình trực tiếp của ba máy. LAN-2 cần chọn thêm giải pháp điểm vào.** Hai HAProxy có hai IP, DNS round-robin, hostname trỏ một IP hoặc hosts file không tự tạo HA đầu cuối. Không đưa Keepalived vào container Docker Desktop rồi cho rằng VIP đã chuyển trên card LAN của macOS/Windows.

Mục tiêu thời gian ban đầu: Redis/HTTP khoảng 30 giây; PostgreSQL/Kafka và giao dịch mới khoảng 60 giây sau một lỗi host. Đây là mục tiêu rehearsal, không phải kết quả đã đo/SLA; chỉ chốt sau khi đo Mac chạy PostgreSQL amd64 và mạng LAN thật. Không yêu cầu mọi request đang chạy đều thành công.

## 2. Sơ đồ máy và địa chỉ

**Tất cả IP dưới đây là ví dụ; thay bằng subnet/IP thật trước khi chạy lệnh cấu hình.** Chọn DHCP reservation trên router cho ba địa chỉ để tránh DHCP đổi IP sau reboot. Cả ba máy kết nối cùng router/switch độc lập; không dùng Internet Sharing/hotspot do chính Mac A cấp nếu muốn demo tắt Mac mà B/C vẫn liên lạc được.

| Mục | Mac A | Windows B | Windows C |
|---|---|---|---|
| Tên logic | cinema-a | cinema-b | cinema-c |
| IP LAN ví dụ | 192.168.50.11 | 192.168.50.12 | 192.168.50.13 |
| OS máy vật lý | macOS hiện có | Windows hiện có | Windows hiện có |
| Runtime | Docker Desktop, Linux containers | Docker Desktop, Linux containers/WSL 2 | Docker Desktop, Linux containers/WSL 2 |
| PostgreSQL/Patroni | pg-a, standby ban đầu | pg-b, primary khởi tạo dự kiến | pg-c, standby ban đầu |
| etcd | etcd-a | etcd-b | etcd-c |
| Kafka broker/controller | ID 1 | ID 2 | ID 3 |
| Redis/Sentinel | redis-a + sentinel-a | redis-b + sentinel-b | redis-c + sentinel-c |
| HAProxy/Nginx | Không bắt buộc | edge-b + gateway-b | edge-c + gateway-c |
| Catalog | catalog-a | catalog-b | — |
| Booking/Auth | — | booking-b | booking-c |
| Seat | — | seat-b | seat-c |
| Payment | — | payment-b | payment-c |
| Notification | notification-a | — | notification-c |

Tổng mười instance ứng dụng, hai instance mỗi service. Phân bố nhẹ hơn cho Mac; B/C giữ đường web. Primary PostgreSQL/Redis và leader etcd/Kafka là vai trò động, không bị khóa vĩnh viễn theo bảng. Cả ba PostgreSQL có bản sao cả năm database; đây vẫn là một cụm HA, không phải năm cluster vật lý độc lập.

```mermaid
flowchart TB
  U["Client trên LAN"] -->|"HTTP 5174; HTTPS 443 khi cấu hình TLS"| EB["Windows B · 192.168.50.12\nHAProxy + Nginx"]
  U -.->|"Endpoint dự phòng; chưa tự chuyển URL"| EC["Windows C · 192.168.50.13\nHAProxy + Nginx"]
  EB & EC --> A["Mac A · 192.168.50.11\nCatalog / Notification"]
  EB & EC --> B["Windows B\nCatalog / Booking / Seat / Payment"]
  EB & EC --> C["Windows C\nBooking / Seat / Payment / Notification"]
  A & B & C -->|"PostgreSQL qua proxy B/C:6432"| P["pg-a / pg-b / pg-c\n5 database, 1 primary, 2 standby"]
  A & B & C -->|"RESP qua IP LAN"| R["3 Redis + 3 Sentinel"]
  A & B & C -->|"Kafka qua IP LAN"| K["3 broker/controller · RF3 / min ISR2"]
  D["3 etcd · quorum 2/3"] -->|"DCS / leader lease"| P
```

## 3. Mac A cần cấu hình gì?

### 3.1. Xác định phần cứng và IP

Trên Mac dùng làm workspace hiện tại đã kiểm tra: **ARM64, RAM 16 GiB, 10 CPU logic**. Đây là thông tin máy này, không thay thế việc kiểm tra hai Windows. Trong Terminal macOS:

```sh
uname -m
sysctl -n hw.memsize hw.logicalcpu
networksetup -listallhardwareports
```

Từ danh sách hardware ports chọn đúng interface Ethernet/Wi-Fi đang dùng, rồi đọc IP; ví dụ `en0`:

```sh
ipconfig getifaddr en0
```

Trong router tạo DHCP reservation cho đúng MAC address của interface đang dùng, ví dụ IP `192.168.50.11`. Nếu Wi-Fi dùng private/random MAC, cần giữ identity ổn định cho mạng lab hoặc cập nhật reservation tương ứng. Nếu phải đặt IP thủ công: System Settings → Network → interface → Details → TCP/IP, điền IP/subnet/router/DNS theo LAN thật; không dùng nguyên gateway/subnet ví dụ ở mạng khác.

### 3.2. Docker Desktop và lưu trữ

- Dùng Docker Desktop bản tương thích macOS/CPU hiện có, Linux containers; không cài UTM/VM Linux riêng. Chọn IPv4 cho LAN lab, không quảng bá địa chỉ IPv6/loopback mà máy khác không truy cập được.
- Với Mac 16 GiB: dự kiến ngân sách Docker Desktop khoảng 6 GiB RAM/4 CPU để rehearsal; phải tính cả stack hiện có và đo áp lực RAM trước khi tăng. Đổi setting Docker Desktop có thể restart mọi container, gồm workload khác, nên chỉ thực hiện trong maintenance đã chốt. Không tự dừng Airflow/Hyperledger hay xóa volume để giải phóng tài nguyên.
- PostgreSQL trên Mac phải dùng **image linux/amd64** ở mục 6, qua emulation được Docker Desktop hỗ trợ. Chọn backend hỗ trợ amd64 emulation; Rosetta là tùy chọn tăng tốc khi backend hỗ trợ. Phải thử binary PostgreSQL thực sự chạy và đo lag, không mặc định bật Rosetta là đã nghiệm thu. [Docker Desktop settings](https://docs.docker.com/desktop/settings-and-maintenance/settings/).
- Node/Kafka/Redis/etcd có thể dùng image native ARM64 nếu image/tag có manifest tương ứng; không trộn kiến trúc PostgreSQL physical replica. Build/pin image và kiểm tra registry trước deploy.
- Dữ liệu PG/Kafka/etcd/Redis đặt trong Docker named volume, không bind thư mục dữ liệu đang chạy vào iCloud Drive/Dropbox/SMB. Source/config có thể ở repo, secret riêng 0600 ngoài Git.
- Giữ máy cắm nguồn, không sleep trong demo; có thể dùng `caffeinate -dimsu` trong Terminal khi demo và kết thúc sau đó. Bật Docker Desktop khởi động khi đăng nhập; không hứa service đã sẵn sàng trước khi người dùng đăng nhập sau reboot.

### 3.3. LAN và firewall Mac

Publish cổng lên IP LAN A, không giữ `127.0.0.1:` như profile local. Kiểm tra macOS Firewall/endpoint firewall cho phép Docker Desktop backend nhận đúng traffic LAN. Không tắt firewall toàn máy. Chính sách nguồn theo bảng cổng mục 7; nếu cần lọc theo IP nguồn ngoài khả năng UI Firewall thì cấu hình firewall/router được quản lý, không tự ghi đè PF rules đang có.

Các cổng của A: 25432, 18080, 2379, 2380, 16379, 26379, 29092, 29093, 14006 và 14005. Chỉ mở cổng sau khi service tương ứng đã render/publish; kiểm tra xung đột với stack đang phục vụ trước khi bind.

Mac có thể là máy soạn code/điều phối deploy, nhưng runtime B/C không phụ thuộc Terminal, file share hoặc Docker socket của Mac. Image/frontend/config cần có bản tại từng host trước khi thử tắt A.

## 4. Hai máy Windows cần cấu hình gì?

### 4.1. Kiểm tra trên từng máy — PowerShell

Chạy riêng trên B và C:

```powershell
Get-ComputerInfo | Select-Object WindowsProductName, OsArchitecture
$env:PROCESSOR_ARCHITECTURE
Get-NetAdapter | Select-Object Name, InterfaceDescription, Status, MacAddress
Get-NetIPConfiguration
Get-NetConnectionProfile
wsl --status
wsl --version
```

Kế hoạch giả định hai Windows dùng Intel/AMD x86-64; nếu kết quả là ARM64 thì phải kiểm tra lại hỗ trợ emulation và image trước triển khai. Xác nhận virtualization được bật trong BIOS/UEFI và Windows đáp ứng yêu cầu Docker Desktop/WSL 2. Không yêu cầu tạo VM trong Hyper-V Manager hoặc cài Ubuntu làm server riêng. Nếu WSL chưa đủ điều kiện, chỉ cài/cập nhật các thành phần Docker Desktop yêu cầu sau khi kiểm tra phiên bản Windows. [Docker Desktop Windows requirements](https://docs.docker.com/desktop/setup/install/windows-install/).

### 4.2. Docker Desktop và tài nguyên

1. Cài Docker Desktop phù hợp Windows; chọn WSL 2 backend và Linux containers, không chuyển sang Windows containers.
2. Chốt tài nguyên theo RAM thật. Với máy 16 GiB, ngân sách khởi điểm WSL/Docker khoảng 6 GiB/4 CPU; máy nhiều RAM hơn có thể dành 8 GiB sau đo. B/C chạy nhiều app hơn A, nên phải kiểm tra cả khi máy còn lại chết.
3. Nếu dùng `.wslconfig`, file ở `%UserProfile%\.wslconfig`; ví dụ cho máy đủ RAM:

```ini
[wsl2]
memory=6GB
processors=4
swap=2GB
```

Đây là giới hạn dùng chung cho WSL 2 trên máy, không phải 6 GiB cho mỗi distro/container. Áp dụng thay đổi có thể cần restart WSL/Docker Desktop và ảnh hưởng các workload WSL khác; chỉ làm trong maintenance. Không tự chạy `wsl --shutdown` khi hệ thống đang phục vụ. [Microsoft WSL configuration](https://learn.microsoft.com/en-us/windows/wsl/wsl-config).

4. Dùng Docker named volumes cho dữ liệu; không để data directory đang ghi trên OneDrive/thư mục đồng bộ, không chia sẻ chung một PG volume qua SMB giữa hai máy. Bật tự khởi động Docker Desktop sau login, giữ nguồn điện và đặt thời gian sleep phù hợp demo.
5. Repo Windows dùng đường dẫn local, ví dụ `C:\Cinema_Management`; shell entrypoint giữ LF và gọi bằng `sh` nếu cần. Các bước deploy phải có wrapper PowerShell/Node, không giả định script Bash trên macOS chạy trực tiếp trong PowerShell.

### 4.3. Windows B — IP 192.168.50.12

- DHCP reservation trên router theo adapter LAN B. Nếu đặt thủ công: Settings → Network & Internet → Ethernet/Wi-Fi → IP assignment → Edit → Manual IPv4, điền IP/prefix/gateway/DNS đúng mạng.
- Trên mạng lab do mình quản lý, chọn network profile **Private**. Cấu hình inbound firewall cho source LAN/host quản trị đã chốt; không chuyển mạng công cộng sang Private hoặc tắt Defender Firewall chỉ để vượt lỗi kết nối.
- Chạy pg-b, etcd-b, kafka-b, redis-b, sentinel-b; Catalog/Booking/Seat/Payment; edge-b và gateway-b.
- Publish web 5174, internal API 18082, DB proxy 6432, Nginx 18081 và các cổng data/app B trong mục 7. Nếu bật HTTPS, thêm 443 với chứng chỉ đúng hostname.
- B là endpoint web mặc định ban đầu; không đồng nghĩa B là leader vĩnh viễn của mọi cụm.

### 4.4. Windows C — IP 192.168.50.13

- Cấu hình IP/reservation và Private/firewall như B nhưng dùng IP/MAC của **C**, không sao chép IP của B.
- Chạy pg-c, etcd-c, kafka-c, redis-c, sentinel-c; Booking/Seat/Payment/Notification; edge-c và gateway-c.
- Publish cùng bộ cổng data; app C có Notification 14005 thay Catalog 14006. Web 5174, internal API 18082 và DB proxy 6432 là endpoint dự phòng độc lập với B.
- Cần tự mở được website và gọi API từ máy khác ngay cả khi Mac hoặc B đã tắt.

### 4.5. Firewall và kiểm tra liên máy trên Windows

Ví dụ rule **chỉ cho LAN ví dụ**, PowerShell Administrator, sau khi đã thay subnet và xác nhận network profile. Bỏ các cổng không chạy trên host đó nếu chia rule theo service:

```powershell
New-NetFirewallRule -DisplayName 'CineMax-LAN-TCP' `
  -Direction Inbound -Action Allow -Protocol TCP `
  -LocalPort 5174,18081,18082,6432,25432,18080,2379,2380,16379,26379,29092,29093,14001,14003,14004,14005,14006 `
  -RemoteAddress 192.168.50.0/24 -Profile Private
```

Tách rule client web khỏi rule database/quorum khi chốt IP thực; các cổng dữ liệu chỉ cho A/B/C và quản trị cần thiết. Rule host vẫn có thể bị policy doanh nghiệp/VPN/Hyper-V firewall chặn; phải kiểm tra kết nối thực từ container và máy bên kia. Docker Desktop chuyển inbound qua backend process, nên cần xét cả `com.docker.backend.exe`. [Docker Desktop networking](https://docs.docker.com/desktop/features/networking/).

```powershell
Test-NetConnection 192.168.50.11 -Port 2379
Test-NetConnection 192.168.50.12 -Port 5174
Test-NetConnection 192.168.50.13 -Port 6432
```

Port chỉ mở khi service đã publish. Ping thành công không chứng minh PostgreSQL/Kafka/Sentinel đã định tuyến đúng.

## 5. Phương thức kết nối LAN trong Docker

Dùng Compose bridge **cục bộ trên từng máy** và `ports:` publish lên LAN. Không dùng `network_mode: host` làm giả định chung cho macOS/Windows. Ví dụ minh họa cho một node, không phải Compose có thể dùng nguyên để bootstrap dữ liệu:

```yaml
services:
  postgres:
    image: ${PATRONI_IMAGE:?pin-an-amd64-image-digest}
    platform: linux/amd64
    ports:
      - "${HOST_LAN_IP:?}:25432:5432"
      - "${HOST_LAN_IP:?}:18080:8008"
  kafka:
    image: ${KAFKA_IMAGE:?pin-a-compatible-image-digest}
    ports:
      - "${HOST_LAN_IP:?}:29092:29092"
      - "${HOST_LAN_IP:?}:29093:9093"
```

Một container cần `listen` trên 0.0.0.0 bên trong để nhận traffic publish; địa chỉ `advertise/connect/announce` liên máy lại phải là **IP LAN + cổng host**. Không đưa Docker bridge IP, WSL IP, `127.0.0.1`, `host.docker.internal` hoặc tên service local cho peer ở máy khác. `host.docker.internal` chỉ chỉ host của container đang gọi, không phải tên dùng chung cho ba máy.

Docker Desktop hỗ trợ publish port ra host/LAN và bind một địa chỉ cụ thể. Nếu binding IP cụ thể không hoạt động trong môi trường đã kiểm tra, có thể dùng `0.0.0.0` kèm firewall giới hạn nguồn, sau khi review các interface/VPN; không coi bind 127.0.0.1 là cách truy cập từ LAN. [Docker port publishing](https://docs.docker.com/get-started/docker-concepts/running-containers/publishing-ports/).

Khi các container **cùng host** cần gọi peer qua IP LAN của chính host đó, phải kiểm tra đường hairpin port-forward. Không chỉ test host → host rồi suy rằng container → host và container → container qua LAN đều chạy.

## 6. Quyết định PostgreSQL ARM64/x86-64

Mac workspace hiện là ARM64; hai Windows dự kiến AMD64. PostgreSQL physical streaming replication yêu cầu kiến trúc tương thích; **không lấy hai image native ARM64/AMD64 rồi mặc định WAL có thể dùng chéo**. Chỉ build multi-arch image chưa giải quyết điều này. [PostgreSQL standby planning](https://www.postgresql.org/docs/16/warm-standby.html).

Phương án lab cần rehearsal:

- Ba PostgreSQL/Patroni cùng chạy **linux/amd64**, cùng child image digest, phiên bản PostgreSQL, thư viện và locale. Trên Mac chọn `platform: linux/amd64` để Docker Desktop chạy binary qua emulation; B/C chạy native nếu là Intel/AMD.
- Đo PostgreSQL trên Mac, kiểm tra binary `version()`, lag, pg_rewind/rejoin và dữ liệu/index sau failover. Đây là điều kiện nghiệm thu, không phải bảo đảm hiệu năng/support mọi lỗi chỉ vì container khởi động được.
- Khởi tạo primary đích dự kiến ở B và một sync standby ở C, nhưng A vẫn phải đủ khả năng đồng bộ/tiếp quản sau lỗi. Không đặt A thành `nofailover` rồi tuyên bố còn đủ ba data node chịu lỗi như nhau.
- Dữ liệu nguồn đang có trên Mac phải chuyển bằng **logical dump/restore** vào cụm amd64 mới; không copy nguyên PG data volume/physical backup ARM64 sang Windows amd64. Sau đó mới dùng physical replication giữa ba node amd64.
- Nếu emulation trên Mac không đạt yêu cầu, chưa nghiệm thu mục tiêu ba PG data node. Có thể giảm xuống hai PostgreSQL B/C với giới hạn strict chặn ghi khi mất một node; đây là phương án giảm phạm vi phải ghi rõ, không phải bản tương đương chịu lỗi một host và vẫn ghi đồng bộ.

Năm database vẫn là `cinema_catalog`, `cinema_seat`, `cinema_booking`, `cinema_payment`, `cinema_notification`. Role riêng và quyền CONNECT riêng giữ nguyên; archive `cinema_management` không phải nguồn dữ liệu mới nhất để đem sang cụm đích.

## 7. Cổng host LAN và địa chỉ được quảng bá

Các cổng host được chọn khác phần lớn cổng local hiện hành để hỗ trợ rehearsal; vẫn phải kiểm tra xung đột thật. B/C dùng cùng số cổng vì nằm trên hai máy vật lý khác nhau.

| Chức năng | Host có cổng | Host port → container port | Peer/client dùng |
|---|---|---|---|
| Web HTTP lab | B/C | 5174 → HAProxy 8080 | IP B/C:5174 hoặc hostname cinema.test |
| Web HTTPS khi bật | B/C | 443 → HAProxy 443 | Hostname/chứng chỉ đã cấu hình |
| Nginx upstream | B/C | 18081 → 8080 | HAProxy B/C → IP B/C:18081 |
| Owner API proxy | B/C | 18082 → 8081 | Service A/B/C → IP B/C:18082 |
| PostgreSQL proxy | B/C | 6432 → 6432 | Mỗi service → IP B/C:6432 |
| PostgreSQL trực tiếp | A/B/C | 25432 → 5432 | Proxy/replicator/admin được cấp quyền |
| Patroni REST | A/B/C | 18080 → 8008 | HAProxy/Patroni/admin |
| etcd client/peer | A/B/C | 2379/2380 → 2379/2380 | Patroni và ba etcd qua LAN |
| Redis | A/B/C | 16379 → 6379 | Client/replica/Sentinel; announce port 16379 |
| Sentinel | A/B/C | 26379 → 26379 | Client discovery và Sentinel peers |
| Kafka broker | A/B/C | 29092 → 29092 | Client và inter-broker |
| Kafka controller | A/B/C | 29093 → 9093 | KRaft voter list dùng host port 29093 |
| Seat | B/C | 14001 → 4001 | Nginx/proxy/health |
| Booking | B/C | 14003 → 4003 | Nginx/proxy/health |
| Payment | B/C | 14004 → 4004 | Nginx/proxy/health |
| Notification | A/C | 14005 → 4005 | Internal proxy và health |
| Catalog | A/B | 14006 → 4006 | Nginx/proxy/health |

Firewall client chỉ cần web; data/quorum/app ports dành cho ba host và quản trị có quyền. Không publish Docker daemon. Không có cổng VRRP/Keepalived trong phương án này.

## 8. Cấu hình từng tầng

### 8.1. Patroni/etcd

Trên mỗi node đặt `PATRONI_NAME` riêng; PostgreSQL `connect_address=<IP_LAN>:25432`, REST `connect_address=<IP_LAN>:18080`, còn listen trong container là 5432/8008. etcd listen local container 0.0.0.0:2379/2380; advertise client/peer theo IP LAN của host. Ba member có data volume, tên và ID riêng; không copy member directory để tạo node mới.

Cụm đích dùng scope/namespace/token mới, không join nhầm DCS đang chạy trên laptop. Giữ `synchronous_mode=true`, `synchronous_mode_strict=true`, `synchronous_node_count=1`, `synchronous_commit=on`, `check_timeline=true`; đọc lại DCS `/config` sau bootstrap. Có ba node không bảo đảm mọi standby đều đủ điều kiện promote ở mọi thời điểm. [Patroni replication modes](https://patroni.readthedocs.io/en/latest/replication_modes.html).

Docker Desktop không cung cấp mặc định watchdog/fencing tương đương Linux host đã chốt. Chưa cấu hình `/dev/watchdog required` trên Desktop hoặc tuyên bố chịu mọi network partition. Mô hình nghiệm thu đầu tiên là **fail-stop một host/runtime**; pause/resume, mất mạng một phía và split-brain phải có bài thử, điều kiện fencing và kết luận riêng. Không hạ strict để che lỗi.

### 8.2. Redis/Sentinel

Một primary và hai replica, ba Sentinel quorum 2. Redis mỗi node `replica-announce-ip=<IP_LAN>`, `replica-announce-port=16379`; Sentinel `announce-ip=<IP_LAN>`, announce port 26379. Monitor/replicaof trỏ địa chỉ routable, ví dụ B:16379 lúc bootstrap, không dùng tên `redis-b` ở máy khác. Sau failover dùng cấu hình persisted, không ép startup luôn quay về primary ban đầu.

AOF, giới hạn memory và min-replicas-to-write=1/min-replicas-max-lag=5 phải được thiết lập trên cả ba node. Client theo Sentinel tới primary mới; Redis vẫn bất đồng bộ và có thể mất khóa/Pub-Sub. SQL transaction/version trong Seat DB là lớp bảo vệ cuối của ghế. [Redis Sentinel](https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/).

### 8.3. Kafka

Ba broker/controller ID 1/2/3 dùng một cluster ID đích mới. Cấu hình ví dụ trên A:

```properties
listeners=BROKER://0.0.0.0:29092,CONTROLLER://0.0.0.0:9093
advertised.listeners=BROKER://192.168.50.11:29092
listener.security.protocol.map=BROKER:PLAINTEXT,CONTROLLER:PLAINTEXT
inter.broker.listener.name=BROKER
controller.listener.names=CONTROLLER
controller.quorum.voters=1@192.168.50.11:29093,2@192.168.50.12:29093,3@192.168.50.13:29093
```

B/C thay IP advertised theo host, giữ voter list. BROKER listener dùng địa chỉ LAN cho cả ứng dụng và broker khác; controller dùng **cổng host 29093**, không dùng cổng container 9093 cho máy bên kia. Không đưa 0.0.0.0 vào advertised.listeners.

Giữ RF3/min ISR2/producer acks=all, kiểm tra cả topic nghiệp vụ và consumer offsets, tắt unclean leader election. Không nâng version cùng lúc đổi topology. Kế hoạch lab dùng PLAINTEXT trên LAN giới hạn firewall; chưa có TLS/mTLS Kafka thì không mô tả là giao tiếp mã hóa. [Kafka configuration](https://kafka.apache.org/38/configuration/broker-configs/).

### 8.4. Proxy và đường web

HAProxy B/C nhận web 5174, internal owner API 8081 trong container và PostgreSQL 6432. HAProxy SQL kiểm tra `http://<IP_LAN>:18080/primary`, route tới PG `<IP_LAN>:25432`. Web route tới hai Nginx B/C:18081; Nginx route ứng dụng theo đúng IP/cổng host trong mục 7. Không chỉ đổi một dòng DNS mà giữ upstream tên Docker local.

Public listener không expose các route internal owner API cho client thường; internal proxy có route đủ năm service, gồm Notification. Giữ WebSocket Upgrade, health check và không retry POST mơ hồ. Hai edge có cùng frontend artifact.

Mặc định lab có hai URL kiểm tra: `http://192.168.50.12:5174` và `http://192.168.50.13:5174`. Để callback/redirect dùng một origin ổn định, cấu hình `FRONTEND_URL=http://cinema.test:5174`, rồi trên máy khách trỏ **một** entry `cinema.test` tới endpoint đang chọn.

- macOS: `/etc/hosts`; Windows: `C:\Windows\System32\drivers\etc\hosts`, sửa bằng quyền quản trị nếu dùng cách này.
- Ví dụ ban đầu: `192.168.50.12 cinema.test`. Khi B chết, sửa thành IP C và làm mới DNS cache/trình duyệt. Đó là **chuyển thủ công**, không tính là URL HA tự động.
- Không ghi hai IP trong hosts rồi kết luận trình duyệt tự chọn node khỏe. Truy cập bằng IP khác có origin/localStorage khác; có thể cần login lại. Mock payment có redirect theo FRONTEND_URL nên phải chuyển hostname đúng, không chỉ mở trang phim bằng IP C.
- Muốn giữ cùng URL tự động: chốt load balancer có health check/dự phòng ở router/hạ tầng hỗ trợ, hoặc giải pháp khác có bằng chứng chuyển endpoint; bản thân load balancer một máy cũng là điểm lỗi đơn. LAN-2 chưa hoàn thành khi chưa có giải pháp này.

### 8.5. Biến ứng dụng và code cần sửa

Ví dụ cho mọi service, riêng DATABASE_URL/INSTANCE_ID khác nhau:

```dotenv
DATA_OWNERSHIP=true
INDEPENDENT_DATABASES=true
FRONTEND_URL=http://cinema.test:5174
DATABASE_FAILOVER_HOSTS=192.168.50.12:6432,192.168.50.13:6432
REDIS_SENTINELS=192.168.50.11:26379,192.168.50.12:26379,192.168.50.13:26379
REDIS_MASTER_NAME=cinema
KAFKA_BROKERS=192.168.50.11:29092,192.168.50.12:29092,192.168.50.13:29092
INTERNAL_HTTP_FAILOVER_HOSTS=192.168.50.12:18082,192.168.50.13:18082
CATALOG_SERVICE_BASE_URL=http://192.168.50.12:18082
BOOKING_SERVICE_BASE_URL=http://192.168.50.12:18082
SEAT_SERVICE_BASE_URL=http://192.168.50.12:18082
PAYMENT_SERVICE_BASE_URL=http://192.168.50.12:18082
NOTIFICATION_SERVICE_BASE_URL=http://192.168.50.12:18082
DB_POOL_MAX=4
```

`DATABASE_URL` giữ đúng database/role riêng qua proxy B/C. JWT/internal secret, mật khẩu role và identity hiện hành được bảo quản riêng, không đưa vào inventory/Git. Payment tiếp tục mock, SMTP chưa cấu hình; không tự nhận là đã tích hợp ngân hàng/email thật.

| Vị trí | Công việc bắt buộc trước cutover |
|---|---|
| `backend/shared/http-client.js` | Guard failover hiện chốt tên gateway/db-primary; phải thay bằng endpoint allowlist từ cấu hình để hỗ trợ IP LAN. Chỉ fallback an toàn khi chưa gửi request; không replay timeout/reset mơ hồ |
| `backend/shared/database.js`, `transaction.js` | Kiểm tra hai proxy LAN, lỗi connection sau COMMIT và giới hạn pool; thêm max lock pool có cấu hình |
| `backend/shared/redis.js` | Theo Sentinel tới IP/cổng host thực, thử command/pub/sub reconnect và xác thực nếu bật |
| Nginx/HAProxy templates | Upstream đúng cả hai instance của đủ năm service, separate internal route, SQL health qua cổng publish |
| Startup/migration/worker | Một migrator theo ledger; runtime không dùng superuser; hai Catalog/Payment/Notification không tạo tác động lặp |
| Sales barrier | Giữ journal Catalog + barrier Seat khi lỗi liên máy; không mở bán theo TTL khi kết quả chưa rõ |
| `backend/scripts/*live*.js` | Bỏ hardcode localhost/container name/Docker socket một host; nhận inventory, endpoint và cách chạy trên từng OS |

Connection budget tham khảo: 10 app × 2 proxy pool × 4 business connection = 80; nếu mỗi app thêm 2 lock connection/proxy thì tối đa thêm 40. PG max_connections khoảng 160 còn chỗ vận hành, nhưng cần đo RAM/connection thật. `DB_LOCK_POOL_MAX=2` là đề xuất phải bổ sung vào code, không phải biến đã hoạt động.

## 9. Trình tự triển khai

| Giai đoạn | Công việc | Điều kiện hoàn thành |
|---|---|---|
| G0 — Kiểm kê | IP/reservation, OS/CPU Windows, Docker/WSL, RAM, port, LAN không AP isolation; test amd64 PG trên Mac | Ba host routable; hairpin/container traffic chạy; Mac emulation đạt điều kiện rehearsal |
| G1 — Cấu hình từng OS | Docker Desktop/tài nguyên, publish ports, firewall, file/config local | Host khác truy cập đúng cổng, không public Docker daemon; chưa đổi stack nguồn |
| G2 — Data plane | Ba etcd, ba PG amd64, Redis/Sentinel, Kafka qua LAN | Quorum, replication/ISR và announce đúng; role ACL khớp |
| G3 — App/edge | Mười instance, hai edge B/C, frontend/redirect | Endpoint B và C đều chạy được toàn luồng; đánh giá LAN-2 riêng |
| G4 — Rehearsal | Restore logic vào target cô lập, import Kafka/offset thử, kiểm tra sequence/trigger/ACL | Count/hash và nội dung sự kiện khớp; không worker target phát tác động ngoài song song nguồn |
| G5 — Cutover | Đóng nhận ghi, drain request/worker nguồn, backup cuối, nhập target, mở ghi đích | Chỉ một nơi nhận ghi, booking/payment/hold/outbox/inbox giữ đúng |
| G6 — Thử lỗi | Tắt A/B/C lần lượt, recovery/rejoin; thử từ host còn sống hoặc client thứ tư | Không bán trùng/nhân payment; đo ACK/RTO, phân biệt đổi endpoint thủ công và tự động |
| G7 — Bàn giao | Backup ngoài máy, start theo OS, tài liệu/evidence, giới hạn Desktop/fencing | Contributor làm lại được; không đánh dấu LAN-2/partition đạt khi chưa thử |

Các template/deploy script sẽ nằm riêng trong `infra/multihost/`, có wrapper macOS và PowerShell/Node cho Windows. Compose mỗi host không có depends_on xuyên máy. Project đích dùng `cinema-lan-a/b/c`, không dùng lại `cinema-live` hoặc thay `.env` của nguồn đang phục vụ. Image/frontend phát bằng registry hoặc archive phù hợp architecture và checksum; không mount repo Mac như nguồn sống bắt buộc của B/C. `inventory.example.json` đã mô tả OS, port mapping và phạm vi này; chưa có bộ deploy executable hoàn chỉnh.

## 10. Dữ liệu, cutover và rollback

- Backup từ **năm database đang được ghi** cùng schema/role/sequence, journal/barrier, outbox/inbox, projection và marker. Backup online từng DB không phải một snapshot MVCC xuyên cả năm DB; tại cutover phải dừng writer/worker nguồn để chốt dữ liệu đứng yên.
- Restore logic sang cụm target amd64; không copy data directory ARM64. Giữ auth secret và kiểm tra quyền CONNECT, search_path, trigger/function và sequence sau restore.
- Dừng producer/consumer nguồn trước snapshot Kafka cuối. Chuyển key/value/header/timestamp/tombstone, thứ tự partition, config retention/cleanup và mapping consumer offset; không chỉ so số dòng hoặc giả định offset hai cluster bằng nhau.
- Redis chỉ là dữ liệu hỗ trợ; Seat DB giữ trạng thái ghế/hold. Không kéo dài hold vì chuyển máy và không dựng ghế BOOKED từ cache.
- Với PowerShell cũ, không dùng text redirection để truyền file dump binary. Dùng `pg_dump -f` trong container rồi `docker cp`, hoặc công cụ Node stream binary đã kiểm tra. Không đưa secret/dump vào Git.
- Giữ stack local và volume nguồn làm đối chiếu. Trước mở ghi target có thể quay nguồn nếu chắc chắn chưa có ghi mới; sau mở ghi target phải sửa tiếp hoặc reverse migration bảo toàn ghi mới, không đổi endpoint ngược về dữ liệu cũ.
- Không chạy lại `deploy-live.js`/`split-live-databases.js` để nhập archive cũ. Script source đang có giả định một host/loopback và cần phiên bản inventory-aware.

## 11. Kiểm thử trên LAN

1. **Ma trận kết nối:** host A/B/C → cổng peer, container A/B/C → peer, container → IP LAN chính host, browser → từng edge. Kiểm tra health protocol thực, không chỉ ping/TCP open.
2. **Tắt Mac A:** B/C còn quorum, dữ liệu và ít nhất một instance mỗi service; không phụ thuộc Mac terminal/file share. Chọn client ở B/C hoặc thiết bị thứ tư để theo dõi.
3. **Tắt Windows B:** C còn web endpoint, B không thể nhận request. LAN-1 cho phép chuyển client/hostname thủ công sang C; chỉ LAN-2 mới yêu cầu URL tự chuyển. Đồng thời quan sát PG/Redis/Kafka leader và giao dịch.
4. **Tắt Windows C:** tương tự qua B; phục hồi đủ cụm trước mỗi lượt tiếp theo. Đo downtime và đối chiếu ID đã ACK từ client nằm ngoài host bị tắt.
5. **PG primary/sync standby:** dừng từng node, quan sát policy strict và standby còn lại, đo thời gian phục hồi ghi. Không tắt strict để test đạt, kiểm tra index/data và rejoin sau amd64 emulation.
6. **Redis/Kafka:** đổi primary/partition leader, 20 client một ghế vẫn một thắng; outbox phát lại không nhân inbox, topic trở lại ISR3 khi broker rejoin.
7. **Replica app và worker:** lỗi một instance không làm mất cả Catalog/Payment/Notification; replay/refund không tạo thêm tác động, sales barrier không mở sai.
8. **Network partition/pause:** ghi riêng model lỗi và kết quả fencing; chưa hứa chịu mọi partition/pause trên Docker Desktop. Fail-stop host không thay thế được bài này.
9. **Backup/reboot:** khôi phục trên môi trường riêng; tắt/mở OS và đăng nhập để xác nhận Desktop/containers quay lại. Docker restart policy không tự đảm bảo Desktop đã chạy trước login.

Bằng chứng lưu `docs/verification/multihost/`, gồm IP/OS/platform thực, manifest, cấu hình đã áp dụng, lỗi/HTTP status, ACK journal, RTO/RPO và trạng thái rejoin. Không cộng số container thành số standby, không dùng một screenshot thay cho bài lỗi host.

## 12. Đầu vào còn cần cung cấp

| Thông tin | Trạng thái |
|---|---|
| IP LAN/CIDR/gateway/DNS và interface của A/B/C | Chưa có; 192.168.50.* là ví dụ |
| Windows edition/build, Intel/AMD hay ARM, RAM/CPU/đĩa | Chưa kiểm tra được từ Mac |
| Docker Desktop/WSL version và quyền firewall trên B/C | Cần kiểm tra tại từng máy |
| Cách chạy deploy | Local Terminal trên Mac, PowerShell trên Windows; SSH từ xa nếu đã cấu hình, không bắt buộc mở SSH để demo LAN |
| Điểm vào LAN-2 | Chưa chọn router/LB/giải pháp endpoint HA có thể triển khai và thử |
| Giới hạn lỗi/fencing và lịch maintenance | Cần chốt bằng rehearsal, không sửa máy đang phục vụ để thử ngầm |

Sau mỗi giai đoạn cập nhật `system-review.md`, báo cáo/demo khi có evidence mới. **Hiện chỉ sửa kế hoạch; chưa đổi IP/firewall, tạo container đa máy hay di chuyển dữ liệu.**

## 13. Hướng nâng cấp PostgreSQL đã ghi nhận — 26/11/2026

Mục này được ghi nhận ngày 26/11. **Ngày 28/11 chủ dự án đã yêu cầu triển khai trên máy A**; trạng thái và giới hạn nghiệm thu hiện tại nằm ở ghi chú đầu tài liệu và hồ sơ triển khai, các gạch đầu dòng dưới lưu lại mục tiêu trước khi thực hiện.

- Mốc vận hành đang trao đổi: PostgreSQL trên B/C, tổng cộng **một primary và một standby**; A không chạy PostgreSQL. Mục tiêu nâng cấp là **tổng cộng một primary và hai standby** trên A/B/C, không thêm một primary thứ hai nhận ghi đồng thời. Các phần kế hoạch ba node PG phía trên là kiến trúc mục tiêu, không phải bằng chứng đã triển khai.
- Giữ năm database độc lập theo service. Cả ba node PostgreSQL lưu bản sao của cả năm database trong cùng cụm HA; không biến thành năm cụm HA riêng.
- Primary là vai trò có thể chuyển giữa các node theo Patroni/etcd; không cố định một máy vĩnh viễn là primary. etcd dùng Raft cho điều phối; PostgreSQL sao chép dữ liệu bằng WAL.
- Trước khi thêm PostgreSQL vào Mac A, phải kiểm tra tương thích kiến trúc ARM64/amd64, phiên bản PostgreSQL, extension và phương án chạy amd64 nếu cần. Không mặc định sao chép vật lý xuyên kiến trúc là hợp lệ.
- Khi được yêu cầu triển khai, cần chốt chính sách synchronous/strict, điều kiện promote và fencing, backup/rollback; thử mất primary, mất standby, mất host và rejoin. Chỉ cập nhật trạng thái hoàn thành và RTO/RPO theo bằng chứng thực chạy.
