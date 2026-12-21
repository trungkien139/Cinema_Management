from pathlib import Path
from copy import deepcopy
import ast,json,re,hashlib
from pptx import Presentation
from pptx.util import Inches,Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE,MSO_CONNECTOR
from pptx.enum.text import PP_ALIGN,MSO_ANCHOR
from pptx.oxml.xmlchemy import OxmlElement
ROOT=Path(__file__).resolve().parents[3];DIR=Path(__file__).resolve().parent
SOURCE=ROOT/'docs/ver2/.runtime/backups/CineMax_BaoVe_16Slide_Ver2-before-20261201.pptx'
OUT=DIR/'CineMax_BaoVe_16Slide_Ver2.review.pptx'
prs=Presentation(SOURCE);assert len(prs.slides)==18
# Reuse only rendering primitives from the original deck; never execute its copy/build workflow.
module=ast.parse((ROOT/'docs/ver2/build_slides_ver2.py').read_text())
allowed={'color','rect','text','line','arrow','tag','node','title','statement','step'}
for n in module.body:
 if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id in {'C','FONT'} for t in n.targets):exec(compile(ast.Module(body=[n],type_ignores=[]),'<theme>','exec'))
 if isinstance(n,ast.FunctionDef) and n.name in allowed:exec(compile(ast.Module(body=[n],type_ignores=[]),'<primitive>','exec'))
def replace(shape,value,size=None):
 tf=shape.text_frame;run=next((r for p in tf.paragraphs for r in p.runs),None)
 rp=deepcopy(run._r.rPr) if run is not None and run._r.rPr is not None else None
 pp=deepcopy(tf.paragraphs[0]._p.pPr) if tf.paragraphs[0]._p.pPr is not None else None
 tf.clear()
 for i,line_ in enumerate(value.split('\n')):
  p=tf.paragraphs[0] if i==0 else tf.add_paragraph()
  if pp is not None:p._p.insert(0,deepcopy(pp))
  r=p.add_run();r.text=line_
  if rp is not None:r._r.insert(0,deepcopy(rp))
  if size is not None:r.font.size=Pt(size)
def swap(slide,old,new,size=None):
 found=0
 for sh in slide.shapes:
  if sh.has_text_frame and sh.text.strip()==old.strip():replace(sh,new,size);found+=1
 assert found,(old,new)
def wipe(slide):
 for sh in list(slide.shapes):sh._element.getparent().remove(sh._element)
