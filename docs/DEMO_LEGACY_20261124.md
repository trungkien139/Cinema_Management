> Bản lưu lịch sử trước đợt nghiệm thu HA đa máy ngày 29/11/2026. Kịch bản hiện hành ở [DEMO.md](../DEMO.md).

# Kịch bản demo CineMax — Hệ thống đặt vé và quản lý rạp phim

> Cập nhật: **24/11/2026**. Dành cho người thuyết trình và contributor chuẩn bị buổi demo.
> Trọng tâm: **nhiều phiên truy cập cùng một kho ghế, không xác nhận bán trùng; xử lý request lặp và phục hồi khi một bước liên dịch vụ gặp lỗi**.
> Tham chiếu trạng thái triển khai và giới hạn: [system-review.md](../system-review.md).

## 1. Thông điệp mở đầu — 45 giây

**Lời dẫn đề xuất:**

“CineMax giải quyết bài toán bán vé khi nhiều người cùng truy cập một suất chiếu. Cùng một ghế có thể đang hiển thị là trống trên nhiều thiết bị, nhưng hệ thống chỉ được chấp nhận một chủ thể giữ ghế tại một thời điểm, và không được xác nhận bán ghế đó cho hai đơn còn hiệu lực.

Trong phần demo, em dùng nhiều phiên độc lập trên cùng website làm các đầu truy cập. Sau phần thao tác trực quan, em gửi nhiều request cạnh tranh để chứng minh việc chống bán trùng nằm ở backend và dữ liệu. Em cũng trình bày cách xử lý gửi lại request, giữ ghế hết hạn, và sự cố trên đường gửi thông báo.”

**Bốn kết luận cần có bằng chứng:**

1. Một cặp **`showtimeId + seatId`** không được có hai đơn bán thành công đồng thời. Ghế A1 ở hai suất khác nhau là hai đối tượng tồn kho khác nhau.
2. Gửi lại cùng một ý định đặt vé không tạo thêm đơn hoặc giữ ghế mới.
3. Đặt vé, xác nhận ghế, thanh toán và thông báo có thể hoàn thành ở những thời điểm khác nhau; hệ thống có trạng thái trung gian và cơ chế đối soát.
4. Lỗi gửi email/thông báo không được làm mất đơn đã xác nhận. Lỗi phụ thuộc quan trọng khi bán ghế không được biến thành thông báo bán thành công giả.

## 2. Giải thích đúng tính phân tán của bản hiện tại — 2 phút

```mermaid
flowchart LR
  A["Phiên A · cùng website"] --> B["Booking/Auth :4003"]
  C["Phiên B · cùng website"] --> B
  N["Nhiều HTTP client"] --> B
  B -->|"HTTP nội bộ"| S["Seat :4001"]
  B -->|"HTTP nội bộ"| P["Payment :4004"]
  P -->|"Callback / đối soát"| B
  A --> CAT["Catalog :4006"]
  S --> R[("Redis: khóa và Pub/Sub")]
  R --> WS["Socket.IO: cập nhật các phiên"]
  B --> DB[("PostgreSQL dùng chung")]
  S --> DB
  P --> DB
  CAT --> DB
  CAT --> R
  DB --> O["Outbox dispatcher"]
  O --> K["Kafka"]
  K --> NT["Notification :4005"]
  NT --> DB
  NT --> E["SMTP khi được cấu hình"]
```

| Thành phần         | Vai trò khi demo                                                            | Bằng chứng có thể mở                                    |
| -------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Một React SPA       | Cả khách hàng và admin dùng chung website                               | Hai phiên trình duyệt và mục Admin                      |
| Booking/Auth         | Xác thực, điều phối giữ ghế, tạo đơn, thanh toán/hủy             | Network: `/api/bookings/create`, `/pay`, `/status/:id` |
| Seat                 | Chủ trì thao tác giữ/xác nhận/trả ghế                                | `seats`, `seat_holds`, sự kiện `seat.updated`        |
| Payment              | Ghi giao dịch, bảo vệ xử lý lặp và kết quả cuối                    | `payments`, trạng thái `PROCESSING/PAID/FAILED/REVIEW` |
| Catalog              | Phim, phòng, sơ đồ ghế, suất, giá                                     | Các mục Phim / Phòng chiếu / Suất chiếu trong admin    |
| Redis                | Khóa cạnh tranh theo ghế; phát sự kiện; cache Catalog                  | `hold.service.js`, `realtime.publisher.js`, `cache.js` |
| PostgreSQL           | Trạng thái bền vững, transaction, unique key, version, khóa nghiệp vụ | Query Tool và các truy vấn ở mục 6                      |
| Kafka + Notification | Tách thông báo khỏi đường xác nhận đặt vé; gửi lại khi lỗi    | `outbox`, `notifications`, mục Đối soát              |

**Lời dẫn:**

“Phân tán thể hiện ở các tiến trình nghiệp vụ giao tiếp qua mạng, có độ trễ, có khả năng một bên xử lý xong nhưng bên gọi chưa nhận được kết quả. Redis và PostgreSQL phối hợp kiểm soát cạnh tranh; Kafka tách luồng thông báo bất đồng bộ.”

**Ranh giới triển khai phải nói rõ khi được hỏi:**

- Từ giai đoạn 1, Compose trong repo chạy **5 service trong 5 container riêng** và migration job riêng; chưa triển khai trên các máy độc lập. Deployment legacy đang chạy chỉ được chuyển khi vận hành `start-dev.sh`. Xem mục 14 và `docs/PHASE1.md`.
- Các service hiện **dùng chung PostgreSQL/schema**, chưa phải kiến trúc mỗi service sở hữu một database độc lập.
- Nhiều phiên/client trong demo chứng minh cạnh tranh từ nhiều đầu truy cập. Chúng chưa chứng minh nhiều replica backend, cân bằng tải hoặc HA.
- Transaction PostgreSQL chỉ bao phủ các lệnh trong transaction đó. Các cuộc gọi HTTP liên dịch vụ không tự trở thành một transaction toàn cục/2PC.
- Redis Pub/Sub phục vụ cập nhật nhanh; trạng thái bán ghế phải dựa vào PostgreSQL. Giao diện nhận sự kiện rồi tải snapshot, và tải lại khi kết nối lại.
- Payment có adapter và trạng thái bền vững. Nếu cấu hình đang là `mock`, phần trình diễn không có thu tiền ngân hàng thật, dù giao diện dùng nhãn “Thanh toán”. Chỉ giới thiệu VNPay thực tế khi đã cấu hình và kiểm chứng merchant.

## 3. Chuẩn bị trước buổi demo

### 3.1. Website đang dùng để thuyết trình

Tại thư mục gốc:

```sh
./start-dev.sh
```

Mở **URL mà script in ra**; cổng có thể là 5173, 5174 hoặc cổng trống tiếp theo. Không đổi cổng của IDE để chuẩn bị demo. `Ctrl+C` dừng frontend; các container vẫn chạy.

Chuẩn bị ba phiên:

- **A:** trình duyệt thường, đăng nhập khách hàng A.
- **B:** trình duyệt khác hoặc phiên ẩn danh, đăng nhập khách hàng B.
- **Admin:** một profile trình duyệt độc lập, dùng tài khoản đã được cấp quyền quản trị.

Hai tab cùng profile thường dùng chung `localStorage`, nên không dùng chúng làm hai tài khoản độc lập. Nhiều cửa sổ ẩn danh của cùng trình duyệt cũng có thể dùng chung phiên.

