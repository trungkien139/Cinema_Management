# Checkpoint lịch sử trước khi C trở lại

## Checkpoint rollout v2 — 29/11/2026

**Đã áp dụng bản sửa trên đủ 15 instance A/B/C**, không còn phần triển khai ứng dụng chỉ nằm trong source. [Biên bản rollout B/C](verification/multihost/startup-recovery-remote.json) ghi `applied=[b,c]`, `pending=[]`; A được recreate bằng Compose. Trong cửa sổ cả ba máy online đã đọc lại đủ **15 `/ready=200`, 15 Docker `healthy`, restart count bằng 0**, đúng năm database/role theo từng service: [snapshot đầy đủ](verification/multihost/startup-rollout-all-online.json).

| Máy | Image đã triển khai | Phương thức |
|---|---|---|
| A | `cinema-backend:startup-20261129-v2-arm64` | Build ARM64, cập nhật `.env`, Compose thay năm service |
| B | `cinema-backend:startup-20261129-v2-b-amd64` | Image nền AMD64 sẵn có, gói source nhỏ qua Agent; kiểm tra dependency JSON/lock tương đương và đủ 76 hash file nguồn |
| C | `cinema-backend:startup-20261129-v2-amd64` | Build AMD64 trên A, tải image qua Agent, thay lần lượt năm service |

B dùng tag riêng vì tải image đầy đủ qua relay Singapore bị proxy timeout. Gói thay đổi khoảng 330 KiB, không cài lại dependency; JSON chỉ khác định dạng CRLF được chuẩn hóa, hash source cuối cùng khớp bản kiểm thử. Image ID B khác C là có chủ đích, không khẳng định hai image byte-identical. [Bằng chứng gói thay đổi B](verification/multihost/startup-rollout-delta-b.json). `BACKEND_IMAGE` trong `.env` của từng host giữ đúng tag cho lần khởi động sau.

Bản v2 gồm chờ DB lúc boot với backoff, readiness/API guard, chống dồn health query và **listener bảo vệ cả kết nối PostgreSQL đang được mượn khỏi pool**. Log cũ trên A có `Unhandled 'error' event` khi kết nối này bị ngắt; đã tái hiện bằng `pg_terminate_backend` trên DB fixture, sửa để loại client lỗi khỏi pool mà không phát lại SQL/transaction. Không đổi cơ chế khóa ghế, idempotency hay nghiệp vụ thanh toán.

**Phân biệt triển khai với nghiệm thu cuối:** sau snapshot 15 healthy, C mất liên lạc cả Tailscale ping/Agent/các cổng hạ tầng; B cũng có thời điểm timeout. Lần kiểm tra cuối ghi ở [trạng thái mới nhất](verification/multihost/startup-rollout-status.json), [kết nối](verification/multihost/startup-rollout-connectivity.json). Khi cả hai peer không truy cập được từ A, etcd A báo mất leader/quorum và readiness có thể về 503; không ép promote hoặc reset cụm. Không dùng snapshot 15 healthy trước đó để khẳng định cụm vẫn đang sẵn sàng.

Kết quả đã có:

- Khi online: ba PostgreSQL cùng system identifier, đủ năm DB nghiệp vụ và archive; A primary, C sync standby, B async standby, lag báo 0; ba proxy SQL chọn primary: [SQL](verification/multihost/startup-rollout-sql.json).
- Năm quyền CONNECT đúng owner được phép, đủ 20 kết nối chéo bị từ chối: [isolation](verification/multihost/startup-rollout-isolation.json).
- Redis A primary, B/C replica online; cả ba Sentinel đủ quorum: [Redis](verification/multihost/startup-rollout-redis.json). Kafka topic thông báo RF3, cả ba partition ISR 3: [Kafka](verification/multihost/startup-rollout-kafka.json).
- Smoke A/C trước khi B trở lại đã đạt đủ đặt vé → payment duy nhất → hoàn tiền/trả ghế → hai sự kiện Notification: [flow A/C](verification/multihost/startup-rollout-flow.json). Fixture đã disable, tài khoản gốc giữ nguyên.
- Lượt smoke v2 đã replay cùng booking qua **Booking A/B/C**, nhưng bước payment gặp `409 OPERATION_IN_PROGRESS` khi kết nối gián đoạn; **chưa đạt toàn bộ smoke ba máy**. [Kết quả chưa đạt](verification/multihost/startup-rollout-flow-v2.json). Hủy fixture cũng gặp conflict; cần kiểm tra recovery/ghế sau khi quorum trở lại, không tự sửa trạng thái tiền bằng SQL.
- Backend: 22 pass, 10 skip (thiếu fixture tương ứng), 0 fail. Bài tích hợp chạy riêng đủ năm tiến trình và cả hai kiểu pool qua mất/kết nối lại DB, bao gồm ngắt client đang được mượn: 1 pass, 0 fail, [log](verification/multihost/startup-rollout-integration.tap). Sáu bài công cụ config/rollout pass. Đây không thay thế nghiệm thu toàn luồng trên mạng thật.

**Việc kế tiếp:** giữ ba máy không sleep và Tailscale/Docker hoạt động ổn định; chạy lại `verify-startup-recovery.py`, smoke ba replica và tranh ghế theo thứ tự; xử lý fixture dở bằng recovery nghiệp vụ; sau đó mới thử lỗi có kiểm soát/đo RTO-RPO. Không cần migration lại. [Runbook thao tác](../infra/multihost/STARTUP_RECOVERY.md).

