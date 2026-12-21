"""Revise a copy of the user-edited Word source; never modify the source document."""
from pathlib import Path
from datetime import datetime, timezone
from copy import deepcopy
import json, hashlib, re, shutil
from docx import Document
from docx.shared import Pt, Cm
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from PIL import Image

ROOT=Path(__file__).resolve().parents[2]
SRC=ROOT/'BaoCaoTongKet.docx';OUT=ROOT/'BaoCaoTongKetVer2.docx'
manifest=json.loads((ROOT/'docs/ver2/source-manifest.json').read_text())
assert hashlib.sha256(SRC.read_bytes()).hexdigest()==manifest['sourceSha256'][SRC.name], 'Original Word changed during generation; inspect before rebuilding.'
shutil.copy2(SRC,OUT)
doc=Document(OUT);paras=list(doc.paragraphs);tables=list(doc.tables)
FONT='Times New Roman'

def fmt(run,bold=None):
 run.font.name=FONT;run.font.size=Pt(14)
 if bold is not None:run.bold=bold
 pr=run._element.get_or_add_rPr();rf=pr.rFonts
 if rf is None:rf=OxmlElement('w:rFonts');pr.insert(0,rf)
 for key in ['ascii','hAnsi','eastAsia','cs']:rf.set(qn('w:'+key),FONT)
 for key in ['w:sz','w:szCs']:
  el=pr.find(qn(key))
  if el is None:el=OxmlElement(key);pr.append(el)
  el.set(qn('w:val'),'28')
 return run

def setp(i,text):
 p=paras[i];p.text=text
 for r in p.runs:fmt(r)
 return p

def newp(text,style=None,before=None):
 p=doc.add_paragraph(text,style=style)
 for r in p.runs:fmt(r)
 if before is not None:before._p.addprevious(p._p)
 return p

def maketable(rows,before=None,replace=None):
 t=doc.add_table(rows=0,cols=len(rows[0]));t.style='Table Grid'
 for i,row in enumerate(rows):
  cells=t.add_row().cells
  for c,value in zip(cells,row):
   c.text=value
   for p in c.paragraphs:
    p.paragraph_format.space_after=Pt(3);p.paragraph_format.line_spacing=1.15
    for r in p.runs:fmt(r,i==0)
   if i==0:
    shade=OxmlElement('w:shd');shade.set(qn('w:fill'),'E8EEF6');c._tc.get_or_add_tcPr().append(shade)
  trpr=t.rows[i]._tr.get_or_add_trPr();trpr.append(OxmlElement('w:cantSplit'))
  if i==0:trpr.append(OxmlElement('w:tblHeader'))
 if replace is not None:replace._tbl.addprevious(t._tbl);replace._tbl.getparent().remove(replace._tbl)
 elif before is not None:before._p.addprevious(t._tbl)
 return t

