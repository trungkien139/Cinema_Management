# Giao thức phục hồi và tính nhất quán

## Quyền quyết định

Seat quyết định quyền giữ/chốt/trả ghế. Booking quyết định trạng thái đơn. Payment giữ bằng chứng provider và trạng thái giao dịch/refund. Notification quyết định inbox/delivery. Timeout không phải bằng chứng thao tác chưa commit.

```mermaid
stateDiagram-v2
 [*] --> PENDING_PAYMENT
 PENDING_PAYMENT --> PAYING: initiate với bookingId
 PENDING_PAYMENT --> CANCELLING: hủy giữ
 PAYING --> BOOKED: Seat confirm toàn nhóm và Booking commit
 PAYING --> FAILED: thất bại đã xác minh hoặc hold hết hạn an toàn
 PAYING --> PAYMENT_REVIEW: kết quả tiền không chắc chắn
 BOOKED --> CANCELLING: hủy hợp lệ, chưa check-in/chưa tới giờ
 CANCELLING --> CANCELLED: refund đã xác minh, release hold gốc
```

```mermaid
stateDiagram-v2
 PENDING --> PROCESSING: claim kết quả provider
 PROCESSING --> PAID: Booking đã xác nhận
 PROCESSING --> FAILED: lỗi xác định ở adapter thử
 PROCESSING --> REFUND_PENDING: provider thu tiền nhưng không chốt ghế
 PAID --> REFUND_PENDING: claim yêu cầu hoàn
 REFUND_PENDING --> REFUNDED: bằng chứng refund đã xác minh
 REFUND_PENDING --> REVIEW: mơ hồ, cần đối soát
```

Hold: ACTIVE → CONFIRMED / EXPIRED / RELEASED; CONFIRMED → RELEASED khi hủy vé hợp lệ. Không hồi sinh một hold cũ; mọi retry release mang cùng holdId để không trả nhầm ghế của người đến sau.

## Ma trận lỗi

| Điểm lỗi | Bằng chứng cần giữ | Phục hồi / giới hạn |
| --- | --- | --- |
| Giữ ghế đã commit, mất response | booking operation ID, hold request key | Retry cùng key; tra hold bền vững; không tạo ý định mới |
| Giữ một phần nhóm rồi lỗi | Các holdId đã nhận | Bù trừ theo holdId; nếu mất phản hồi thì retry/expiry; không gọi chuỗi HTTP này là atomic |
| Confirm nhóm có hold hết hạn | Transaction Seat | Rollback toàn nhóm, không chốt một nửa |
| Booking commit, client mất ACK | User + key + payload hash | Tra cùng booking ID; đổi payload cùng key trả conflict |
| Provider báo thành công, callback lỗi | Payment PROCESSING + payload xác minh/requested outcome | Lease worker gọi reconcile bằng cùng paymentRef; chưa kết luận thất bại khi chỉ timeout |
| Refund không rõ | refund_request_id và bằng chứng provider | REFUND_PENDING/REVIEW; không tự phát lại một refund mới |
| Kafka lỗi | Outbox cùng commit trạng thái Booking | Retry/backoff, giới hạn rồi DEAD; admin retry có chủ đích |
| Publish thành công nhưng mất ACK | eventId bền vững | Có thể publish lại; inbox dedup và aggregateVersion bỏ event cũ |
| SMTP nhận thư rồi mất ACK | messageId ổn định, trạng thái delivery | Có thể gửi lặp; không tuyên bố exactly-once email |
| Worker chết khi đã claim | owner + lease expiry | Chỉ owner finalize; worker mới claim sau expiry; hiệu ứng nghiệp vụ tiếp tục idempotent |

## Envelope và quan sát

Event giữ các trường tương thích `event`, `bookingId`, đồng thời có `eventType`, `aggregateId`, `aggregateVersion`, `schemaVersion`, `correlationId`, `causationId`. Version tăng trong cùng transaction tạo sự kiện. Inbox watermark và insert notification cùng transaction; event cũ đến sau version mới bị bỏ. Legacy event chưa có version chỉ dedup theo eventId.

HTTP truyền X-Correlation-Id; Kafka có header x-correlation-id và envelope bền vững. Log JSON gồm service, instanceId, correlationId, bookingId, duration/outcome; không ghi token, mật khẩu hoặc nội dung cá nhân. Metrics không dùng bookingId làm label.

Outbox/SMTP claim trong transaction ngắn rồi gọi mạng ngoài transaction. Lease 120 giây, timeout mạng phải ngắn hơn lease. Worker trong một process không chạy chồng; nhiều process phối hợp qua claim/lease và conditional update. Không có distributed transaction xuyên các HTTP call.

/live chỉ thể hiện process sống. /ready kiểm tra DB; Seat còn đòi Redis. Kafka không loại Booking khỏi khả năng phục vụ an toàn; cần xem backlog và lỗi consumer. /metrics xuất định dạng Prometheus. Snapshot và báo cáo có thể cập nhật sau, trạng thái bán ghế phải qua nguồn có thẩm quyền.

## Ownership và biên điều phối sau giai đoạn 5

Khi DATA_OWNERSHIP=true, recovery chỉ chọn candidate ở Booking, lấy trạng thái từ Payment owner API và giữ cờ payment_sync_pending cho đơn cần hội tụ. PAYING còn mới không được coi là tiền thất bại chỉ vì chưa có kết quả cuối. Hết hạn được kiểm tra lại dưới booking lock; Payment đang PROCESSING/PAID/REFUND_PENDING/REVIEW ngăn nhánh giải phóng tiền/ghế không phù hợp. Xác minh refund lưu bằng chứng tại Payment rồi Booking tiếp tục hủy, retry theo tham chiếu cũ.

Quote gồm fingerprint cấu hình và expiry; Seat kiểm tra lại trong cùng transaction giữ khóa sales và ghi hold. Khóa này phụ thuộc cùng cluster PostgreSQL, chưa phải fencing liên cluster. Event Catalog dùng feed HTTP bền vững có sequence, khác topic Kafka booking. Projection và watermark commit cùng nhau; replay xây bản thay thế trước khi publish atomic. Giới hạn 20.000 event/lượt trả lỗi giữ báo cáo cũ, cần batch khi mở rộng. API report có syncedAt; không cam kết snapshot xuyên miền đúng một thời điểm.

PROCESSING quá 30 giây mà không có requested_outcome hoặc provider_payload để quyết định không được polling vô hạn. Payment chuyển REVIEW có guard phiên bản processing_started_at; guard dùng timestamp TEXT giữ microsecond PostgreSQL, không dùng JavaScript Date đã làm tròn làm điều kiện CAS. Recovery chuyển đơn PAYING/UNPAID sang PAYMENT_REVIEW và job REVIEW trong transaction, kiểm tra lease owner. Không giả đánh dấu PAID khi chưa xác nhận tiền. Đã kiểm chứng riêng ở regression và profile owner role.
