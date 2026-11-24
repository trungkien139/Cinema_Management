"""Editable 16-slide CineMax defense deck. All diagrams are native PowerPoint shapes."""
from pathlib import Path
import json
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE, MSO_CONNECTOR
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.oxml.xmlchemy import OxmlElement

ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'CineMax_BaoVe_16Slides.pptx'
prs=Presentation();prs.slide_width=Inches(13.333);prs.slide_height=Inches(7.5)
C={'navy':'101B31','ink':'192740','muted':'5E6C82','light':'F4F6FA','line':'DCE2EC','white':'FFFFFF','teal':'008C82','tealbg':'E6F4F1','blue':'4A62D8','bluebg':'EDF0FC','coral':'E55F52','coralbg':'FCEEEB','gold':'D49B24','goldbg':'FBF4E3','purple':'8460B1','purplebg':'F1ECF8'}
FONT='Arial'

def color(value):return RGBColor.from_string(C.get(value,value))
def rect(s,x,y,w,h,fill='white',line=None,radius=False):
 sh=s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE,Inches(x),Inches(y),Inches(w),Inches(h))
 sh.fill.solid();sh.fill.fore_color.rgb=color(fill)
 if line:sh.line.color.rgb=color(line);sh.line.width=Pt(.8)
 else:sh.line.fill.background()
 if radius:
  try:sh.adjustments[0]=.12
  except (IndexError,AttributeError):pass
 return sh

def text(s,x,y,w,h,value,size=20,bold=False,fill='ink',align='left',valign=MSO_ANCHOR.TOP):
 sh=s.shapes.add_textbox(Inches(x),Inches(y),Inches(w),Inches(h));tf=sh.text_frame;tf.clear();tf.word_wrap=True
 tf.margin_left=tf.margin_right=Inches(.01);tf.margin_top=tf.margin_bottom=Inches(.01);tf.vertical_anchor=valign
 for i,line in enumerate(value.split('\n')):
  p=tf.paragraphs[0] if i==0 else tf.add_paragraph();p.alignment={'left':PP_ALIGN.LEFT,'center':PP_ALIGN.CENTER,'right':PP_ALIGN.RIGHT}[align]
  p.space_before=Pt(0);p.space_after=Pt(3);p.line_spacing=1.08
  r=p.add_run();r.text=line;r.font.name=FONT;r.font.size=Pt(size);r.font.bold=bold;r.font.color.rgb=color(fill)
 return sh

def line(s,x1,y1,x2,y2,fill='muted',width=1.5,dash=False,arrow=False):
 sh=s.shapes.add_connector(MSO_CONNECTOR.STRAIGHT,Inches(x1),Inches(y1),Inches(x2),Inches(y2));sh.line.color.rgb=color(fill);sh.line.width=Pt(width)
 if dash:
  from pptx.enum.dml import MSO_LINE_DASH_STYLE
  sh.line.dash_style=MSO_LINE_DASH_STYLE.DASH
 if arrow:
  ln=sh._element.spPr.get_or_add_ln();tail=OxmlElement('a:tailEnd');tail.set('type','triangle');tail.set('w','sm');tail.set('len','sm');ln.append(tail)
 return sh

def arrow(s,x1,y1,x2,y2,label=None,fill='muted',dash=False,ly=None):
 sh=line(s,x1,y1,x2,y2,fill,1.5,dash,True)
 if label:text(s,min(x1,x2),ly if ly is not None else min(y1,y2)-.28,max(.8,abs(x2-x1)),.26,label,12,fill=fill,align='center')
 return sh

def tag(s,x,y,w,label,fill='tealbg',ink='teal'):
 rect(s,x,y,w,.32,fill,radius=True);text(s,x+.07,y+.04,w-.14,.25,label,11,True,ink,align='center')

def node(s,x,y,w,h,title,sub='',accent='blue',size=19):
 rect(s,x,y,w,h,'white','line',True);rect(s,x,y,.055,h,accent)
 text(s,x+.13,y+.12,w-.25,.33,title,size,True)
 if sub:text(s,x+.13,y+.53,w-.25,h-.55,sub,14,fill='muted')

def title(s,index,eyebrow,heading,sub=None,dark=False):
 bg='navy' if dark else 'light';s.background.fill.solid();s.background.fill.fore_color.rgb=color(bg)
 fg='white' if dark else 'ink';muted='B5C0D3' if dark else 'muted'
 rect(s,.55,.42,.34,.055,'teal');text(s,1.02,.29,11,.32,eyebrow.upper(),11,True,muted)
 text(s,.55,.94,12.15,.65,heading,31,True,fg)
 if sub:text(s,.57,1.65,12.1,.55,sub,17,fill=muted)
 line(s,.55,7.02,12.78,7.02,'34405A' if dark else 'line',.7)
 text(s,.55,7.12,9,.2,'CINEMAX  /  HỆ THỐNG ĐẶT VÉ PHÂN TÁN',9,fill=muted)
 text(s,11.8,7.1,.96,.24,f'{index:02d} / 16',10,True,muted,align='right')

def slide(i,eyebrow,heading,sub=None,dark=False):
 s=prs.slides.add_slide(prs.slide_layouts[6]);title(s,i,eyebrow,heading,sub,dark);return s

def note(s,body,sources='BaoCaoTongKet.docx; BaoCaoTongKet.md'):
 s.notes_slide.notes_text_frame.text=body+'\n\nNguồn đối chiếu: '+sources

def statement(s,label,body,y=6.3,accent='teal'):
 rect(s,.55,y,12.23,.48,C.get(accent+'bg','tealbg'),radius=True)
 text(s,.74,y+.1,2.0,.29,label,13,True,accent)
 text(s,2.72,y+.1,9.82,.3,body,14,fill='ink')

