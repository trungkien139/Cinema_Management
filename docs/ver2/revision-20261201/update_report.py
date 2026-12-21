"""Update the user-edited Ver2 report; preserve the source and reproducible diagrams."""
from pathlib import Path
from copy import deepcopy
from datetime import datetime,timezone
import re,json,hashlib
from docx import Document
from docx.shared import Pt,Cm
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.text import WD_ALIGN_PARAGRAPH
from PIL import Image
ROOT=Path(__file__).resolve().parents[3]
REV=Path(__file__).resolve().parent
SOURCE=ROOT/'docs/ver2/.runtime/backups/BaoCaoTongKetVer2-before-20261201.docx'
OUT=REV/'BaoCaoTongKetVer2.review.docx'
doc=Document(SOURCE);ps=list(doc.paragraphs);ts=list(doc.tables)
FONT='Times New Roman'
def setp(i,text):ps[i].text=text
updates={
5:'Hà Nội, tháng 12 năm 2026',
8:'Phiên bản cập nhật ngày 01/12/2026. Phạm vi đối chiếu: mã nguồn, cấu hình multihost và hồ sơ kiểm chứng đến ngày 30/11/2026. Các kết quả được gắn với môi trường và mô hình lỗi đã thử; kịch bản dự kiến được trình bày riêng.',
37:'CineMax cung cấp một website thống nhất cho khách hàng và quản trị viên. Năm service Catalog, Seat, Booking/Auth, Payment và Notification được triển khai trên cả ba máy A/B/C, tổng cộng 15 instance. Mỗi miền sở hữu một database và role riêng; ba node PostgreSQL sao chép cả năm database bằng WAL.',
38:'Phạm vi đã triển khai gồm cụm dịch vụ đa máy, dự phòng dữ liệu, URL truy cập chung trong Tailscale, thanh toán mock, email SMTP và giám sát tập trung. Đánh giá dựa trên hồ sơ kiểm chứng đã lưu, đồng thời chỉ ra những giới hạn về quorum, mất mạng, sao lưu và giám sát khi máy A ngừng hoạt động.',
61:'Kiến trúc gồm tầng truy cập, tầng biên, năm miền nghiệp vụ và tầng dữ liệu–thông điệp. Mỗi máy có đủ năm service để một miền vẫn còn hai instance khi mất một máy. Tính đúng đắn của giao dịch dựa vào quyền sở hữu dữ liệu, transaction nội miền, định danh ổn định và cơ chế phục hồi, thay vì bộ nhớ của một tiến trình.',
66:'Tầng client là React SPA dùng chung cho khách hàng và ADMIN. Trình duyệt truy cập https://cinemax.tail411db8.ts.net bằng HTTPS/WSS. Ba Tailscale Service host tiếp nhận cùng một địa chỉ dịch vụ và chuyển đến tầng biên trên A/B/C. Đây là URL riêng trong tailnet, không phải địa chỉ Internet công khai để nhận IPN ngân hàng.',
67:'Mỗi máy chạy HAProxy web, Nginx và một entry riêng. Nginx ưu tiên instance cùng máy qua Docker DNS; các instance ở hai máy còn lại là tuyến dự phòng. Cổng web trực tiếp 5174 phục vụ chẩn đoán theo từng máy. Việc chuyển tuyến không được dùng để phát lại mù một POST đã có thể commit.',
68:'Tầng nghiệp vụ có 15 instance hoạt động: Catalog, Seat, Booking/Auth, Payment và Notification đều có một instance trên A, B và C. Các replica ứng dụng cùng phục vụ; không có bầu primary/standby cho từng service. HA của ứng dụng dựa trên định tuyến, trạng thái bền vững và xử lý lũy đẳng.',
73:'Notification chạy ba instance trong cùng consumer group. Inbox, aggregate version và lease điều phối xử lý sự kiện. SMTP đã được cấu hình và kiểm chứng gửi thư thật; địa chỉ người nhận lấy từ ngữ cảnh đặt vé hợp lệ. Trạng thái SENT thể hiện máy chủ SMTP chấp nhận thư, không chứng minh thư đã vào hộp thư đến.',
77:'Thanh toán mock là phạm vi sử dụng đã lựa chọn để trình diễn đầy đủ luồng giao dịch. Adapter VNPay được giữ trong mã nguồn nhưng chưa có merchant production và endpoint IPN công khai được nghiệm thu. SMTP dùng STARTTLS cổng 587; thư mang tên hiển thị CineMax và có nội dung HTML cùng bản văn bản.',
83:'Ba HAProxy SQL công bố cổng 6432, kiểm tra HTTP /primary của Patroni qua host port 18080 và chuyển kết nối đến PostgreSQL host port 25432. Service ưu tiên proxy cùng máy, có danh sách proxy dự phòng trên A/B/C. Mỗi kết nối vẫn sử dụng database và role của đúng miền.',
85:'Cụm PostgreSQL có một primary và hai standby trên A/B/C. Chính sách đã đối chiếu: synchronous_mode=true, synchronous_node_count=1, synchronous_mode_strict=false; khi đủ điều kiện có một standby đồng bộ và một standby bất đồng bộ. Non-strict cho phép primary tiếp tục ghi khi không còn synchronous standby, nên không cam kết RPO bằng 0 trong mọi lỗi. Node quay lại phải theo timeline của primary hiện tại, dùng rewind hoặc reinitialize khi cần.',
89:'Máy A: macOS ARM64, IP Tailscale 100.90.1.98; máy B: Windows, 100.89.119.61; máy C: Windows, 100.93.150.22. Cả ba chạy PostgreSQL/Patroni, HAProxy, Nginx và đủ năm service. Image ứng dụng trên A chạy ARM64; PostgreSQL trên A dùng image amd64 qua lớp tương thích. Vai trò primary thay đổi theo trạng thái cụm, không cố định theo tên máy.',
92:'Owner API đi qua gateway nội bộ, mang shared secret, correlation và deadline hữu hạn. Docker DNS chỉ dùng trong mạng Docker của máy đó; tuyến dự phòng liên máy dùng IP Tailscale và cổng publish. Tailscale mã hóa đường truyền giữa thiết bị, nhưng không thay thế cơ chế phân quyền nội bộ hoặc chứng minh đã có mTLS riêng cho từng service.',
139:'Trang quản trị cung cấp báo cáo vận hành, kiểm vé, đối soát giao dịch và dashboard phân tích doanh thu. Dashboard có tổng doanh thu theo trạng thái, hoàn tiền, số người đặt, cơ cấu phim và xuất CSV. Dữ liệu mẫu quản trị mang định danh riêng, được loại khỏi doanh thu mặc định để tránh nhầm với giao dịch phát sinh.',
140:'Hai cách tổng hợp phục vụ hai mục đích khác nhau: báo cáo vận hành theo ngày suất chiếu dùng projection lịch của Catalog; dashboard phân tích theo ngày tạo booking, quy đổi múi giờ Việt Nam. Doanh thu và hoàn tiền được phân loại theo trạng thái bền vững. Khi đối chiếu hai màn hình phải giữ cùng phạm vi ngày, bộ lọc và tập dữ liệu.',
149:'Booking ghi thay đổi trạng thái và outbox trong cùng transaction. Publisher chỉ đánh dấu outbox SENT sau ACK Kafka; Notification ghi inbox, version và trạng thái delivery trong database của mình. Cơ chế truyền ít nhất một lần đòi hỏi dedup và xử lý lũy đẳng. Gửi SMTP là tác động ngoài transaction SQL: mất kết nối sau khi SMTP chấp nhận vẫn có thể gây gửi lại, vì vậy không tuyên bố exactly-once đối với email.',
161:'Năm database cinema_catalog, cinema_seat, cinema_booking, cinema_payment và cinema_notification có role runtime riêng, không CONNECT chéo miền. Cả năm nằm trong một cụm PostgreSQL HA ba node; service truy cập primary hiện tại qua proxy. Cấu trúc này là database-per-service trên một cụm dùng chung, chưa phải năm cụm lưu trữ vật lý độc lập.',
166:'FK được cưỡng chế trong phạm vi database sở hữu. ID xuyên miền và quan hệ vẽ nét đứt là tham chiếu logic, được kiểm tra qua owner API, snapshot, event version và reconcile. Không dùng JOIN chéo database, dblink/FDW hoặc tài khoản superuser trong runtime để nối lại các miền.',
167:'ERD tổng quát thể hiện các thực thể trung tâm và ranh giới sở hữu. ERD chi tiết bổ sung bảng audit, outbox/inbox, recovery và điều phối. Với Seat, cặp (showtime_id, seat_id) là khóa duy nhất ghép; các ký hiệu trên từng cột không được hiểu là mỗi cột riêng lẻ có tính duy nhất.',
186:'Hồ sơ cutover đã ghi nhận năm database/role, đối chiếu hash trên 23 bảng nguồn và chặn 20 kết nối CONNECT ngoài miền. Hai bảng điều phối sales_operations và sales_barrier được mô tả riêng trong phụ lục. Sau cutover, dữ liệu đang phục vụ là nguồn chính; không khôi phục ngược archive cũ đè lên giao dịch mới.',
190:'Mỗi máy đều có PostgreSQL/Patroni và SQL proxy. Patroni dùng lease trong etcd quorum 2/3 để điều phối primary; etcd dùng Raft cho metadata, còn dữ liệu nghiệp vụ truyền bằng WAL. Client kết nối lại qua proxy và kiểm tra kết quả theo định danh ổn định nếu mất phản hồi ở ranh giới commit.',
191:'Cấu hình non-strict ưu tiên tiếp tục phục vụ khi mất synchronous standby. Khi đủ hai máy còn kết nối, cụm có thể duy trì quorum và điều kiện replication; thời gian hội tụ phụ thuộc lease, mạng, khôi phục kết nối và readiness toàn bộ chuỗi. Khi chỉ còn một máy, etcd không đủ quorum; không coi khả năng một container còn chạy là HA toàn hệ thống.',
202:'Log có cấu trúc và correlation ID hỗ trợ theo dõi một giao dịch qua HTTP và Kafka. Readiness phản ánh phụ thuộc của từng service. Prometheus, Alertmanager, Blackbox và exporter đặt trên A; Grafana chạy native trên Mac. Giám sát hiện tập trung tại A, chưa có HA cho chính tầng quan sát hoặc hệ thống truy vết phân tán tập trung hoàn chỉnh.',
208:'Trang chủ hiển thị phim và suất chiếu có thể bán. Giá và layout phải lấy từ backend; ghế được chọn trên UI chỉ là ý định đến khi Seat xác nhận hold. Ảnh minh họa dưới đây thuộc dữ liệu kiểm thử của lần chụp trước, không dùng làm bằng chứng cho danh mục phim đang chạy tại ngày cập nhật báo cáo.',
212:'Trang quản trị có dashboard doanh thu, cơ cấu đặt vé theo phim, dữ liệu kiểm vé và đối soát. Tổng quan ghế được lấy bằng một request batch thay cho request riêng từng suất; kiểm tra quyền ADMIN và giới hạn tối đa 200 showtime ID vẫn thực hiện ở backend. Ảnh dưới đây được ghi nhận trong lượt kiểm thử trình duyệt ngày 30/11/2026.',
216:'Checkout giữ nguyên luồng chọn phương thức, xác nhận, hủy và hết hạn giữ ghế. Payment xử lý mock theo phạm vi đề tài; trạng thái cuối cùng hiển thị từ backend, không dựa vào kết quả hiển thị phía client. Ảnh minh họa sử dụng giao dịch fixture và không phải giao dịch ngân hàng thật.',
266:'Phụ lục mô tả cấu trúc cốt lõi của năm database theo schema nội miền. Ngoài 23 bảng nghiệp vụ ban đầu, hai bảng sales_operations và sales_barrier phục vụ điều phối khi dữ liệu đã tách. Metadata triển khai/migration không được cộng lẫn vào số bảng nghiệp vụ. Ràng buộc có tên FK chỉ có hiệu lực trong database sở hữu.',
398:'Multihost đang sử dụng năm database riêng. Profile local, integration fixture và archive có cấu hình/volume riêng; không chạy seed hoặc canonical schema lên cụm đang phục vụ để chuẩn bị demo. Mọi thay đổi schema phải qua migration có kiểm soát và đối chiếu dữ liệu, quyền và worker.',
400:'Vận hành hằng ngày qua start-dev.sh; chạy regression trên fixture riêng khi cần sửa mã. Những lệnh thử lỗi chỉ thực hiện theo DEMO.md, sau khi đã kiểm tra cụm đủ ba máy và lưu bằng chứng. Không chạy regression hay restore với DATABASE_URL của dữ liệu đang phục vụ.',
401:'./start-dev.sh',402:'npm run lint --prefix frontend/web',403:'npm run build --prefix frontend/web',404:'npm test --prefix backend',405:'Các biến CINEMA_TEST_DATABASE_URL, CINEMA_TEST_REDIS_URL và CINEMA_TEST_KAFKA_BROKERS phải trỏ vào fixture cô lập.',406:'Không đưa mật khẩu database, Portainer hoặc SMTP vào báo cáo và lịch sử lệnh công khai.',407:'./infra/multihost/demo-20-clients.sh',408:'Lệnh tranh ghế tạo dữ liệu thử, tự hủy hold và khóa tài khoản fixture khi hoàn tất.',409:'Các thao tác stop/start service và host được thực hiện theo checklist trong DEMO.md.',410:'Dùng máy quan sát còn hoạt động để ghi mốc lỗi và kiểm tra booking khi máy thử lỗi vẫn đang tắt.',411:'PowerShell trên Windows cần giữ nguyên byte khi sao lưu dữ liệu; không chuyển binary dump qua text redirection của PowerShell cũ.',412:'Tài liệu thao tác: DEMO.md và docs/MULTIHOST_PLAN.md.',413:'Tích hợp SMTP: infra/multihost/PROVIDERS.md.',414:'Dashboard và đo tối ưu: docs/ADMIN_ANALYTICS.md và docs/PERFORMANCE.md.',415:'Đánh giá hoàn thiện: docs/COMPLETION_REVIEW.md.',416:'Sao lưu và kiểm tra quyền phải hoàn tất trước thay đổi có nguy cơ ảnh hưởng dữ liệu.',417:'Sau thử lỗi, xác nhận 15 instance ready, PostgreSQL streaming và Kafka ISR trở về 3.',
421:'Hồ sơ bàn giao gồm mã nguồn, cấu hình triển khai, migration, tài liệu vận hành và bằng chứng kiểm thử. system-review.md ghi tiến độ; MULTIHOST_PLAN.md ghi cấu hình; DEMO.md quy định kịch bản; các thư mục verification giữ số liệu và lần thử thất bại để truy nguyên.',
425:'C.1. Cấu hình triển khai và giới hạn vận hành',
429:'A, B và C đều chạy Catalog, Seat, Booking/Auth, Payment, Notification cùng PostgreSQL/Patroni, etcd, Redis, Sentinel, Kafka, HAProxy và Nginx. Mỗi host có 12 container trong stack nghiệp vụ và một entry riêng. A bổ sung Portainer và tầng giám sát; đây là các phụ thuộc quản trị cần phân biệt với đường giao dịch.',
432:'URL HTTPS chung được cung cấp bởi Tailscale Services với ba service host. Các client phải được cấp quyền vào tailnet. DNS, chứng thư, firewall, cổng announce và khả năng truy cập từ container đều thuộc checklist triển khai; hostname dịch vụ không đồng nghĩa endpoint công khai cho hệ thống ngân hàng.',
438:'Mỗi service giữ database và role của mình trên primary PostgreSQL đang được Patroni chỉ định; primary có thể ở A, B hoặc C. Hai standby nhận WAL của toàn cụm, vì vậy cả năm database có bản sao trên cả ba máy. Dữ liệu được sao chép để chịu lỗi máy, không phải để service đọc/ghi tự do vào database của miền khác.',
441:'C.5. Quy trình trình diễn và đối chiếu sau sự cố',
443:'DEMO.md hướng dẫn năm kịch bản: tranh ghế, lỗi service, lỗi host, Notification tạm dừng và replay request. Mỗi lần thực hiện cần lưu thời điểm, định danh booking/payment/event, HTTP trước–trong–sau lỗi, vai trò cụm và trạng thái phục hồi. Tắt container, tắt hệ điều hành và partition mạng là các mô hình lỗi khác nhau.',
445:'Phân công dưới đây là đề xuất tổ chức bàn giao theo từng miền, không thay thế lịch sử đóng góp trong Git. Mỗi thành viên cần kèm hợp đồng API, cấu hình, kiểm thử và bằng chứng cho phần việc được xác nhận.'
}
updates[162]=updates.pop(161)
updates[161]='1. Các cơ sở dữ liệu và quyền sở hữu'
erd_note=updates.pop(167)
updates[167]='2. Mô hình quan hệ'
updates[169]='Hình 16. ERD tổng quát: quan hệ nội miền và tham chiếu logic giữa năm database'
updates[189]='Hình 20. PostgreSQL ba node, ba SQL proxy và quorum điều phối'
observation=updates.pop(202)
updates[202]='2. Vòng đời, timeout và khả năng quan sát'
updates[198]='Hệ thống dùng Linux containers trong Docker Desktop trên macOS/Windows; không yêu cầu VM Ubuntu do người vận hành quản lý. Docker Desktop/WSL 2 vẫn sử dụng lớp ảo hóa Linux nội bộ. Client truy cập HTTPS/WSS qua URL chung của Tailscale; kết nối owner API tiếp tục dùng HTTP trong mạng riêng. Một website phục vụ khách hàng và quản trị.'
updates[201]='Mỗi máy có cấu hình riêng ngoài Git và artifact phù hợp kiến trúc CPU. INSTANCE_ID, IP publish, broker advertise, Redis announce và địa chỉ DCS phải đúng host. Frontend artifact có trên cả A/B/C, không phụ thuộc file share hoặc Terminal của máy khác.'
updates[205]='/live phản ánh process; /ready phản ánh phụ thuộc cần thiết. Booking có thể giữ outbox khi Kafka degraded; Seat thiếu Redis không được coi là ready. Metrics gồm HTTP, conflict, retry, độ trễ, outbox, delivery và recovery. Prometheus/Grafana đã được triển khai trên A; trace collector tập trung và HA tầng quan sát chưa được nghiệm thu.'
for i,t in updates.items():setp(i,t)
ps[167].insert_paragraph_before(erd_note)
ps[205].insert_paragraph_before(observation)