Trong Admin, chuẩn bị **phòng và suất dành riêng cho buổi trình bày**, giá rõ ràng, còn mở bán và bắt đầu sau thời gian thuyết trình. Không sửa giờ suất đã có vé bán để ép kịch bản. Chọn các ghế còn trống A1, A2, A3, B1; nếu sơ đồ khác thì ghi lại các mã thực tế.

**Phiếu thông tin cần điền trước:**

| Thông tin                            | Giá trị của buổi demo          |
| ------------------------------------- | ---------------------------------- |
| URL frontend                          | …                                 |
| Tên phim / phòng / giờ chiếu      | …                                 |
| `showtimeId` dùng xuyên suốt     | …                                 |
| Ghế tranh chấp                      | …                                 |
| Ghế dùng cho hết hạn / nhóm ghế | …                                 |
| Thời hạn giữ ghế thực tế        | …                                 |
| Trạng thái SMTP                     | Đã cấu hình / chưa cấu hình |
| Provider thanh toán                  | Theo cấu hình đang chạy        |

Thời hạn giữ ghế đọc từ `SEAT_HOLD_MINUTES` của **tiến trình đang chạy**. Compose hiện đặt 1 phút; luồng backend Node đọc cấu hình service/root env. Thay `.env` không đảm bảo process/container đang chạy đã nhận giá trị mới. Khóa Redis có TTL ngắn là chuyện khác với thời hạn giữ ghế cho khách.

### 3.2. Môi trường thử cạnh tranh và lỗi

Các bước cố ý dừng Kafka/Redis chỉ thực hiện trên stack **cách ly `cinema-demo`**, không dùng stack website đang làm việc:

```sh
docker compose -p cinema-demo -f backend/test/compose.smoke.yml up -d --build
```

Stack này dùng các API host 14601/14603/14604/14606 và PostgreSQL/Redis/Kafka riêng; không dùng volume DB của `database/docker-compose.yml`. Đợi các API trả HTTP 200, không chỉ đợi container có trạng thái running:

```sh
curl --fail http://127.0.0.1:14601/health
curl --fail http://127.0.0.1:14603/health
curl --fail http://127.0.0.1:14604/health
curl --fail http://127.0.0.1:14606/health
```

Frontend đang mở theo `start-dev.sh` vẫn dùng API chính, **không tự chuyển** sang stack này. Phần cạnh tranh/lỗi bên dưới dùng terminal; không dùng màn hình của DB chính để kết luận về DB demo.

### 3.3. Phân vai và màn hình

Một người thuyết trình, một người hỗ trợ bấm trên phiên B là thuận tiện nhất. Nếu chỉ có một người, dùng request đồng thời ở mục 7 để chứng minh cạnh tranh.

Chuẩn bị màn hình chia đôi A/B, DevTools Network, Query Tool PostgreSQL và terminal. Trước khi ghi hình, che token, mật khẩu, service secret và dữ liệu cá nhân. Không cần công khai các giá trị này để chứng minh kiến trúc.

## 4. Lịch trình đề xuất — 20–25 phút

| Thời lượng | Nội dung                                       | Kết luận cần chốt                                          |
| ------------- | ----------------------------------------------- | -------------------------------------------------------------- |
| 0:00–2:30    | Bài toán và sơ đồ kiến trúc             | Có nhiều đầu truy cập, nhiều bước liên dịch vụ      |
| 2:30–4:00    | Admin chuẩn bị phòng/suất, khách chọn vé | Catalog và bán vé dùng cùng danh tính suất/ghế/giá    |
| 4:00–8:00    | A/B cạnh tranh một ghế + truy vấn DB        | Chống trùng nằm ở phía server                             |
| 8:00–11:00   | 20 client cạnh tranh, retry cùng ý định    | Chỉ một đơn thắng; retry không nhân bản                |
| 11:00–13:00  | Giữ ghế hết hạn và xác nhận nhóm ghế   | Giữ tạm không phải đã bán; không xác nhận nửa nhóm |
| 13:00–16:00  | Thanh toán, vé và callback lặp              | Kết quả cuối nhất quán, không tạo payment trùng        |
| 16:00–20:00  | Kafka gián đoạn rồi phục hồi              | Đơn bền vững, thông báo có thể đến sau               |
| 20:00–23:00  | Kiểm vé/báo cáo và giới hạn              | Đủ vòng đời, chỉ phát biểu trong phạm vi bằng chứng |

Nếu chỉ có **10 phút**, ưu tiên mở đầu → A/B cùng ghế → 20 client → retry → truy vấn đối chiếu → kết luận. Chiếu kết quả kiểm thử mất phản hồi và Kafka làm phần dự phòng.

## 5. Kịch bản trực quan: hai đầu truy cập cùng một ghế

### K1 — Đi từ danh mục chung tới một suất cụ thể

**Thao tác:** Admin mở Phòng chiếu và Suất chiếu; giới thiệu tên phòng, sơ đồ, thời gian, giá. A và B mở cùng phim, **cùng ngày, cùng phòng, cùng suất**. Dùng Network/Catalog để đối chiếu `showtimeId`.

**Lời dẫn:** “Tên phim giống nhau chưa đủ. Tồn kho được xác định bởi suất chiếu và mã ghế; server lấy giá và thông tin suất từ dữ liệu đang quản lý.”

**Đạt khi:** hai phiên cùng đọc một `showtimeId`; cùng ghế có cùng trạng thái ban đầu. Không dùng hai suất khác nhau rồi kết luận đã tranh chấp cùng một ghế.

### K2 — Cạnh tranh A1, phần trọng tâm

1. Cả A và B chọn A1 khi ghế còn trống. **Bấm chọn trên giao diện mới là lựa chọn cục bộ**, chưa phải yêu cầu giữ ghế bền vững.
2. Chuẩn bị bấm **Xác nhận đặt vé** trên cả hai phiên. Bấm gần nhau, hoặc dùng mục 7 để phát request cạnh tranh rõ ràng.
3. Quan sát kết quả: một bên có đơn và bộ đếm giữ ghế; bên còn lại bị từ chối hoặc ghế chuyển sang không thể chọn sau cập nhật realtime.
4. Mở Network để xem request tạo đơn. Phía thua có thể nhận `409` với `SEAT_BUSY`, `SEAT_UNAVAILABLE` hoặc lỗi cạnh tranh tương ứng. Không coi lỗi xác thực, timeout hoặc mất mạng là bằng chứng chống bán trùng.
5. Bên thắng thanh toán trước khi hết hạn giữ ghế. Mở **My tickets**, kiểm tra vé và QR.
6. Tải lại sơ đồ trên B; A1 là **Đã bán**, B không thể tạo thêm đơn hợp lệ cho A1.
7. Mở SQL ở mục 6: đối chiếu ghế, hold, booking và payment của đúng suất.

**Lời dẫn tại thời điểm tranh chấp:**

“Dữ liệu trên hai màn hình có thể cùng cũ. Vì vậy việc vô hiệu hóa nút ở frontend chỉ hỗ trợ trải nghiệm. Khi server nhận yêu cầu, Redis điều phối quyền xử lý một ghế; PostgreSQL kiểm tra trạng thái và version trong transaction. Người đến sau không thể ghi đè quyền giữ ghế của người thắng.”