slides=list(prs.slides)
swap(slides[0],'10 INSTANCE ỨNG DỤNG','15 INSTANCE ỨNG DỤNG',10)
# Logical HLD: retain editable owner/API/SQL/Kafka connectors.
s=slides[4]
for a,b in [('Catalog ×2','Catalog ×3'),('Booking/Auth ×2','Booking/Auth ×3'),('Seat ×2','Seat ×3'),('Payment ×2','Payment ×3'),('Notification ×2','Notification ×3')]:swap(s,a,b,17)
swap(s,'HAProxy ×2  →  Nginx ×2','HAProxy ×3 → Nginx ×3',17)
swap(s,'HTTP / WS','HTTPS / WSS',11)
swap(s,'PostgreSQL B/C  ·  5 database riêng  ·  SQL/TCP qua proxy','PostgreSQL A/B/C · 5 DB/role · 1 primary + 2 standby',15)
swap(s,'SMTP → email\nChưa cấu hình gửi thật','SMTP STARTTLS :587\nEmail xác nhận CineMax',13)
swap(s,'Liên máy qua IP Tailscale; SQL qua hai proxy B/C:6432','HTTPS qua TailVIP; mỗi service → DB owner qua proxy SQL :6432',11.5)
# Infrastructure page mirrors the reference layout using native PowerPoint shapes.
s=slides[5];wipe(s);title(s,6,'Hạ tầng triển khai','Cụm ba máy vật lý · 15 instance ứng dụng')
node(s,.55,1.82,2.08,.65,'Client / ADMIN','',size=17)
arrow(s,2.65,2.14,3.12,2.14)
rect(s,3.15,1.82,5.55,.65,'tealbg','teal',True)
text(s,3.3,1.91,5.25,.24,'cinemax.tail411db8.ts.net',18,True,'teal',align='center')
text(s,3.3,2.19,5.25,.19,'Tailscale Services · HTTPS/WSS :443 · 3 entry',11,fill='muted',align='center')
line(s,1.855,2.62,7.395,2.62,'muted',1)
line(s,5.95,2.48,5.95,2.62,'muted',1)
for center in [1.855,4.625,7.395]:arrow(s,center,2.62,center,2.82)
for x,name,ip,accent in [(.55,'A · macOS ARM64','100.90.1.98','blue'),(3.32,'B · Windows AMD64','100.89.119.61','teal'),(6.09,'C · Windows AMD64','100.93.150.22','coral')]:
 w=2.61;rect(s,x,2.84,w,2.97,'white','line',True);rect(s,x,2.84,w,.64,accent,radius=True)
 text(s,x+.09,2.93,w-.18,.24,name,15,True,'white',align='center');text(s,x+.09,3.23,w-.18,.19,ip,12,fill='white',align='center')
 rect(s,x+.1,3.59,w-.2,.4,'light',radius=True);text(s,x+.15,3.67,w-.3,.21,'Entry · HAProxy · Nginx',12,True,align='center')
 rect(s,x+.1,4.08,w-.2,.69,'bluebg',radius=True);text(s,x+.15,4.18,w-.3,.49,'Catalog · Seat · Booking\nPayment · Notification',13,True,align='center')
 text(s,x+.13,4.89,w-.26,.42,'PostgreSQL / Patroni\n5 database · SQL proxy :6432',12,True,align='center')
 text(s,x+.13,5.4,w-.26,.33,'etcd · Redis/Sentinel · Kafka',11.5,fill='muted',align='center')
rect(s,.55,5.98,8.15,.75,'tealbg','teal',True)
text(s,.72,6.08,7.81,.24,'CỤM LOGIC · THÀNH VIÊN PHÂN BỐ TRÊN CẢ A/B/C',13,True,'teal',align='center')
text(s,.72,6.39,7.81,.22,'WAL 1+2 · etcd quorum 2/3 · Redis 1+2 · Kafka RF3 / ISR2',12,align='center')
# Reference's role/config table, using verified platform rather than invented CPU/RAM.
rect(s,9.0,1.82,3.78,.44,'navy',radius=True);text(s,9.16,1.91,3.46,.24,'NODE / VAI TRÒ',16,True,'white')
for n,(name,role) in enumerate([('A · macOS ARM64','5 app + dữ liệu + quản trị'),('B · Windows AMD64','5 app + dữ liệu + web edge'),('C · Windows AMD64','5 app + dữ liệu + web edge')]):
 y=2.39+n*.7;rect(s,9,y,3.78,.61,'white','line',True);text(s,9.16,y+.08,3.46,.23,name,14,True);text(s,9.16,y+.35,3.46,.2,role,12,fill='muted')