# Preserve source paragraphs and structures; rebuild only stale table content.
def table(rows,before=None,replace=None):
 t=doc.add_table(rows=0,cols=len(rows[0]));t.style='Table Grid'
 for row in rows:
  for c,value in zip(t.add_row().cells,row):c.text=str(value)
 if replace is not None:replace.addprevious(t._tbl);replace.getparent().remove(replace)
 elif before is not None:before.addprevious(t._tbl)
 return t
protocols=[['Nguồn → đích','Giao thức / cổng','Vai trò'],['Client → entry A/B/C','HTTPS/WSS 443; Tailscale Services','Một URL riêng trong tailnet'],['HAProxy → Nginx → service','HTTP/JSON, WebSocket; web host 5174','Ưu tiên local, dự phòng hai máy khác'],['Booking → Catalog/Seat/Payment','Owner API HTTP JSON qua gateway:8081','Quote, hold, outcome, refund; secret/deadline'],['Catalog ↔ Seat','HTTP freeze/thaw, journal/barrier','Bảo vệ thay lịch và giữ ghế xuyên database'],['Booking → Notification','Owner API nội bộ / Kafka','Tra cứu delivery; outbox phát sự kiện'],['Service → database owner','PostgreSQL TCP; HAProxy 6432','Role riêng; không replay commit mơ hồ'],['Primary → hai standby','PostgreSQL WAL streaming; host 25432','Sao chép cả năm database'],['HAProxy → Patroni','HTTP /primary; host 18080','Chỉ route primary đủ điều kiện'],['Patroni ↔ etcd','API 2379; peer 2380','Raft, lease; quorum 2/3'],['Ứng dụng → Redis/Sentinel','RESP 16379; Sentinel 26379','Khám phá primary; cache/PubSub hỗ trợ'],['Booking → Kafka → Notification','Kafka 29092; controller 29093','RF3, min ISR2, acks=all; inbox/dedup'],['Catalog → Booking projection','HTTP event feed theo sequence','Watermark/version; nhất quán cuối cùng'],['Notification → SMTP','STARTTLS 587','Email HTML/text; tên hiển thị CineMax'],['Prometheus → metrics/probe','HTTP metrics, Blackbox, exporter','Tầng quan sát hiện đặt trên A']]
table(protocols,replace=ts[5]._tbl)
table([['Tầng','Công nghệ','Triển khai'],['Web','React/Vite, Socket.IO','Một SPA; ba entry HTTPS/WSS'],['Ứng dụng','Node.js/Express, Docker Desktop','15 instance; 5 service trên mỗi máy'],['Mạng','Tailscale Services, Docker DNS','Một TailVIP; local-first và tuyến liên máy'],['Dữ liệu','PostgreSQL 16, Patroni, etcd','5 database/role; 1 primary + 2 standby'],['Cache','Redis, Sentinel','1 primary + 2 replica; 3 Sentinel'],['Sự kiện','Kafka/KafkaJS','3 broker/controller; RF3, min ISR2'],['Biên','HAProxy, Nginx','3 proxy SQL/web; 3 gateway nội bộ'],['Tích hợp','SMTP, Payment mock','SMTP đã kiểm chứng; mock theo phạm vi lựa chọn'],['Quan sát','Prometheus, Grafana, Alertmanager','Tập trung trên A; chưa HA giám sát'],['Kiểm thử','node:test, Playwright, HTTP/SQL harness','Bằng chứng phân biệt theo ngày và mô hình lỗi']],replace=ts[12]._tbl)
ts[4].cell(3,2).text='20 client dùng định danh riêng qua ba Booking: một hold thành công, 19 xung đột; ghế chỉ được giữ một lần.'
ts[4].cell(11,2).text='Thử dừng stack trên A/B/C; đo đến giao dịch mới và đối chiếu mẫu ACK; ghi rõ non-strict và giới hạn partition.'
table([['Profile','Mục đích','Điều kiện'],['Multihost hiện hành','A/B/C, 15 app, 5 database, 3 PG','Nguồn dữ liệu đang phục vụ; dùng start-dev.sh'],['Integration fixture','Regression độc lập','Port/volume/secret riêng; không trỏ vào DB thật'],['Archive local','Đối chiếu và phục hồi có kiểm soát','Không ghi song song hoặc đè lên giao dịch mới']],replace=ts[47]._tbl)
evidence=[['Hồ sơ','Nội dung'],['docs/verification/multihost/startup-rollout-contention.json','20 client: 1 hold thành công, 19 xung đột; 29/11'],['docs/verification/multihost/ha-hosts-summary.json','5 lượt dừng stack; mỗi host có một lượt đạt; giữ cả lượt chưa đạt'],['docs/verification/multihost/entry-failover.json và entry-browser.json','Chuyển entry cùng URL, phiên và WebSocket; 30/11'],['docs/verification/multihost/independent-cutover','5 database, role/CONNECT và đối chiếu dữ liệu'],['docs/verification/complete-rollout','Triển khai đủ 15 instance và fixture quản trị'],['docs/verification/admin-mail-fix','Sửa địa chỉ recipient và gửi lại email booking đã thanh toán'],['docs/verification/performance','Trước/sau tối ưu; trình duyệt; fallback; acceptance'],['docs/verification/completion-review','Đánh giá hạng mục và giới hạn còn lại'],['docs/verification/phase1–phase5','Hồ sơ lịch sử trước mô hình multihost hiện hành'],['docs/report/data-dictionary.json','Cột và ràng buộc dữ liệu đã trích xuất'],['docs/ver2/revision-20261201','Nguồn sơ đồ và kiểm tra báo cáo cập nhật']]
table(evidence,replace=ts[48]._tbl)
config=[['Thành phần','Cấu hình hiện hành','Giới hạn'],['Ứng dụng','3 instance/service; tổng 15','Mất một máy còn hai instance; năng lực phải đo'],['Database','5 database/role trên 3 PG','Chung một cụm HA, chưa tách 5 cluster'],['Patroni/etcd','1 primary + 2 standby; quorum 2/3','Sync 1, non-strict; không cam kết mọi ACK có bản sao'],['Redis/Sentinel','1 primary + 2 replica; quorum 2','Async; Pub/Sub không phải event log bền vững'],['Kafka','3 broker/controller; RF3, min ISR2','Cần ISR đủ điều kiện để ghi acks=all'],['Web/SQL','3 HAProxy, Nginx, entry; một URL','URL riêng tailnet; request đang bay có thể lỗi'],['SMTP/Payment','SMTP thật; Payment mock','Không đồng nhất SMTP accepted với inbox; chưa VNPay thật'],['Quan sát','Prometheus/Grafana/Alertmanager trên A','A mất thì mất dashboard; chưa cảnh báo ra ngoài'],['Backup','Logical dump từng DB, archive cục bộ','Chưa có backup ngoài máy/PITR và phục hồi nguyên cụm được nghiệm thu']]
table(config,replace=ts[49]._tbl);table(protocols,replace=ts[50]._tbl)
table([['Máy / IP Tailscale','Ứng dụng','Hạ tầng'],['A · macOS · 100.90.1.98','Catalog, Seat, Booking/Auth, Payment, Notification','PG/Patroni, etcd, Redis/Sentinel, Kafka, HAProxy/Nginx, entry; thêm giám sát/Portainer'],['B · Windows · 100.89.119.61','Đủ 5 service như A','PG/Patroni, etcd, Redis/Sentinel, Kafka, HAProxy/Nginx, entry'],['C · Windows · 100.93.150.22','Đủ 5 service như A','PG/Patroni, etcd, Redis/Sentinel, Kafka, HAProxy/Nginx, entry']],replace=ts[51]._tbl)
table([['Phép thử','Tiêu chí và nguồn'],['Tranh ghế','1 hold / 20 client; snapshot Seat; startup-rollout-contention.json'],['Service lỗi','Service còn replica phục vụ; giữ bookingId; local-service-fallback.json và DEMO.md'],['Host lỗi','Đối chiếu ACK và giao dịch mới khi host chưa bật lại; ha-hosts-summary.json'],['URL chung','Cùng URL/phiên/WSS khi đổi entry; entry-browser.json'],['Notification dừng','Booking vẫn PAID; Kafka giữ sự kiện; khởi động lại để gửi; quy trình DEMO.md'],['Phục hồi','15 instance ready; PG streaming; Kafka ISR3; giữ nguyên ID'],['Partition / chỉ còn 1 máy','Chưa nghiệm thu; quorum 2/3 không bảo đảm tiếp tục ghi']],replace=ts[52]._tbl)
ts[53].cell(5,2).text='Delivery/lease/dedup, kiểm thử host down/rejoin và bằng chứng.'
# Clarify composite keys without changing schema.
for idx in [43,44]:
 for row in ts[idx].rows:
  if row.cells[0].text in ['showtime_id','seat_id']:
   row.cells[-1].text+=' Khóa ghép theo cặp (showtime_id, seat_id), không duy nhất riêng từng cột.'