**Đạt khi:** chỉ một yêu cầu giữ/đặt ban đầu thắng; sau thanh toán chỉ một đơn còn hiệu lực có A1, payment khớp đơn và ghế là BOOKED. Lưu lại `bookingId`, `paymentRef`, `showtimeId` làm bằng chứng.

**Nếu không tái hiện được cú bấm cạnh tranh:** realtime có thể cập nhật nhanh khiến phiên B chưa kịp gửi request. Đây là hành vi đúng của UI; chuyển sang mục 7 để chứng minh backend dưới request đồng thời.

### K3 — Giải thích bốn lớp kiểm soát

| Lớp                            | Cơ chế trong code                                                                                                      | Tác dụng và giới hạn                                                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Khóa ngắn theo ghế           | Redis `SET seat:{showtimeId}:{seatId} value PX ttl NX`; Lua chỉ xóa nếu đúng owner                                | Giảm tranh chấp đồng thời, tránh một request xóa khóa của request khác. TTL không phải vé đã bán                                                        |
| Trạng thái bền vững         | `seats` duy nhất theo `(showtime_id, seat_id)`; kiểm tra AVAILABLE; `UPDATE ... WHERE version = expectedVersion` | Unique bảo đảm một dòng trạng thái/ghế/suất; trạng thái và version mới là phần bảo vệ chuyển quyền, không phải unique trên các mảng ghế booking |
| Transaction                     | Giữ ghế và lịch sử hold cùng transaction; confirm nhóm ghế atomic                                                | Thất bại không được commit một nửa nhóm xác nhận                                                                                                              |
| Idempotency + khóa nghiệp vụ | User + request key + payload hash; unique key DB; PostgreSQL advisory lock theo ý định/booking                        | Retry một ý định trả về cùng kết quả; thay payload với cùng key bị từ chối                                                                                 |

Mở [hold.service.js](../backend/services/seat-management/src/modules/hold/hold.service.js), [seat.repository.js](../backend/services/seat-management/src/modules/seat/seat.repository.js), [transaction.js](../backend/shared/transaction.js) và [booking.service.js](../backend/services/booking-order/src/modules/booking/booking.service.js) khi cần giải thích sâu. Không cần đọc toàn bộ code trong lúc trình bày.

## 6. SQL bằng chứng — chạy đúng database của kịch bản

Đối với UI chính, dùng Query Tool của `cinema_management`. Với stack cách ly, mở psql của chính stack:

```sh
docker compose -p cinema-demo -f backend/test/compose.smoke.yml exec postgres psql -U postgres -d cinema_test
```

Thay **`SHOWTIME_ID_CAN_KIEM_TRA`** và **`BOOKING_ID_CAN_KIEM_TRA`** bằng ID từ kịch bản. Các truy vấn dưới chỉ đọc dữ liệu.

**Trạng thái ghế và quyền giữ hiện tại:**

```sql
SELECT showtime_id, seat_id, status, held_by, hold_id, hold_expires_at, version
FROM seats
WHERE showtime_id = 'SHOWTIME_ID_CAN_KIEM_TRA'
ORDER BY seat_id;
```

Bảng `seats` có thể chỉ có các ghế đã từng được thao tác. API sơ đồ ghế còn lấy layout từ `room_seats` và coi ghế chưa có dòng trạng thái là AVAILABLE; không kết luận phòng thiếu ghế chỉ vì query trên ít dòng.

**Lịch sử giữ ghế và đơn:**

```sql
SELECT hold_id, seat_id, user_id, status, expires_at
FROM seat_holds
WHERE showtime_id = 'SHOWTIME_ID_CAN_KIEM_TRA'
ORDER BY created_at;

SELECT booking_id, user_id, seat_ids, booking_status, payment_status,
       hold_expires_at, payment_ref
FROM bookings
WHERE showtime_id = 'SHOWTIME_ID_CAN_KIEM_TRA'
ORDER BY created_at;
```

Một ghế có thể có nhiều lịch sử hold EXPIRED/RELEASED qua thời gian. Điều đó không đồng nghĩa bán trùng.

**Kiểm tra không có hai đơn BOOKED/PAID cùng bán một ghế:**

```sql
SELECT b.showtime_id, occupied.seat_id, COUNT(*) AS active_paid_bookings
FROM bookings b
CROSS JOIN LATERAL unnest(b.seat_ids) AS occupied(seat_id)
WHERE b.showtime_id = 'SHOWTIME_ID_CAN_KIEM_TRA'
  AND b.booking_status = 'BOOKED'
  AND b.payment_status = 'PAID'
GROUP BY b.showtime_id, occupied.seat_id
HAVING COUNT(*) > 1;
```

Kỳ vọng **0 dòng**. Phải kết hợp query chi tiết cho thấy ghế mục tiêu đã được bán đúng một lần; 0 dòng khi chưa có giao dịch nào không chứng minh kịch bản đã chạy.

**Đối chiếu giao dịch và thông báo của đơn thắng:**

```sql
SELECT b.booking_id, b.booking_status, b.payment_status,
       p.payment_ref, p.status AS provider_status, p.amount
FROM bookings b
LEFT JOIN payments p ON p.booking_id = b.booking_id::text
WHERE b.booking_id::text = 'BOOKING_ID_CAN_KIEM_TRA';

SELECT event_id, event_type, status, attempts, last_error, next_attempt_at
FROM outbox WHERE booking_id = 'BOOKING_ID_CAN_KIEM_TRA';

SELECT event_id, status, attempts, last_error
FROM notifications WHERE booking_id = 'BOOKING_ID_CAN_KIEM_TRA';
```

Kỳ vọng sau hoàn tất: BOOKED/PAID và payment PAID. Outbox SENT là đã publish được sang Kafka, **không phải** đã gửi email. Notification SENT chỉ khi SMTP chấp nhận người nhận; thiếu SMTP thì PENDING/DEAD kèm lỗi là kết quả đúng.

## 7. Chứng minh bằng 20 client cạnh tranh — script có thể copy

**Chỉ dùng stack cách ly ở mục 3.2.** Script cố định cổng API của stack đó, tự tạo các tài khoản thử, một phòng mới có A1/A2/B1 và một suất tương lai. Không dùng tài khoản admin của website chính và không chèn secret thực tế vào tài liệu.

Chạy từ thư mục gốc, Node.js 22+:

```sh
node <<'NODE'
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bookingBase = 'http://127.0.0.1:14603';
const catalogBase = 'http://127.0.0.1:14606';
const seatBase = 'http://127.0.0.1:14601';
const paymentBase = 'http://127.0.0.1:14604';

async function api(base, path, { method = 'GET', body, token, key, internal = false } = {}) {
  const response = await fetch(base + path, {
    method,
    signal: AbortSignal.timeout(20000),
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...(internal ? { 'X-Internal-Service-Secret': 'smoke-test-internal' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, ok: response.ok, data: await response.json() };
}
function requireOk(result) {
  assert.ok(result.ok, JSON.stringify(result));
  return result.data;
}
(async () => {
  const run = crypto.randomUUID();
  const register = async (name, admin = false) => requireOk(await api(bookingBase,
    '/api/auth/register', { method: 'POST', body: {
      fullName: name, email: `${name.toLowerCase()}-${run}@example.test`,
      password: 'demo-test-123',
      ...(admin ? { adminSecret: 'smoke-test-admin' } : {}),
    } }));
  // Secret nay chi thuoc compose.smoke.yml, khong phai secret cua DB ung dung.
  const admin = await register('DemoAdmin', true);
  assert.equal(admin.user.role, 'ADMIN');
  const movies = requireOk(await api(catalogBase, '/api/catalog/movies')).items;
  assert.ok(movies.length, 'Catalog chua san sang');
  const room = requireOk(await api(catalogBase, '/api/catalog/admin/rooms', {
    method: 'POST', token: admin.accessToken,
    body: { name: `Room ${run}`, cinemaName: 'CineMax', seatIds: ['A1','A2','B1'] },
  }));
  const startsAt = new Date(Date.now() + 86400000);
  const show = requireOk(await api(catalogBase, '/api/catalog/admin/showtimes', {
    method: 'POST', token: admin.accessToken,
    body: {
      movieId: movies[0].movieId, roomId: room.roomId,
      label: startsAt.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' }),
      startsAt: startsAt.toISOString(),
      endsAt: new Date(Date.now() + 86400000 + 3 * 3600000).toISOString(),
      seatPrice: 120000,
    },
  }));
  // Moi client co user va idempotency key RIENG. Dang ky xong moi bat dau canh tranh.
  const clients = await Promise.all(Array.from({ length: 20 }, async (_, i) => ({
    name: `Client-${i + 1}`, session: await register(`Client${i + 1}`),
    key: crypto.randomUUID(),
  })));
  const body = { showtimeId: show.showtimeId, seatIds: ['A1'] };
  const started = Date.now();
  const results = await Promise.all(clients.map(async client => ({
    client,
    result: await api(bookingBase, '/api/bookings/create', {
      method: 'POST', body, token: client.session.accessToken, key: client.key,
    }),
  })));
  console.table(results.map(({ client, result }) => ({
    client: client.name, HTTP: result.status,
    booking: result.ok ? result.data.bookingId : '',
    error: result.ok ? '' : JSON.stringify(result.data.error),
  })));
  const winners = results.filter(row => row.result.ok);
  assert.equal(winners.length, 1, 'Phai co dung 1 yeu cau thang');
  assert.ok(results.filter(row => !row.result.ok).every(row => row.result.status === 409),
    'Loi 401/5xx/timeout khong phai bang chung chong trung');
  const winner = winners[0], token = winner.client.session.accessToken;
  const bookingId = winner.result.data.bookingId;
  const replay = requireOk(await api(bookingBase, '/api/bookings/create', {
    method: 'POST', body, token, key: winner.client.key,
  }));
  assert.equal(replay.bookingId, bookingId, 'Retry phai tra ve cung booking');
  const changed = await api(bookingBase, '/api/bookings/create', {
    method: 'POST', token, key: winner.client.key,
    body: { showtimeId: show.showtimeId, seatIds: ['A2'] },
  });
  assert.equal(changed.status, 409);
  assert.equal(changed.data.error, 'IDEMPOTENCY_KEY_REUSED');
  const payments = await Promise.all([1, 2].map(() => api(bookingBase,
    '/api/bookings/pay', { method: 'POST', body: { bookingId }, token })));
  const first = requireOk(payments[0]), second = requireOk(payments[1]);
  assert.equal(first.paymentRef, second.paymentRef, 'Khong tao 2 payment');
  requireOk(await api(bookingBase, '/api/bookings/mock-payment', {
    method: 'POST', body: { bookingId, outcome: 'SUCCESS' }, token,
  }));
  // Lap lai o Payment service bang secret chi cua fixture; khong bypass auth tren web.
  const duplicate = requireOk(await api(paymentBase, '/api/payments/mock/complete', {
    method: 'POST', internal: true,
    body: { bookingId, userId: winner.client.session.user.id, paymentRef: first.paymentRef, outcome: 'SUCCESS' },
  }));
  assert.equal(duplicate.status, 'PAID');
  const status = requireOk(await api(bookingBase,
    `/api/bookings/status/${bookingId}`, { token }));
  assert.equal(status.bookingStatus, 'BOOKED');
  assert.equal(status.paymentStatus, 'PAID');
  const seats = requireOk(await api(seatBase, `/api/seats/${show.showtimeId}`)).items;
  assert.equal(seats.find(seat => seat.seatId === 'A1').status, 'BOOKED');
  const late = await api(bookingBase, '/api/bookings/create', {
    method: 'POST', body, token: clients[0].session.accessToken, key: crypto.randomUUID(),
  });
  assert.equal(late.status, 409, 'Ghe da ban khong duoc ban lai');
  console.log({ run, showtimeId: show.showtimeId, bookingId,
    paymentRef: first.paymentRef, clients: clients.length,
    winners: winners.length, elapsedMs: Date.now() - started });
  console.log('PASS: 1 nguoi thang; retry cung booking; 1 payment; A1 da ban, khong ban lai.');
})().catch(error => { console.error(error); process.exitCode = 1; });
NODE
```

**Cách đọc:** kỳ vọng 1 request tạo đơn thành công và 19 request HTTP 409; replay cùng bookingId; hai lần initiate cùng paymentRef; cuối cùng A1 BOOKED. Copy hai ID in cuối sang SQL mục 6 để đối chiếu. Không in access token trong báo cáo.

**Giới hạn bằng chứng:** `Promise.all` tạo các request cạnh tranh, không đảm bảo cùng một thời điểm tuyệt đối tại server. Đây là thử nghiệm chức năng với 20 client và một backend deployment, **không phải benchmark công suất hoặc thử nhiều replica**. Không tự đổi thành hàng nghìn request trên máy thuyết trình.

## 8. Các kịch bản bổ sung làm rõ nhất quán và chịu lỗi

### K4 — Retry cùng ý định và callback lặp

**Thao tác:** dùng phần replay và hai lần `/pay` trong mục 7; mở `bookings.request_key`, `payments.booking_id`, `outbox.event_id`. Có thể mở Network ở UI để cho thấy client gửi `Idempotency-Key` khi tạo đơn.

**Kỳ vọng:** cùng user + cùng key + cùng payload trả cùng booking; cùng key khác ghế bị từ chối `IDEMPOTENCY_KEY_REUSED`; cùng booking không có payment thứ hai; sự kiện BOOKING_PAID của đơn không bị nhân đôi.

**Lời dẫn:** “Client có thể gửi lại vì bấm nhiều lần hoặc mất phản hồi. Chống lặp phải có ở server và khóa duy nhất trong DB; chỉ disable nút không đủ. Key khác nhau là các ý định khác nhau, vẫn phải qua cơ chế tranh chấp ghế.”

### K5 — Hết hạn giữ ghế, không chặn ghế mãi mãi

1. Trên A tạo đơn cho A2 nhưng không thanh toán. B thấy ghế đang giữ.
2. Chờ hết `holdExpiresAt` cộng thời gian worker xử lý. Không chỉ nhìn bộ đếm trình duyệt về 0.
3. Tải snapshot hoặc quan sát `seat.updated`; B đặt A2 bằng một ý định mới.
4. A thử tiếp tục thanh toán đơn cũ: hệ thống phải từ chối khi hold đã hết hạn.

**Bằng chứng:** hold cũ EXPIRED/RELEASED, ghế chuyển AVAILABLE rồi HELD dưới chủ thể mới; đơn cũ không trở thành BOOKED/PAID vì một thao tác xác nhận muộn.

**Lời dẫn:** “Redis lock TTL bảo vệ một thao tác ngắn. Hold expiry quản lý quyền giữ ghế của khách. Worker giải phóng quyền đã hết hạn để người khác có thể mua.”