updates={
3:'ĐỀ TÀI: HỆ THỐNG QUẢN LÝ RẠP VÀ ĐẶT VÉ XEM PHIM CINEMAX — PHIÊN BẢN 2',
26:'7. Phụ lục C. Triển khai đa máy qua Tailscale và vận hành năm database độc lập.',
33:'CineMax Ver2 triển khai trên ba máy vật lý: Mac A, Windows B và Windows C, kết nối qua Tailscale. Năm service có hai instance trên các máy khác nhau; mỗi service dùng database và role riêng. PostgreSQL primary/standby trên B/C sao chép cả năm database. Giao diện khách hàng và quản trị tiếp tục dùng một website thống nhất.',
34:'Phạm vi kiến trúc Ver2 được xác lập theo cấu hình đa máy và năm database độc lập do chủ dự án yêu cầu coi là đã hoàn thiện. Các thông số địa chỉ, phân vai và cơ chế được trình bày như baseline của phiên bản này. Báo cáo giữ số đo có nguồn từ các checkpoint trước và ghi rõ môi trường đo; không chuyển chúng thành kết quả nghiệm thu Tailscale hoặc tự bổ sung RTO/RPO khi chưa có biên bản.',
57:'Kiến trúc mức cao CineMax Ver2 gồm tầng truy cập web, năm service nghiệp vụ có replica, tầng lưu trữ theo miền và các cụm điều phối/thông điệp. Các thành phần được phân bố trên ba máy qua tailnet. Thiết kế tập trung bảo vệ bất biến ghế, tính lũy đẳng của tiền và khả năng phục hồi khi một tiến trình hoặc một máy gặp sự cố.',
59:'Hình 3. HLD Ver2: năm service, năm database và giao tiếp trên ba máy qua Tailscale',
60:'Các tầng chức năng, vị trí triển khai và giao thức được xác định như sau:',
61:'Tầng client: React SPA phục vụ khách hàng và ADMIN; request HTTP/JSON và Socket.IO/WebSocket đi qua edge B hoặc C. Một phiên truy cập giữ cùng origin cho web, API và checkout. Tailscale tạo mạng riêng giữa thiết bị; không tự thay thế việc publish cổng hoặc cấu hình proxy.',
62:'Tầng biên: mỗi Windows B/C chạy một HAProxy và một Nginx, phục vụ cùng frontend artifact. Hai endpoint web là http://100.89.119.61:5174 và http://100.91.49.103:5174. HAProxy định tuyến tới Nginx còn phục vụ; Nginx phân phối API tới replica. Chưa có VIP hoặc cơ chế tự chuyển một URL trình duyệt khi edge giữ địa chỉ đó dừng.',
63:'Tầng nghiệp vụ gồm năm service Node.js/Express và mười instance: Catalog A/B, Booking/Auth B/C, Seat B/C, Payment B/C, Notification A/C. Các instance dùng định danh riêng, không dùng bộ nhớ cục bộ làm nguồn quyết định giao dịch.',
64:'Seat Service, cổng container 4001, quản lý AVAILABLE/HELD/BOOKED, hold có hạn và realtime. Trạng thái ghế, hold và sales barrier được lưu trong cinema_seat. Redis hỗ trợ khóa, cache và Pub/Sub; SQL transaction, version và ràng buộc tại Seat bảo vệ tính đúng đắn cuối cùng.',
65:'Booking/Auth, cổng container 4003, điều phối quote, hold, payment, vé và recovery; lưu tài khoản, đơn, snapshot, projection và outbox trong cinema_booking. Trạng thái đơn và ý định phát sự kiện commit cùng transaction; worker phát lại có định danh để xử lý response bị mất.',
66:'Payment Service, cổng container 4004, sở hữu cinema_payment, một payment/booking, audit và refund/review. Giao tiếp với Booking qua owner API. Provider hiện được giữ là mock để demo; adapter VNPay có trong mã nguồn nhưng không được suy thành merchant ngân hàng đã nghiệm thu.',
67:'Catalog Service, cổng container 4006, sở hữu cinema_catalog, quản lý phim, phòng, suất, quote và event feed. Quote có priceVersion/expiry. Khi sửa dữ liệu bán, Catalog ghi sales journal và phối hợp với Seat bằng hàng rào bán bền vững.',
68:'Notification Service, cổng container 4005, chạy trên A/C trong cùng Kafka consumer group, lưu inbox, aggregate version, delivery và lỗi trong cinema_notification. Dedup/lease giúp hai instance không tạo tác động nghiệp vụ lặp. SMTP adapter chỉ gửi thật khi được cấu hình và kiểm chứng.',
69:'Tầng kết nối và tích hợp ngoài:',
70:'Tailscale cấp địa chỉ riêng cho A/B/C và vận chuyển traffic giữa các máy. Các dịch vụ vẫn dùng HTTP JSON, PostgreSQL wire protocol, RESP và Kafka protocol trên địa chỉ tailnet được publish/announce. Đường direct hay relay phải được ghi nhận khi đo độ trễ.',
71:'Fraud API (FastAPI/XGBoost) là thành phần mở rộng tùy chọn ngoài lõi năm service; không dùng sự hiện diện của mô hình trong sơ đồ để suy rằng cơ chế chống gian lận đã được tích hợp và nghiệm thu trong giao dịch chính.',
72:'SMTP và VNPay là các tích hợp ngoài có trạng thái cấu hình riêng. Việc hoàn thiện multihost và database không tự hoàn thiện merchant, IPN/refund thật hoặc gửi email khách hàng.',
73:'Tầng dữ liệu và thông điệp:',
74:'Redis gồm một primary và hai replica trên A/B/C, đi cùng ba Sentinel quorum 2. Client khám phá primary qua Sentinel. Replica announce IP Tailscale và cổng host 16379; Sentinel dùng 26379. Replication bất đồng bộ có thể mất cache/khóa đã ACK, nên không dùng Redis thay thế Seat database.',
75:'Kafka gồm ba broker/controller, mỗi máy một node; topic nghiệp vụ có replication factor 3, min.insync.replicas 2 và producer acks=all. Controller quorum thống nhất metadata; từng partition có leader riêng. Outbox/inbox bảo vệ ứng dụng trước việc truyền lại hoặc gián đoạn broker.',
76:'Migration job dùng quyền đặc biệt, quản lý phiên bản/ledger theo từng database và chỉ chạy tại một điểm điều phối sau khi PostgreSQL sẵn sàng. Năm database phải được tạo/khôi phục trước khi mở worker. Runtime chỉ nhận URL role của miền mình; không chạy lại canonical public schema như migration chung của năm database.',
77:'Cụm PostgreSQL HA và điều phối:',
78:'Hai HAProxy SQL trên B/C công bố cổng 6432, kiểm tra HTTP /primary của Patroni qua cổng host 18080 và route tới PostgreSQL host port 25432. Client có danh sách cả hai proxy; proxy còn sống không đòi hỏi đổi vai trò service hoặc cấp quyền truy cập chéo database.',
79:'Primary PostgreSQL tiếp nhận giao dịch của cả năm database với ranh giới quyền theo role. Patroni duy trì quyền primary qua lease trong etcd A/B/C. etcd dùng Raft cho dữ liệu điều phối; PostgreSQL sao chép dữ liệu nghiệp vụ bằng WAL, không dùng Raft để đồng thuận từng câu SQL.',
80:'Standby PostgreSQL trên máy còn lại nhận WAL cho cả năm database; có thể được Patroni promote khi đủ điều kiện an toàn. Baseline hai node dùng synchronous_mode=true và synchronous_mode_strict=false. Khi không còn standby đủ điều kiện, primary có thể tiếp tục ghi đơn lẻ; không cam kết mọi ACK luôn có bản sao. Node trở lại theo primary mới, dùng rewind hoặc reinitialize khi cần.',
81:'Quy ước trong sơ đồ Ver2:',
82:'Nét liền biểu diễn kết nối nghiệp vụ/replication; nhãn mũi tên nêu giao thức. Nét đứt biểu diễn tích hợp tùy chọn hoặc ranh giới điều phối; không mặc định có cam kết zero downtime.',
83:'Tên database biểu thị kho riêng theo miền; schema bên trong database vẫn có thể giữ tên catalog/booking/seat/payment/notification. Năm database độc lập về namespace/quyền không đồng nghĩa năm cluster PostgreSQL vật lý độc lập.',
84:'Phân vai tailnet: A là Mac 100.90.1.98; B là Windows 100.89.119.61; C là Windows 100.91.49.103. A không chạy PostgreSQL trong baseline Ver2; B/C chạy cùng kiến trúc amd64 và sao chép toàn bộ cụm dữ liệu.',
87:'Owner API truyền shared secret, correlation và deadline hữu hạn. Hai proxy internal B/C cung cấp đường tới cả hai instance mỗi service. Liên máy dùng IP Tailscale/cổng host; Docker DNS chỉ dùng được trong mạng Docker local. VPN mã hóa đường truyền không đồng nghĩa đã có mTLS hay danh tính độc lập cho từng service.',
100:'Với năm database riêng, advisory lock catalog:sales trong Catalog không thể đồng bộ với khóa cùng tên trong Seat. Ver2 dùng sales journal trong cinema_catalog và sales barrier trong cinema_seat: Catalog ghi PENDING, yêu cầu Seat chặn hold mới, kiểm tra guard rồi commit thay đổi cùng trạng thái operation.',
101:'Seat kiểm tra barrier trong chính transaction ghi hold, dưới khóa cục bộ của Seat. Chỉ mở lại khi Catalog chứng minh COMMITTED hoặc ABORTED. Recovery bỏ qua operation đang bị transaction giữ row lock; không lấy việc hết TTL làm căn cứ mở bán khi kết quả chưa rõ. Callback/owner API có deadline để tránh vòng chờ và chiếm hết pool.',
108:'3. Booking gọi Seat giữ từng ghế, truyền quote và stable request key. Seat kiểm tra barrier, version và expiry trong giao thức tạo hold; quote cũ hoặc operation sửa lịch chưa xác định được kết quả làm request bị từ chối có kiểm soát.',
157:'Ver2 sử dụng năm database: cinema_catalog, cinema_seat, cinema_booking, cinema_payment và cinema_notification. Mỗi service có role riêng, chỉ được CONNECT và thao tác trong database của mình. Hai PostgreSQL/Patroni B/C sao chép cả năm database; giao tiếp liên miền qua owner API hoặc sự kiện, không JOIN chéo, dblink/FDW hay superuser trong runtime.',
159:'Hình 15. Năm database độc lập, role riêng và các hợp đồng liên miền',
161:'Trong mỗi database, schema nội miền và FK nội miền được giữ. Role runtime có DML/sequence cần thiết, không có DDL hoặc CONNECT tới database khác. Migration ledger và import marker nằm tại database tương ứng. ID liên miền, snapshot, event version và reconcile thay thế FK/JOIN xuyên database.',
165:'Quan hệ nét đứt trong ERD là tham chiếu logic xuyên database, không phải FK cưỡng chế. Booking lưu showtimeId và snapshot; Payment lưu bookingId và kiểm tra ngữ cảnh qua Booking API; Notification nhận eventId/bookingId qua Kafka. Tính nhất quán liên miền được bảo vệ bằng giao thức ứng dụng, không bằng việc bỏ FK đơn thuần.',
179:'Migration Ver2 chạy một migrator có ledger cho từng database. Canonical schema public của cấu hình legacy chỉ dùng tại bước chuẩn bị/import đã kiểm soát, không chạy vào từng database để nhân bản toàn bộ bảng. Runtime khởi động nhiều replica không được tự tranh DDL hoặc dùng URL quản trị chung.',
180:'Chuyển đổi thực hiện trong maintenance: chặn ghi mới, drain request, dừng writer/worker nguồn, snapshot năm database, restore logic, kiểm tra count/hash/sequence/ACL rồi mở target. Nếu PostgreSQL nguồn khác kiến trúc target phải dump/restore logic, không copy data directory hoặc raw WAL chéo kiến trúc.',
181:'Các lượt backup/restore trước đây là bằng chứng cho công cụ ở môi trường đã ghi nhận, không thay thế đối chiếu cutover đa máy. Mốc mở ghi target phải được lưu; sau mốc đó không chuyển ngược sang archive cũ và bỏ lại giao dịch mới. Rollback phải có reverse migration hoặc phục hồi dữ liệu mới nhất trong maintenance.',
184:'Hình 20. PostgreSQL B/C, hai SQL proxy và DCS ba thành viên trên tailnet',
185:'Hai PostgreSQL ở B/C có cùng kiến trúc và phiên bản; cả hai giữ cả năm database. Hai HAProxy SQL làm endpoint dự phòng, client chuyển lúc lấy kết nối; không tự phát lại transaction hoặc COMMIT đã mất response. Ba etcd ở ba máy duy trì quorum 2/3 cho quyền primary.',
186:'Baseline Ver2 dùng synchronous_mode=true, synchronous_mode_strict=false. Khi có synchronous standby, commit chờ theo cấu hình PostgreSQL; lúc thiếu standby Patroni có thể cho ghi đơn lẻ. Tính khả dụng và độ bền phải được đánh giá cùng trạng thái /sync và replication tại thời điểm lỗi. Không áp số đo hoặc bảo đảm của profile strict cũ cho baseline này.',
187:'Timeout commit luôn là kết quả mơ hồ, cần tra stable ID trước bù trừ. Docker Desktop chưa có watchdog/fencing được nghiệm thu; fail-stop host và network partition là hai phạm vi lỗi khác nhau. Chưa cam kết mọi trường hợp mất mạng, thiếu quorum hoặc mất hai PostgreSQL đều tiếp tục phục vụ và không mất dữ liệu.',
189:'Phụ lục A kế thừa 23 bảng/198 cột cốt lõi từ catalog PostgreSQL của checkpoint ownership. Ver2 bổ sung hai bảng điều phối sales_operations và sales_barrier cho biên database độc lập; phụ lục bổ sung mô tả riêng, không cộng các bảng quản trị import/deployment vào số bảng nghiệp vụ. Tên schema ở phụ lục được hiểu trong database owner tương ứng.',
193:'Năm service vẫn dùng Linux containers trong Docker Desktop của macOS/Windows, không tạo VM Ubuntu riêng do người vận hành quản lý; Docker Desktop/WSL 2 vẫn có lớp Linux ảo hóa nội bộ. Web/API lab dùng HTTP/WebSocket trong tailnet; điều này không thay chứng chỉ HTTPS hay cấu hình public merchant. Không phát triển app mobile hoặc POS riêng.',
196:'Mỗi máy có file cấu hình riêng ngoài Git và cùng phiên bản artifact đã kiểm tra. NODE/INSTANCE_ID, IP publish, broker advertise, Redis announce và địa chỉ DCS phải đúng máy. Các service dùng IP Tailscale/cổng host liên máy; Docker DNS chỉ có ý nghĩa trong compose local. Hai Windows giữ frontend artifact độc lập với file share/Terminal Mac.',
221:'Phần kiểm thử phân biệt hai lớp: kết quả regression và fault injection đã có ở checkpoint trước, và ma trận nghiệm thu đa máy Ver2. Cấu hình ba máy/năm database được coi là baseline hoàn thiện theo phạm vi chốt của chủ dự án; số đo đa máy chỉ được điền từ log/biên bản thực tế.',
222:'Các số liệu định lượng kế thừa bên dưới được đo trên một Mac với Docker Desktop, VM Docker khoảng 3,8 GiB và workload chia sẻ tài nguyên. Môi trường Ver2 là Mac A và hai Windows B/C qua Tailscale, có đường direct hoặc relay và độ trễ khác. Không dùng p95/RTO cũ làm số đo của tailnet.',
223:'Công cụ kiểm chứng gồm node:test, Playwright, harness HTTP/WebSocket, SQL và Docker Compose; đa máy cần thêm tailscale status/ping, log từng host và ACK journal ở client ngoài máy bị lỗi. Không tạo bảng kết quả pass hoặc thời gian phục hồi mới chỉ từ việc đã hoàn thiện cấu hình.',
226:'3. Kết quả regression kế thừa trước triển khai đa máy',
230:'4. Kết quả cô lập lỗi trên checkpoint một host',
233:'Danh tính container/restart trong bài cũ chỉ phản ánh thời điểm đo trên máy chia sẻ. Không dùng trạng thái này làm chứng cứ máy A/B/C hiện không restart hoặc workload khác không bị ảnh hưởng. Nghiệm thu Ver2 cần log độc lập của từng host và mốc lỗi được ghi từ client ngoài host đó.',
234:'5. Cạnh tranh và replica — kết quả checkpoint trước',
238:'6. PostgreSQL failover — số đo lịch sử và giới hạn áp dụng',
240:'Các lượt lịch sử đạt mục tiêu RTO ≤30 giây trong cấu hình được thử. Strict standby loss không trả ACK trong cửa sổ quan sát khoảng 3 giây. Đây không phải kết quả của baseline hai node non-strict Ver2. Nguồn gốc được giữ ở docs/verification/phase4/continuous1 và continuous2.',
242:'Bốn lượt lịch sử không thiếu ID trong tập ACK được so sánh; chúng không chứng minh RPO=0 cho async/non-strict hoặc mọi lỗi. Khi đo Ver2 phải lưu mode replication, synchronous standby, đường truyền và ID đã ACK trước failover. Không suy việc tắt một container ở một host thành mất toàn bộ host.',
245:'7. Ownership và hợp đồng — bằng chứng kế thừa',
246:'Checkpoint schema ownership trước đây có 40 phép SELECT/DELETE chéo miền bị từ chối và luồng đặt–thanh toán–hủy–hoàn đạt. Với năm database riêng của Ver2, tiêu chí bổ sung là current_database đúng, 20 kết nối CONNECT chéo owner bị chặn và giao thức journal/barrier vẫn bảo vệ sửa lịch–giữ ghế. Không coi 40 phép kiểm tra schema cũ là 20 kết nối database đã đo mới.',
249:'8. Đánh giá cấu hình Ver2, bằng chứng kế thừa và giới hạn',
253:'CineMax Ver2 phân bố năm service thành mười instance trên ba máy qua Tailscale và giữ năm database độc lập theo owner trên cụm PostgreSQL B/C. Tính phân tán nằm ở điều phối nhiều service, ownership, replication, outbox/inbox và phục hồi định danh bền vững. Hai endpoint web là đường dự phòng riêng; không đồng nghĩa một URL tự chuyển hoặc chịu được mọi network partition.',
254:'2. Công việc ưu tiên sau cấu hình Ver2',
258:'Phụ lục giữ cấu trúc bảng cốt lõi và FK nội miền. Các tên booking.*, catalog.*, seat.*, payment.* và notification.* lần lượt thuộc database cinema_booking, cinema_catalog, cinema_seat, cinema_payment và cinema_notification. Hai bảng điều phối được bổ sung ở cuối phụ lục; schema có cùng tên ở các DB không biến chúng trở lại một database chung.',
383:'B.1. Phân biệt profile và dữ liệu',
385:'Profile local cinema-live, fixture và multihost phải dùng cấu hình/volume riêng. Không thay dữ liệu đang phục vụ bằng seed để demo đạt. Các script init đang có trong repository phải tương ứng baseline năm database trước khi áp dụng; bootstrap một DB/năm schema của checkpoint cũ không đại diện kiến trúc Ver2.',
386:'B.2. Lệnh regression và trình tự vận hành',
387:'Các lệnh sau là regression fixture trên môi trường riêng, không phải lệnh deploy ba máy. Kiểm tra port còn trống trước chạy, vì một số port fixture trùng cổng publish của multihost:',
398:'Các URI trên chỉ dùng cho fixture. Không trỏ chúng vào database thật. Mã lệnh Bash/macOS cần wrapper tương ứng khi chạy PowerShell; mọi thao tác binary backup phải giữ nguyên byte, không qua text redirection của PowerShell cũ.',
405:'B.3. Chỉ mục bằng chứng và phiên bản tài liệu',
407:'B.4. Quy tắc contributor khi đóng góp',
408:'system-review.md là nhật ký thay đổi; MULTIHOST_PLAN.md và README profile ghi cấu hình kỹ thuật. Ver2 này mô tả baseline ba máy/năm database do chủ dự án chốt; nếu code/profile còn snapshot một DB/năm schema thì phải cập nhật và kiểm chứng theo baseline trước deploy, không dùng tài liệu làm bằng chứng runtime đã được đo.',
410:'PHỤ LỤC C. TRIỂN KHAI ĐA MÁY QUA TAILSCALE VÀ VẬN HÀNH NĂM DATABASE',
411:'C.1. Baseline cấu hình và giới hạn nghiệm thu',
412:'Phạm vi Ver2 coi cấu hình đa máy và năm database độc lập đã hoàn thiện theo xác nhận của chủ dự án. A/B/C dùng Tailscale; PostgreSQL chỉ ở B/C. Các bảng dưới đây phân biệt cấu hình, phép thử cần lưu bằng chứng và phạm vi chưa cam kết; không chuyển số đo single-host thành số đo multihost.',
414:'C.2. Phân bố theo máy và mạng riêng',
415:'Mac A (100.90.1.98) chạy Catalog/Notification; Windows B (100.89.119.61) chạy Catalog/Booking/Seat/Payment; Windows C (100.91.49.103) chạy Booking/Seat/Payment/Notification. Mỗi máy có một etcd, Kafka broker/controller, Redis và Sentinel. B/C giữ PostgreSQL, Nginx và HAProxy. Tắt một host chỉ để lại một instance cho một số service, nên cần kiểm tra đủ năng lực còn lại.',
417:'Hình 25. Phân bố Ver2 trên Mac A và Windows B/C qua Tailscale',
418:'Hai endpoint HTTP/WebSocket B/C không có VIP hoặc một hostname tự chuyển. Tailscale chỉ cung cấp đường kết nối và nhận dạng thiết bị; tên của máy B vẫn chỉ B khi B tắt. Trước demo phải kiểm tra quyền truy cập tailnet, firewall, route từ container, direct/relay và frontend callback origin. Không mặc định VPN thay TLS/mTLS hoặc biến mọi cổng thành truy cập được.',
420:'C.3. Dự phòng dữ liệu và cơ chế điều phối',
423:'C.4. Database độc lập và hàng rào bán',
424:'Catalog, Seat, Booking/Auth, Payment và Notification lần lượt sở hữu năm database riêng. Primary B/C đang có quyền ghi phục vụ cả năm DB; standby nhận WAL cả cụm. Role không CONNECT ngoài miền. Đây là database-per-service trên một cụm HA, không phải database đặt bắt buộc cùng máy service.',
425:'Catalog sales journal và Seat sales barrier thay advisory lock xuyên database. Operation PENDING chưa có kết quả terminal không được tự mở bán. Seat khóa và kiểm tra barrier trong transaction tạo hold; Catalog commit dữ liệu cùng trạng thái operation. Recovery giữ an toàn khi lỗi mơ hồ và chỉ mở khi có kết quả COMMITTED/ABORTED hợp lệ.',
426:'Cutover hoặc restore phải giữ journal/barrier, sequence, outbox/inbox, projection và role. Khi cấu hình failover thay đổi, phải kiểm tra lại quyền CONNECT, pool, quote version và callback theo stable ID. Không mở worker nguồn/đích ghi song song hoặc chuyển ngược về archive cũ sau khi target đã có giao dịch mới.',
427:'C.5. Kịch bản nghiệm thu đa máy và hồ sơ cần lưu',
429:'Hồ sơ mỗi phép thử gồm host/instance/version, mode replication, mốc lỗi, HTTP lỗi/thành công, ACK journal bên ngoài host lỗi, RTO/RPO, trạng thái rejoin và các định danh booking/payment/event. Tắt một host, mất mạng một phía và pause runtime phải được ghi thành các model lỗi riêng.'
}
for i,value in updates.items():setp(i,value)