def step(s,x,y,w,num,heading,body,accent='blue'):
 rect(s,x,y,w,2.0,'white','line',True)
 text(s,x+.18,y+.15,.48,.5,num,28,True,accent)
 text(s,x+.18,y+.79,w-.36,.4,heading,20,True)
 text(s,x+.18,y+1.3,w-.36,.6,body,16,fill='muted')

# 01 — Cover
s=slide(1,'Bảo vệ dự án · Cinema Management','',dark=True)
text(s,.65,1.35,7.5,.85,'CineMax',54,True,'white')
text(s,.68,2.45,7.3,1.6,'Đặt vé trong\nmôi trường phân tán',34,True,'white')
text(s,.7,4.52,6.8,.7,'Một website. Nhiều service.\nMột ghế chỉ thuộc một đơn còn hiệu lực.',21,fill='B5C0D3')
tag(s,.7,5.9,1.8,'5 SERVICE','34405A','white');tag(s,2.7,5.9,2.3,'7 INSTANCE ỨNG DỤNG','34405A','white');tag(s,5.2,5.9,2.35,'5 DATABASE RIÊNG','34405A','white')
for r in range(5):
 for c in range(5):
  x=9.0+c*.53;y=2.0+r*.57
  chosen=(r,c)==(2,2)
  rect(s,x,y,.37,.3,'coral' if chosen else '34405A',radius=True)
  rect(s,x-.025,y+.27,.42,.075,'coral' if chosen else '34405A',radius=True)
text(s,8.65,5.25,3.7,.6,'01 ghế · 01 đơn hợp lệ',19,True,'white',align='center')
note(s,'Mở đầu bằng vấn đề nghiệp vụ: khi nhiều khách cùng chọn một ghế, hệ thống phải quyết định duy nhất một quyền sở hữu còn hiệu lực. Đây là một website với các service backend độc lập, không phải nhiều ứng dụng bán hàng. Các con số 5 service, 7 instance và 5 database được đối chiếu với deployment hiện hành. Tách database là tách database logic theo miền; các database vẫn nằm trên cùng cụm PostgreSQL HA và một Docker host.','BaoCaoTongKet.docx, phần I–II; docs/verification/availability/health.json; infra/live/compose.yml')

# 02 — Business guarantees
s=slide(2,'01 / Bài toán','Điều gì phải đúng khi nhiều người cùng đặt vé?')
step(s,.55,2.25,3.88,'01','Không bán trùng','Một ghế của một suất chỉ có\nmột quyền giữ / bán còn hiệu lực.','coral')
step(s,4.72,2.25,3.88,'02','Không thu tiền lặp','Gửi lại cùng ý định không tạo\nthêm booking hoặc payment.','blue')
step(s,8.9,2.25,3.88,'03','Không mất dấu giao dịch','Mất phản hồi phải tra cứu lại;\nkết quả chưa rõ được đối soát.','teal')
text(s,.7,5.05,3.9,.38,'Khách hàng',20,True);text(s,.7,5.55,3.9,.6,'Chọn suất · ghế · thanh toán',18,fill='muted')
text(s,5.0,5.05,3.6,.38,'Quản trị viên',20,True);text(s,5.0,5.55,3.8,.6,'Lịch chiếu · kiểm vé · báo cáo',18,fill='muted')
text(s,9.2,5.05,3.4,.38,'Worker',20,True);text(s,9.2,5.55,3.4,.6,'Outbox · phục hồi · thông báo',18,fill='muted')
note(s,'Ba bất biến dẫn dắt thiết kế. Không bán trùng được cưỡng chế cuối cùng trong transaction của Seat, không dựa duy nhất vào Redis. Tính lũy đẳng dùng khóa yêu cầu bền vững và ràng buộc database. Mất response không chứng minh giao dịch chưa commit; phải dùng định danh cũ để tra cứu. Hệ thống có khách hàng, quản trị viên và các worker vận hành cùng một luồng dữ liệu.','BaoCaoTongKet.docx, yêu cầu FR03–FR06, NFR01–NFR05; docs/RECOVERY_PROTOCOL.md')

# 03 — HLD / protocols
s=slide(3,'02 / HLD','Các thành phần và giao thức giao tiếp')
node(s,.55,1.82,2.4,.8,'React SPA','',accent='blue',size=19)
node(s,4.15,1.82,5.0,.8,'HAProxy ×2  →  Nginx ×2','',accent='blue',size=20)
arrow(s,2.95,2.22,4.15,2.22,'HTTP / WS',ly=1.87)
# Main synchronous service bus.
line(s,6.65,2.62,6.65,2.94,'blue');line(s,1.64,2.94,9.24,2.94,'blue')
for x,name,desc in [( .55,'Catalog :4006','Phim · phòng · lịch'),(3.08,'Booking :4003','Auth · đơn · outbox'),(5.61,'Seat :4001','Hold · ghế · realtime'),(8.14,'Payment :4004','Tiền · hoàn · đối soát')]:
 arrow(s,x+1.09,2.94,x+1.09,3.26,fill='blue');node(s,x,3.26,2.19,1.13,name,desc,accent='teal' if 'Seat' in name else 'blue',size=17)