# State where data is replicated and why, separately from cross-domain projections.
p=ps[87].insert_paragraph_before('Dữ liệu nào được đặt ở nhiều nơi và vì sao?',style='Heading 3')
table([['Dữ liệu','Nơi có bản sao','Mục đích và cơ chế'],['Năm database nghiệp vụ','PG A/B/C: một primary, hai standby','WAL phục vụ chịu lỗi máy; service chỉ ghi primary qua role riêng'],['Trạng thái điều phối','etcd A/B/C','Raft/quorum 2/3 thống nhất lease và quyền primary'],['Sự kiện và consumer offset','Kafka A/B/C theo assignment','RF3, ISR và ACK để chờ consumer và chịu lỗi broker'],['Cache/khóa hỗ trợ','Redis primary và hai replica','Giảm truy vấn, realtime; replication async, không thay SQL'],['Lịch/giá đã chốt của đơn','Catalog nguồn; snapshot/projection ở Booking','Giữ lịch sử giao dịch và tổng hợp đọc; version/reconcile thay FK xuyên miền'],['Artifact giao diện/cấu hình tuyến','A/B/C','Không phụ thuộc file share; entry khác tiếp nhận khi một máy dừng']],before=ps[87]._p)
ps[87].insert_paragraph_before('Replication giữ bản sao cùng một dữ liệu để chịu lỗi; snapshot và projection là bản đọc có mục đích nghiệp vụ, có thể hội tụ trễ. Năm database riêng không cần một database tổng để đồng bộ: WAL sao chép trong tầng lưu trữ, còn API và sự kiện đồng bộ ý nghĩa nghiệp vụ giữa các miền.')

