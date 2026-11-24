# Profile đa máy Mac/Windows qua LAN — đang thiết kế

Kế hoạch: [MULTIHOST_PLAN.md](../../docs/MULTIHOST_PLAN.md).

Ba máy vật lý: Mac A, Windows B, Windows C; dùng Docker Desktop và publish cổng qua IP LAN từng máy. Không tạo VM Linux riêng bằng UTM/VirtualBox/Hyper-V Manager. Docker Desktop vẫn có lớp Linux ảo hóa nội bộ; phương án không phải zero-virtualization.

`inventory.example.json` là thiết kế với IP ví dụ, chưa phải máy đã được cấu hình. Chưa có bộ deploy/template executable đầy đủ. PostgreSQL đích dự kiến dùng cùng platform linux/amd64 trên cả ba host; Mac ARM cần emulation và rehearsal. Hai edge đặt tại B/C, chưa có VIP/URL tự chuyển.

Khi có IP thật tạo `inventory.json` và secrets riêng ngoài Git. Dùng project `cinema-lan-a/b/c` để phân biệt với `cinema-live` đang phục vụ; profile local và dữ liệu nguồn được giữ cho tới khi rehearsal/cutover đạt.