Worker Seat quét khoảng mỗi giây, recovery/outbox có chu kỳ và backoff riêng. Không cam kết tất cả màn hình đổi trạng thái tại đúng cùng một mili giây.

### K6 — Đặt nhiều ghế và bù trừ khi lỗi giữa chừng

1. B giữ B1.
2. A gửi một yêu cầu đặt nhóm `[A3, B1]` bằng API trên suất có đủ hai mã ghế. Dùng ý định mới; nếu A3 không thuộc layout thì chọn ghế trống hợp lệ khác.
3. Server có thể đã giữ ghế trống đầu tiên rồi mới phát hiện B1 không khả dụng. Yêu cầu tạo đơn nhóm phải thất bại; phần hold đã lấy phải được bù trừ/trả lại.
4. Kiểm tra ghế trống đầu tiên không bị chiếm vô cớ. Nếu có lỗi mạng lúc trả ghế thì theo dõi expiry/recovery thay vì khẳng định mọi bù trừ xuyên HTTP là atomic.

**Phân biệt cần nói:** giữ từng ghế khi tạo booking là chuỗi HTTP có bù trừ khi lỗi. **Xác nhận một nhóm hold ở Seat** mới nằm trong một transaction DB, nên không commit nửa nhóm khi một hold đã hết hạn.

Bằng chứng tự động hiện có: test `partial booking failure releases the holds already acquired` và `batch confirmation rolls back when any hold is expired` trong [booking-flow.test.js](../backend/test/booking-flow.test.js).

### K7 — Kafka ngừng tạm thời, vé vẫn được ghi nhận

**Chỉ stack `cinema-demo`.** Sau khi stack đã hoạt động bình thường:

```sh
docker compose -p cinema-demo -f backend/test/compose.smoke.yml stop kafka
```

Chạy lại script mục 7, lấy **bookingId mới**. Nó tạo suất và đơn mới, nên tránh nhầm thông báo đã gửi ở lần trước. Kiểm tra ngay:

- Script vẫn hoàn thành BOOKED/PAID.
- Trong DB demo, có outbox BOOKING_PAID của đơn mới. Thường còn PENDING; sau khi lần publish lỗi kết thúc sẽ tăng attempts/ghi last_error.
- Notification của đơn này có thể chưa xuất hiện. Đây là sự chậm trễ dự kiến trên đường bất đồng bộ.

Khởi động lại Kafka sớm trong buổi demo:

```sh
docker compose -p cinema-demo -f backend/test/compose.smoke.yml start kafka
```

Theo dõi đến khi Kafka sẵn sàng và tới lượt retry: outbox chuyển SENT, notification xuất hiện. Không giả định một số giây cố định; nếu job đã DEAD thì cần thao tác retry ở Đối soát hoặc trình bày trạng thái đó rõ ràng. SMTP trong fixture chưa cấu hình nên **không kỳ vọng email SENT**.

**Lời dẫn:** “Đơn được commit cùng ý định gửi sự kiện trong outbox. Kafka không sẵn sàng thì thông báo có thể đến sau; hệ thống không xóa đơn, không mất ý định gửi. Nếu publish được nhưng mất ACK, có thể gửi lại, do đó consumer phải deduplicate theo event_id.”

Không tuyên bố exactly-once toàn tuyến: SMTP có thể nhận email nhưng client mất ACK, dẫn tới email lặp khi retry.

### K8 — Seat đã commit nhưng Payment mất phản hồi

Đây là tình huống khó quan sát bằng thao tác tay. Không sửa timestamp hoặc giả trạng thái trả tiền trong DB chính để dựng kết quả. Chạy kiểm thử cách ly ở mục 10 và mở test `recovery completes a payment after Seat committed but the HTTP reply was lost`.

**Giải thích trình tự test:**

1. Tạo đơn và bắt đầu thanh toán.
2. Cho Seat xác nhận ghế thành công thật trong DB test.
3. Tại phía gọi, cố ý ném lỗi `LOST_REPLY` sau khi lời gọi Seat đã xử lý xong.
4. Đơn/giao dịch có thể ở trạng thái trung gian, không được tự hiểu timeout là chưa thực hiện.
5. Test đưa thời điểm xử lý về quá ngưỡng để không phải đợi, rồi gọi recovery; worker dùng cùng danh tính giao dịch và trạng thái bền vững để đối soát.
6. Kiểm tra kết quả hội tụ về BOOKED/PAID và không tạo thêm payment hoặc chiếm thêm ghế.

**Lời dẫn:** “Lỗi mạng chỉ cho biết bên gọi chưa có câu trả lời chắc chắn. Hệ thống lưu trạng thái và kết quả yêu cầu để kiểm tra lại, thay vì thanh toán hoặc bán vé lại từ đầu. Trường hợp nhà cung cấp chưa xác định có thể phải vào REVIEW để quản trị xử lý.”

Bằng chứng này là **fault injection tại phía gọi trong test**, không phải đã thử cắt mạng thật giữa hai máy. Bản triển khai hiện tại có worker recovery theo chu kỳ; đó không phải một distributed transaction nguyên tử.

### K9 — Redis gián đoạn: ưu tiên không bán sai

Phần mở rộng, chỉ thực hiện nếu còn thời gian và trên stack cách ly:

```sh
docker compose -p cinema-demo -f backend/test/compose.smoke.yml stop redis
```

Gửi yêu cầu đặt **ghế chưa bán của một suất hợp lệ**, ghi lại thời điểm và kết quả. Request có thể lỗi/chờ tới timeout; không được nhận một kết quả bán thành công khi hệ thống chưa có quyền giữ ghế hợp lệ. Dữ liệu cũ trong PostgreSQL vẫn còn. Không dùng thử một ghế BOOKED rồi suy ra lỗi là do Redis.

```sh
docker compose -p cinema-demo -f backend/test/compose.smoke.yml start redis
```

Chờ kết nối được phục hồi, tải lại snapshot và thử lại. Catalog có fallback DB khi cache Redis lỗi; điều đó không đồng nghĩa đường giữ ghế được phép bỏ qua khóa. Không tự động chốt vé offline. Đây là minh họa lựa chọn bảo toàn tính đúng đắn, chưa phải chứng minh CAP/linearizability trong mọi kiểu network partition.

### K10 — Kết thúc vòng đời: kiểm vé và báo cáo

1. Khách mở vé BOOKED/PAID, copy nội dung QR hoặc bookingId.
2. Admin → Kiểm vé → dán mã. Suất phải nằm trong cửa sổ **60 phút trước giờ chiếu đến lúc kết thúc**. Chuẩn bị một suất riêng đúng cửa sổ này; không sửa suất đã bán của kịch bản chính.
3. Lần đầu hợp lệ được chấp nhận; quét lại bị từ chối TICKET_ALREADY_USED. Mã không tồn tại vẫn được ghi nhận trong ticket_scans.
4. Mở Báo cáo, chọn ngày chiếu/phim/phòng phù hợp và đối chiếu số ghế bán, doanh thu, hoàn tiền.

**Lời dẫn:** “QR chỉ là mã định danh. Cổng kiểm vé vẫn tra dữ liệu và kiểm tra trạng thái, thời gian, lần sử dụng trước đó. Báo cáo đọc cùng trạng thái nghiệp vụ, không cộng lại mỗi lần nhận callback.”

