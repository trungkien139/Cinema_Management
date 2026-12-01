# Thống kê và dữ liệu vận hành admin

Cập nhật 30/11/2026. Giữ một website, quyền ADMIN kiểm soát các API quản trị hiện có. Không tích hợp thêm cổng thanh toán thật.

## Tổng quan

Admin → Tổng quan có bộ lọc ngày, tám chỉ số, biểu đồ doanh thu theo ngày, xếp hạng phim và bảng doanh thu theo phim, xuất CSV. Các ô nhập phim/phòng/suất/giá/mã vé/chứng từ có placeholder gợi ý; placeholder không phải dữ liệu được lưu.

| Chỉ số | Cách tính |
|---|---|
| Doanh thu vé hợp lệ | Tổng tiền của đơn BOOKED và PAID trong kỳ |
| Ghế đã bán | Tổng số ghế của các đơn hợp lệ nói trên |
| Khách mua duy nhất | COUNT DISTINCT user_id trên đơn hợp lệ |
| Tỷ lệ thanh toán | Đơn hợp lệ / tất cả đơn tạo trong kỳ |
| Tỷ lệ hủy | Đơn CANCELLED / tất cả đơn tạo trong kỳ |
| Khoản đã hoàn | Tổng tiền đơn có payment_status=REFUNDED |
| Tỷ trọng đơn theo phim | Đơn hợp lệ của phim / tổng đơn hợp lệ |
| Tỷ trọng khách theo phim | Khách mua phim / tổng khách mua duy nhất; có thể cộng vượt 100% vì khách mua nhiều phim |

Kỳ báo cáo theo **ngày tạo đơn**, múi giờ Asia/Ho_Chi_Minh; không phải ngày chuyển tiền/đối soát ngân hàng. Khoảng ngày tối đa 366 ngày. Ngày không có giao dịch trả số 0 khi truy vấn thành công; API lỗi hiển thị lỗi, không dựng doanh thu bằng 0 để thay dữ liệu mất kết nối. Truy vấn chỉ đọc database Booking, một SQL snapshot; không join database Payment/Catalog. Phim được nhóm theo tên chụp trong đơn; hai tên khác nhau được trình bày thành hai dòng.

API: `GET /api/bookings/admin/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD`, được middleware ADMIN bảo vệ. `includeSamples=true` chỉ dùng khi chủ động chọn checkbox **Bao gồm dữ liệu mẫu**, sau đó bấm Áp dụng bộ lọc; có banner cảnh báo và tên file CSV ghi rõ chế độ mẫu. Mặc định loại trừ mẫu. `/admin/stats` và báo cáo suất chiếu hiện có cũng loại trừ request key bắt đầu bằng `admin-sample-`. Endpoint đặt vé công khai cấm dùng prefix này để khách không thể giấu doanh thu bằng cách tự đánh dấu mẫu.

## Kiểm vé

Danh sách 30 vé đã thanh toán gần nhất: khách hàng, phim, ghế, giờ chiếu, trạng thái kiểm vé. Chọn vé chỉ điền mã; nút Kiểm vé vẫn thực thi kiểm tra PAID/BOOKED, khung giờ và chống quét trùng ở backend. Không tự mở rộng cửa sổ kiểm vé hoặc đánh dấu vé chưa trả tiền là hợp lệ.

- **Tải vé thực tế:** đọc dữ liệu từ API.
- **Xem 3 vé mẫu:** chỉ minh họa giao diện, có banner, mã PREVIEW; không thể bấm Chọn vé hoặc dùng để kiểm vé.
- **Tạo 3 vé mẫu trong hệ thống:** gọi `POST /api/bookings/admin/samples` khi cụm sẵn sàng. Đây là thao tác thật trên luồng mock, không phải chèn đơn PAID trực tiếp bằng SQL.

## Cách tạo ba bản ghi hợp lệ khi cụm hoạt động