# Replace embedded figures in place, retaining section layout and user text around them.
image_map={63:'03-architecture',107:'17-admin-activity',163:'04-ownership',168:'16-erd',171:'18-erd-catalog',174:'19-erd-booking',177:'20-erd-seat-payment-notification',188:'05-ha',430:'21-multihost-target'}
for idx,name in image_map.items():
 rid=ps[idx]._p.xpath('.//a:blip/@r:embed')[0];part=doc.part.related_parts[rid];part._blob=(REV/'diagrams'/f'{name}.png').read_bytes()
 if hasattr(part,'_image'):part._image=None
rid=ps[213]._p.xpath('.//a:blip/@r:embed')[0];part=doc.part.related_parts[rid];part._blob=(ROOT/'docs/verification/performance/admin-live.png').read_bytes()
if hasattr(part,'_image'):part._image=None
# Rebuild Part IV around measured multihost evidence and understandable demo procedures.
start=ps[224]._p;end=ps[265]._p
node=start
while node is not end:
 nxt=node.getnext();node.getparent().remove(node);node=nxt
anchor=end
def para(text,style=None):
 p=doc.add_paragraph(text,style=style);anchor.addprevious(p._p);return p
def head(text,level=2):return para(text,f'Heading {level}')
def tbl(rows):return table(rows,before=anchor)
def fig(name,caption):
 p=para('');p.alignment=WD_ALIGN_PARAGRAPH.CENTER
 with Image.open(REV/'diagrams'/f'{name}.png') as im:w,h=im.size
 width=min(15.5,21*w/h)
 p.add_run().add_picture(str(REV/'diagrams'/f'{name}.png'),width=Cm(width))
 p.paragraph_format.keep_with_next=True
 c=para('Hình 0. '+caption);c.alignment=WD_ALIGN_PARAGRAPH.CENTER
 return c