rect(s,9,4.65,3.78,2.08,'goldbg',radius=True)
text(s,9.16,4.81,3.46,.3,'VAI TRÒ ĐỘNG',16,True,'gold')
text(s,9.16,5.2,3.46,1.4,'Primary do Patroni điều phối\n5 DB riêng trên cùng cụm HA\nPortainer / giám sát trên A\nURL riêng trong tailnet',13,fill='ink')
# Fix the Seat key to match the physical schema.
swap(slides[6],'PK showtime_id + seat_id','PK id · UNIQUE (showtime_id, seat_id)',10.5)
swap(slides[8],'PostgreSQL B/C: 5 DB + bản sao','PostgreSQL A/B/C: 5 DB + WAL',15)
swap(slides[10],'Booking ×2','Booking ×3',17);swap(slides[10],'Seat ×2','Seat ×3',17)
swap(slides[10],'Hai client cùng ghế: quyền quyết định nằm ở Seat DB','20 client cùng ghế: Seat DB quyết định',30)
swap(slides[10],'Client A + B','20 client',18)
swap(slides[10],'19 cạnh tranh','19 HTTP 409',19)
swap(slides[12],'Thông báo theo eventual consistency; SMTP hiện chưa cấu hình gửi email thật.','Notification ×3 → SMTP thật; thư nêu bật trạng thái thanh toán.',15)
# Replace stale planned tests with concise evidence-backed demo scenarios.
s=slides[16];wipe(s);title(s,17,'Kiểm chứng tính phân tán','Ba kịch bản bảo vệ hệ thống')
for x,num,heading,big,detail,accent in [
 (.55,'01','Tranh một ghế','20 → 1','20 client qua Booking A/B/C\n1 HTTP 201 · 19 HTTP 409','blue'),
 (4.72,'02','Service ngừng','Replica còn lại','Dừng Payment A trước xác nhận\nTiếp tục cùng booking qua B/C','teal'),
 (8.89,'03','Mất một máy','2 / 3 node','Còn quorum, chuyển vai trò\nKiểm tra ACK, đơn mới và rejoin','coral')]:
 rect(s,x,2.04,3.86,3.53,'white','line',True)
 text(s,x+.2,2.24,3.46,.42,num,26,True,accent)
 text(s,x+.2,2.87,3.46,.43,heading,22,True)
 text(s,x+.2,3.61,3.46,.66,big,26,True,accent)
 text(s,x+.2,4.55,3.46,.85,detail,16,fill='muted')
