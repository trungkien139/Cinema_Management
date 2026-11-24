# Quyền sở hữu dữ liệu và hợp đồng liên miền

Thiết kế ngày 24/11/2026, trước khi di chuyển bảng. Chế độ `DATA_OWNERSHIP=true` là profile triển khai riêng; database hiện có không tự động bị chuyển đổi. Một PostgreSQL vật lý vẫn là coupling về tài nguyên và lỗi; schema/role không đồng nghĩa database-per-service.

| Miền | Bảng nguồn do miền quản lý | Thay thế truy cập chéo |
|---|---|---|
| Catalog | movies, events, rooms, room_seats, showtimes, catalog_revision, catalog_imports, catalog_events | API offer, feed sự kiện suất chiếu |
| Seat | seats, seat_holds; holds nếu tồn tại ở DB cũ | API trạng thái ghế/giữ/xác nhận/giải phóng; guard lịch sử |
| Booking/Auth | users, refresh_tokens, bookings, outbox, recovery_jobs, ticket_scans | API booking-context, introspection phiên, guard lịch sử |
| Payment | payments, payment_attempts | API state, review, verified-refund; callback Booking |
| Notification | notifications, notification_aggregates, notification_errors | API list/retry |

Booking sở hữu thêm `reporting_sessions`, `projection_offsets`: bản sao phục vụ đọc, không phải nguồn sửa Catalog. Watermark thể hiện thứ tự sự kiện đã áp dụng và thời điểm đồng bộ. Feed có phiên bản, replay từ đầu và upsert chỉ nhận version mới hơn; giao dịch projection cập nhật offset cùng dữ liệu.

## Hợp đồng

Các API nội bộ dùng POST JSON, header `X-Internal-Service-Secret`, correlation header, deadline hữu hạn; không nhận SQL tùy ý. Booking-context chỉ trả trường nghiệp vụ cần thiết. Catalog introspect qua Booking để kiểm tra active/token_version ngay mỗi request; không đánh đổi khả năng thu hồi phiên lấy JWT offline.

Offer gồm suất/phòng/ghế/giá, `priceVersion` và hạn hiệu lực ngắn. Booking lưu snapshot thời gian, phòng, phim và giá. Seat so sánh version/hạn quote trước khi giữ ghế. Hết hạn hoặc thay đổi giá yêu cầu lấy offer mới.

Trong giai đoạn schema cùng cluster, khóa advisory transaction chung `catalog:sales` bảo vệ giao cắt thay đổi suất/sơ đồ phòng và giữ ghế. Catalog hỏi Booking/Seat qua API đọc không lấy lại khóa này; lỗi owner API thì từ chối thay đổi. Seat lấy khóa trên chính transaction ghi hold trước khi kiểm tra lại offer. Catalog cũng dùng khóa trong transaction sửa; không dùng một session khóa tách rời có thể mất trước commit. Lời gọi đọc owner trong transaction điều phối có deadline 8 giây, là đánh đổi rõ ràng của profile cùng cluster; network publish/SMTP vẫn ngoài transaction worker. Catalog kiểm tra cả lịch sử booking và hold chưa hết hạn; tránh khoảng trống hold đã commit nhưng Booking chưa ghi đơn. Giải pháp này có chủ ý dùng PostgreSQL làm điểm điều phối, giới hạn song song; khi tách cluster phải thay bằng giao thức đóng bán/fencing được bền hóa, không sao chép nguyên khóa này.

## Di chuyển và rollback

Migration đặc quyền chạy ngoài runtime, từng miền một, có journal và lưu DDL foreign key bị gỡ. Không dùng view xuyên miền hay cấp quyền bảng ngoài miền. Runtime chỉ DML/sequence của schema mình; quyền DDL thuộc migrator. Foreign key trong cùng miền giữ nguyên; liên miền thay bằng contract, snapshot và reconcile. Chỉ chuyển khi dừng ghi, có backup đã kiểm tra phục hồi. Rollback từng miền theo thứ tự ngược, trả bảng về public; phục hồi FK khi toàn bộ miền đã trở lại. Không chạy migration schema.sql cũ trên database đang split.

Profile fixture sử dụng mật khẩu công khai dành riêng kiểm thử. Không dùng cho dữ liệu thật. PostgreSQL HA và ownership là hai profile độc lập có thể kết hợp bằng URL, không tự quảng bá toàn hệ thống HA.