text(s,10.54,2.86,2.15,.8,'Owner API\nHTTP / JSON',15,True,'blue',align='center')
text(s,10.55,3.75,2.18,.65,'Booking → Catalog\nBooking → Seat / Payment',12,fill='muted',align='center')
node(s,.55,4.85,3.4,.87,'Redis + Sentinel','RESP · cache / lock / Pub-Sub','teal',17)
node(s,5.15,4.85,2.5,.87,'Kafka ×3','Kafka protocol / TCP','gold',18)
node(s,9.25,4.85,3.53,.87,'Notification :4005','Inbox · delivery · retry','purple',18)
line(s,4.17,4.39,4.17,4.73,'gold');arrow(s,4.17,4.73,5.15,5.15,fill='gold');text(s,4.05,4.76,1.05,.25,'Outbox',11,fill='gold')
arrow(s,7.65,5.3,9.25,5.3,'Sự kiện',fill='gold',ly=4.94)
line(s,6.7,4.39,6.7,4.57,'teal',dash=True);line(s,6.7,4.57,3.25,4.57,'teal',dash=True);arrow(s,3.25,4.57,3.25,4.85,fill='teal',dash=True)
rect(s,.55,6.08,8.65,.62,'bluebg',radius=True);text(s,.72,6.25,8.3,.3,'PostgreSQL HA  ·  5 database riêng  ·  SQL/TCP + role theo miền',16,True,'blue')
text(s,9.43,6.04,3.14,.7,'SMTP → email\nChưa cấu hình gửi thật',14,fill='muted')
# SQL downlink kept outside the messaging row to avoid visual crossings.
line(s,9.8,4.39,9.8,4.61,'blue');line(s,9.8,4.61,8.65,4.61,'blue');arrow(s,8.65,4.61,8.65,6.08,fill='blue');text(s,.6,5.84,6.5,.24,'Mỗi service → database riêng (SQL/TCP)',12,fill='blue')
note(s,'Đọc sơ đồ từ trên xuống. Trình duyệt dùng HTTP JSON và Socket.IO/WebSocket. HAProxy có hai instance, mỗi instance chuyển HTTP tới hai Nginx; Nginx định tuyến tới API và phục vụ frontend. Booking và Seat có hai replica. Service truy cập database của mình bằng PostgreSQL wire protocol và gọi owner API bằng HTTP JSON có secret nội bộ, deadline và correlation. Seat và Catalog dùng Redis qua RESP; Booking phát outbox qua Kafka, Notification tiêu thụ bằng consumer group và lưu inbox. SMTP có adapter nhưng runtime chưa cấu hình gửi thật. PostgreSQL và Redis replication, cùng quorum, được tách rõ ở slide triển khai. Hiện chưa bật HTTPS/WSS.','infra/live/compose.yml; infra/live/nginx.conf; infra/live/haproxy.cfg; BaoCaoTongKet.docx, kiến trúc HLD')

# 04 — Deployment
s=slide(4,'03 / Kiến trúc triển khai','Độc lập tiến trình, dự phòng theo từng tầng')
for x,w,name,accent in [(.55,3.8,'BIÊN & ỨNG DỤNG','blue'),(4.63,4.0,'DỮ LIỆU','teal'),(8.91,3.87,'SỰ KIỆN & CACHE','gold')]:
 rect(s,x,1.94,w,4.2,'white','line',True);text(s,x+.2,2.14,w-.4,.35,name,13,True,accent)
node(s,.77,2.75,3.36,.75,'2 HAProxy + 2 Nginx','',size=18)
text(s,.94,3.82,3.1,1.6,'Catalog ×1\nBooking/Auth ×2\nSeat ×2\nPayment ×1 · Notification ×1',19)
node(s,4.85,2.75,3.56,.75,'PostgreSQL A  ⇄  B','',accent='teal',size=18)
text(s,5.02,3.76,3.12,1.35,'Patroni + etcd ×3\nSynchronous standby\n5 database · 5 role',20)
node(s,9.13,2.75,3.42,.75,'Kafka ×3','',accent='gold',size=19)
text(s,9.3,3.65,3.13,.77,'RF = 3  ·  min ISR = 2\nKRaft quorum 2/3',18)
text(s,9.3,4.76,3.1,.9,'Redis: 1 primary + 2 replica\nSentinel ×3',18)
statement(s,'GIỚI HẠN','Hiện cùng 1 Docker host; chưa chứng minh chịu lỗi mất cả máy.',accent='coral')
note(s,'Đây là topology đang chạy, không phải sơ đồ nhiều máy đã nghiệm thu. Năm database riêng cùng được replication trên cặp PostgreSQL A/B. etcd ba thành viên giúp Patroni bầu leader; synchronous strict yêu cầu standby đủ điều kiện trước khi ACK ghi. Redis dùng ba node dữ liệu và ba Sentinel, Kafka gồm ba broker/controller kết hợp. Hai HAProxy có hai endpoint web; chưa có VIP chuyển endpoint tự động nếu mất proxy đang phục vụ. Dữ liệu liên miền được tách bằng database và role, nhưng failure domain vật lý vẫn là một Docker Desktop host.','infra/live/compose.yml; docs/verification/availability/health.json; docs/verification/live/failover.json')

# 05 — ERD
s=slide(5,'04 / ERD tổng quát','Khóa ngoại trong miền; ID và sự kiện giữa các miền')
# Domain frames.
for x,y,w,h,name,accent in [(.55,1.85,4.0,4.75,'CATALOG DB','blue'),(4.8,1.85,3.8,2.95,'BOOKING DB','teal'),(8.85,1.85,3.93,2.95,'SEAT DB','coral'),(4.8,5.02,3.8,1.58,'PAYMENT DB','gold'),(8.85,5.02,3.93,1.58,'NOTIFICATION DB','purple')]:
 rect(s,x,y,w,h,'white','line',True);text(s,x+.15,y+.12,w-.3,.28,name,12,True,accent)
def entity(x,y,w,name,fields,h=.64):
 rect(s,x,y,w,h,'light','line',True);text(s,x+.1,y+.07,w-.2,.25,name,12 if len(name)>13 else 14,True);text(s,x+.1,y+.35,w-.2,h-.34,fields,12.5,fill='muted')
