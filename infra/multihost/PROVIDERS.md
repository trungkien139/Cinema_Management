# Kích hoạt SMTP và VNPay

## Nghiệm thu thực chạy A/B/C — 30/11/2026

Cả ba máy đã nhận cấu hình SMTP và mẫu email HTML mới. Booking/Notification **6/6 instance xác thực SMTP**, tên hiển thị CineMax, không in hoặc commit secret. Ba đơn mẫu BOOKED/PAID qua Payment mock có thông báo `SENT` trong database Notification, tương ứng ba booking ID ở `docs/verification/complete-rollout/admin-flow.json`; SMTP chấp nhận không đồng nghĩa người nhận đã xác nhận Inbox. Ảnh preview cũ vẫn là fixture riêng.

Giữ mock payment. Không kích hoạt VNPay production, URL IPN công khai hoặc gửi cảnh báo email giám sát. Nội dung bên dưới ghi lại hướng dẫn và checkpoint trước rollout; hiện trạng cụm xem `docs/MULTIHOST_PLAN.md`, chứng cứ `docs/verification/complete-rollout/acceptance.json`.

### Sửa email cho tài khoản đăng nhập `admin` — 30/11/2026

Đơn `b6fe0cab-8e08-24da-d08f-0863067993b8` (Dune: Part Two) đã BOOKED/PAID nhưng không có email: tài khoản username `admin` dùng trường email chứa chuỗi `admin`. Outbox SENT chỉ chứng minh Kafka đã nhận; consumer ghi `INVALID_NOTIFICATION_EVENT`, chưa có bản ghi delivery. Đây là thiếu sót khi khôi phục tài khoản quản trị.

Bổ sung `SMTP_ADMIN_RECIPIENT` trong secret SMTP để chỉ định hộp thư nhận cho đúng tài khoản email=`admin`, role=ADMIN; nếu chưa đặt thì dùng SMTP_USER. Giữ đăng nhập admin và mật khẩu hiện hành. Địa chỉ nhận chỉ lưu trong secret; nếu sau này đổi sang SMTP của dự án, giữ SMTP_ADMIN_RECIPIENT là email người vận hành cần nhận vé. Email khách hàng và admin có email hợp lệ vẫn gửi về địa chỉ của chính họ; không chuyển email khách sang hộp thư vận hành. Snapshot email dùng cùng địa chỉ với envelope. Các địa chỉ cấu hình không hợp lệ không được dùng làm fallback.

Đã lưu riêng payload gốc và xếp lại đúng event BOOKING_PAID qua outbox/Kafka (giữ event ID/version); không gọi lại payment, không tạo thêm đơn/vé, không xóa lỗi consumer cũ khỏi audit. Theo dõi `docs/verification/admin-mail-fix/recovery.json`, `delivery.json` và biên bản rollout/image từng máy. Trạng thái SENT của Notification nghĩa là SMTP chấp nhận; người nhận kiểm tra Inbox/Spam.

Nghiệm thu bản sửa: đã rollout image native mới và cấu hình hộp thư admin trên cả A/B/C; 15/15 API ready, 6/6 instance Booking/Notification xác thực SMTP, năm database trên ba PostgreSQL khớp dữ liệu kiểm chứng. Runtime probe của ba Booking xác nhận địa chỉ envelope/snapshot khớp SMTP_ADMIN_RECIPIENT, email khách vẫn giữ nguyên. Đơn nêu trên có một payment PAID và một notification SENT; SMTP chấp nhận lúc **15:01:17 ngày 30/11/2026**. Bộ test tập trung: 6 đạt, 2 ca cần DB kiểm thử riêng được skip; bằng chứng nghiệp vụ thực chạy ở `docs/verification/admin-mail-fix/`.

## Trạng thái và phạm vi

SMTP gửi thông báo/khôi phục mật khẩu và VNPay initiate/IPN/Return/refund đã tồn tại trong mã nguồn. Đợt cập nhật 30/11/2026 hoàn thiện cấu hình SMTP dùng chung, kiểm tra production VNPay, chữ ký refund và tách Return khỏi cập nhật thanh toán. Không tạo lại luồng nghiệp vụ song song.