head('PHẦN IV. THỬ NGHIỆM VÀ ĐÁNH GIÁ HỆ THỐNG',1)
head('I. PHƯƠNG PHÁP VÀ PHẠM VI KIỂM CHỨNG')
para('Kết quả dưới đây được tổng hợp từ hồ sơ ngày 29–30/11/2026 trên ba máy vật lý kết nối Tailscale. Không thực hiện thêm thao tác gây lỗi hoặc giao dịch thanh toán trong lần cập nhật báo cáo này. Số đo phản ánh đúng môi trường lab, không được suy rộng thành SLA production.')
para('Bằng chứng gồm phản hồi HTTP, SQL, định danh giao dịch, trạng thái cụm, log và ảnh trình duyệt. Các lượt thử không đạt được giữ cùng lượt đạt. Chỉ số phục hồi được tính theo mốc nghiệp vụ tương ứng; chuyển entry, đọc Catalog và tạo payment mới là những mốc khác nhau.')
tbl([['Nội dung','Kết quả đã ghi nhận','Giới hạn'],['Độ sẵn sàng triển khai','15/15 instance ready tại lượt acceptance','Là ảnh chụp thời điểm, không phải uptime dài hạn'],['Ownership','5 database/role; 20 CONNECT ngoài miền bị chặn','Không đồng nghĩa 5 cluster vật lý'],['Cạnh tranh','20 client qua 3 Booking: 1 HTTP201, 19 HTTP409','Đo tranh hold, không phải 20 thanh toán'],['Dữ liệu mẫu và SMTP','Giao dịch mock PAID; Notification SENT sau sửa recipient','Chưa chứng minh inbox hoặc ngân hàng thật'],['Service fallback','Catalog A dừng, route B/C tiếp tục phục vụ','Chưa thay thế thử đồng thời mọi tổ hợp service'],['Host failure','A/B/C đều có lượt dừng toàn stack đạt','Agent, OS và Tailscale vẫn chạy trong bài thử'],['Entry failure','Đổi entry cùng URL, giữ phiên/WSS','Không phải RTO failover PostgreSQL']])
head('II. BA KỊCH BẢN CHÍNH VÀ CƠ CHẾ PHÂN TÁN')
head('1. Hai mươi client cùng chọn một ghế',3)
para('Mỗi client sử dụng tài khoản và request key riêng, đồng thời gửi yêu cầu giữ cùng một ghế qua các Booking instance A/B/C. Seat kiểm tra barrier, trạng thái và version trong transaction. Kết quả ngày 29/11: một yêu cầu được giữ ghế, 19 yêu cầu xung đột; snapshot chỉ ghi nhận một hold hợp lệ. Script dọn fixture bằng hủy hold và khóa tài khoản thử.')
fig('22-contention','Cạnh tranh một ghế giữa 20 client qua ba Booking instance')
para('Cách demo: kiểm tra đủ ba máy, chạy ./infra/multihost/demo-20-clients.sh, trình bày tổng 1 thành công/19 xung đột và đối chiếu snapshot. Một request key dùng lại chỉ kiểm tra lũy đẳng; bài tranh ghế phải dùng 20 ý định độc lập. Dữ liệu thử không được tính là doanh thu khách hàng.')
head('2. Một đến ba service ngừng hoạt động',3)
para('Dừng Payment A trước khi bấm xác nhận thanh toán; giữ nguyên booking và tiếp tục qua Payment B/C. Có thể mở rộng bằng dừng Catalog A, Seat A và Payment A, hoặc dừng Payment A/B để chỉ còn Payment C. Ba service khác loại dừng trên một máy không giống cả ba replica của một service cùng dừng.')
fig('23-service-failover','Chuyển tuyến ứng dụng khi một Payment instance mất kết nối')
para('Bài kiểm tra local-service-fallback ngày 30/11 đã dừng riêng Catalog A: GET movies qua B mất 3.809 ms; owner API đọc offer qua C mất 264 ms; sau bật lại route về A mất 766 ms. Đây là bằng chứng tuyến dự phòng, chưa phải kết quả cho tổ hợp ba service. Khi response thanh toán bị mất sau commit, truy vấn lại theo bookingId/paymentRef thay vì phát sinh giao dịch mới.')
head('3. Một máy A, B hoặc C ngừng phục vụ',3)
para('Mất một máy đồng thời loại bỏ năm app instance và một thành viên của mỗi tầng hạ tầng. Hai máy còn lại giữ quorum etcd/Kafka; Patroni và Sentinel chuyển vai trò khi cần, gateway chuyển tuyến, URL dịch vụ giữ nguyên. Quá trình có thể phát sinh lỗi tạm thời, reconnect và retry có kiểm soát; không có cam kết mọi request đang bay đều thành công.')
fig('24-host-failover','Quá trình mất một host, hội tụ dịch vụ và tái gia nhập')
para('Hồ sơ ngày 29/11 gồm năm lượt SIGKILL toàn bộ 12 container CineMax trên một host; mỗi host có một lượt đạt, hai lượt trung gian chưa đạt vẫn được lưu. OS, Tailscale và Agent tiếp tục chạy; entry dùng URL chung được bổ sung và kiểm tra riêng sau đó. Vì vậy kết quả này không được gọi là thử cắt điện vật lý hoặc thử toàn host qua URL mới.')
summary=json.loads((ROOT/'docs/verification/multihost/ha-hosts-summary.json').read_text())
rows=[['Host dừng','Đọc Catalog (s)','Tất cả app còn lại ready (s)','Payment mới ACK (s)','Rejoin sau bật (s)']]
for key in ['a','b','c']:
 m=summary['passedTrials'][key]['metrics'];rows.append([key.upper(),*(f'{m[k]/1000:.3f}' for k in ['catalogReadReadyMs','allSurvivorServicesReadyMs','newPaymentAckMs','restoreAndRejoinMs'])])