Vé đã check-in không được hủy. Báo cáo hiện tính theo ngày chiếu và trạng thái BOOKED/PAID; không giới thiệu thành sổ kế toán theo ngày ngân hàng thu tiền.

## 9. Bảng kết quả để điền sau buổi chạy thử

| Kịch bản          | Bằng chứng cần lưu                   | Đạt khi                                                       | Kết quả thực tế |
| ------------------- | ---------------------------------------- | --------------------------------------------------------------- | ------------------- |
| Hai phiên cùng A1 | Hai Network trace, showtimeId, bookingId | Một đơn thắng, một đơn bị từ chối/không được tạo | …                  |
| 20 client           | Output mục 7 + truy vấn DB             | 1 thắng, 19 lỗi cạnh tranh; A1 chỉ bán một lần           | …                  |
| Retry               | Cặp request cùng key và bookingId     | Không thêm đơn; đổi payload cùng key bị từ chối       | …                  |
| Payment lặp        | paymentRef và event_id                  | Một payment/booking, không nhân bản BOOKING_PAID            | …                  |
| Hết hạn           | hold expiry, snapshot trước/sau        | Người mới giữ được; người cũ không chốt muộn       | …                  |
| Nhóm ghế          | Hold/seat trước/sau + kết quả test   | Không chốt nửa nhóm; có xử lý phần đã giữ khi lỗi   | …                  |
| Kafka lỗi          | Booking + outbox trước/sau restart     | Vé vẫn bền vững, thông báo được xử lý lại           | …                  |
| Mất phản hồi     | Tên test, output, code fault injection  | Recovery hội tụ, không tạo lại giao dịch                  | …                  |
| Kiểm vé           | ticket_scans, trạng thái vé           | Chỉ một lần sử dụng hợp lệ                               | …                  |

Không đánh dấu “đã demo” chỉ vì đọc code hoặc có kết quả từ một phiên trước. Ghi ngày chạy, commit đang trình bày, môi trường và ID của lần chạy thực tế.

## 10. Bộ kiểm thử làm bằng chứng bổ trợ

Dùng stack integration riêng; URL này **không trỏ vào DB ứng dụng**:

```sh
docker compose -p cinema-integration -f backend/test/compose.integration.yml up -d --wait
```

Apply schema hiện tại vào DB test (cần thiết nếu container đã được tạo từ schema cũ):

```sh
docker compose -p cinema-integration -f backend/test/compose.integration.yml exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U postgres -d cinema_test < database/schema.sql
```

Chạy tại `backend`:

```sh
CINEMA_TEST_DATABASE_URL=postgresql://postgres:roadmap_test@127.0.0.1:15432/cinema_test \
CINEMA_TEST_REDIS_URL=redis://127.0.0.1:16379 \
CINEMA_TEST_KAFKA_BROKERS=127.0.0.1:19092 npm test
```

Chạy tại `frontend/web`:

```sh
CINEMA_TEST_DATABASE_URL=postgresql://postgres:roadmap_test@127.0.0.1:15432/cinema_test \
CINEMA_TEST_REDIS_URL=redis://127.0.0.1:16379 npm run test:e2e
```

Backend và browser dùng chung test DB, nên chạy lần lượt. Khi biến môi trường test thiếu, có test SKIP; SKIP không phải PASS. Mốc đã ghi nhận trong [system-review.md](../system-review.md) là **26 backend tests và 9 browser tests**; số lượng không thay thế nội dung và kết quả của lần chạy mới.

| Bằng chứng                                                      | File                                                                                                   |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Idempotency, xác nhận nhóm, trả ghế, mất response, recovery | [booking-flow.test.js](../backend/test/booking-flow.test.js)                                               |
| Khóa không làm cạn pool query khi nhiều thao tác độc lập | [locks.test.js](../backend/test/locks.test.js)                                                             |
| FK và dữ liệu lịch sử không bị xóa để ép migration     | [schema-relationships.test.js](../backend/test/schema-relationships.test.js)                               |
| Kafka consumer nhận sự kiện                                    | [kafka.delivery.test.js](../backend/test/kafka.delivery.test.js)                                           |
| SMTP chấp nhận người nhận                                    | [smtp.test.js](../backend/test/smtp.test.js)                                                               |
| UI đặt vé, admin, QR/thẻ, hủy và hết hạn                  | [booking.spec.js](../frontend/web/e2e/booking.spec.js), [payment.spec.js](../frontend/web/e2e/payment.spec.js) |

## 11. Câu hỏi phản biện thường gặp

**“Một website thì còn phân tán ở đâu?”**

Website là cửa vào. Nhiều người dùng độc lập phát yêu cầu tới các process nghiệp vụ; các process trao đổi qua HTTP, dùng Redis và Kafka. Số lượng frontend không quyết định tính phân tán. Compose giai đoạn 1 đã tách container; chế độ local `dev.js` vẫn dùng supervisor. Các service vẫn chung schema DB và cùng host; cần nói rõ giới hạn đó.

**“Tại sao không chỉ khóa nút đặt vé?”**

Hai máy không dùng chung nút hoặc bộ nhớ trình duyệt. Request còn có thể được phát trực tiếp. Cần khóa/trạng thái/version/idempotency phía server và kiểm tra DB.

**“Redis lock hết hạn khi request cũ còn chạy thì sao?”**

Không dựa vào lock làm nguồn sự thật duy nhất. Quyền chuyển trạng thái còn qua kiểm tra AVAILABLE, optimistic version và transaction PostgreSQL. Lua unlock chỉ xóa khóa thuộc owner. Muốn tuyên bố chịu mọi trường hợp lease expiry/partition cần thử tải và fault injection sâu hơn; demo hiện chưa chứng minh điều đó.

**“Tại sao không giữ một transaction DB xuyên tất cả service?”**

Transaction cục bộ không tự bao phủ HTTP. Khi lỗi giữa các bước, hệ thống dùng trạng thái trung gian, thao tác idempotent, bù trừ và recovery. Không gọi luồng hiện tại là 2PC hoặc distributed ACID.

**“Kafka có bảo đảm chỉ gửi email một lần?”**

Không. Outbox lưu ý định bền vững; retry có thể publish lại. Consumer deduplicate bản ghi theo event_id. SMTP vẫn có cửa sổ mất ACK sau khi đã nhận, nên email có thể lặp.

**“Vì sao vẫn thấy nhiều dòng hold cho A1?”**

Đó có thể là các lần giữ đã hết hạn hoặc được trả. Phải đối chiếu suất, trạng thái và thời gian; quan tâm quyền giữ hiện tại và các vé bán còn hiệu lực, không chỉ đếm lịch sử.

**“Đã chứng minh nhiều điểm bán chưa?”**

Đã có cách kiểm tra nhiều phiên/người dùng cùng kho ghế và nhiều HTTP client cạnh tranh. Chưa từ đó suy ra đã có POS riêng, offline sync, đa vùng hoặc nhiều replica cùng bán. Những phần này chưa được triển khai trong phạm vi một web hiện tại.

**“Vì sao toàn bộ backend dừng khi kill một process?”**

Điều này vẫn đúng nếu chạy supervisor local `dev.js`. Docker giai đoạn 1 không dùng supervisor này: mỗi service có container riêng. Dùng kịch bản mục 14 để đo việc dừng Payment; không suy rộng thành chịu lỗi cả máy chủ.