Quyết định hiện hành: **giữ mock payment**, tạm hoãn VNPay production và URL callback công khai. SMTP đã có cấu hình riêng và xác thực thành công; biên bản rollout/gửi thư kiểm thử ghi ở phần cập nhật cuối tài liệu. Những hướng dẫn VNPay bên dưới chỉ áp dụng nếu sau này chủ dự án quyết định kích hoạt lại.

Năm database vẫn độc lập theo service trong cùng cụm PostgreSQL HA. Cập nhật này không migrate/reset dữ liệu. B/C đã online và nhận bản cập nhật thực tế ngày 30/11/2026; đọc checkpoint nghiệm thu mới nhất ở đầu tài liệu và `docs/MULTIHOST_PLAN.md`.

## 1. SMTP

```sh
mkdir -p infra/multihost/secrets
cp -n infra/multihost/smtp.env.example infra/multihost/secrets/smtp.env
chmod 600 infra/multihost/secrets/smtp.env
```

Điền host/port, username/password và địa chỉ From được nhà cung cấp cho phép vào file riêng. Cổng 587 dùng STARTTLS (`SMTP_REQUIRE_TLS=true`); 465 dùng TLS trực tiếp (`SMTP_SECURE=true`). Không vô hiệu kiểm tra chứng chỉ. Nếu dùng Gmail cần phương thức xác thực được Gmail cho phép; mật khẩu đăng nhập Gmail thông thường có thể không dùng được.

Booking và Notification cùng đọc cấu hình SMTP qua optional `env_file` của Compose. Không đưa các khóa này vào Catalog/Seat/Payment. Không chỉ cấu hình A rồi để B/C chạy với cấu hình email khác.

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 node backend/scripts/check-providers.js --verify-smtp
```

Lệnh chỉ xác thực kết nối SMTP, **không gửi thư**. Với `PAYMENT_PROVIDER=mock`, công cụ không yêu cầu merchant VNPay. Muốn kiểm tra riêng điều kiện VNPay trong tương lai, thêm `--provider vnpay`. Chỉ nghiệm thu gửi thật khi có địa chỉ thử do người vận hành chỉ định, kiểm tra thư đến và trạng thái notification/retry trong DB; không gửi thử đến khách hàng có sẵn.

## 2. VNPay production

```sh
cp infra/multihost/vnpay.env.example infra/multihost/secrets/vnpay.env
chmod 600 infra/multihost/secrets/vnpay.env
NODE_TLS_REJECT_UNAUTHORIZED=1 node backend/scripts/check-providers.js
```

Lấy merchant code, hash secret và URL thanh toán/refund từ hợp đồng/tài liệu tích hợp của merchant. Không thay sandbox bằng một URL đoán. Cấu hình Return/IPN là HTTPS công khai, đăng ký đúng với VNPay và kiểm tra truy cập từ ngoài tailnet trước khi đặt `VNPAY_PUBLIC_CALLBACKS_VERIFIED=true`.

`https://cinemax.tail411db8.ts.net` là URL riêng của tailnet, **không phải IPN công khai cho VNPay**. Listener giới hạn tại `infra/payment-edge/compose.yml` chỉ bind `127.0.0.1:18444`, chỉ proxy hai đường dẫn GET callback. Nó chưa được publish công khai, không thay thế chứng chỉ/domain/ingress production. Nếu publish sau này, chỉ publish listener này, không publish toàn bộ API quản trị hay Portainer. Listener này trên A cũng chưa HA; ingress production cần kế hoạch chịu lỗi riêng.

```sh
docker compose -f infra/payment-edge/compose.yml up -d
```

Nếu upstream không sẵn sàng, IPN trả `RspCode=99` để nhà cung cấp retry, không báo thành công. Return chuyển người dùng về frontend; đây là điều hướng, không phải bằng chứng đã thu tiền.

Sau khi hoàn tất cấu hình merchant và callback, thống nhất trên cả A/B/C:

- `PAYMENT_PROVIDER=vnpay` trong `.env` gốc multihost (Booking cũng cần biết nhà cung cấp).
- `ALLOW_MOCK_PAYMENTS=false` trên cả ba máy.
- `secrets/vnpay.env` riêng cho Payment, cùng merchant và public callback.
- Image mới đúng kiến trúc: ARM64 trên Mac, AMD64 trên Windows.
- Recreate Booking và Payment trên cả ba máy sau kiểm tra cấu hình; không bật lẫn production/mock giữa các replica.

Không bật các cờ trên khi chưa có merchant thật. `env_file` không được tự ghi đè cờ PAYMENT_PROVIDER trong environment của Compose.

## 3. Hành vi và kiểm thử cần giữ

- Số tiền lấy từ Booking, đối chiếu merchant, transaction reference, amount/order và chữ ký IPN.
- Retry initiate giữ nguyên transaction reference và thời điểm tạo yêu cầu đã lưu trong Payment.
- Return chỉ xác minh/điều hướng; **IPN là đường cập nhật kết quả**. Callback trùng phải an toàn.
- Refund sử dụng chuỗi trường ngăn bằng `|` theo VNPay, thời điểm giao dịch gốc và kiểm tra chữ ký phản hồi. API chấp nhận chưa đủ để đánh dấu đã hoàn tiền.
- Refund chờ/không chắc kết quả giữ trạng thái phục vụ đối soát. **Chưa triển khai QueryDR/reconciliation tự động với ngân hàng**; cần đối soát vận hành trước khi đóng hồ sơ production.
- Thử callback sai chữ ký, sai số tiền, callback trùng; Return đến trước IPN; Payment restart; Booking không nhận được kết quả; thanh toán sau hết hạn giữ ghế; refund pending; lỗi mạng sau khi ngân hàng đã nhận yêu cầu.

Kiểm thử cục bộ không chứng minh ngân hàng đã chấp thuận tích hợp. Nghiệm thu production cần merchant, kết quả giao dịch thực tế và đối soát trên cổng nhà cung cấp.

## 4. Rollout và kế thừa

A có receipt image/rollout tại `docs/verification/multihost/integrations-20261130-*.json`. B/C cần build image native từ cùng mã nguồn rồi cập nhật năm app bằng Compose khi online; không dùng image ARM64 của A trên Windows. Giữ nguyên `.env`, secrets, volume và cấu hình database riêng theo service. Không chạy migration dữ liệu lại cho đợt cập nhật này.