tbl(rows)
para('Các mốc đọc, ready và payment tính từ lúc bắt đầu thử lỗi; rejoin tính từ khi bật lại stack. Không dùng thời gian hoàn thành payment làm thời gian bầu primary. Mẫu ACK được đối chiếu là một booking CANCELLED/REFUNDED cùng payment, hold đã giải phóng và event ID trong mỗi lượt; không phát hiện mất mẫu này, nhưng chưa đủ để kết luận RPO=0 cho mọi giao dịch đang bay.')
para('Trong bài riêng ngày 30/11, trình duyệt tiếp tục cùng URL/phiên/WebSocket khi chỉ còn một entry: các bước quan sát mất khoảng 18–20 giây. Đây là số đo chuyển entry. Để bảo vệ, cần diễn tập lại mất host kèm entry trong cùng một lượt; máy quan sát phải nằm ngoài host bị tắt và kiểm tra giao dịch mới trước khi bật lại host.')
head('III. CÁC KỊCH BẢN BỔ SUNG')
head('1. Notification dừng nhưng giao dịch không mất sự kiện',3)
para('Dừng cả ba Notification trước thanh toán. Booking vẫn có thể commit trạng thái đã thanh toán và outbox; Kafka giữ sự kiện đến khi consumer hoạt động lại. Khởi động một Notification, kiểm tra inbox/delivery và thư đúng booking. Đây là kịch bản hướng dẫn trong DEMO.md; chưa có biên bản fault injection riêng cho toàn bộ ba Notification trong lần tổng hợp này.')
fig('25-notification-recovery','Tách commit giao dịch và gửi email bằng outbox, Kafka và inbox')
para('Email gồm tên, điện thoại, email, phim và poster, suất chiếu, số ghế/danh sách ghế, tổng tiền, trạng thái thanh toán và mã đặt vé. Trạng thái được làm nổi bật trong HTML; đồng thời có bản text. Lỗi tài khoản quản trị dùng email “admin” đã được sửa bằng ánh xạ recipient quản trị có cấu hình, không thay đổi địa chỉ của khách hàng thường. Một booking PAID đã được gửi lại và ghi nhận SMTP chấp nhận lúc 15:01:17 ngày 30/11/2026.')
head('2. Lũy đẳng và phục hồi giao dịch chưa rõ kết quả',3)
para('Phát lại cùng request tạo booking với cùng tài khoản, payload và idempotency key phải trả cùng bookingId, không sinh thêm hold hoặc payment. Nút bị vô hiệu hóa trên UI chỉ là biện pháp trải nghiệm, chưa chứng minh tính lũy đẳng. Với tiền ở trạng thái chưa rõ, recovery/đối soát phải truy vấn theo định danh và đưa về REVIEW khi chưa đủ bằng chứng; không tự kết luận thanh toán thất bại rồi tạo mới.')
head('IV. TỐI ƯU HIỆU NĂNG VÀ GIAO DIỆN QUẢN TRỊ')
para('Độ trễ liên máy tăng khi Tailscale đi qua relay. Bản tối ưu ưu tiên service và SQL proxy cùng máy, giữ đường dự phòng, sử dụng HTTP keep-alive, điều chỉnh pool, nén nội dung và cache artifact tĩnh. Các quyết định về ghế, giá và tiền vẫn dựa trên nguồn dữ liệu chủ quản; không thêm cache cũ cho giao dịch để đổi lấy số đo đẹp.')
fig('26-local-routing','Ưu tiên local và gộp truy vấn tổng quan ghế của trang quản trị')
tbl([['Endpoint','Median trước (ms)','Median sau (ms)','Nhận xét'],['Health qua URL chung','116','254','Tăng; ảnh hưởng đường mạng/biến động lượt đo'],['Movies','948','328','Giảm 65,4%'],['Showtimes','720','327','Giảm 54,6%'],['Seats','930','104','Giảm 88,8%'],['Admin analytics','476','114','Giảm 76,1%']])
para('Phương pháp: sáu lượt đọc tuần tự sau một lượt làm nóng, cùng client Mac, bốn origin đo song song; mỗi pha ghi nhận 120/120 HTTP200. Đây là microbenchmark đọc, không phải stress test, p95 thanh toán hoặc SLA. Số đo health xấu hơn được giữ nguyên để phản ánh giới hạn phép đo.')
para('Tổng quan 122 suất được gộp thành một request thay cho 122 request ghế. Lượt backend ghi nhận 1.586 ms; trình duyệt ghi nhận dữ liệu quản trị sẵn sàng sau 2.069 ms, không có financial writes. Endpoint batch vẫn trả 401 khi thiếu quyền và 400 với ID không hợp lệ. Tối ưu này giảm fan-out đọc, không thay đổi transaction giữ ghế hoặc tính giá.')
head('V. GIÁM SÁT, SAO LƯU VÀ GIỚI HẠN HA')
fig('27-monitoring','Luồng thu thập metrics và điểm phụ thuộc của tầng giám sát')
para('Prometheus thu metrics/probe, Grafana hiển thị và Alertmanager quản lý cảnh báo. Cấu hình hiện tại tập trung trên A, Alertmanager mới phục vụ dashboard, chưa cấu hình kênh gửi cảnh báo ra ngoài. Khi A mất, nghiệp vụ có thể tiếp tục trên B/C nhưng Portainer và dashboard trên A không còn sử dụng được. Cần client quan sát độc lập để chứng minh lỗi host.')
tbl([['Giới hạn','Tác động','Ưu tiên bổ sung'],['Quorum 2/3','Không bảo đảm ghi khi chỉ còn một máy','Giữ chính sách nhất quán; không ép primary thủ công khi chưa có quy trình'],['Sync non-strict','Có thể ACK khi thiếu bản sao đồng bộ','Đo mất standby/partition; lựa chọn strict theo mục tiêu RPO'],['Một cluster cho 5 DB','Các miền chia sẻ lỗi và tài nguyên lưu trữ','Theo dõi tải; cân nhắc tách cluster khi cần cô lập vật lý'],['Giám sát trên A','Mất quan sát nếu A dừng','Observer độc lập; cảnh báo ngoài cụm; HA giám sát'],['Backup cục bộ từng DB','Chưa có snapshot nhất quán xuyên miền/PITR được nghiệm thu','Backup ngoài máy, WAL archive và diễn tập restore'],['SMTP ngoài SQL transaction','Có khoảng mơ hồ sau khi SMTP chấp nhận','Theo dõi eventId/delivery; không hứa exactly-once email'],['Thử lỗi còn giới hạn','Chưa đủ bằng chứng power loss hoặc network partition','Diễn tập có kiểm soát với ACK journal liên tục']])
head('VI. KẾT LUẬN VÀ HƯỚNG PHÁT TRIỂN')
para('CineMax đã thể hiện tính phân tán ở ba lớp: năm miền nghiệp vụ giao tiếp bằng hợp đồng rõ ràng; dữ liệu và thông điệp được sao chép trên ba máy; giao dịch liên miền được điều phối bằng trạng thái bền vững, outbox/inbox và recovery. Bài tranh ghế chứng minh bất biến tại Seat khi có cạnh tranh; các lượt dừng stack và đổi entry cung cấp bằng chứng phục hồi trong phạm vi đã thử.')
para('Mục tiêu tiếp theo là hoàn thiện hồ sơ nghiệm thu end-to-end qua URL chung khi mất host, thử partition và giao dịch đang bay, diễn tập phục hồi backup/PITR và đưa cảnh báo ra ngoài A. Payment mock được giữ theo phạm vi đề tài. Khi triển khai ngân hàng thật, cần merchant production, endpoint HTTPS công khai và đối soát nghiệp vụ trước khi thay provider.')
doc.add_heading('TÀI LIỆU THAM KHẢO',level=1)
for text in [
'[1] PostgreSQL Global Development Group. PostgreSQL 16 Documentation: Warm Standby. https://www.postgresql.org/docs/16/warm-standby.html',
'[2] Patroni. Replication modes. https://patroni.readthedocs.io/en/latest/replication_modes.html',
'[3] Redis. Redis Sentinel. https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/',
'[4] Apache Software Foundation. Apache Kafka 3.8 Documentation. https://kafka.apache.org/38/documentation/',
'[5] Tailscale. Tailscale Services. https://tailscale.com/docs/features/tailscale-services',
'[6] NGINX. HTTP Upstream Module. https://nginx.org/en/docs/http/ngx_http_upstream_module.html',
'[7] Nhóm thực hiện CineMax. Mã nguồn, MULTIHOST_PLAN.md, DEMO.md và hồ sơ verification ngày 29–30/11/2026. Tài liệu nội bộ dự án.',
'Các tài liệu kỹ thuật trực tuyến được đối chiếu ngày 01/12/2026. Thông số triển khai và kết quả thử nghiệm trong báo cáo lấy từ hồ sơ của dự án; tài liệu nhà cung cấp dùng giải thích cơ chế, không thay thế bằng chứng vận hành.']:
 doc.add_paragraph(text)

