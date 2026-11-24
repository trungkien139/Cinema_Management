# Profile đa máy — đang thiết kế

Kế hoạch: [docs/MULTIHOST_PLAN.md](../../docs/MULTIHOST_PLAN.md).

`inventory.example.json` là dữ liệu thiết kế, chứa IP/hostname giả định và các trường REQUIRED. Chưa có bộ deploy/template executable trong thư mục này; không dùng inventory này để chạy lên stack đang phục vụ.

Khi triển khai, tạo `inventory.json` thật và file secrets ngoài Git sau khi có ba máy Linux/failure domain độc lập. Profile local `infra/live` tiếp tục được giữ nguyên cho tới khi rehearsal và cutover đạt.