entity(.77,2.43,1.63,'movies','PK movie_id')
entity(2.62,2.43,1.7,'rooms','PK room_id')
entity(.96,3.7,3.15,'showtimes','PK showtime_id  ·  FK movie_id, room_id',.88)
entity(2.43,5.2,1.88,'room_seats','PK room_id + seat_id\nFK room_id',1.15)
arrow(s,1.6,3.07,1.6,3.7,fill='blue');text(s,.97,3.25,.6,.24,'1 : N',11,fill='blue')
arrow(s,3.46,3.07,3.46,3.7,fill='blue');text(s,3.55,3.25,.55,.24,'1 : N',11,fill='blue')
line(s,4.18,2.75,4.4,2.75,'blue');line(s,4.4,2.75,4.4,5.65,'blue');arrow(s,4.4,5.65,4.31,5.65,fill='blue')
text(s,.83,5.38,1.35,.7,'Phim · phòng\n→ lịch chiếu',15,True,'blue')
entity(5.01,2.42,3.38,'users','PK id',.63)
entity(5.01,3.27,3.38,'bookings','PK booking_id  ·  FK user_id',.67)
entity(5.01,4.17,3.38,'outbox','PK event_id  ·  FK booking_id',.64)
arrow(s,6.7,3.05,6.7,3.27,fill='teal');arrow(s,6.7,3.94,6.7,4.17,fill='teal')
entity(9.08,2.43,3.47,'seats','PK showtime_id + seat_id',.8)
entity(9.08,3.68,3.47,'seat_holds','PK hold_id  ·  FK (showtime_id, seat_id)',.84)
arrow(s,10.81,3.23,10.81,3.68,fill='coral');text(s,11.02,3.34,1.3,.24,'1 : N',11,fill='coral')
rect(s,5.01,5.57,3.38,.38,'light','line',True);text(s,5.11,5.64,3.18,.24,'payments   ·   PK payment_ref',12.5,True)
rect(s,5.01,6.1,3.38,.38,'light','line',True);text(s,5.11,6.17,3.18,.24,'payment_attempts   ·   FK payment_ref',11.5,True)
arrow(s,6.7,5.95,6.7,6.1,fill='gold')
entity(9.08,5.58,3.47,'notifications','PK event_id  ·  booking_id (tham chiếu)',.8)
arrow(s,4.11,4.03,5.01,3.65,fill='muted',dash=True)
line(s,5.01,3.6,4.65,3.6,'muted',dash=True);line(s,4.65,3.6,4.65,5.76,'muted',dash=True);arrow(s,4.65,5.76,5.01,5.76,fill='muted',dash=True)
arrow(s,8.6,4.45,9.08,5.83,fill='muted',dash=True)
text(s,.62,6.69,12.1,.22,'Nét liền: FK nội miền     ·     Nét đứt: tham chiếu logic / owner API / sự kiện     ·     Lược đồ rút gọn các bảng nghiệp vụ chính',11,fill='muted')
note(s,'Sơ đồ ERD tổng quát được rút gọn để trình chiếu. Catalog có movies, rooms, showtimes và room_seats. Booking có users, bookings và outbox; các FK nội miền được database cưỡng chế. Seat có khóa ghép (showtime_id, seat_id), lịch sử seat_holds và FK vòng seats.hold_id được khai báo deferrable trong thiết kế đầy đủ. Payment có payments và payment_attempts. Notification chống lặp theo event_id. showtime_id và booking_id xuyên miền là tham chiếu logic, không phải FK giữa các database. Các bảng token, recovery, reporting và audit không vẽ đầy đủ ở mức tổng quát.','BaoCaoTongKet.docx, ERD và phụ lục A; docs/report/data-dictionary.json; docs/report/diagrams/16-erd.mmd')

# 06 — Domain ownership
s=slide(6,'05 / Quyền sở hữu dữ liệu','Mỗi miền có một chủ sở hữu ghi')
rows=[('Catalog','Phim · phòng · suất · quote','cinema_catalog','blue'),('Seat','Ghế · hold · hàng rào bán','cinema_seat','coral'),('Booking/Auth','Tài khoản · đơn · outbox · báo cáo','cinema_booking','teal'),('Payment','Payment · refund · đối soát','cinema_payment','gold'),('Notification','Inbox · delivery · retry','cinema_notification','purple')]
for i,(name,body,db,accent) in enumerate(rows):
 y=1.95+i*.78;rect(s,.55,y,12.23,.65,'white',radius=True);rect(s,.55,y,.06,.65,accent)
 text(s,.78,y+.15,2.24,.32,name,18,True,accent);text(s,3.05,y+.15,5.75,.34,body,18);text(s,9.15,y+.17,3.38,.31,db,15,fill='muted')
statement(s,'QUY TẮC','Không JOIN chéo database; dùng owner API hoặc projection có phiên bản.')
note(s,'Phân tách trách nhiệm ghi là nền tảng của kiến trúc. Chỉ Catalog quyết định cấu hình lịch/giá, chỉ Seat quyết định quyền sở hữu ghế, chỉ Payment xác nhận trạng thái tiền, Booking điều phối vòng đời đơn và Notification sở hữu delivery. Các role không được CONNECT vào database khác; nghiệm thu đã kiểm tra 20 kết nối chéo bị từ chối. Năm database độc lập không đồng nghĩa năm cụm PostgreSQL vật lý độc lập: hiện chúng cùng cụm HA.','docs/verification/availability/database-import.json; docs/verification/availability/flow.json; backend/scripts/independent-databases.js')