protocol=[['Nguồn → đích','Giao thức/địa chỉ','Điều kiện an toàn'],
['Client → edge B/C','HTTP/JSON và Socket.IO/WebSocket; host port 5174 trong tailnet','Hai origin dự phòng; chưa tự chuyển một URL; HTTPS chưa nằm trong baseline lab.'],
['HAProxy → Nginx → API','HTTP qua IP Tailscale và cổng publish; cổng container không phải địa chỉ peer','Cùng frontend artifact; route tới hai instance mỗi service; không retry POST mơ hồ.'],
['Booking → Catalog','Owner API HTTP JSON: offer, priceVersion, expiry','Giá/ghế/phòng từ Catalog; dùng deadline và correlation.'],
['Booking → Seat','HTTP JSON hold/confirm/release, stable request key','Seat DB quyết định quyền giữ ghế, xác nhận nhóm bằng transaction.'],
['Booking ↔ Payment','HTTP JSON context/initiate/outcome/refund/state','Đúng amount/user/paymentRef; một payment/booking; refund chưa rõ sang REVIEW.'],
['Catalog ↔ Seat','HTTP JSON freeze/thaw + offer/sales guard','Journal Catalog và barrier Seat; không khóa chung xuyên DB hoặc mở theo TTL mù.'],
['Booking → Notification','HTTP JSON list/retry qua internal B/C:18082','Không đọc bảng Notification chéo DB; internal secret và kiểm tra quyền.'],
['Service → DB owner','PostgreSQL TCP qua proxy B/C:6432; backend PG host 25432','DATABASE_URL riêng; chặn CONNECT ngoài miền; không replay COMMIT mơ hồ.'],
['Seat/Catalog → Redis','RESP host 16379; Sentinel discovery 26379; Pub/Sub','Redis async; SQL state/version vẫn bảo vệ ghế.'],
['Booking → Kafka → Notification','Kafka broker host 29092; KRaft peer host 29093','RF3/min ISR2/acks=all; outbox/inbox/idempotency.'],
['Catalog → Booking projection','Feed HTTP theo event sequence','Version/watermark commit cùng transaction projection; chấp nhận độ trễ đọc.'],
['HAProxy → Patroni','HTTP /primary; host 18080 → container 8008','Chỉ route node primary đủ điều kiện.'],
['Primary → standby B/C','PostgreSQL WAL streaming','Cả năm database; non-strict có thể ghi đơn lẻ lúc thiếu standby.'],
['Patroni ↔ etcd A/B/C','etcd API TCP 2379; peer 2380','Raft quorum 2/3 cho metadata, không phải consensus SQL.'],
['Notification/Payment → hệ ngoài','SMTP adapter / VNPay HTTPS adapter','SMTP chưa cấu hình; Payment giữ mock trong demo.']]
maketable(protocol,replace=tables[5])
# Requirements and ownership.
for row in tables[4].rows:
 if row.cells[0].text=='NFR04':row.cells[2].text='Mỗi service dùng đúng current_database/role; 20 kết nối chéo database bị từ chối; owner API/projection thay JOIN.'
 if row.cells[0].text=='NFR05':row.cells[2].text='Thử lỗi host B/C, đo ACK/RTO/RPO và rejoin; ghi rõ non-strict và giới hạn partition.'
