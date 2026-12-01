#!/usr/bin/env bash
# KỊCH BẢN KB1: 20 khách hàng độc lập cùng tranh một ghế của một suất chiếu.
#
# Mục tiêu: chứng minh chỉ một khách giữ được ghế khi request đi qua Booking A/B/C.
# Kết quả cần đạt: 1 HTTP 201 (giữ thành công) và 19 HTTP 409 (xung đột).
#
# Phạm vi của bài thử:
# - Tạo tài khoản thử, đăng nhập và giữ ghế; KHÔNG thực hiện thanh toán.
# - Ghế của người thắng mới ở trạng thái HELD, chưa phải BOOKED/đã thanh toán.
# - Cuối bài tự hủy đơn chưa thanh toán và khóa tài khoản thử; giữ lại audit.
#   Vì vậy, mở giao diện sau khi script kết thúc sẽ thấy ghế trống trở lại.
# - Không chủ động tắt service, tắt máy hoặc thay đổi cấu hình HA.
#
# Cách chạy tại thư mục dự án:
#   ./infra/multihost/demo-20-clients.sh
# Chẩn đoán bằng cổng Booking trực tiếp thay cho gateway:
#   MULTIHOST_CONTENTION_TRANSPORT=direct ./infra/multihost/demo-20-clients.sh
#
# File .sh này điều phối chạy và in kết quả. Logic gọi API, gửi đồng thời và
# dọn fixture nằm trong backend/scripts/verify-multihost-contention.js.
# Helper HTTP nằm trong backend/scripts/lib/contention-http.js.

# 1. Dừng khi có lỗi để không in PASS dựa trên kết quả cũ:
#    -e: lệnh trả mã lỗi thì dừng script.
#    -u: sử dụng biến chưa khai báo thì báo lỗi.
#    pipefail: một lệnh trong pipeline lỗi thì cả pipeline được coi là lỗi.
set -euo pipefail

# 2. Xác định vị trí file .sh và thư mục gốc dự án.
# BASH_SOURCE[0] là đường dẫn script đang chạy, không phụ thuộc terminal đang ở đâu.
# HERE = infra/multihost; ROOT = đi lên hai cấp tới Cinema_Management.
# Dấu ngoặc kép bảo vệ các đường dẫn có khoảng trắng.
HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd -- "$HERE/../.." && pwd)"
cd "$ROOT"

# 3. Thông báo phạm vi thao tác trước khi tạo dữ liệu thử.
printf '%s\n' 'KB1: 20 tài khoản thử cùng tranh một ghế qua Booking A/B/C.'
printf '%s\n' 'Bài thử tự hủy đơn chưa thanh toán và khóa tài khoản thử; giữ lại audit.'

# 4. Sao lưu report gần nhất trước khi trình kiểm chứng ghi report mới.
# node <<'JS' chạy phần JavaScript nằm giữa hai mốc JS.
# Dấu nháy quanh 'JS' ngăn Bash mở rộng biến hoặc thực thi nội dung JavaScript.
node <<'JS'
// fs: đọc/ghi file; crypto: tạo UUID để mỗi bản sao có tên riêng.
const fs=require('node:fs'),crypto=require('node:crypto');

// Đây là report gần nhất, có thể thuộc một lượt đạt hoặc một lượt chưa đạt.
const file='docs/verification/multihost/startup-rollout-contention.json';
if(fs.existsSync(file)){
  // recursive:true tạo cả thư mục cha khi chưa có, không lỗi nếu đã tồn tại.
  fs.mkdirSync('docs/verification/demo-manual',{recursive:true});

  // COPYFILE_EXCL không cho ghi đè lên một file đích đã tồn tại.
  // Bản kb1-before-* giúp giữ bằng chứng cũ dù lần chạy tiếp theo thất bại.
  fs.copyFileSync(file,'docs/verification/demo-manual/kb1-before-'+crypto.randomUUID()+'.json',fs.constants.COPYFILE_EXCL);
}
JS