# 07 — Replicated data
s=slide(7,'06 / Câu hỏi hội đồng','Dữ liệu nào được đặt ở nhiều nơi — và vì sao?')
headers=[(.7,2.03,2.6,'DỮ LIỆU'),(3.45,2.03,4.25,'NƠI LƯU'),(8.1,2.03,4.3,'MỤC ĐÍCH')]
for x,y,w,t in headers:text(s,x,y,w,.3,t,12,True,'muted')
rows=[('Dữ liệu nghiệp vụ','PostgreSQL primary + standby','Phục hồi khi primary lỗi'),('Sự kiện & offset','Các replica trên Kafka ×3','Bền vững · tiếp tục tiêu thụ'),('Cache & khóa hỗ trợ','Redis primary + 2 replica','Khôi phục cache / kết nối'),('Tên phim · lịch · giá','Catalog → snapshot trong Booking','Giữ đúng thông tin lúc mua'),('Lịch phục vụ báo cáo','Catalog feed → Booking projection','Đọc nhanh · tránh JOIN chéo')]
for i,(a,b,c_) in enumerate(rows):
 y=2.65+i*.65;rect(s,.55,y,12.23,.57,'white',radius=True);text(s,.7,y+.12,2.6,.32,a,17,True);text(s,3.45,y+.12,4.3,.32,b,16);text(s,8.1,y+.12,4.45,.32,c_,16,fill='muted')
statement(s,'PHÂN BIỆT','Replication chịu lỗi; snapshot giữ lịch sử; projection phục vụ truy vấn.')
note(s,'Trả lời trực tiếp câu hỏi dữ liệu nào đặt nhiều nơi. Bản sao vật lý của PostgreSQL phục vụ HA; Kafka nhân bản log và consumer offset; Redis nhân bản cache, khóa hỗ trợ và trạng thái vận hành tạm. Snapshot Booking cố ý giữ tên phim, giờ chiếu, phòng và giá tại thời điểm giao dịch, không bị ghi lại khi Catalog thay đổi sau đó. Projection lịch chiếu trong Booking phục vụ báo cáo và có watermark/version. Đây là ba mục tiêu khác nhau: dự phòng, lịch sử và tối ưu đọc. Dữ liệu snapshot không được dùng thay nguồn quyết định hiện tại khi tạo hold mới. Redis replication bất đồng bộ không phải bằng chứng giữ được mọi khóa đã ACK.','BaoCaoTongKet.docx, snapshot/projection/ownership; backend/shared/inventory.js; backend/services/booking-order/src/modules/booking/reporting.projection.js')

# 08 — UC1 specification
s=slide(8,'07 / Use case 1','Đặt vé và giữ ghế có thời hạn')
tag(s,.57,1.85,2.85,'TÁC NHÂN: KHÁCH HÀNG','bluebg','blue')
for i,(h,b) in enumerate([('Chọn suất','Suất đang mở bán\nGhế thuộc đúng phòng'),('Kiểm tra quote','Giá từ Catalog\nĐúng version · còn hạn'),('Giữ ghế','Seat ghi hold + trạng thái\nBooking lưu snapshot')]):
 step(s,.55+i*4.18,2.58,3.86,f'0{i+1}',h,b,'coral' if i==2 else 'blue')
text(s,.75,5.22,5.6,.82,'Thành công\nPENDING_PAYMENT + thời hạn giữ ghế',19,True,'teal')
text(s,7.0,5.22,5.5,.82,'Từ chối\nGhế bận · quote cũ · suất hết bán',19,True,'coral')
statement(s,'NGUYÊN TẮC','Không nhận giá tiền từ trình duyệt làm nguồn quyết định.')
note(s,'Đặc tả UC1. Tác nhân là khách hàng đã đăng nhập. Tiền điều kiện: phim, phòng và suất hoạt động; thời điểm chiếu còn trong tương lai; danh sách ghế hợp lệ, không trùng và tối đa 10 ghế. Input là showtimeId, seatIds và idempotency key. Booking lấy quote từ Catalog, Seat kiểm tra lại version và thời hạn trong luồng giữ ghế, ghi trạng thái và hold bằng transaction. Booking lưu snapshot và hold IDs. Hậu điều kiện thành công: một booking PENDING_PAYMENT cùng các quyền giữ còn hạn. Nếu giữ nhóm thất bại, các hold đã lấy được được giải phóng bằng định danh gốc. Retry cùng key phải trả cùng booking, không tạo thêm tác động.','BaoCaoTongKet.docx, giao dịch tạo booking; backend/services/booking-order/src/modules/booking/booking.service.js; backend/services/seat-management/src/modules/hold/hold.service.js')

# 09 — UC1 distributed concurrency
s=slide(9,'08 / Use case 1 · Cơ chế','Hai client cùng ghế: quyền quyết định nằm ở Seat DB')
node(s,.55,2.15,2.05,.88,'Client A + B','',accent='blue',size=19)
node(s,3.15,2.15,2.3,.88,'Booking ×2','',accent='blue',size=19)
node(s,6.0,2.15,2.25,.88,'Seat ×2','',accent='coral',size=19)
node(s,9.2,2.15,3.58,.88,'Seat database','',accent='teal',size=20)
arrow(s,2.6,2.59,3.15,2.59,fill='blue');arrow(s,5.45,2.59,6,2.59,fill='blue');arrow(s,8.25,2.59,9.2,2.59,fill='coral')
text(s,3.18,3.35,2.3,.65,'Request key bền vững\nKhông tạo đơn lặp',16,fill='muted')
text(s,6.02,3.35,2.45,.65,'Redis NX/PX + Lua\nKhóa hỗ trợ',16,fill='muted')
text(s,9.25,3.35,3.35,1.0,'Transaction + version\nKiểm tra trạng thái / hold\nGhi có điều kiện',18,True,'teal')
rect(s,.55,4.8,12.23,1.15,'navy',radius=True)
text(s,.85,5.02,3.2,.7,'20 yêu cầu',31,True,'white')
text(s,4.55,5.02,3.3,.7,'1 thành công',31,True,'FFFFFF')
text(s,8.45,5.02,4.0,.7,'19 cạnh tranh',31,True,'FFFFFF')
text(s,.72,6.3,12,.42,'Redis mất khóa sau failover cũng không được làm mất hàng rào nhất quán trong database.',17,fill='muted')
note(s,'Hai replica không dùng bộ nhớ cục bộ để quyết định ghế còn trống. Redis NX/PX giảm cạnh tranh và Lua chỉ giải phóng khóa của đúng owner. Tuy nhiên Redis có thể mất write đã ACK khi failover; bảo vệ cuối cùng vẫn là Seat database với transaction, version và điều kiện trạng thái. Cùng một ghế chỉ một transaction thắng. Nghiệm thu riêng trên database đã tách ghi nhận 20 client, một thành công và 19 HTTP 409. Chỉ số này mô tả workload nhỏ đã chạy, không phải benchmark tải sản xuất.','docs/verification/availability/sales-barrier.json; backend/services/seat-management/src/modules/hold/hold.service.js')

