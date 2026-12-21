# Một URL cho web trên A/B/C

## Trạng thái bàn giao — 30/11/2026

**Đã kích hoạt trên cả A/B/C bằng AUTH key có tag do chủ tailnet cấp.** C đã kết nối lại Portainer; 15 service sẵn sàng trước triển khai. Ba entry đăng nhập đúng tailnet, có advertisement `svc:cinemax`; HTTPS với kiểm tra chứng chỉ đã trả 200. Các URL IP giữ làm đường dự phòng và chẩn đoán.

URL truy cập chung: **`https://cinemax.tail411db8.ts.net`**. Đây là địa chỉ nội bộ tailnet, không phải website công khai Internet. Không dùng CNAME trỏ cố định về A để thay thế chuyển dự phòng.

| Máy | Project bổ sung | Container | Trạng thái hiện hành |
|---|---|---|---|
| A | `cinema-entry-a` | `cinema-entry-a-1` | Running, đúng tag/tailnet |
| B | `cinema-entry-b` | `cinema-entry-b-1` | Running, đúng tag/tailnet |
| C | `cinema-entry-c` | `cinema-entry-c-1` | Running, đúng tag/tailnet |

Image native ARM64/AMD64 `tailscale/tailscale:v1.104.7` đã tải về từng máy. Có volume config/state riêng. Ba container đã start và được đăng ký làm Service host, dùng tag `tag:cinemax-entry`. Tổng cộng 36 container stack chính và ba entry; Agent/Portainer nằm ngoài số này. Ba Payment đã được thay lần lượt để đọc canonical URL mới; cùng image, database và tài khoản như trước. Không đổi khóa JWT, dữ liệu nghiệp vụ hoặc danh tính Tailscale cá nhân.

[Prepare thực tế](../../docs/verification/multihost/entry-prepare.json), [đối chiếu frontend](../../docs/verification/multihost/entry-preflight.json). HTML khác CRLF/CR; hai asset JS/CSS trùng hash trên cả ba máy. API/WebSocket dùng cùng origin; checkout mock giữ đường dẫn trên origin người dùng đang mở. `FRONTEND_URL` đã được lưu trong `.env` cả ba host và áp dụng vào cả ba Payment, là thành phần backend sử dụng biến này. Các service khác nhận giá trị persisted ở lần deploy bình thường tiếp theo, không restart chỉ để đổi biến chưa được dùng. Redirect VNPay vẫn cần thử với provider thật; hiện nghiệm thu provider mock. [Biên bản canonical URL](../../docs/verification/multihost/entry-web-origin.json).

[Lịch sử kiểm thử chuẩn bị 29/11](../../docs/verification/multihost/entry-regression.json): 7 bài công cụ đạt, một bài Docker HAProxy cần opt-in nên bỏ qua; supervisor được thực thi với health/CLI/daemon giả để kiểm tra advertise, drain, đóng daemon và hồi phục không loop. Giữ cả hai lượt fixture Docker bị timeout trước khi chuyển kiểm thử lifecycle sang POSIX; đã xóa các container fixture. Kiểm thử này không chứng minh TLS/TailVIP thực tế đã hoạt động. Snapshot cuối có 15 readiness đạt, ownership năm database đúng.

## Đường đi hiện hành

```mermaid
flowchart LR
    U["Trình duyệt còn kết nối tailnet"] --> V["cinemax.tail411db8.ts.net\nTailVIP của svc:cinemax :443"]
    V --> A["Tailscale entry A"]
    V --> B["Tailscale entry B"]
    V --> C["Tailscale entry C"]
    A --> HA["HAProxy A :8080 trong Docker"]
    B --> HB["HAProxy B :8080 trong Docker"]
    C --> HC["HAProxy C :8080 trong Docker"]
    HA & HB & HC --> N["Nginx A/B/C → 15 instance ứng dụng"]
```

Mỗi entry là một node Tailscale có tag riêng, chạy userspace trong Docker Desktop, tham gia mạng Docker của stack chính và tìm HAProxy qua alias `haproxy`. Không cần VRRP/Keepalived hoặc L2 chung giữa Mac và Windows. HTTPS kết thúc tại Tailscale Serve, sau đó HTTP tới HAProxy nội bộ; API và WebSocket đi cùng tên trình duyệt.

`entry/entrypoint.sh` kiểm tra `/health` của edge mỗi 5 giây; ba lần lỗi thì drain advertisement, hai lần thành công thì advertise lại. Nếu host đã quảng bá rồi mới mất edge, watcher kết thúc daemon một lần để đóng cả kết nối keepalive/HTTP2 cũ, buộc client nối lại; Docker restart entry, giữ trạng thái drain nếu edge chưa hồi phục. Không restart lặp khi khởi động với edge lỗi. Vì vậy khi chỉ stack chính bị dừng, entry còn sống sẽ chủ động rút host. Khi cả máy/Docker mất, entry cũng mất; chuyển host phụ thuộc cơ chế phát hiện của Tailscale. Kết nối đang chạy có thể bị ngắt; không tự phát lại POST/transaction. Chưa chốt RTO/SLA cho lớp này; số đo browser của bài entry ở phần nghiệm thu bên dưới. Giữ cùng URL giúp giữ origin lưu phiên; lần đầu chuyển từ IP sang tên chung vẫn cần đăng nhập một lần.