# Contents: editable links and page references to actual document bookmarks.
for i in range(10,32):
 if ps[i]._p.getparent() is not None:ps[i]._p.getparent().remove(ps[i]._p)
for i in [0,1,3,7]:ps[i].style='Normal'
headings=[p for p in doc.paragraphs if p.style.name in ['Heading 1','Heading 2','Heading1','Heading2'] and p._p is not ps[9]._p and p.text and p.text!='DANH MỤC THUẬT NGỮ']
# Re-number all figure captions in document order.
caps=[]
for p in doc.paragraphs:
 if re.match(r'^Hình \d+\.',p.text):
  p.text=re.sub(r'^Hình \d+\.',f'Hình {len(caps)+1}.',p.text);p.alignment=WD_ALIGN_PARAGRAPH.CENTER;caps.append(p)
refrecords=[]
def bookmark(p,name,num):
 b=OxmlElement('w:bookmarkStart');b.set(qn('w:id'),str(num));b.set(qn('w:name'),name);p._p.insert(0,b)
 e=OxmlElement('w:bookmarkEnd');e.set(qn('w:id'),str(num));p._p.append(e)
def entry(p,name,label,anchor_el):
 x=doc.add_paragraph();anchor_el.addprevious(x._p);x.paragraph_format.line_spacing=1.0;x.paragraph_format.space_after=Pt(3)
 x.paragraph_format.tab_stops.add_tab_stop(Cm(15),WD_ALIGN_PARAGRAPH.RIGHT if False else 2,1)
 link=OxmlElement('w:hyperlink');link.set(qn('w:anchor'),name);r=OxmlElement('w:r');t=OxmlElement('w:t');t.text=label;r.append(t);link.append(r);x._p.append(link);x.add_run('\t')
 field=OxmlElement('w:fldSimple');field.set(qn('w:instr'),f' PAGEREF {name} \\h ');r=OxmlElement('w:r');t=OxmlElement('w:t');t.text='1';r.append(t);field.append(r);x._p.append(field)
 refrecords.append({'bookmark':name,'text':p.text,'kind':'figure' if p in caps else 'heading'})