rect(s,.55,5.82,12.2,.87,'goldbg',radius=True)
text(s,.74,5.96,11.82,.28,'ĐÃ ĐO: tranh ghế; dừng Catalog A; dừng stack từng host; chuyển entry cùng URL.',15,True)
text(s,.74,6.32,11.82,.24,'Thử host ngày 29/11 giữ OS/Tailscale/Agent; chưa thay thế bài cắt điện hoặc partition.',13,fill='muted')
# Closing current state and remaining limitations; Payment mock is the chosen scope.
s=slides[17]
swap(s,'3 host · 5 database riêng\n10 instance ứng dụng\nOutbox · recovery','3 host · 15 app instance\n5 DB · 3 PostgreSQL\nURL chung · SMTP thật',18)
swap(s,'Hai PG · non-strict\nWeb đổi endpoint thủ công\nMock · SMTP chưa bật','Sync non-strict\nGiám sát tập trung trên A\nBackup ngoài cụm chưa đủ',17)
swap(s,'Đo lỗi host · ACK/RPO\nURL tự chuyển · fencing\nMerchant / SMTP thật','HA end-to-end · partition\nPITR / diễn tập restore\nCảnh báo ngoài máy A',17)
# All speaker notes are refreshed, removing obsolete architecture and unverified claims.
notes=[
'Mô hình hiện hành: một website, ba máy vật lý qua Tailscale, năm miền nghiệp vụ với ba instance mỗi miền, tổng 15 instance. Năm database/role độc lập về ownership trên một cụm PostgreSQL ba node. Payment mock được giữ theo phạm vi lựa chọn; SMTP đã kiểm chứng gửi thật.',
'Danh sách năm thành viên và mã sinh viên giữ nguyên theo tài liệu gốc. Không suy diễn đóng góp lịch sử từ bảng thành viên.',
'Phân công là đề xuất bàn giao, không phải thống kê commit. Mỗi phần cần hợp đồng API, cấu hình, migration, kiểm thử và quy trình phục hồi. Giữ đủ năm thành viên và mã số như báo cáo.',
'Ba bất biến: không bán trùng ghế, không nhân tác động tiền và không mất dấu giao dịch mơ hồ. Khách hàng và ADMIN dùng cùng một website. Chức năng quản trị có doanh thu, cơ cấu đặt phim, kiểm vé và đối soát.',
'HLD: HTTPS/WSS qua Tailscale Services và ba entry; HAProxy/Nginx ưu tiên local, giữ remote fallback. Owner API HTTP JSON có secret/correlation/deadline. SQL qua ba proxy 6432 theo database/role sở hữu. Redis RESP/Sentinel hỗ trợ; Booking outbox → Kafka → Notification inbox → SMTP STARTTLS587. Không retry POST mơ hồ nếu có thể đã commit.',
'Hạ tầng theo bố cục ảnh tham khảo nhưng dùng thành phần CineMax. A macOS ARM64 100.90.1.98; B Windows AMD64 100.89.119.61; C Windows AMD64 100.93.150.22. Mỗi máy có đủ năm app, PG/Patroni, etcd, Redis/Sentinel, Kafka, HAProxy và Nginx: 12 container stack + entry riêng. App A native ARM64; PG A image amd64 qua lớp tương thích. Không có Kubernetes control plane hoặc một máy trung tâm bắt buộc. Cả ba node cùng ứng dụng và dữ liệu; A bổ sung giám sát/Portainer. Không gán số CPU/RAM chưa được kiểm chứng. Năm DB cùng cụm PG, không phải năm cluster vật lý. Một primary/hai standby; sync_node_count1, synchronous_mode_strict=false. Primary động. etcd Raft quorum2/3, PG WAL, Redis async với Sentinel quorum2; Kafka RF3/minISR2/acksall. URL cinemax.tail411db8.ts.net là private tailnet. Docker Desktop dùng lớp Linux ảo hóa nội bộ.',
'ERD rút gọn: FK chỉ cưỡng chế trong database owner. Seat có PK id và UNIQUE ghép(showtime_id,seat_id); seat_holds có FK ghép đến cặp đó. seats.hold_id còn tham chiếu deferred đến hold hiện hành trong ERD chi tiết. Các ID showtime/booking/payment xuyên miền là tham chiếu logic/API/event. Không JOIN/dblink/FDW runtime để nối lại database.',
'Năm database: cinema_catalog, cinema_seat, cinema_booking, cinema_payment, cinema_notification, mỗi runtime dùng role riêng, không CONNECT ngoài miền. 20 kết nối chéo owner bị chặn trong hồ sơ cutover; năm DB cùng nằm trong cụm HA ba PG. Không cần database tổng cho đồng bộ.',
'Replication: cả năm database được WAL sao chép trên A/B/C để chịu lỗi máy; etcd metadata trên ba thành viên; Kafka log và offset theo assignment RF3; Redis primary/hai replica bất đồng bộ. Snapshot giữ tên/lịch/giá lúc mua; projection Catalog tại Booking phục vụ báo cáo theo watermark/version. Các mục đích khác nhau, không phải nhân bản tự do giữa service. Non-strict không cam kết mọi ACK luôn được bảo vệ đồng bộ.',
'UC1: khách hàng chọn suất/ghế; Catalog cung cấp quote version/expiry, Seat bảo vệ hold, Booking lưu snapshot. Ghế phải thuộc phòng, không lặp; payload giá từ trình duyệt không phải nguồn quyết định. Thất bại cần bù trừ hold sau khi xác định kết quả ghi đơn.',
'Bài ngày 29/11: 20 tài khoản và request key riêng qua ba Booking instance, giữ cùng ghế: 1 HTTP201,19 HTTP409. Đây là tranh hold, chưa thanh toán. SQL transaction/version tại Seat là hàng rào cuối cùng; Redis chỉ khóa hỗ trợ. Script hủy hold và khóa tài khoản thử sau khi hoàn tất. Nguồn startup-rollout-contention.json. Không dùng replay cùng key thay cho 20 ý định độc lập.',
'UC2: Payment mock theo phạm vi đề tài, một payment/booking. Xác minh outcome qua Payment, xác nhận nhóm ghế rồi BOOKED/PAID/outbox. Kết quả không rõ tra paymentRef/bookingId hoặc đưa REVIEW; không phát sinh payment mới do response bị mất. VNPay production chưa được tích hợp merchant thực.',
'Booking và outbox commit cùng transaction; publisher chỉ SENT sau Kafka ACK. Consumer group ba Notification dùng inbox/dedup/version/lease và lưu delivery. SMTP đã cấu hình thật, tên gửi CineMax. Email HTML/text có tên/điện thoại/email, phim/poster, suất/ghế/số ghế, tổng tiền, trạng thái nổi bật và bookingId. Notification SENT là SMTP chấp nhận, không chứng minh Inbox; SMTP ngoài SQL có khoảng mơ hồ nên không hứa exactly-once email. Đã gửi lại một booking PAID sau sửa recipient quản trị ngày30/11. Khi ba Notification dừng, Kafka có thể giữ sự kiện; kịch bản này trong DEMO.md chưa có biên bản fault riêng được tổng hợp.',
'UC3: đúng chủ đơn, chưa check-in/chưa tới giờ chiếu theo quy tắc; CANCELLING rồi hoàn theo refundRef bền vững; release đúng hold ban đầu; CANCELLED/REFUNDED. Refund mơ hồ đưa REVIEW, không refund lại mù. Hủy chưa thanh toán không tạo tác động hoàn tiền.',
'Catalog sales journal và Seat sales barrier phối hợp xuyên năm DB. Seat kiểm tra barrier cùng transaction hold. Catalog ghi kết quả operation cùng thay đổi. Không tự mở theo TTL khi kết quả chưa rõ; chỉ kết quả COMMITTED/ABORTED hợp lệ mới cho thaw. Recovery bỏ qua operation còn được khóa; deadline tránh callback/lock chờ lẫn nhau.',
'Phân tán nằm ở replica ứng dụng qua ba host, database owner, replication, Kafka và phục hồi theo ID. Độ sẵn sàng là end-to-end, không chỉ /health200. etcd/Kafka quorum2/3 không bảo đảm ghi khi chỉ còn một máy. Giám sát A gồm Prometheus, Alertmanager/Blackbox/exporter và Grafana native; chưa HA quan sát, chưa kênh cảnh báo ngoài. Tối ưu ngày30/11: local-first HTTP/SQL, keep-alive/pool, gzip/hashed assets, admin batch122GET→1; lượt browser2069ms. Microbenchmark đọc movies948→328ms, seats930→104ms; health116→254ms, giữ cả số xấu hơn; không suy thành SLA/stress-test.',
'KB1: ./infra/multihost/demo-20-clients.sh. Đã có bằng chứng1hold/19conflict trên A/B/C. KB2: dừng Payment A trước khi bấm xác nhận, tiếp tục cùng booking qua B/C; có thể dừng ba loại service trên A hoặc hai Payment chỉ còn C. Đây là hướng dẫn demo; bằng chứng fallback đã đo riêng CatalogA: GETquaB3809ms,offerquaC264ms,restartvềA766ms. KB3: observer ở máy khác, lưu ACK trước lỗi, dừng stack+entry một host rồi đọc ACK và tạo/thanh toán đơn khi host vẫn dừng; bật lại kiểm tra15ready/PGstreaming/ISR3. Hồ sơ29/11 có5lượtSIGKILL12container, mỗihost cólượtđạt,2lượttrunggianchưađạt đượcgiữ; OS/Tailscale/Agent sống. MẫuACKmộtbookingCANCELLED/REFUNDED cùng payment/holds/events, không phải streamACKliêntục, không suy RPO0toàncục. Entry30/11 riêngcùngURLphiênWSS18–20giây,không phảiRTOdatabase. Cần diễn tập lại fullhost+entry quaURLchung, partition/powerloss chưa nghiệmthu. Nguồn DEMO.md; ha-hosts-summary.json; entry-browser.json; local-service-fallback.json.',
'Đã triển khai 15instance,5database trên3PG,URLchung và SMTP. Giới hạn: syncnon-strict, mộtcluster dùngchung5DB,giámsát/PortainertrênA,backupcụcbộtừngDBchưaPITR/offhostrestore nghiệmthu. Ưu tiên end-to-endhostfailoverquaURLchung,partition/fencing,ACKjournalđangghi,backupngoàicụm/PITR và cảnhbáongoàiA. Paymentmocklàphạmvilựachọn; khôngliệtkêbậtmerchantthậtlàmđiềukiệnbắtbuộccủađềtài.'
]
notes[15] = 'Tính phân tán nằm ở replica ứng dụng trên ba host, quyền sở hữu database, replication, Kafka và phục hồi theo định danh. Độ sẵn sàng cần kiểm tra end-to-end; /health trả 200 chưa chứng minh đặt vé hoạt động. Quorum 2/3 không bảo đảm tiếp tục ghi khi chỉ còn một máy. Giám sát đặt trên A, chưa có HA hoặc kênh cảnh báo bên ngoài. Tối ưu ngày 30/11 gồm local-first HTTP/SQL, keep-alive, pool, gzip và cache asset có hash. Admin batch thay 122 GET bằng một request; trình duyệt ghi nhận dữ liệu sẵn sàng sau 2.069 ms. Median đọc movies 948 → 328 ms, seats 930 → 104 ms, nhưng health 116 → 254 ms. Đây là microbenchmark đọc, không phải SLA hoặc stress test.'
notes[16] = 'KB1: chạy ./infra/multihost/demo-20-clients.sh; hồ sơ có một hold thành công và 19 xung đột qua Booking A/B/C. KB2: dừng Payment A trước khi xác nhận, giữ booking để tiếp tục qua B/C; có thể mở rộng dừng ba loại service trên A hoặc hai Payment chỉ còn C. Đây là hướng dẫn demo; phép thử fallback đã đo riêng Catalog A: GET qua B 3.809 ms, offer qua C 264 ms, bật lại route về A 766 ms. KB3: observer ở máy khác, lưu ACK trước lỗi, dừng stack và entry trên một host, rồi đọc booking cũ và tạo/thanh toán booking mới khi host vẫn dừng. Sau bật lại kiểm tra 15 instance ready, PG streaming và Kafka ISR3. Hồ sơ ngày 29/11 có năm lượt SIGKILL 12 container; mỗi host có một lượt đạt, giữ cả hai lượt trung gian chưa đạt. OS, Tailscale và Agent vẫn chạy. Mẫu ACK là một booking CANCELLED/REFUNDED cùng payment, hold và event ID, chưa phải stream ACK liên tục hoặc RPO bằng 0 toàn cục. Thử entry ngày 30/11 giữ URL, phiên và WSS trong khoảng 18–20 giây; không phải RTO database. Cần diễn tập lại toàn host kèm entry qua URL chung. Power loss và partition chưa nghiệm thu. Đối chiếu DEMO.md, ha-hosts-summary.json, entry-browser.json và local-service-fallback.json.'
notes[17] = 'Đã triển khai 15 instance, năm database trên ba PostgreSQL, URL chung và SMTP. Giới hạn: synchronous replication non-strict; năm DB dùng chung một cluster; Portainer và giám sát trên A; backup cục bộ từng DB, chưa nghiệm thu PITR hoặc restore từ bản sao ngoài máy. Ưu tiên kiểm tra mất host end-to-end qua URL chung, partition/fencing, journal ACK liên tục trong khi ghi, backup ngoài cụm, diễn tập restore và cảnh báo bên ngoài A. Payment mock là phạm vi đã lựa chọn; merchant production không phải điều kiện bắt buộc cho việc trình diễn đề tài.'

for s,body in zip(slides,notes):
 s.notes_slide.notes_text_frame.text=body+'\n\nĐối chiếu: BaoCaoTongKetVer2.docx (01/12/2026); DEMO.md; docs/MULTIHOST_PLAN.md; docs/verification/ (29–30/11/2026).'
for i,s in enumerate(slides,1):
 for sh in s.shapes:
  if sh.has_text_frame and re.fullmatch(r'\d{2}\s*/\s*18',sh.text.strip()):replace(sh,f'{i:02d} / 18',10)
prs.core_properties.title='CineMax — Hệ thống phân tán ba máy, năm database độc lập';prs.core_properties.subject='Hạ tầng, HLD, ERD, nghiệp vụ, dữ liệu và kiểm chứng HA';prs.core_properties.author='Nhóm 2';prs.core_properties.last_modified_by='Nhóm 2';prs.core_properties.comments=''
prs.save(OUT)
(DIR/'source.json').write_text(json.dumps({'sourceSha256':hashlib.sha256(SOURCE.read_bytes()).hexdigest(),'slides':18,'infrastructureSlide':6,'nativeShapes':True},indent=2))
print(OUT)