# 10 — UC2 specification
s=slide(10,'09 / Use case 2','Thanh toán và phát hành vé')
tag(s,.57,1.85,2.25,'PROVIDER HIỆN TẠI: MOCK','goldbg','gold')
for i,(h,b) in enumerate([('Khởi tạo','Booking còn hiệu lực\nMột payment / booking'),('Xác nhận tiền','Kết quả từ Payment\nKhông tin trạng thái client'),('Phát hành vé','Xác nhận nhóm ghế\nBOOKED + PAID + outbox')]):
 step(s,.55+i*4.18,2.58,3.86,f'0{i+1}',h,b,'teal' if i==2 else 'blue')
text(s,.75,5.2,5.8,.84,'Thành công\nVé có QR · ghế BOOKED',20,True,'teal')
text(s,7.0,5.2,5.45,.84,'Kết quả chưa rõ\nTra cứu / đối soát · PAYMENT_REVIEW',19,True,'coral')
statement(s,'BẤT BIẾN','Không chuyển BOOKED chỉ vì trình duyệt báo thanh toán thành công.')
note(s,'Đặc tả UC2. Tác nhân là khách hàng có booking và hold chưa hết hạn. Booking khởi tạo hoặc trả lại payment đã có theo bookingId; số tiền được tính từ snapshot hợp lệ. Sau xác nhận ở Payment, Booking xác nhận cả nhóm hold tại Seat rồi lưu BOOKED/PAID cùng outbox trong một transaction Booking. Nếu phản hồi giữa các service bị mất, worker tra cứu định danh đã lưu thay vì tạo thanh toán khác. Luồng đã được kiểm tra qua trình duyệt và hủy/hoàn sau thử. Runtime vẫn là mock, chưa có merchant ngân hàng thực; slide không tuyên bố đang thu tiền thật.','BaoCaoTongKet.docx, payment/recovery; docs/verification/availability/flow.json; backend/services/payment/src/modules/payment')

# 11 — Event choreography
s=slide(11,'10 / Use case 2 · Độ tin cậy','Ghi đơn trước, phát sự kiện sau — không bỏ mất ý định')
cols=[.55,3.75,6.95,10.15]
for x,name,sub,accent in [(cols[0],'Booking DB','BOOKED + PAID + outbox','blue'),(cols[1],'Outbox worker','Claim lease · retry','teal'),(cols[2],'Kafka ×3','acks=all · min ISR=2','gold'),(cols[3],'Notification DB','Inbox dedup + delivery','purple')]:node(s,x,2.5,2.63,1.25,name,sub,accent,18)
for x in [3.18,6.38,9.58]:arrow(s,x,3.12,x+.57,3.12,fill='teal' if x<6.4 else 'gold')
tag(s,.75,4.18,2.2,'CÙNG TRANSACTION','bluebg','blue')
tag(s,4.0,4.18,2.12,'CHỈ CLAIM CÓ LEASE','tealbg','teal')
tag(s,7.12,4.18,2.18,'ACK RỒI MỚI SENT','goldbg','gold')
tag(s,10.37,4.18,2.15,'CHỐNG LẶP EVENT ID','purplebg','purple')
rect(s,.55,5.2,12.23,.72,'white','line',True);text(s,.78,5.39,11.75,.37,'Kafka gián đoạn → giữ PENDING → phát lại → inbox bỏ bản lặp.',20,True)
text(s,.72,6.3,12,.34,'Thông báo theo eventual consistency; SMTP hiện chưa cấu hình gửi email thật.',17,fill='muted')
note(s,'Transaction Booking lưu đơn và outbox đồng thời, nên không có khoảng trống kiểu đơn commit nhưng chưa lưu ý định phát sự kiện. Worker dùng claim/lease và không giữ row lock trong lúc gọi mạng. Khi Kafka ACK, outbox mới được đánh dấu SENT. Nếu gửi thành công nhưng mất ACK, sự kiện có thể được phát lại; Notification dùng event_id và aggregateVersion để chống trùng và bỏ sự kiện cũ. Đây là at-least-once kết hợp idempotent consumer, không phải exactly-once email. SMTP chưa được cấu hình; delivery có thể PENDING hoặc DEAD kèm lý do, không ghi SENT giả.','BaoCaoTongKet.docx, outbox/inbox; docs/RECOVERY_PROTOCOL.md; backend/shared/outbox.js; backend/services/notification/src/modules/notification')

# 12 — UC3
s=slide(12,'11 / Use case 3','Hủy vé và hoàn tiền có kiểm soát')
for i,(h,b) in enumerate([('Kiểm tra điều kiện','Đúng chủ đơn · chưa check-in\nChưa tới giờ chiếu'),('Hoàn tiền','CANCELLING → Payment\nMột refundRef bền vững'),('Trả ghế & kết thúc','Release theo hold gốc\nCANCELLED + REFUNDED')]):
 step(s,.55+i*4.18,2.38,3.86,f'0{i+1}',h,b,'coral' if i==1 else 'blue')