## Quyền chủ tailnet — đã được cung cấp cho đợt kích hoạt này

1. Trong **Services → Define a Service**, tạo tên **`cinemax`**, endpoint **`tcp:443`**. Không bật Funnel/public Internet.
2. Trong **DNS**, bật HTTPS certificates cho tailnet nếu chưa bật. Bảo đảm MagicDNS hoạt động.
3. Merge [policy.fragment.json](entry/policy.fragment.json) vào Access controls, giữ các rule hiện có. Fragment khai báo tag `tag:cinemax-entry`, quyền thành viên truy cập `svc:cinemax` ở TCP443 và auto-approval cho đúng tag này. Không ghi đè toàn bộ policy bằng fragment. Nếu không dùng auto-approval, duyệt thủ công ba host ở bước 5.
4. Tạo **AUTH key** gắn tag `tag:cinemax-entry`: **Reusable**, **Preauthorized**, **không Ephemeral**. Không dùng API access token hoặc OAuth secret cho công cụ này. Cung cấp khóa bằng file riêng trên máy A tại `infra/multihost/secrets/entry-authkey`; đặt quyền `600`, không commit hoặc đưa vào tài liệu.
5. Sau activate, kiểm tra Services → cinemax có đủ `cinemax-entry-a`, `cinemax-entry-b`, `cinemax-entry-c` được approved/Connected. Nếu chỉ mới đăng nhập node thì chưa đủ để kết luận Service đã hoạt động.

## Kích hoạt từ A sau khi có khóa

### Nếu Portainer báo HTTP 422 Invalid credentials

Ngày 30/11 đã xác minh đăng nhập API `https://localhost:9443/api` bằng `admin` và mật khẩu hiện hành thành công; không reset mật khẩu. Lỗi này xuất hiện trước thao tác Docker/Tailscale. Script ưu tiên `PORTAINER_PASSWORD` đang có trong terminal; username/địa chỉ còn chịu ảnh hưởng của `PORTAINER_USER`/`PORTAINER_URL`. Môi trường terminal người dùng có thể khác môi trường của agent.

Để bỏ qua mật khẩu môi trường và kiểm tra đúng đích:

```sh
python3 infra/multihost/deploy-entry.py login --portainer-user admin --portainer-url https://localhost:9443/api --prompt-password
```

Lệnh `login` chỉ xác thực, không liên hệ Agent B/C. Trong lần kiểm tra đầu ngày 30/11, Agent C `100.93.150.22:9001` từng timeout dù đăng nhập thành công; đó là lỗi kết nối riêng. C đã online trở lại và cả ba entry đã được kích hoạt sau đó. Gõ mật khẩu trực tiếp khi được hỏi, không kèm backtick/dấu nháy/ký tự ẩn. Script không tự sửa mật khẩu: chỉ chẩn đoán ký tự Unicode ẩn hoặc khoảng trắng đầu/cuối khi xác thực bị từ chối. Trước login, script hiển thị username/địa chỉ/nguồn mật khẩu, không in giá trị; lỗi đăng nhập không còn traceback. Với activate, thêm cùng ba tùy chọn vào lệnh bên dưới khi cần.

### Đăng ký các entry

```sh
chmod 600 infra/multihost/secrets/entry-authkey
python3 infra/multihost/deploy-entry.py activate --auth-key-file infra/multihost/secrets/entry-authkey
python3 infra/multihost/deploy-entry.py status
```

Công cụ hỏi mật khẩu Portainer trong terminal; khóa đọc từ file, không đưa vào command line hoặc Env của entry. Helper ngắn hạn ghi khóa vào volume private rồi bị xóa khi thành công; không chia sẻ quyền Docker/volume này cho người không quản trị. Volume state giữ danh tính node qua restart. Công cụ kiểm tra đúng tailnet sau đăng nhập; đăng nhập node thành công vẫn **không đánh dấu `urlVerified=true`**.

Chuẩn bị lại khi chưa có container: `python3 infra/multihost/deploy-entry.py prepare`. Prepare không start container. Khi container đã có, không tự thay image hoặc config đang chạy; thay đổi cấu hình cần drain/stage/kiểm tra theo từng host. [compose.entry.yml](compose.entry.yml) mô tả cùng cấu hình để contributor có thể vận hành bằng Compose sau khi đã tạo volume/config. Mỗi máy vẫn phải giữ volume state của mình, không copy state sang máy khác.

## Nghiệm thu ngày 30/11 và chạy lại