1. Bật Docker/Tailscale trên A/B/C, chạy `./start-dev.sh`; cả ba máy đã nhận cùng phiên bản ứng dụng trong đợt rollout 30/11/2026.
2. Cần phim, suất tương lai và ghế trống. SMTP_USER phải là Gmail do dự án quản lý và mock payment đang bật.
3. Đăng nhập ADMIN → Kiểm vé → **Tạo 3 vé mẫu trong hệ thống**.
4. Backend dùng tài khoản khách mẫu với Gmail +tag của chính SMTP_USER, đặt ba ghế qua Seat và thanh toán qua Payment mock. Không gửi tới khách hàng ngẫu nhiên. Email mẫu được đánh dấu rõ; không có giao dịch ngân hàng thật.
5. Mã request cố định theo ngày; khóa riêng cho tài khoản mẫu và từng vé chống tạo trùng khi nhấn lại; lỗi từng phần có thể để lại đơn cần xử lý. Lần thử lại đối chiếu đơn theo request key, không tự sửa trạng thái thanh toán để hoàn thành mẫu.
6. Vé xuất hiện trong Kiểm vé, giao dịch xuất hiện ở Đối soát → Giao dịch gần đây. Vé mẫu chỉ quét được khi đúng khung giờ; không giả thời gian để tạo lịch sử quét.

Vé mẫu sử dụng ghế thật trong môi trường mock và được ghi nhận trong các database miền tương ứng. Chúng không cộng vào dashboard doanh thu. Không xóa audit hoặc bịa lỗi REVIEW để làm đầy giao diện đối soát.

**Nghiệm thu thực chạy 30/11/2026:** đã tạo và giữ lại ba đơn `admin-sample-2026-11-30-1/2/3`, trạng thái BOOKED/PAID qua Payment mock, phim Parasite. Cả ba giao diện đọc được ba vé và ba giao dịch gần đây; gọi lại trả cùng ID, doanh thu mặc định không cộng ba đơn mẫu (tổng 540.000 đồng). Xem `docs/verification/complete-rollout/admin-flow.json`. Không có vé trong khung kiểm vé tại lúc thử nên chưa xác nhận thao tác quét thành công trên ba vé này; không sửa giờ chiếu để vượt quy tắc. Các ảnh trong `docs/verification/admin/` vẫn là browser fixture có đánh dấu.

## Đối soát

Bổ sung 20 giao dịch gần nhất qua API nội bộ của Payment; giữ riêng giao dịch cần xử lý, recovery job, outbox và tình trạng email. Không diễn giải giao dịch PAID là có lỗi. Chứng từ hoàn tiền dùng form có hướng dẫn, không điền sẵn chứng cứ giả.

## Hướng phát triển tiếp

- Tỷ lệ lấp đầy theo phòng/suất, doanh thu theo khung giờ để tối ưu lịch chiếu.
- Khách quay lại, tần suất mua và giá trị đơn trung bình để theo dõi giữ chân khách hàng.
- Tỷ lệ no-show và quét trùng để đánh giá vận hành tại cửa.
- Tuổi backlog thông báo, thời gian đối soát và tỷ lệ refund để theo dõi chất lượng dịch vụ.
- Chỉ triển khai phân tích thêm khi có nguồn dữ liệu và định nghĩa đo rõ ràng; không dựng số liệu để trang trông đầy.

## Kiểm chứng

- PostgreSQL riêng: kiểm thử doanh thu, hoàn tiền, khách DISTINCT, ranh giới ngày Việt Nam, loại trừ mẫu, ngày trống; không dùng database chính.
- Chạy build, ESLint và frontend tests.
- Browser fixture: biểu đồ/bảng/CSV, 3 vé mẫu không cho thao tác thật, 3 giao dịch minh họa, màn hình 390px. Bằng chứng JSON/screenshot ở `docs/verification/admin/`.
- Đã rollout cả A/B/C, giữ nguyên database URL/JWT và mock payment; SMTP của Booking/Notification được cấu hình đồng nhất. Kiểm chứng triển khai thực tế nằm trong `docs/verification/complete-rollout/`.

## Tải thống kê ghế theo lô — 30/11/2026

Trang quản trị gọi `POST /api/bookings/admin/seat-overview` cho tối đa 200 ID mỗi lô, thay việc tải từng sơ đồ ghế. API qua middleware ADMIN hiện có; dữ liệu lấy từ Catalog/Seat qua owner API, không cache trạng thái ghế và không dùng số liệu tổng hợp để quyết định giữ ghế. Vẫn hiển thị tổng/đã đặt/đang giữ/trống và danh sách ghế đã đặt. Đã kiểm chứng 122 suất bằng một request và so sánh ba suất với API ghế cũ; xem `docs/PERFORMANCE.md`.