maketable([['Database / schema nội miền','Role runtime','Dữ liệu sở hữu'],
['cinema_catalog / catalog','cinema_catalog','Phim, sự kiện, phòng, sơ đồ, suất, quote/feed và sales_operations.'],
['cinema_seat / seat','cinema_seat','Ghế, seat_holds và sales_barrier.'],
['cinema_booking / booking','cinema_booking','Users/tokens, booking/snapshot, outbox, recovery, ticket_scans, projection và offsets.'],
['cinema_payment / payment','cinema_payment','Payments, payment_attempts, refund/review.'],
['cinema_notification / notification','cinema_notification','Inbox/notifications, aggregates, errors và delivery.']],replace=tables[11])
maketable([['Tầng','Công nghệ','Áp dụng Ver2'],
['Web','React/Vite/Axios/Socket.IO','Một SPA và artifact trên B/C.'],
['Backend','Node.js/Express, Docker Desktop','Mười instance, hai mỗi service trên host khác nhau.'],
['Mạng','Tailscale; IP tailnet','Nối Mac/Windows; ghi direct/relay khi đo; không tự có VIP.'],
['Database','PostgreSQL 16/Patroni','Năm DB/role trên hai node B/C; WAL replication.'],
['DCS','etcd ba member','Quorum 2/3, leader lease cho Patroni.'],
['Cache/realtime','Redis + Sentinel','Ba data node/ba Sentinel; khóa/cache/Pub-Sub hỗ trợ.'],
['Sự kiện','Kafka/KafkaJS','Ba broker/controller, RF3/min ISR2/acks=all.'],
['Edge','HAProxy/Nginx','Hai endpoint B/C; internal API và SQL proxy dự phòng.'],
['Kiểm thử/tài liệu','node:test/Playwright, log/SQL, Mermaid/DOCX','Giữ bằng chứng lịch sử; đo đa máy riêng.']],replace=tables[12])
for row in tables[13].rows:
 if row.cells[0].text=='database / infra':row.cells[1].text='Mô hình dữ liệu, migration từng DB và profile multihost; local/fixture tách biệt.'