## 12. Đóng buổi demo và bàn giao

**Lời kết đề xuất:**

“Qua cùng một suất chiếu, nhiều đầu truy cập cạnh tranh nhưng hệ thống chỉ cho một đơn thắng quyền giữ và bán ghế. Retry không nhân bản đơn hoặc payment. Khi đường thông báo gặp lỗi, đơn vẫn bền vững và sự kiện được xử lý lại. Với các bước liên dịch vụ, hệ thống dùng trạng thái, idempotency và recovery để hội tụ; những phần HA, đa vùng và ngân hàng thực tế cần được kiểm chứng riêng.”

Khôi phục Kafka/Redis nếu đã dừng. Khi kết thúc, có thể dừng riêng các stack thử nghiệm:

```sh
docker compose -p cinema-demo -f backend/test/compose.smoke.yml stop
docker compose -p cinema-integration -f backend/test/compose.integration.yml stop
```

Giữ output và ID trước khi dọn môi trường. Không dùng thao tác xóa volume của stack ứng dụng để “reset demo”. Tài liệu này hướng dẫn chạy thử; không tự đổi cấu hình `.env`, dữ liệu lịch sử hoặc chế độ thanh toán của website chính.

## 13. Nhật ký kiểm chứng tài liệu — 24/11/2026

Đã chạy trực tiếp đoạn Node ở mục 7, trích từ chính file này, trên stack `cinema-demo` build từ commit **`56e227d`**. Đây là kiểm chứng câu lệnh trong tài liệu; không thay đổi code nghiệp vụ, `.env` hoặc dữ liệu của stack ứng dụng.

| Lần chạy        | Điều kiện                                              | Kết quả quan sát                                                                                                                                                                                 |
| ----------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1                 | Kafka hoạt động                                        | 20 client: 1 HTTP 201, 19 HTTP 409 SEAT_BUSY/SEAT_UNAVAILABLE. Retry giữ cùng bookingId, 2 lần initiate cùng paymentRef, xử lý lặp ở Payment vẫn PAID; A1 BOOKED và không thể bán lại |
| 2                 | Dừng Kafka trước khi chạy script                      | Cạnh tranh và thanh toán vẫn đạt; đơn BOOKED/PAID, outbox PENDING, chưa có notification ở thời điểm kiểm tra đầu                                                                   |
| 2, sau phục hồi | Khởi động lại Kafka, chờ producer/consumer và retry | Outbox SENT, attempts=2; consumer lưu notification. Mỗi đơn có đúng 1 payment, 1 BOOKING_PAID event và 1 notification                                                                       |

ID để tra cứu nếu stack thử vẫn được giữ lại:

| Lần chạy | showtimeId                               | bookingId                                |
| ---------- | ---------------------------------------- | ---------------------------------------- |
| 1          | `a09293d9-1f9d-47a9-af44-7feb3af12f49` | `94cddb9f-137f-7351-ff2a-2601076f745d` |
| 2          | `c3e2ef29-5abe-4e53-9e7e-5c0a2e19042b` | `e5c6852f-a1d2-a380-0fe0-f586e66add62` |

Notification của cả hai đơn ở PENDING với `SMTP_NOT_CONFIGURED`, phù hợp cấu hình fixture. Không có bằng chứng gửi email khách thật trong lần chạy này. Các kịch bản UI hai người, Redis lỗi, hết hạn, kiểm vé và fault injection mất phản hồi được hướng dẫn/tham chiếu kiểm thử trong tài liệu; **không ghi nhận là đã chạy lại tất cả trong lượt soạn tài liệu này**. Kết thúc kiểm chứng đã dừng riêng stack thử nghiệm.

## 14. Giai đoạn 1 — cô lập Payment, có số liệu trước/trong/sau lỗi

Đọc [docs/PHASE1.md](../docs/PHASE1.md) trước khi trình diễn. Đây là bổ sung sau mốc commit 56e227d ở mục 13; giữ nguyên nhật ký cũ để phân biệt bằng chứng theo từng phiên bản.

**Lời dẫn:** “Ở giai đoạn này, mỗi service có container riêng và gọi nhau bằng Docker DNS. Em dừng Payment đủ 60 giây trong khi khách vẫn xem phim, lịch và sơ đồ ghế. Em đo request thành công, p95 latency và restart count; sau đó bật Payment để worker đối soát đơn đang xử lý.”

```sh
# Từ gốc repo; kiểm tra cổng test trống trước.
docker compose --env-file backend/test/phase1.env.example -p cinema-phase1 -f backend/test/compose.phase1.yml up -d --build
node backend/scripts/verify-service-isolation.js
```

Harness chỉ dừng Payment thuộc project `cinema-phase1`, dùng DB/Redis/Kafka riêng. Các API test là 24601/24603/24604/24606; không dùng giao diện website chính để suy ra trạng thái DB test. Nó tự tạo room/suất/booking thử, phát khoảng 5 GET/giây cho mỗi endpoint, đo 30 giây trước, 60 giây lỗi và 30 giây sau, xuất `docs/verification/phase1/result.json` + `samples.csv`.

Mở `result.json` cho hội đồng xem: `summary` có số mẫu, tỷ lệ thành công, p95 theo endpoint/giai đoạn; `paymentWhileStopped` có lỗi 503 và thời gian trả lời; `containersBefore/After` đối chiếu restart và thời điểm khởi động. `recovery` chứng minh worker tự hội tụ, không gọi reconcile thủ công từ harness.

**Giới hạn cần trình bày:** trạng thái PROCESSING trong kịch bản recovery được inject bằng SQL vào fixture DB, không phải giao dịch ngân hàng/cắt mạng thật. Thời gian chờ recovery bao gồm backoff hiện có. Chạy riêng harness, không chạy chồng browser/backend suite trên máy ít RAM. Có lưu lần đo đầu chưa đạt và lần chạy lại trong `docs/verification/`; không dùng kết quả của image cũ làm bằng chứng cho bản build cuối. Chưa có replica, load balancer hoặc HA.

Kết thúc:

```sh
docker compose --env-file backend/test/phase1.env.example -p cinema-phase1 -f backend/test/compose.phase1.yml stop
```

Để chuyển deployment web chính sang mã giai đoạn 1: chạy `./start-dev.sh`. Script chỉ dừng legacy backend nếu labels xác minh đúng checkout; không xóa DB/volume. Phần chi tiết rollout/rollback, kết quả đo cuối và baseline nằm trong [PHASE1.md](../docs/PHASE1.md).

**Số liệu giai đoạn 1 đã kiểm chứng trên bản build cuối:** tổng 1.785/1.785 GET thành công; Payment không sẵn sàng 61,9 giây; request thanh toán trả 503 sau 34,6 ms; recovery tự hội tụ sau 20,7 giây từ restart. p95 trước/trong/sau lỗi theo movies/showtimes/seats và các lần đo chưa đạt nằm trong [PHASE1.md](../docs/PHASE1.md). Cả 5 service test sau khi dừng đều exit 0. Backend 35/35, browser 9/9, frontend unit 2/2; chưa kiểm chứng HA hoặc nhiều replica.

## Giai đoạn 2 — Nhiều instance và cân bằng tải

Compose tại `infra/proxy/compose.yml` dùng 2 Booking + 2 Seat, Nginx một origin cho API/WebSocket, WebSocket-only có chủ đích. Header X-Instance-Id/X-Seat-Instances và handshake instance.identity phục vụ đối chiếu. Recovery có lease owner/expiry và optimistic claim version; worker chết cho phép claim lại sau expiry. Không bật retry POST mù tại proxy.