Tài liệu gốc: [VNPay IPN/Return FAQ](https://sandbox.vnpayment.vn/apis/docs/faqs/), [VNPay QueryDR và refund](https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr%26refund.html).

## Quyết định giữ mock payment và tiếp tục SMTP — 30/11/2026

- Giữ `PAYMENT_PROVIDER=mock`, `ALLOW_MOCK_PAYMENTS=true`; không tạo tunnel công khai hoặc đăng ký merchant production trong giai đoạn này.
- Secret SMTP chỉ đặt tại `infra/multihost/secrets/smtp.env` quyền 600. Không ghi mật khẩu vào tài liệu dùng chung hoặc commit.
- `python3 infra/multihost/rollout-smtp-a.py` áp dụng secret cho Booking/Notification trên A, xác thực SMTP ngay trong từng container, giữ nguyên image, database URL và các biến ngoài SMTP. Cần `PORTAINER_PASSWORD` trong process environment. Script không gửi thư.
- Người vận hành có thể chủ động gửi một thư về chính SMTP_USER bằng `NODE_TLS_REJECT_UNAUTHORIZED=1 node backend/scripts/test-smtp.js --self`. Lệnh không tạo đơn hàng hay giao dịch. SMTP chấp nhận thư chưa chứng minh thư đã vào Inbox; kiểm tra cả Spam.
- Checkpoint cũ khi B/C offline (đã xử lý trong rollout mới): cập nhật image native cùng phiên bản đã có shared SMTP; sao chép secret qua kênh riêng vào `secrets/smtp.env` trên mỗi máy, cập nhật Compose có optional env_file và recreate Booking/Notification. Không thay image AMD64 bằng image ARM64 của A.
- Thử checkout mock → Booking outbox → Kafka → Notification → email và luồng khôi phục mật khẩu cần cụm database đủ quorum. Không ép promote hay sửa dữ liệu để vượt điều kiện này. SMTP có thể được kiểm tra độc lập từ container khi database chưa sẵn sàng.
- Gửi thư là at-least-once: nếu SMTP đã nhận nhưng bước cập nhật DB thất bại, retry có thể gửi lại. Lease/inbox/event ID giảm gửi trùng giữa worker, không tạo bảo đảm exactly-once tại Gmail.

## Mẫu email đặt vé đầy đủ — 30/11/2026

Email xác nhận/hủy vé hiện có dùng bản HTML và văn bản thuần, gồm họ tên, số điện thoại, email, tên phim, ngày/giờ chiếu theo Asia/Ho_Chi_Minh, số lượng ghế, danh sách ghế, tổng tiền VND, trạng thái thanh toán và mã đặt vé. Phần đầu làm nổi bật trạng thái: xanh cho PAID, vàng cho UNPAID/PENDING/FAILED; REFUNDED hiển thị “ĐÃ HOÀN TIỀN”, trạng thái lạ hiển thị “CHƯA XÁC NHẬN THANH TOÁN”, không tự suy đoán là đã trả tiền. Trạng thái hủy vé hiển thị riêng với trạng thái thanh toán.

Booking chụp thông tin khách hàng và đơn vé trong payload outbox cùng transaction cập nhật nghiệp vụ. Notification lưu envelope có version trong cột content hiện có, sau đó render khi gửi; không thêm database/table/column, không gọi Catalog bên trong transaction thanh toán. Ảnh lấy qua API Catalog tại bước gửi (cho phép suất đã qua/không mở bán); Catalog trả poster HTTPS thì email hiển thị ảnh tương ứng. Không dùng đường dẫn localhost/Tailscale làm ảnh email. Thiếu dữ liệu hồ sơ/ảnh thì ghi “Chưa cập nhật”, không bịa thông tin. Nếu Catalog tạm lỗi, worker retry theo cơ chế hiện có.

Thông báo cũ dạng text vẫn gửi được; API xem danh sách trả content là text đọc được thay vì envelope JSON. Nội dung động được escape HTML; worker kiểm tra lại lease trước khi gửi sau bước lấy ảnh, tránh worker mất quyền vẫn gửi thư. Giới hạn at-least-once SMTP vẫn áp dụng.

Không tự thêm email gửi ngay khi tạo giữ chỗ: vẫn giữ các trigger xác nhận thanh toán/hủy vé đã có. Mẫu hỗ trợ trạng thái chưa thanh toán cho thông báo tương ứng, không đổi luồng đặt vé hoặc thanh toán mock. Các mẫu xem trước dùng dữ liệu kiểm thử, không phải vé đã phát hành:

- `docs/verification/email/booking-paid.html` / `booking-unpaid.html`: HTML.
- `docs/verification/email/booking-paid-mobile.png` / `booking-unpaid-mobile.png`: ảnh kiểm tra giao diện di động.
- `docs/verification/email/database-tests.txt`: kiểm thử database tách biệt, dedup và lease.
- `docs/verification/email/rollout-a.json`: biên bản cập nhật Catalog, Booking, Notification trên A.

Checkpoint cũ khi B/C offline đã được thay thế bằng rollout mới trên cả ba máy. Bản SMTP test trước đó chỉ chứng minh kết nối/gửi thư; chưa phải email HTML của một checkout thực tế. Muốn nghiệm thu checkout cần khôi phục quorum và sử dụng đơn đặt vé hợp lệ.


### Tên hiển thị người gửi

Tên hiển thị hiện dùng **CineMax**, với `SMTP_FROM="CineMax <địa chỉ SMTP_USER hiện có>"`. Địa chỉ Gmail và mật khẩu ứng dụng giữ nguyên; đây là thay đổi tên hiển thị, không tạo hộp thư Gmail mới. Đã áp dụng cho Booking/Notification trên A; B/C nhận cùng cấu hình khi rollout SMTP tương ứng. Người nhận email đặt vé vẫn lấy từ tài khoản khách hàng.
