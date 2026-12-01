# Cinema Management — CineMax

Một website React cho khách hàng và admin; backend Node.js/npm workspaces, PostgreSQL, Redis và Kafka.

## Khởi động

```sh
./start-dev.sh
```

Mặc định script ưu tiên cấu hình multihost tại `infra/multihost/.env`, sau đó mới tới marker live cũ hoặc profile local. Trên Mac A, script mở Docker Desktop nếu cần, bật các container hiện có của dự án, shared entry và bộ giám sát đã cài; kiểm tra quorum, primary PostgreSQL, năm API, Kafka/Sentinel trước khi báo sẵn sàng. Frontend hiện được Nginx phục vụ tại `http://100.90.1.98:5174` hoặc URL Tailscale chung; không khởi động thêm Vite ở cổng 5173 khi chạy multihost.

B/C cần có nguồn, Docker Desktop và Tailscale hoạt động. Một máy A không đủ quorum của cụm ba thành viên; `SERVICE_NOT_READY` khi B/C vắng mặt là cơ chế chặn ghi an toàn. Script không đổi database, chạy migration, xóa volume hoặc ép promote để vượt qua điều kiện này. Bật lại B/C rồi chạy `./start-dev.sh`. Có thể kiểm tra riêng bằng `./start-dev.sh --status`.

```sh
./start-dev.sh --help
./start-dev.sh --status
# Chỉ dùng khi chủ động chọn môi trường/dữ liệu riêng:
./start-dev.sh --stack live
./start-dev.sh --stack local
```

Mac A cần Python 3, Docker Compose và Tailscale. Node.js/npm chỉ cần khi phải build frontend lần đầu; frontend đã build không cần Vite. Nếu có `PORTAINER_PASSWORD` trong môi trường, script có thể yêu cầu Agent trên B/C bật các container hiện có; không thể bật nguồn máy Windows hoặc Docker daemon đang tắt qua Agent. Chi tiết cấu hình hiện tại: [MULTIHOST_PLAN.md](docs/MULTIHOST_PLAN.md).

## Deployment giai đoạn 1 — hồ sơ lịch sử

- `catalog:4006`: phim, phòng, suất, giá.
- `seat-management:4001`: trạng thái ghế, hold/confirm/release, Socket.IO.
- `booking-order:4003`: Auth và vòng đời đơn đặt vé.
- `payment:4004`: giao dịch và refund/reconcile.
- `notification:4005` trong mạng Docker: consumer và gửi thông báo.
- `migrate`: job chạy xong trước khi các API khởi động; các service không tự chạy DDL.

Mỗi service có container/vòng đời riêng; URL nội bộ dùng Docker DNS. `backend/scripts/dev.js` chỉ dùng cho chạy local nhiều process, không phải entrypoint deployment Docker. Các service hiện vẫn dùng chung schema PostgreSQL, một Redis và một Kafka broker; chưa HA và chưa có load balancer/replica.

```sh
docker compose --env-file database/.env -f database/docker-compose.yml up -d --build
docker compose --env-file database/.env -f database/docker-compose.yml logs -f booking-order payment
```

Nếu đang chạy container all-in-one cũ `cinema-backend`, dùng `start-dev.sh` để chuyển đổi: script chỉ dừng legacy backend khi Compose labels khớp checkout này; giữ DB/volume và khôi phục backend cũ nếu bước Compose rollout thất bại. Không chạy backend Node song song trên cùng cổng.

## Tài liệu và kiểm chứng

- [system-review.md](system-review.md): quyết định phạm vi, hợp đồng và nhật ký bàn giao.
- [DEMO.md](DEMO.md): kịch bản trình bày và phần giai đoạn 1 ở cuối file.
- [docs/PHASE1.md](docs/PHASE1.md): triển khai, lỗi, cách đo cô lập Payment và giới hạn bằng chứng.
- [backend/README.md](backend/README.md), [database/README.md](database/README.md): thao tác từng phần.


**Portainer:**

- Username: admin
- Password: `CineMax!7vR4nQ9pL2sX`
- Setup token: `5c6747d6f18b834b6fb43d78e3d8356f9f27dcaa1d2b6414bebe865a1d9d0630`

**Database:**


| Service      | Database                | Username                |
| ------------ | ----------------------- | ----------------------- |
| Catalog      | `cinema_catalog`      | `cinema_catalog`      |
| Seat         | `cinema_seat`         | `cinema_seat`         |
| Booking/Auth | `cinema_booking`      | `cinema_booking`      |
| Payment      | `cinema_payment`      | `cinema_payment`      |
| Notification | `cinema_notification` | `cinema_notification` |

- Mật khẩu: 4b303c42f62b638184ef152bf5cd15f0d5917d2c88ecee45

**URL:**

- Url: [cinemax.tail411db8.ts.net](https://cinemax.tail411db8.ts.net)