for row in tables[14].rows:
 if row.cells[0].text=='T12':row.cells[1].text='Failover PG B/C và kiểm tra chế độ đồng bộ.';row.cells[2].text='Lưu mode/non-strict, ACK journal, RTO/RPO; không dùng kết quả strict lịch sử thay số đo mới.'
 if row.cells[0].text=='T13':row.cells[1].text='Role kết nối database ngoài miền.';row.cells[2].text='20 kết nối chéo owner bị từ chối; current_database đúng.'
for row in tables[15].rows[1:]:row.cells[3].text='Checkpoint trước multihost. '+row.cells[3].text
maketable([['Nội dung','Baseline Ver2 và bằng chứng kế thừa','Phạm vi cần đối chiếu thêm'],
['Phân tán xử lý','Mười instance trên ba máy qua Tailscale; nghiệp vụ giữ như bản trước.','Năng lực còn lại khi mất host; tail latency và direct/relay.'],
['Dữ liệu','Năm database/role riêng; journal/barrier phối hợp liên miền.','Biên bản CONNECT, hash/cutover, restore và race trên target.'],
['HA database','Hai PG B/C, hai proxy, DCS ba member.','Non-strict không bảo đảm mọi ACK có bản sao; cần đo failover/rejoin.'],
['Redis/Kafka','Ba node dữ liệu mỗi loại, Sentinel và KRaft.','Mất host/partition/ACK mơ hồ cần thử theo từng model.'],
['Web','B/C cùng phục vụ SPA/API.','Chưa có VIP/URL tự chuyển, TLS/mTLS và fencing chưa nghiệm thu.'],
['Thanh toán/email','Provider mock; adapter tích hợp đã có.','Merchant/refund ngân hàng và SMTP thực.'],
['Kiểm thử','Các kết quả 44 backend, 9 browser, 20-client và RTO cũ có nguồn.','Không ghi thành số đo Tailscale; kết quả target cần log riêng.']],replace=tables[19])
maketable([['Ưu tiên','Công việc','Tiêu chí hoàn thành'],
['1','Nghiệm thu multihost','Tắt A/B/C lần lượt, lưu ACK, RTO/RPO, rejoin; đủ nghiệp vụ qua endpoint còn sống.'],
['2','Điểm vào web tự phục hồi','Giải pháp LB/endpoint không tạo điểm lỗi đơn; client giữ URL và reconnect.'],
['3','Độ bền và fencing','Đánh giá strict/non-strict, standby mất kết nối, pause và partition; kết luận theo evidence.'],
['4','Backup/PITR','Lịch backup ngoài máy, WAL archive, restore năm DB cùng quyền/sequence/journal.'],
['5','Merchant/SMTP','Nghiệm thu đối soát, callback lặp, refund mơ hồ và delivery thực.'],
['6','Bảo mật/quan sát','TLS/mTLS theo yêu cầu, rate limit, collector/dashboard/alert và kiểm thử tải dài hạn.'],
['7','Nghiệp vụ nâng cao','Camera QR, xuất báo cáo, vai trò nhân viên, partial refund theo yêu cầu.']],replace=tables[20])
maketable([['Profile','Mục đích','Lưu ý'],
['Ver2 multihost','Ba host, năm database/role, hai instance/service.','Baseline tài liệu theo xác nhận chủ dự án; code/init phải tương ứng trước áp dụng.'],
['infra/multihost','Compose per-node và start.sh/start.ps1 theo tầng.','Một migrator, năm DB; snapshot một DB/năm schema cần được thay để đúng Ver2.'],
['infra/live','Local/cutover/backup trên Mac.','Giữ riêng làm đối chiếu; không thay target bằng archive cũ.'],
['backend/test và infra/proxy/ownership/postgres-ha','Fixture regression/fault injection lịch sử.','Không dùng port/data fixture cho target; số đo có model/môi trường riêng.']],replace=tables[44])
for r in tables[45].rows:
 if r.cells[0].text=='docs/report/diagrams':r.cells[1].text='Nguồn sơ đồ bản gốc; các hình được sửa cho Ver2 nằm tại docs/ver2/diagrams và assets.'