# 5. Truyền cấu hình riêng cho tiến trình Node.js chạy ngay bên dưới.
# Các dấu \ nối nhiều dòng thành cùng một lệnh; biến không được export ra shell cha.
#
# NODE_TLS_REJECT_UNAUTHORIZED=1:
#   Bật kiểm tra chứng chỉ nếu có request HTTPS; không bỏ qua lỗi chứng chỉ.
# MULTIHOST_SMOKE_FIXTURE_ACCOUNT=true:
#   Cho phép trình kiểm chứng tạo tài khoản API dùng riêng cho bài thử.
# MULTIHOST_CONTENTION_HOSTS=a,b,c:
#   Chia request luân phiên cho ba máy: 7 vào A, 7 vào B và 6 vào C.
# MULTIHOST_CONTENTION_CLIENTS=20:
#   Tạo 20 khách với tài khoản, token và idempotency key khác nhau.
#   Đây là 20 ý định mua độc lập, không phải gửi lại cùng một request key.
# MULTIHOST_CONTENTION_TRANSPORT:
#   edge (mặc định): đi qua gateway :5174 trên từng máy.
#   direct: gọi thẳng Booking :14003, yêu cầu các cổng này truy cập được.
#   ${BIEN:-edge} dùng giá trị đã cung cấp; nếu biến rỗng/chưa có thì dùng edge.
#
# Trình kiểm chứng thực hiện tuần tự:
#   a. preflight(): thử từng tuyến và yêu cầu đúng booking-a/b/c qua header.
#      Nếu gateway chuyển sang máy khác thì dừng, không tính là đủ ba replica.
#   b. Tạo/đăng nhập 20 tài khoản thử; kiểm tra API có xác thực trên mỗi máy.
#   c. Đọc suất/ghế hiện có, chọn một ghế AVAILABLE; không seed thêm để ép đạt.
#   d. race(): gửi 20 POST /api/bookings/create cùng suất và ghế gần đồng thời.
#      Không tự gửi lại POST khi mất phản hồi vì đơn có thể đã được ghi.
#   e. assertContention(): kiểm tra đủ 20 HTTP, đúng replica, 1 thành công/19 conflict.
#   f. Trong finally, tra lại đơn theo đúng tài khoản/request key của lượt này,
#      hủy đơn UNPAID và khóa tài khoản thử, kể cả khi bước kiểm tra bị lỗi.
#      Lỗi dọn dẹp được ghi nhận và làm lượt thử không đạt.
#   g. Ghi report mới và bản lưu riêng của lượt chạy, gồm lỗi từng client nếu có.
#
# Nếu tiến trình này trả mã lỗi, set -e dừng .sh: khối in PASS ở dưới không chạy.
NODE_TLS_REJECT_UNAUTHORIZED=1 \
MULTIHOST_SMOKE_FIXTURE_ACCOUNT=true \
MULTIHOST_CONTENTION_HOSTS=a,b,c \
MULTIHOST_CONTENTION_CLIENTS=20 \
MULTIHOST_CONTENTION_TRANSPORT="${MULTIHOST_CONTENTION_TRANSPORT:-edge}" \
node backend/scripts/verify-multihost-contention.js

# 6. Đọc kết quả của lượt vừa chạy, kiểm tra lần nữa rồi in bảng dễ trình bày.
# Khối này chỉ đọc/sao lưu report, không gửi request đặt ghế hay thanh toán.
node <<'JS'
const fs=require('node:fs');
const file='docs/verification/multihost/startup-rollout-contention.json';

// Chuyển JSON trên đĩa thành object JavaScript để đọc các trường kết quả.
const report=JSON.parse(fs.readFileSync(file,'utf8'));

// filter giữ lại các status thỏa điều kiện; length đếm số client tương ứng.
// 201 = tạo đơn/giữ ghế thành công; 409 = yêu cầu gặp xung đột.
const successes=report.statuses.filter(status=>status===201).length;
const conflicts=report.statuses.filter(status=>status===409).length;

// Chỉ công nhận đúng 20 khách, một người thắng và 19 người xung đột.
// report.passed còn bao gồm kiểm tra replica và kết quả dọn fixture của trình kiểm chứng.
if(!report.passed||report.clientCount!==20||successes!==1||conflicts!==19)throw Error('KB1 chưa đạt; xem report, không dùng kết quả cũ.');

// Giữ thêm snapshot của lượt thành công mà .sh đang tổng hợp để dễ tìm khi demo.
// Trình kiểm chứng đã lưu riêng các lượt chạy, kể cả lượt lỗi, ở bước 5.
fs.mkdirSync('docs/verification/demo-manual',{recursive:true});
const snapshot='docs/verification/demo-manual/kb1-'+require('node:crypto').randomUUID()+'.json';
fs.copyFileSync(file,snapshot,fs.constants.COPYFILE_EXCL);

// Set bỏ các instance trùng tên; size cho biết có bao nhiêu Booking replica đã trả lời.
// Việc kiểm tra mỗi request đến đúng máy đã được assertContention() thực hiện ở bước 5.
console.table({'Số client':report.clientCount,'Giữ ghế thành công':successes,'Bị từ chối do xung đột':conflicts,'Booking replica đã nhận việc':new Set(report.instances).size});

// In phim/suất/ghế đã chọn để đối chiếu với UI và report.
// Nếu API không có movieTitle, dùng showtimeId trong report để tra đúng suất.
console.log('Phim:',report.movieTitle||'(xem showtimeId trong report)');
console.log('Suất:',report.showtimeId,'— Ghế:',report.seatId);

// PASS xác nhận bất biến tranh ghế; đơn thử lúc này đã hủy, ghế được giải phóng.
console.log('PASS: 1 thắng / 19 xung đột; đơn thử đã hủy.');

// completedAt giúp phân biệt lượt vừa chạy với bằng chứng lịch sử.
// Report chi tiết có preflight, attempts, responsesByHost và transportFailures.
console.log('Bằng chứng:',file,'— Thời điểm:',report.completedAt);
console.log('Bản lưu riêng của lượt:',snapshot);
JS