- [Luồng HTTPS](../../docs/verification/multihost/entry-flow.json) đạt đủ giữ ghế, thanh toán mock, hủy/hoàn tiền, trả ghế và Notification. Bài chạy cuối dùng `NODE_TLS_REJECT_UNAUTHORIZED=1`; không dùng kết quả preliminary với biến môi trường cũ bằng 0 để chứng minh TLS. Python HTTPS probe và Chromium cũng bật xác minh chứng chỉ.
- [Browser](../../docs/verification/multihost/entry-browser.json) đăng nhập một lần và giữ cùng token/origin khi lần lượt A/B/C phục vụ độc lập; `/me`, Catalog và WebSocket WSS đạt. [Thử entry](../../docs/verification/multihost/entry-failover.json) chỉ SIGKILL entry, không fault app/data/Agent. Đã restore cả ba entry và chính sách restart, tài khoản kiểm thử bị vô hiệu hóa.
- Các bước browser sau đổi entry mất 19,861/18,135/20,223 giây; có timeout đọc và GET thử lại giới hạn. Không tự replay POST/transaction, không cam kết zero downtime hay RTO toàn host. HTML có thể được browser cache; kiểm tra host hiện hành bằng `/health` với `cache: no-store`, không đọc header từ HTML cache. [Lượt đầu không đạt](../../docs/verification/multihost/entry-failover-attempt1.json) được giữ, đã sửa phép đo và kết thúc harness trước lượt đạt.
- [Tổng hợp hiện hành](../../docs/verification/multihost/entry-summary.json) phân biệt phép thử entry mới với các bài mất stack chính 29/11. Tổng số hiện hành: 36 container chính + 3 entry, không tính Agent/Portainer; 15 service sẵn sàng khi bàn giao. Unit công cụ cuối: 12 pass, một bài Docker opt-in skip.

Lệnh thử có chủ động fault entry, giữ client còn online và để công cụ hoàn tất restore:

```sh
python3 infra/multihost/test-shared-entry.py --allow-entry-fault
```

Nếu tiến trình bị kill cứng/mất điện nên finally không chạy, bật lại ba project `cinema-entry-a/b/c` trong Portainer và trả restart policy về `unless-stopped`, kiểm tra status/HTTPS trước demo. Bản policy/ID trước thử nằm trong file private `infra/multihost/secrets/entry-fault-*.json`. Không thử tắt máy controller đồng thời với bài cố ý chỉ giữ một entry này.

Để chạy lại nghiệp vụ riêng, sau khi đã restore:

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 MULTIHOST_SMOKE_ORIGIN=https://cinemax.tail411db8.ts.net MULTIHOST_SMOKE_FIXTURE_ACCOUNT=true MULTIHOST_EXPECTED_REPLICAS=3 MULTIHOST_SMOKE_REPORT=docs/verification/multihost/entry-flow.json node backend/scripts/verify-multihost-independent.js
```

Checklist vận hành và mở rộng; không suy ra phép thử toàn host từ bài entry:

- Dùng máy client còn online trong tailnet; mở URL chung, xác minh chứng chỉ TLS và không bị chuyển Location về IP cũ. Kiểm tra `/`, `/api/catalog/movies`, đăng nhập, refresh session, WebSocket giữ ghế, checkout và hủy/hoàn tiền. Không coi `tailscale status=Running` là bài nghiệm thu web.
- Kiểm tra đủ ba service host approved ở Console. Lưu thời điểm, URL, status và header `X-Gateway` trong bằng chứng. Tắt từng entry và xem request mới giữ nguyên URL, được host khác phục vụ; bật lại và chờ host tham gia.
- Thử dừng stack chính A để kiểm tra watcher drain khi HAProxy biến mất. Sau đó mới thử mất cả một máy/Docker Desktop, từng máy một; khôi phục đủ quorum trước lượt kế tiếp. `test-host-ha.py` cũ chỉ dừng 12 container stack chính, không dừng project entry mới; không gọi nó là phép cắt điện toàn máy.
- Không dùng riêng nút Disconnect của Tailscale trên Windows/Mac làm bằng chứng entry mất kết nối: container có danh tính Tailscale độc lập. Nếu máy client đang bị ngắt Internet/Wi-Fi thì bản thân trình duyệt cũng không thể truy cập hai máy còn lại.
- Lưu kết quả mới ở `docs/verification/multihost/entry-*.json`; cập nhật DEMO/plan sau nghiệm thu. Chỉ ghi đã triển khai khi có chứng cứ runtime; giữ các snapshot chuẩn bị/harness không đạt làm lịch sử.

Quay về ba URL IP: dừng riêng `cinema-entry-a/b/c` trong Portainer, giữ state/config volumes. Không dừng hoặc xóa dữ liệu stack chính. Ba URL IP vẫn hoạt động độc lập để chẩn đoán khi lớp entry gặp sự cố.

Nguồn kỹ thuật: [Tailscale Services và quyền quản trị](https://tailscale.com/docs/features/tailscale-services), [tham số Docker/state/config](https://tailscale.com/docs/features/containers/docker/docker-params), [ServeConfig ở phiên bản đã pin](https://github.com/tailscale/tailscale/blob/v1.104.7/ipn/serve.go). Tailscale cung cấp lớp định tuyến dịch vụ; cơ chế primary PostgreSQL, Redis/Sentinel và Kafka của ứng dụng giữ nguyên.