maketable([['Hạng mục','Cấu hình chốt cho Ver2','Giới hạn/đối chiếu'],
['Ứng dụng','Hai instance cho đủ năm service, khác host.','Mười instance tổng; cần log năng lực khi chỉ còn một instance.'],
['Database','Năm DB/role độc lập trên PG B/C.','Không phải năm cluster; A không chạy PostgreSQL.'],
['PostgreSQL HA','Patroni, etcd A/B/C; synchronous_mode=true, strict=false.','Có thể ghi đơn lẻ khi thiếu standby; không hứa RPO=0 mọi lỗi.'],
['Redis','Một primary, hai replica và ba Sentinel.','Async, Pub/Sub có thể mất; SQL vẫn quyết định ghế.'],
['Kafka','Ba broker/controller, RF3/min ISR2/acks=all.','Quorum/ISR và thời gian hội tụ phải đo.'],
['Web/proxy','Hai edge B/C và hai SQL endpoint.','URL trình duyệt chưa tự chuyển; không dùng tên máy làm VIP.'],
['Mạng','Tailscale IP riêng, cổng publish và announce đúng host.','Direct/relay, firewall và container route cần ghi nhận.'],
['Thanh toán/email','Mock và adapter SMTP/VNPay.','Merchant/SMTP chưa được xem là hoàn thiện chỉ vì multihost xong.'],
['Backup/quan sát','Có công cụ/contract kế thừa.','PITR, ngoài máy, restore và dashboard cần nghiệm thu.']],replace=tables[46])
maketable([['Kết nối','Giao thức','Ràng buộc Ver2'],
['Client → edge B/C','HTTP/WS qua tailnet; HTTPS/WSS khi cấu hình riêng.','Hai endpoint, đúng callback origin; không tự có VIP.'],
['Proxy/service → owner','HTTP JSON qua IP publish','Deadline/correlation/internal secret; không retry tác động mơ hồ.'],
['Service → DB riêng','PostgreSQL TCP qua B/C:6432','Role và database riêng, chặn CONNECT ngoài miền.'],
['Client → Redis/Sentinel','RESP 16379 / discovery 26379','Announce host thật, reconnect và đọc lại snapshot.'],
['Booking → Kafka → Notification','Kafka TCP 29092; controller peer 29093','RF3/min ISR2, inbox/event version chống lặp.'],
['PG primary → standby','WAL streaming','Cùng kiến trúc; non-strict phải ghi lại mức bảo vệ khi thiếu standby.'],
['Patroni → etcd','TCP 2379/2380 qua tailnet','Quorum 2/3; fencing/partition chưa được suy thành đã đạt.']],replace=tables[47])
maketable([['Phép thử','Hồ sơ/kết quả phải ghi, chưa tự gán số đo mới'],
['Tắt Mac A','B/C còn quorum và đủ service; không phụ thuộc file share/Terminal A.'],
['Tắt Windows B','C có thể promote khi an toàn; endpoint C phục vụ sau thời gian đo; đối chiếu ACK.'],
['Tắt Windows C','B phục vụ với policy non-strict, ghi lại trạng thái thiếu standby và khả năng mất bản sao.'],
['Tắt/rejoin Redis/Kafka','Primary/partition leader đổi; ISR và replica trở lại đủ; tranh ghế/inbox không tạo tác động lặp.'],
['Sửa lịch/hold và retry tiền','Quote/barrier đúng; stable ID cho booking/payment/refund; không retry vô hạn.'],
['CONNECT/restore/cutover','Đúng năm current_database, 20 kết nối ngoài miền bị chặn, hash/sequence/ACL và journal khớp.'],
['URL/partition','Đổi endpoint thủ công phải ghi đúng; không đánh dấu VIP, fencing hoặc mọi partition đạt khi chưa thử.']],replace=tables[48])