```sh
npm run build --prefix frontend/web
docker compose --env-file backend/test/phase1.env.example -p cinema-phase1 -f infra/proxy/compose.yml up -d --build
node backend/test/distributed/verify.js
```

Kết quả raw: `docs/verification/phase2/result.json`. 20 client: 1 thắng/19 HTTP 409, cả hai Booking/Seat được quan sát; replay qua Booking khác cùng booking; một payment; WebSocket hai instance nhận cùng cập nhật; kill Booking sau commit rồi replay không nhân bản; hai worker chỉ một claim; không có ghế bán trùng. Test throughput 40 GET cùng workload trên một/hai instance là phép thử nhỏ trên một máy, không cam kết cải thiện tuyến tính. Bài kill hiện kiểm chứng sau commit đã nhận; không suy rộng thành mọi điểm chết trước commit.

## Giai đoạn 3 — Quan sát và giao thức phục hồi

Đã bổ sung correlationId xuyên HTTP/Kafka và envelope version; log JSON có service/instance/correlation/booking/duration/outcome, che trường nhạy cảm; /live, /ready, /metrics định dạng Prometheus. Kafka suy giảm được phân biệt với DB/Redis bắt buộc cho đường phục vụ tương ứng. Outbox và SMTP claim bằng lease trong transaction ngắn rồi gọi mạng ngoài transaction. Inbox giữ aggregateVersion để bỏ event cũ/nhận lặp.

Protocol và ma trận lỗi: [docs/RECOVERY_PROTOCOL.md](../docs/RECOVERY_PROTOCOL.md). Chạy lại trace: `node backend/test/distributed/observe.js` trên stack proxy đã build; dữ liệu `docs/verification/phase3/result.json`. Một booking được lần theo cùng correlation qua Booking, Seat, Payment, outbox và Notification (17 log trong lần ghi nhận). Backend regression 39/39; browser 9/9. Test bao gồm che secret, correlation HTTP, event trùng/sai thứ tự, row lock không giữ khi publish/SMTP, readiness Kafka degraded và Seat thiếu Redis. Những test mất response/kill và hai worker tiếp tục được tham chiếu từ bộ regression/giai đoạn 2; chưa tuyên bố exactly-once email.

## Giai đoạn 4: đổi primary PostgreSQL

Dùng cụm fixture tại [infra/postgres-ha/README.md](../infra/postgres-ha/README.md), chạy harness database trước rồi harness ứng dụng; không chạy đồng thời hai harness vì cùng dừng primary. Mở `docs/verification/phase4/` để đối chiếu ACK journal và kết quả. Chỉ rõ PostgreSQL/Patroni phải ghi synchronous standby vào DCS trước khi thử failover sync. Giải thích khác biệt timeout phía client và rollback thực tế, dùng cùng Idempotency-Key để tra lại booking. Hai lượt synchronous giữ 30/30 ACK, RTO 26,884/22,724 giây; API thực tế phục hồi ghi 21,140 giây. Lượt chuyển tiếp DCS thất bại được giữ lại trong repeat2. Kết thúc bằng `compose stop`, không xóa volume. Đây là failover database trên một host, chưa phải toàn hệ thống HA.

## Giai đoạn 5: chứng minh owner dữ liệu và giữ luồng nghiệp vụ

Theo [infra/ownership/README.md](../infra/ownership/README.md), khởi động project cinema-owned bằng fixture riêng, mở `http://localhost:34800`. Chạy `node backend/test/distributed/ownership.js`: trình bày 40 phép truy cập chéo bị từ chối, đặt–thanh toán–hủy–hoàn tiền vẫn chạy, quote/layout/hold được bảo vệ, một check-in, 20 client đi qua hai Booking/hai Seat, hai worker claim tổng một, projection replay khớp nguồn và Catalog từ chối phiên bị thu hồi.

Trong pgAdmin, kết nối fixture port35432, xem schema catalog/seat/booking/payment/notification. Dùng role cinema_booking thử SELECT bảng payment.payments: phải nhận lỗi quyền 42501. Không dùng superuser để minh họa biên quyền runtime. Mở báo cáo và chỉ thời điểm lịch chiếu đồng bộ; nguồn chi tiết có watermark tại API. Replay qua internal endpoint là thao tác operator với secret, không mở công khai.

`node backend/scripts/capture-report-ui.js` chạy thêm checkout thật bằng trình duyệt qua cùng origin, lưu UI evidence và ảnh báo cáo. Profile proxy đã sửa MIME static và FRONTEND_URL để trang thanh toán không chuyển sang cổng dev khác. Bộ regression cuối: backend44/44, browser9/9, frontend unit2/2, lint/build đạt. Ownership chưa chuyển database đang dùng của chủ dự án; fixture stop sau thử, giữ volume.

## Bổ sung nghiệm thu cuối: ranh giới commit và ghi liên tục

Phase2/final có thêm kill Booking khi INSERT đang bị chặn bởi table lock, trước khi quan sát commit. Retry cùng key qua survivor giữ đúng một booking và một hold; không suy rằng kill client chắc chắn đã rollback câu SQL tại server. Bài so sánh một/hai instance hiện bắt buộc header thực sự thấy cả hai replica; kết quả cũ chỉ thấy một instance không được dùng kết luận scale.

Phase4/continuous1 và continuous2 chạy writer xuyên hard-stop/promote/rejoin. Async: ACK so sánh56/56 mỗi lượt, ACK đầu sau promote18,994/18,452 giây; sync:55/55 mỗi lượt, ACK đầu21,815/23,150 giây. Không ID đã ACK bị thiếu trong các tập này; lỗi ghi trong outage vẫn được đếm. Đây vẫn là một host và không chứng minh async RPO=0. Xem journal và result.json, không chỉ đọc dòng passed.

## Trình diễn deployment đang phục vụ

Chạy `./start-dev.sh`, mở **http://localhost:5174**; đây là stack `cinema-live` với dữ liệu đã chuyển thật. Đăng nhập admin theo thông tin đã thiết lập trước. Hiển thị `docker compose --env-file infra/live/.env -f infra/live/compose.yml ps`:7 container cho5 service,2 PostgreSQL,3 etcd,HAProxy,Nginx. Không dùng compose fixture để thay deployment này.

Trong pgAdmin giữ host 127.0.0.1/port 55432/database cinema_management và mật khẩu trước đây; refresh thấy5 schema owner. Mở `docs/verification/live/cutover.json` chứng minh19 bảng được bảo toàn, `flow.json`/`browser-login.json` cho checkout+Admin, `failover.json` cho chuyểnprimary22,108 giây với5 ACK giữ nguyên, `active-backup-restore.json` cho bản sao27 bảng và quyền restore. Lưu ý5 ACK là probe quản trị, không phải5giao dịch ngân hàng. Đơn checkout nghiệm thu đã hủy/hoàn và còn audit.

Chỉ thực hiện lại fault injection khi chấp nhận gián đoạn trong cửa sổ demo; bài đã ghi nhận75 mẫu HTTP với64 mẫu unavailable trong lúc đổi primary, không trình bày thành zero-downtime. Backup mới: `node backend/scripts/backup-live.js`. Hướng dẫn đầy đủ tại docs/LIVE_DEPLOYMENT.md.
