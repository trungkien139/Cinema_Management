# Một URL cho web trên A/B/C

## Trạng thái bàn giao — 29/11/2026

**Đã chuẩn bị trên cả ba máy, chưa kích hoạt URL chung.** Chủ dự án xác nhận cần chủ tailnet hỗ trợ. Không có quyền quản trị Tailscale/API key trong phiên làm việc này; quyền Portainer không thay thế quyền đó. Các URL IP cũ tiếp tục phục vụ.

URL dự kiến sau khi tạo và nghiệm thu: **`https://cinemax.tail411db8.ts.net`**. Đây là địa chỉ nội bộ tailnet, không phải website công khai Internet. Không dùng CNAME trỏ cố định về A để thay thế chuyển dự phòng.

| Máy | Project bổ sung | Container | Trạng thái sau prepare |
|---|---|---|---|
| A | `cinema-entry-a` | `cinema-entry-a-1` | Created, chưa đăng nhập |
| B | `cinema-entry-b` | `cinema-entry-b-1` | Created, chưa đăng nhập |
| C | `cinema-entry-c` | `cinema-entry-c-1` | Created, chưa đăng nhập |

Image native ARM64/AMD64 `tailscale/tailscale:v1.104.7` đã tải về từng máy. Có volume config/state riêng. Các container chưa start nên chưa được đăng ký làm host. Không thay đổi 36 container nghiệp vụ/hạ tầng đang chạy, dữ liệu, khóa JWT hoặc danh tính Tailscale cá nhân của ba máy.

[Prepare thực tế](../../docs/verification/multihost/entry-prepare.json), [đối chiếu frontend](../../docs/verification/multihost/entry-preflight.json). HTML khác CRLF/CR; hai asset JS/CSS trùng hash trên cả ba máy. API/WebSocket dùng cùng origin; checkout mock giữ đường dẫn trên origin người dùng đang mở. Backend `FRONTEND_URL` hiện vẫn là cấu hình cũ, chưa được chuyển sang tên chưa tồn tại. Khi kích hoạt phải kiểm tra cả URL trả về của Payment; redirect VNPay tuyệt đối cần chuyển cấu hình và thử riêng trước khi dùng provider thật.

[Tổng hợp bàn giao](../../docs/verification/multihost/entry-summary.json), [kiểm thử](../../docs/verification/multihost/entry-regression.json): 7 bài công cụ đạt, một bài Docker HAProxy cần opt-in nên bỏ qua; supervisor được thực thi với health/CLI/daemon giả để kiểm tra advertise, drain, đóng daemon và hồi phục không loop. Giữ cả hai lượt fixture Docker bị timeout trước khi chuyển kiểm thử lifecycle sang POSIX; đã xóa các container fixture. Kiểm thử này không chứng minh TLS/TailVIP thực tế đã hoạt động. Snapshot cuối có 15 readiness đạt, ownership năm database đúng.

## Đường đi dự kiến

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

`entry/entrypoint.sh` kiểm tra `/health` của edge mỗi 5 giây; ba lần lỗi thì drain advertisement, hai lần thành công thì advertise lại. Nếu host đã quảng bá rồi mới mất edge, watcher kết thúc daemon một lần để đóng cả kết nối keepalive/HTTP2 cũ, buộc client nối lại; Docker restart entry, giữ trạng thái drain nếu edge chưa hồi phục. Không restart lặp khi khởi động với edge lỗi. Vì vậy khi chỉ stack chính bị dừng, entry còn sống sẽ chủ động rút host. Khi cả máy/Docker mất, entry cũng mất; chuyển host phụ thuộc cơ chế phát hiện của Tailscale. Kết nối đang chạy có thể bị ngắt; không tự phát lại POST/transaction. Chưa có RTO đo cho lớp này. Giữ cùng URL giúp giữ origin lưu phiên; lần đầu chuyển từ IP sang tên chung vẫn cần đăng nhập một lần.

## Việc chủ tailnet cần thực hiện