# Replace six figures within the copy; preserve image parts and relationships.
figures={3:'03-architecture',5:'17-admin-activity',7:'07-create',8:'08-payment',9:'09-refund',15:'04-ownership',20:'05-ha',25:'21-multihost-target'}
image_changes=[]
for number,stem in figures.items():
 index,caption=next((i,p) for i,p in enumerate(doc.paragraphs) if p.text.startswith(f'Hình {number}.'))
 preceding=list(doc.paragraphs)[max(0,index-3):index]
 matches=[(p,b) for p in preceding for b in p._p.xpath('.//a:blip')]
 assert matches,number
 p,blip=matches[-1];part=doc.part.related_parts[blip.get(qn('r:embed'))]
 if number==3:
  # Give the HLD its own landscape section without altering the source file.
  def section_properties(landscape):
   props=deepcopy(doc.sections[0]._sectPr)
   for tag in ['w:pgNumType','w:titlePg']:
    element=props.find(qn(tag))
    if element is not None:props.remove(element)
   typ=props.find(qn('w:type'))
   if typ is None:typ=OxmlElement('w:type');props.append(typ)
   typ.set(qn('w:val'),'nextPage')
   size=props.find(qn('w:pgSz'))
   size.set(qn('w:w'),str(int(Cm(29.7 if landscape else 21)/635)))
   size.set(qn('w:h'),str(int(Cm(21 if landscape else 29.7)/635)))
   size.set(qn('w:orient'),'landscape' if landscape else 'portrait')
   return props
  boundary=OxmlElement('w:p');pr=OxmlElement('w:pPr');pr.append(section_properties(False));boundary.append(pr);p._p.addprevious(boundary)
  cp=caption._p.get_or_add_pPr()
  old=cp.find(qn('w:sectPr'))
  if old is not None:cp.remove(old)
  cp.append(section_properties(True))
 file=ROOT/'docs/ver2/assets'/f'{stem}.png';assert file.exists(),file
 part._blob=file.read_bytes()
 with Image.open(file) as im:w,h=im.size
 for inline in p._p.xpath('.//wp:inline'):
  extent=inline.find(qn('wp:extent'));oldwidth=int(extent.get('cx'));width=int(Cm(24.7)) if number==3 else min(oldwidth,int(Cm(24.7)));height=int(width*h/w)
  maxheight=int(Cm(15 if width>int(Cm(17)) else 22))
  if height>maxheight:height=maxheight;width=int(height*w/h)
  extent.set('cx',str(width));extent.set('cy',str(height))
  for xfrmext in inline.xpath('.//a:xfrm/a:ext'):xfrmext.set('cx',str(width));xfrmext.set('cy',str(height))
 image_changes.append({'figure':number,'asset':str(file.relative_to(ROOT))})

# Front matter controlling the assumption without inventing test results.
anchor=paras[6]
newp('PHIÊN BẢN 2 — KIẾN TRÚC MULTIHOST VÀ DATABASE-PER-SERVICE','Heading 2',before=anchor)
newp('Ngày cập nhật: 25/11/2026. Phạm vi: ba máy vật lý qua Tailscale; năm database độc lập theo service. Hai tài liệu gốc được giữ nguyên. Cấu hình được mô tả theo baseline do chủ dự án chốt; các chỉ số nghiệm thu giữ nguồn và môi trường đo.',before=anchor)
newp('8. Phụ lục D. Phân công công việc và hồ sơ bàn giao.',before=paras[27])

# Supplemental coordination tables before Appendix B.
anchor=paras[382]
newp('A.24. Bảng catalog.sales_operations trong cinema_catalog','Heading 2',before=anchor)
newp('Journal bền vững cho thay đổi dữ liệu bán. Trạng thái operation commit cùng transaction Catalog, là bằng chứng để Seat mở hàng rào.',before=anchor)
maketable([['Trường','Kiểu và ý nghĩa'],['operation_id','UUID, khóa chính; định danh operation dùng khi retry/đối chiếu.'],['status','TEXT, NOT NULL; PENDING / COMMITTED / ABORTED.'],['created_at','TIMESTAMPTZ, NOT NULL, mặc định NOW(); phát hiện intent bỏ dở.'],['finished_at','TIMESTAMPTZ, cho phép NULL; mốc terminal.']],before=anchor)
newp('A.25. Bảng seat.sales_barrier trong cinema_seat','Heading 2',before=anchor)
newp('Hàng rào bán đơn toàn cục trong miền Seat ở baseline hiện tại. Hold kiểm tra dưới cùng khóa cục bộ; không tự tháo chỉ vì hết TTL.',before=anchor)
maketable([['Trường','Kiểu và ý nghĩa'],['id','INTEGER, khóa chính và CHECK id=1; luôn có một hàng điều phối.'],['operation_id','UUID, cho phép NULL; NULL là mở bán, giá trị khác là operation cần đối chiếu.'],['updated_at','TIMESTAMPTZ, NOT NULL, mặc định NOW(); phục vụ quan sát/recovery.']],before=anchor)