rect(s,.55,4.98,12.23,.85,'coralbg',radius=True);text(s,.78,5.2,11.75,.42,'Refund chưa rõ kết quả → REVIEW; không tự hoàn tiền lại.',22,True,'coral')
text(s,.72,6.25,12,.5,'Hủy trước thanh toán: giải phóng hold, không tạo tác động hoàn tiền.',18,fill='muted')
note(s,'Đặc tả UC3. Khách hàng chỉ được hủy đơn của mình, chưa check-in và chưa tới giờ chiếu; không hủy PAYING trực tiếp ở lịch sử mà hủy giao dịch tại checkout. Với vé đã trả tiền, Booking chuyển CANCELLING, gọi Payment hoàn tiền với định danh bền vững, rồi trả ghế bằng hold ID gốc và hoàn tất CANCELLED/REFUNDED. Nếu response refund không rõ, phải tra cứu hoặc đưa REVIEW; không gọi hoàn tiền lặp mù. Hủy đơn chưa thanh toán chỉ trả hold. Hiện là hoàn toàn bộ, chưa có partial refund hoặc phí hủy.','BaoCaoTongKet.docx, giao dịch hủy/refund; docs/RECOVERY_PROTOCOL.md; docs/verification/availability/flow.json')

# 13 — Cross DB correctness
s=slide(13,'12 / Phân tán dữ liệu','Sửa lịch và giữ ghế: phối hợp qua hàng rào bán')
node(s,.55,2.2,3.08,1.0,'Catalog service','Journal trong Catalog DB','blue',20)
node(s,5.13,2.2,3.08,1.0,'Seat service','Barrier trong Seat DB','coral',20)
node(s,9.7,2.2,3.08,1.0,'Booking service','Snapshot trong Booking DB','teal',20)
arrow(s,3.63,2.7,5.13,2.7,'HTTP freeze',fill='coral',ly=2.3)
arrow(s,9.7,2.7,8.21,2.7,'HTTP hold',fill='teal',ly=2.3)
for x,num,head,body in [(.65,'1','Chặn nhận hold mới','Seat ghi barrier bền vững'),(4.86,'2','Sửa lịch rồi commit','Catalog ghi kết quả operation'),(9.05,'3','Kiểm chứng rồi mở','Chỉ COMMITTED / ABORTED')]:
 text(s,x,3.85,3.9,.4,num+'  '+head,19,True);text(s,x,4.5,3.7,.75,body,18,fill='muted')
statement(s,'KHI MẤT PHẢN HỒI','Không tự mở bán theo TTL khi kết quả sửa lịch chưa rõ.',accent='coral')
note(s,'Đây là thay đổi bắt buộc khi tách database. Advisory lock cùng tên ở hai database không còn đồng bộ nhau. Catalog tạo journal PENDING rồi yêu cầu Seat ghi barrier. Seat giữ cùng khóa cục bộ với transaction tạo hold và kiểm tra barrier trong transaction đó. Catalog sửa lịch sau kiểm tra hold/booking và ghi COMMITTED cùng transaction thay đổi. Khi rollback rõ thì ABORTED. Seat chỉ tháo barrier sau khi hỏi owner Catalog thấy trạng thái terminal. Recovery bỏ qua journal row đang bị transaction giữ khóa, còn intent bỏ dở có thể được hủy bền vững. Không dùng lease hết hạn để mở bán mù. Bài thử đã xác nhận quote cũ bị từ chối, 20 client một thắng, giữ ghế chặn sửa giá và các race không tạo snapshot sai giá.','backend/shared/sales-barrier.js; docs/verification/availability/sales-barrier.json; BaoCaoTongKet.docx, phụ lục D.4')

# 14 — Where distributed
s=slide(14,'13 / Tính phân tán','Phân tán ở xử lý, dữ liệu và phục hồi')
items=[('XỬ LÝ','Replica Booking / Seat','HTTP cân bằng tải\nKhông giữ trạng thái quyết định trong RAM','blue'),('DỮ LIỆU','Owner + bản sao có mục đích','SQL nội miền · snapshot\nProjection có watermark / version','teal'),('PHỤC HỒI','Idempotency + saga / outbox','Deadline · lease · retry hữu hạn\nTra cứu trạng thái / REVIEW','coral')]
for i,(ey,h,b,a) in enumerate(items):
 x=.55+i*4.18;rect(s,x,2.12,3.86,3.45,'white','line',True);text(s,x+.22,2.4,3.42,.3,ey,12,True,a);text(s,x+.22,3.05,3.42,.9,h,24,True);text(s,x+.22,4.3,3.4,1.03,b,18,fill='muted')
statement(s,'NHẤT QUÁN','Ghế / tiền: bảo vệ bất biến cục bộ. Báo cáo / thông báo: đồng bộ dần.')
note(s,'Tính phân tán không chỉ là có nhiều container. Ở tầng xử lý, request có thể đi qua replica khác và vẫn tra đúng dữ liệu bền vững. Ở tầng dữ liệu, từng miền có chủ sở hữu, gọi API thay đọc chéo và dùng bản sao có mục đích. Ở tầng phục hồi, giao dịch qua nhiều service không có một transaction SQL chung; Booking điều phối theo state machine, lưu ý định và kết quả, rồi phục hồi bằng ID cũ. Ghế và tiền có bất biến mạnh trong database owner. Báo cáo và thông báo chấp nhận eventual consistency, phải hiển thị hoặc theo dõi độ trễ. Mất response là trạng thái chưa rõ, không đồng nghĩa thất bại.','BaoCaoTongKet.docx, phần II–IV; docs/RECOVERY_PROTOCOL.md; docs/DATA_OWNERSHIP.md')