for n,p in enumerate(headings,2000):
 name=f'cmx_h_{n}';bookmark(p,name,n);entry(p,name,p.text,ps[32]._p)
p=doc.add_paragraph('DANH MỤC HÌNH');p.runs[0].bold=True;ps[32]._p.addprevious(p._p);p.paragraph_format.page_break_before=True
for n,p in enumerate(caps,3000):
 name=f'cmx_f_{n}';bookmark(p,name,n);entry(p,name,p.text,ps[32]._p)
# Remove inherited empty forced pages; section breaks remain intact.
for p in list(doc.paragraphs):
 if p._p is ps[6]._p:continue
 if not p.text.strip() and not p._p.xpath('.//w:drawing | .//w:sectPr') and (p._p.xpath('.//w:pageBreakBefore') or p._p.xpath('.//w:br[@w:type="page"]')):
  p._p.getparent().remove(p._p)
# Metadata and complete typography, including table cells, headers and field results.
for st in doc.styles:
 if hasattr(st,'font'):
  st.font.name=FONT;st.font.size=Pt(14)
for r in doc._element.xpath('.//w:r'):
 pr=r.find(qn('w:rPr'))
 if pr is None:pr=OxmlElement('w:rPr');r.insert(0,pr)
 rf=pr.find(qn('w:rFonts'))
 if rf is None:rf=OxmlElement('w:rFonts');pr.append(rf)
 for name in ['ascii','hAnsi','eastAsia','cs']:rf.set(qn('w:'+name),FONT)
 for name in ['sz','szCs']:
  x=pr.find(qn('w:'+name))
  if x is None:x=OxmlElement('w:'+name);pr.append(x)
  x.set(qn('w:val'),'28')
for p in doc.paragraphs:
 p.paragraph_format.space_after=Pt(6)
 if p.style.name.startswith('Heading'):
  p.paragraph_format.keep_with_next=True
  if p.style.name in ['Heading 1','Heading1']:p.paragraph_format.page_break_before=True
 elif not p._p.xpath('.//w:drawing') and not p._p.xpath('.//w:fldSimple'):
  p.paragraph_format.line_spacing=1.35
for t in doc.tables:
 for n,row in enumerate(t.rows):
  pr=row._tr.get_or_add_trPr();pr.append(OxmlElement('w:cantSplit'))
  if n==0:pr.append(OxmlElement('w:tblHeader'))
  for c in row.cells:
   for p in c.paragraphs:
    p.paragraph_format.line_spacing=1.0;p.paragraph_format.space_after=Pt(3)
    if n==0:
     for r in p.runs:r.bold=True
# Consecutive landscape plates need no intervening empty portrait page.
for p in list(doc.paragraphs):
 if p.text.strip() or not p._p.xpath('./w:pPr/w:sectPr') or p._p.xpath('.//w:drawing'):continue
 previous=p._p.getprevious()
 if previous is not None and previous.xpath('./w:pPr/w:sectPr/w:pgSz[@w:orient="landscape"]'):
  p._p.getparent().remove(p._p)
# Normalize header/footer direct formatting and hide the cover page number.
doc.sections[0].different_first_page_header_footer=True
for section in doc.sections:
 for part in [section.header,section.footer,section.first_page_header,section.first_page_footer]:
  for p in part.paragraphs:
   for r in p.runs:r.font.name=FONT;r.font.size=Pt(14)

# Fit every image to its actual section, preserving aspect ratio after replacement.
section=[];chunks=[]
for p in doc.paragraphs:
 section.append(p)
 sp=p._p.find('./'+qn('w:pPr')+'/'+qn('w:sectPr'))
 if sp is not None:chunks.append((section,sp));section=[]
chunks.append((section,doc._element.body.sectPr))
for group,sp in chunks:
 size=sp.find(qn('w:pgSz'));m=sp.find(qn('w:pgMar'))
 pw=int(size.get(qn('w:w'),'11906'));ph=int(size.get(qn('w:h'),'16838'))
 left=int(m.get(qn('w:left'),'1701'));right=int(m.get(qn('w:right'),'1134'));top=int(m.get(qn('w:top'),'1134'));bottom=int(m.get(qn('w:bottom'),'1134'))
 maxw=(pw-left-right)*635;maxh=(ph-top-bottom-1600)*635
 for p in group:
  for inline in p._p.xpath('.//wp:inline'):
   blip=inline.xpath('.//a:blip')[0];part=doc.part.related_parts[blip.get(qn('r:embed'))]
   import io
   with Image.open(io.BytesIO(part.blob)) as im:w,h=im.size
   width=min(maxw,maxh*w/h);height=width*h/w
   for e in inline.xpath('./wp:extent | .//a:xfrm/a:ext'):
    e.set('cx',str(int(width)));e.set('cy',str(int(height)))
  if p._p.xpath('.//w:drawing'):p.paragraph_format.keep_with_next=True
# Neutral ownership metadata; maintain original cover names.
props=doc.core_properties;props.author='Nhóm thực hiện đề tài CineMax';props.last_modified_by=props.author;props.title='CineMax — Báo cáo tổng kết phiên bản 2';props.subject='Hệ thống đặt vé phân tán trên ba máy';props.comments='';props.keywords='CineMax, hệ thống phân tán, multihost, PostgreSQL HA';props.modified=datetime(2026,12,1,tzinfo=timezone.utc)
update=doc.settings.element.find(qn('w:updateFields'))
if update is None:update=OxmlElement('w:updateFields');doc.settings.element.append(update)
update.set(qn('w:val'),'true')
doc.save(OUT)
(REV/'page-references.json').write_text(json.dumps(refrecords,ensure_ascii=False,indent=2))
print(json.dumps({'output':str(OUT),'paragraphs':len(doc.paragraphs),'tables':len(doc.tables),'figures':len(caps),'sourceSha256':hashlib.sha256(SOURCE.read_bytes()).hexdigest()},ensure_ascii=False))