# New section within testing, before conclusion.
anchor=paras[251]
newp('9. Ma trận nghiệm thu ba máy và năm database','Heading 2',before=anchor)
newp('Kiến trúc Ver2 và kết quả đo là hai thông tin cần tách riêng. Cấu hình hoàn thiện không cung cấp sẵn RTO/RPO, tỷ lệ lỗi hoặc kết quả mất host. Phiếu nghiệm thu phải ghi đúng các mục dưới đây trước khi bổ sung chỉ số đa máy.',before=anchor)
maketable([['Model lỗi/kiểm tra','Tiêu chí','Nguồn cần lưu'],['Tắt A/B/C lần lượt','Endpoint còn sống thực hiện đủ nghiệp vụ sau phục hồi; đủ quorum.','Log host, client HTTP, booking/payment ID, mốc lỗi.'],['PG failover/rejoin','Một primary được phép ghi; đối chiếu ACK và trạng thái sync/non-strict.','ACK journal ngoài máy lỗi, DCS/replication, RTO/RPO.'],['20 client một ghế','Một chủ sở hữu hợp lệ; replay qua replica không nhân payment.','Request key, response status, Seat DB và Booking/Payment audit.'],['Database-per-service','Mỗi instance dùng đúng current_database; chặn 20 kết nối chéo owner.','SQL kiểm tra role/CONNECT, manifest dữ liệu và sequence.'],['Khôi phục','Cả năm DB cùng journal/barrier/outbox/inbox còn đủ.','Backup ngoài máy, restore manifest/hash và hồ sơ grant.']],before=anchor)

# Extra deployment inventory and owner table in Appendix C.
anchor=paras[420]
maketable([['Máy/IP tailnet','Ứng dụng','Hạ tầng'],['A · 100.90.1.98','Catalog, Notification','etcd, Kafka 1, Redis + Sentinel; không PostgreSQL.'],['B · 100.89.119.61','Catalog, Booking/Auth, Seat, Payment','PostgreSQL, etcd, Kafka 2, Redis + Sentinel, HAProxy/Nginx.'],['C · 100.91.49.103','Booking/Auth, Seat, Payment, Notification','PostgreSQL, etcd, Kafka 3, Redis + Sentinel, HAProxy/Nginx.']],before=anchor)

# Responsibility page: proposals must not be represented as verified past contributions.
h=newp('PHỤ LỤC D. PHÂN CÔNG CÔNG VIỆC VÀ HỒ SƠ BÀN GIAO','Heading 1');h.paragraph_format.page_break_before=True
newp('Bảng dưới là phương án phân công đề xuất cho phạm vi Ver2, theo danh sách thành viên của báo cáo gốc. Đây không phải thống kê đóng góp lịch sử; nhóm xác nhận hoặc điều chỉnh người phụ trách trước khi dùng làm biên bản nghiệm thu.')
assignment=[['Thành viên','Phạm vi đề xuất','Đầu ra bàn giao'],['Lương Trung Kiên','HLD, tích hợp multihost/Tailscale, tổng hợp tài liệu.','Inventory, hợp đồng liên miền, checklist cấu hình và báo cáo.'],['Dương Văn Ninh','Catalog, phòng/lịch chiếu, Admin và dữ liệu đọc.','Quote/feed/version, giao diện quản trị, kiểm thử sửa lịch.'],['Phạm Thế Hiệp','Payment, checkout, refund/review.','Một payment/booking, callback/idempotency, luồng tiền mơ hồ.'],['Bùi Văn Nam','Booking/Seat và bất biến ghế.','Hold/confirm/release, journal/barrier, tranh ghế và replay.'],['Vũ Trọng Tiến','Notification, outbox/inbox và QA chịu lỗi.','Delivery/lease/dedup, kiểm thử host down/rejoin và bằng chứng.']]
maketable(assignment)
newp('Việc vận hành từng host được giao theo máy A/B/C đã xác nhận trong inventory. Không suy tên người sở hữu Windows từ IP hoặc tự gán quyền truy cập. Mỗi thành viên bàn giao source/config, dữ liệu/migration liên quan, test thực chạy, giới hạn và hướng dẫn khôi phục.')

# A consistent report font throughout the copy, including inherited text and links.
for style in doc.styles:
 if style.type in (1,2):style.font.name=FONT;style.font.size=Pt(14)
for part in doc.part.package.parts:
 if part.partname.endswith('.xml') and hasattr(part,'_element'):
  for run in part._element.iter(qn('w:r')):
   if run.find(qn('w:t')) is None:continue
   pr=run.find(qn('w:rPr'))
   if pr is None:pr=OxmlElement('w:rPr');run.insert(0,pr)
   rf=pr.find(qn('w:rFonts'))
   if rf is None:rf=OxmlElement('w:rFonts');pr.insert(0,rf)
   for key in list(rf.attrib):
    if key.endswith('Theme'):del rf.attrib[key]
   for key in ['ascii','hAnsi','eastAsia','cs']:rf.set(qn('w:'+key),FONT)
   for key in ['w:sz','w:szCs']:
    e=pr.find(qn(key))
    if e is None:e=OxmlElement(key);pr.append(e)
    e.set(qn('w:val'),'28')
props=doc.core_properties;props.title='CineMax Ver2 — Multihost và năm database độc lập';props.author='Nhóm 2';props.last_modified_by='Nhóm 2';props.comments='';props.modified=datetime.now(timezone.utc)
doc.save(OUT)
assert hashlib.sha256(SRC.read_bytes()).hexdigest()==manifest['sourceSha256'][SRC.name]
print(json.dumps({'file':OUT.name,'paragraphs':len(doc.paragraphs),'tables':len(doc.tables),'images':len(doc.inline_shapes),'figuresRevised':image_changes,'originalUnchanged':True},ensure_ascii=False))