# 15 — Evidence, bounded claims
s=slide(15,'14 / Kiểm chứng','Kết quả có thể đối chiếu lại',dark=True)
for x,big,label in [(.7,'20 → 1','Client tranh ghế → đơn thành công'),(4.95,'5 / 5','Miền dữ liệu khớp hash khi chuyển'),(9.2,'4 / 4','Nhóm thử lỗi thành phần đạt')]:
 text(s,x,2.2,3.6,.95,big,43,True,'white');text(s,x,3.25,3.5,.88,label,19,fill='B5C0D3')
line(s,.7,4.45,12.6,4.45,'34405A',1)
text(s,.75,4.9,5.5,.72,'Checkout → PAID\nHủy → REFUNDED · ghế AVAILABLE',21,True,'white')
text(s,7.1,4.9,5.4,.72,'20 kết nối database chéo\nBị từ chối bằng quyền CONNECT',21,True,'white')
text(s,.75,6.35,11.8,.34,'Bằng chứng: database-import.json · sales-barrier.json · flow.json · failover.json',13,fill='B5C0D3')
note(s,'Số liệu lấy từ evidence của deployment hiện hành, không dùng benchmark marketing. 20 client tranh một ghế có đúng một thắng và 19 xung đột hợp lệ. Năm miền được chuyển vào database riêng với count/hash khớp. Bảy instance truy cập đúng database và role của mình. Checkout qua trình duyệt đã đạt BOOKED/PAID, sau đó hủy/hoàn thành CANCELLED/REFUNDED và trả ghế. Hai mươi phép CONNECT sang database miền khác bị từ chối. Bốn nhóm thử lỗi Redis, Nginx, HAProxy và Kafka đều đạt trong phạm vi đã đo: Redis chuyển primary và tiếp tục tranh ghế đúng; Nginx có một mẫu unavailable trước khi proxy route sang node còn lại; khi HAProxy chính dừng phải dùng endpoint phụ 25174, chưa có VIP; mất một Kafka broker/controller vẫn ACK với ISR tối thiểu 2 và checkout/hoàn tiền đạt. Các giao dịch kiểm chứng dùng mock và được giữ audit; không phải doanh thu ngân hàng. Những phép thử lỗi cần xem riêng kết quả, không suy số replica thành bảo đảm zero downtime.','docs/verification/availability/database-import.json; docs/verification/availability/sales-barrier.json; docs/verification/availability/flow.json; docs/verification/availability/health.json; docs/verification/availability/failover.json')

# 16 — Close / roadmap
s=slide(16,'15 / Kết luận','Một ghế. Một quyền sở hữu hợp lệ.',dark=True)
text(s,.7,2.0,11.9,.9,'Phân tán để mở rộng và phục hồi,\nnhất quán để giữ đúng cam kết với khách hàng.',29,True,'white')
for x,k,h,b in [(.75,'01','Đã có','Service · database riêng\nIdempotency · outbox\nRecovery có đối soát'),(4.96,'02','Giới hạn hiện tại','1 host · 2 endpoint proxy\nPayment mock\nSMTP chưa bật'),(9.17,'03','Bước tiếp theo','3 máy độc lập + VIP / LB\nKiểm chứng mất host\nMerchant thật')]:
 text(s,x,3.8,3.5,.35,k,14,True,'4DC4B7');text(s,x,4.35,3.5,.4,h,22,True,'white');text(s,x,4.97,3.5,1.2,b,18,fill='B5C0D3')
text(s,.75,6.52,11.8,.32,'THẢO LUẬN  /  Kiến trúc · nhất quán dữ liệu · khả năng chịu lỗi',14,True,'white')
note(s,'Kết lại bằng bất biến nghiệp vụ, không kết bằng số lượng công nghệ. Hệ thống đã chạy các service độc lập và database riêng, có idempotency, snapshot, projection, outbox/inbox và recovery. Dự phòng trên cùng host chưa bảo vệ khỏi mất host; hai endpoint HAProxy chưa có VIP chuyển tự động. Thanh toán thật và SMTP chưa nghiệm thu. Giai đoạn tiếp theo cần tối thiểu ba máy hoặc failure domain độc lập, phân bố quorum và replica, bổ sung endpoint HA thực, rồi thử mất máy từ client bên ngoài. Nếu được hỏi vì sao dữ liệu ở nhiều nơi, phân biệt replication, snapshot và projection như slide 7.','BaoCaoTongKet.docx, giới hạn và phụ lục D; infra/live/compose.yml; docs/verification/availability/health.json')

prs.core_properties.title='CineMax | Bảo vệ hệ thống đặt vé phân tán'
prs.core_properties.subject='HLD, ERD, quyền sở hữu dữ liệu, ba use case và cơ chế nhất quán'
prs.core_properties.author='Cinema Management'
prs.core_properties.keywords='CineMax, HLD, ERD, distributed systems, PostgreSQL, Kafka, Redis'
prs.core_properties.comments=''
assert len(prs.slides)==16
prs.save(OUT)
# Build-time artifact audit (all diagrams must remain editable).
check=Presentation(OUT)
report={'file':OUT.name,'slides':len(check.slides),'nativeShapes':sum(len(s.shapes) for s in check.slides),'pictureShapes':sum(sh.shape_type==13 for s in check.slides for sh in s.shapes),'notesSlides':sum(bool(s.notes_slide.notes_text_frame.text.strip()) for s in check.slides),'aspectRatio':'16:9','font':FONT}
(ROOT/'docs/slides/validation.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report,indent=2))