1. Trong **Services → Define a Service**, tạo tên **`cinemax`**, endpoint **`tcp:443`**. Không bật Funnel/public Internet.
2. Trong **DNS**, bật HTTPS certificates cho tailnet nếu chưa bật. Bảo đảm MagicDNS hoạt động.
3. Merge [policy.fragment.json](entry/policy.fragment.json) vào Access controls, giữ các rule hiện có. Fragment khai báo tag `tag:cinemax-entry`, quyền thành viên truy cập `svc:cinemax` ở TCP443 và auto-approval cho đúng tag này. Không ghi đè toàn bộ policy bằng fragment. Nếu không dùng auto-approval, duyệt thủ công ba host ở bước 5.
4. Tạo **AUTH key** gắn tag `tag:cinemax-entry`: **Reusable**, **Preauthorized**, **không Ephemeral**. Không dùng API access token hoặc OAuth secret cho công cụ này. Cung cấp khóa bằng file riêng trên máy A tại `infra/multihost/secrets/entry-authkey`; đặt quyền `600`, không commit hoặc đưa vào tài liệu.
5. Sau activate, kiểm tra Services → cinemax có đủ `cinemax-entry-a`, `cinemax-entry-b`, `cinemax-entry-c` được approved/Connected. Nếu chỉ mới đăng nhập node thì chưa đủ để kết luận Service đã hoạt động.

## Kích hoạt từ A sau khi có khóa

```sh
chmod 600 infra/multihost/secrets/entry-authkey
python3 infra/multihost/deploy-entry.py activate --auth-key-file infra/multihost/secrets/entry-authkey
python3 infra/multihost/deploy-entry.py status
```

Công cụ hỏi mật khẩu Portainer trong terminal; khóa đọc từ file, không đưa vào command line hoặc Env của entry. Helper ngắn hạn ghi khóa vào volume private rồi bị xóa khi thành công; không chia sẻ quyền Docker/volume này cho người không quản trị. Volume state giữ danh tính node qua restart. Công cụ kiểm tra đúng tailnet sau đăng nhập; đăng nhập node thành công vẫn **không đánh dấu `urlVerified=true`**.

Chuẩn bị lại khi chưa có container: `python3 infra/multihost/deploy-entry.py prepare`. Prepare không start container. Khi container đã có, không tự thay image hoặc config đang chạy; thay đổi cấu hình cần drain/stage/kiểm tra theo từng host. [compose.entry.yml](compose.entry.yml) mô tả cùng cấu hình để contributor có thể vận hành bằng Compose sau khi đã tạo volume/config. Mỗi máy vẫn phải giữ volume state của mình, không copy state sang máy khác.

## Nghiệm thu sau kích hoạt — hiện còn chờ

- Dùng máy client còn online trong tailnet; mở URL chung, xác minh chứng chỉ TLS và không bị chuyển Location về IP cũ. Kiểm tra `/`, `/api/catalog/movies`, đăng nhập, refresh session, WebSocket giữ ghế, checkout và hủy/hoàn tiền. Không coi `tailscale status=Running` là bài nghiệm thu web.
- Kiểm tra đủ ba service host approved ở Console. Lưu thời điểm, URL, status và header `X-Gateway` trong bằng chứng. Tắt từng entry và xem request mới giữ nguyên URL, được host khác phục vụ; bật lại và chờ host tham gia.
- Thử dừng stack chính A để kiểm tra watcher drain khi HAProxy biến mất. Sau đó mới thử mất cả một máy/Docker Desktop, từng máy một; khôi phục đủ quorum trước lượt kế tiếp. `test-host-ha.py` cũ chỉ dừng 12 container stack chính, không dừng project entry mới; không gọi nó là phép cắt điện toàn máy.
- Không dùng riêng nút Disconnect của Tailscale trên Windows/Mac làm bằng chứng entry mất kết nối: container có danh tính Tailscale độc lập. Nếu máy client đang bị ngắt Internet/Wi-Fi thì bản thân trình duyệt cũng không thể truy cập hai máy còn lại.
- Lưu kết quả mới ở `docs/verification/multihost/entry-*.json`; cập nhật DEMO/plan sau nghiệm thu. Chưa chuyển các mốc "chưa có URL tự chuyển" trong tài liệu thành "đã hoàn thành" chỉ vì đã có cấu hình nguồn hoặc container Created.

Quay về ba URL IP: dừng riêng `cinema-entry-a/b/c` trong Portainer, giữ state/config volumes. Không dừng hoặc xóa dữ liệu stack chính. URL chung khi chưa hoạt động không thay thế các địa chỉ IP cũ.

Nguồn kỹ thuật: [Tailscale Services và quyền quản trị](https://tailscale.com/docs/features/tailscale-services), [tham số Docker/state/config](https://tailscale.com/docs/features/containers/docker/docker-params), [ServeConfig ở phiên bản đã pin](https://github.com/tailscale/tailscale/blob/v1.104.7/ipn/serve.go). Tailscale cung cấp lớp định tuyến dịch vụ; cơ chế primary PostgreSQL, Redis/Sentinel và Kafka của ứng dụng giữ nguyên.
