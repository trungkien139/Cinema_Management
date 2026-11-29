"""Revise a copy of the user-edited presentation. Never write the source presentation."""
from pathlib import Path
import json
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE, MSO_CONNECTOR
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.oxml.xmlchemy import OxmlElement

ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'CineMax_BaoVe_16Slide_Ver2.pptx'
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
 text(s,11.8,7.1,.96,.24,f'{index:02d} / 18',10,True,muted,align='right')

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

import hashlib,re,shutil
from copy import deepcopy
SRC=ROOT/'CineMax_BaoVe_16Slides.pptx'
manifest=json.loads((ROOT/'docs/ver2/source-manifest.json').read_text())
assert hashlib.sha256(SRC.read_bytes()).hexdigest()==manifest['sourceSha256'][SRC.name], 'Source slides changed during generation.'
shutil.copy2(SRC,OUT)
prs=Presentation(OUT)
original=list(prs.slides)
assert len(original)==17

def replace_text(shape,value,size=None):
 tf=shape.text_frame
 first=next((r for p in tf.paragraphs for r in p.runs),None)
 rpr=deepcopy(first._r.rPr) if first is not None and first._r.rPr is not None else None
 ppr=deepcopy(tf.paragraphs[0]._p.pPr) if tf.paragraphs and tf.paragraphs[0]._p.pPr is not None else None
 tf.clear()
 for i,item in enumerate(value.split('\n')):
  p=tf.paragraphs[0] if i==0 else tf.add_paragraph()
  if ppr is not None:p._p.insert(0,deepcopy(ppr))
  r=p.add_run();r.text=item
  if rpr is not None:r._r.insert(0,deepcopy(rpr))
  if size is not None:r.font.size=Pt(size)
 return shape

def swap(s,old,new,size=None):
 found=False
 for sh in s.shapes:
  if sh.has_text_frame and sh.text.strip()==old.strip():replace_text(sh,new,size);found=True
 if not found:raise ValueError('Source text not found: '+old)

def wipe(s):
 for sh in list(s.shapes):sh._element.getparent().remove(sh._element)

def notes(s,body):
 s.notes_slide.notes_text_frame.text=body+'\n\nBaseline Ver2: multihost và năm database theo phạm vi do chủ dự án chốt. Các kết quả checkpoint cũ không phải số đo mới trên Tailscale.'

# Cover, retaining the source's identity and title.
s=original[0]
swap(s,'7 INSTANCE ỨNG DỤNG','10 INSTANCE ỨNG DỤNG',10)
swap(s,'Một website. Nhiều service.\nNhóm 2','Một website · Ba máy qua Tailscale\nNhóm 2 · Phiên bản 2',20)
notes(s,'Kiến trúc Ver2 giữ một website, năm service, mười instance trên ba máy và năm database độc lập. Mac A chạy Catalog/Notification và các node etcd/Kafka/Redis/Sentinel; hai Windows B/C chạy PostgreSQL HA và hai edge. Năm database là năm namespace/quyền riêng trên cùng cụm PostgreSQL B/C, không phải năm cluster riêng. Tài liệu mô tả theo giả định cấu hình đã hoàn thiện của chủ dự án; không tự chứng nhận runtime bằng việc xuất slide.')

# Clean the member page added by the user, retaining all five actual names/IDs.
s=original[1];wipe(s);title(s,2,'Nhóm 2','Thành viên thực hiện')
members=[('Lương Trung Kiên','B23DCCC090'),('Dương Văn Ninh','B23DCCC126'),('Phạm Thế Hiệp','B23DCCC062'),('Bùi Văn Nam','B23DCCC118'),('Vũ Trọng Tiến','B23DCCC158')]
positions=[(.55,2.3),(4.72,2.3),(8.9,2.3),(2.64,4.5),(6.82,4.5)]
for (name,code),(x,y) in zip(members,positions):
 rect(s,x,y,3.86,1.5,'white','line',True);text(s,x+.2,y+.3,3.46,.45,name,22,True);text(s,x+.2,y+.95,3.46,.35,code,16,fill='muted')
notes(s,'Danh sách thành viên và mã sinh viên được giữ theo báo cáo gốc. Trang này chỉ nêu thành viên, không gán vai trò hoặc đóng góp quá khứ khi chưa có xác nhận.')

# HLD: retain native editable diagram shapes and update replica/data/network labels.
s=original[3]
for a,b in [('Catalog :4006','Catalog ×2'),('Booking :4003','Booking/Auth ×2'),('Seat :4001','Seat ×2'),('Payment :4004','Payment ×2'),('Notification :4005','Notification ×2')]:swap(s,a,b,17)
swap(s,'PostgreSQL HA  ·  5 database riêng  ·  SQL/TCP + role theo miền','PostgreSQL B/C  ·  5 database riêng  ·  SQL/TCP qua proxy',15)
swap(s,'Mỗi service → database riêng (SQL/TCP)','Liên máy qua IP Tailscale; SQL qua hai proxy B/C:6432',11.5)
notes(s,'HLD: frontend HTTP JSON/WebSocket tới HAProxy/Nginx B/C; proxy route tới hai instance mỗi service. Owner API HTTP JSON dùng secret/correlation/deadline qua internal B/C:18082. Mỗi service truy cập đúng DB qua proxy B/C:6432. Seat/Catalog dùng RESP và Sentinel; Booking phát outbox vào Kafka, Notification tiêu thụ với inbox/version. PostgreSQL replication bằng WAL, etcd Raft chỉ dùng cho điều phối. Tailscale là lớp kết nối giữa máy, không tự route service hoặc tạo VIP. Runtime Payment vẫn mock, SMTP chưa bật.')

# Replace the single-host deployment page with the actual Ver2 allocation.
s=original[4];wipe(s);title(s,5,'Kiến trúc triển khai Ver2','Ba máy vật lý · mười instance ứng dụng')
for x,name,ip,apps,data,accent in [
 (.55,'Mac A','100.90.1.98','Catalog\nNotification','Không chạy PostgreSQL','blue'),
 (4.72,'Windows B','100.89.119.61','Catalog · Booking/Auth\nSeat · Payment','PostgreSQL + edge B','teal'),
 (8.9,'Windows C','100.91.49.103','Booking/Auth · Seat\nPayment · Notification','PostgreSQL + edge C','coral')]:
 rect(s,x,2.0,3.86,3.95,'white','line',True)
 text(s,x+.2,2.25,3.46,.45,name,24,True,accent)
 text(s,x+.2,2.95,3.46,.4,ip,18,fill='muted')
 text(s,x+.2,3.72,3.46,1.0,apps,20,True)
 text(s,x+.2,5.13,3.46,.5,data,17,fill='muted')
statement(s,'TRÊN CẢ BA MÁY','etcd · Kafka · Redis/Sentinel; primary/leader là vai trò động.',accent='teal')
notes(s,'A là Mac 100.90.1.98; B/C là hai Windows 100.89.119.61 và 100.91.49.103. Catalog A/B, Booking B/C, Seat B/C, Payment B/C, Notification A/C: mỗi service hai instance ở hai máy khác nhau. Mỗi máy có etcd, một Kafka broker/controller, Redis và Sentinel. Chỉ B/C có PostgreSQL và edge. Primary khởi tạo có thể là B nhưng không cố định. Hai node PostgreSQL cùng sao chép cả năm database; synchronous mode bật, strict tắt nên không bảo đảm mọi ACK có standby lúc một node vắng. Hai URL web chưa có VIP tự chuyển. Docker Desktop có Linux ảo hóa nội bộ, không phải các service native không có virtualization.')

# ERD labels are real independent DBs while preserving all entity/FK shapes.
s=original[5]
for a,b in [('CATALOG DB','cinema_catalog'),('BOOKING DB','cinema_booking'),('SEAT DB','cinema_seat'),('PAYMENT DB','cinema_payment'),('NOTIFICATION DB','cinema_notification')]:swap(s,a,b,12)
notes(s,'ERD rút gọn của năm database: Catalog có movies/rooms/showtimes/room_seats; Booking users/bookings/outbox; Seat seats/seat_holds; Payment payments/payment_attempts; Notification notifications. FK chỉ cưỡng chế trong DB owner, ID xuyên DB là tham chiếu logic/API/event. Sales journal và sales barrier là hai bảng điều phối bổ sung, không vẽ đầy đủ trên sơ đồ tổng quát. Tên schema nội miền có thể giữ nguyên trong mỗi database riêng.')

s=original[6]
notes(s,'Mỗi role chỉ CONNECT và DML trong database của mình: cinema_catalog, cinema_seat, cinema_booking, cinema_payment, cinema_notification. Role không phải superuser. Service không cần ở cùng máy database: Catalog trên Mac A có thể dùng DB trên primary B/C. Năm database cùng thuộc một cụm replication, nên lỗi cụm chung vẫn tác động nhiều service. Migration ledger và quyền quản trị tách khỏi runtime.')
s=original[7]
swap(s,'PostgreSQL primary + standby','PostgreSQL B/C: 5 DB + bản sao',15)
notes(s,'Dữ liệu đặt nhiều nơi gồm bản sao vật lý năm database trên PG B/C để phục hồi, Kafka log/offset trên ba broker để bền vững, Redis primary/replica để hỗ trợ cache/lock, snapshot Booking để giữ tên phim/giờ/giá lúc mua, và projection Catalog feed tại Booking để đọc báo cáo không JOIN chéo. Replication, snapshot và projection phục vụ ba mục đích khác nhau. Non-strict có khoảng ghi không được bảo vệ đồng bộ khi standby vắng; Redis async không giữ chắc mọi khóa đã ACK.')

# Retain the three use cases, adding a consistent scope note to their speaker notes.
for index in [2,8,9,10,11,12,13,14]:
 s=original[index]
 old=s.notes_slide.notes_text_frame.text
 # Keep the original business explanation and source references; make measurement scope explicit.
 s.notes_slide.notes_text_frame.text=old+'\n\nCập nhật Ver2: nghiệp vụ này chạy qua replica trên A/B/C và database owner riêng. Số đo hoặc test ID kế thừa thuộc checkpoint có nguồn, không phải số đo mới trên Tailscale. Các khóa Catalog/Seat liên miền được thay bằng sales journal/barrier; không dựa vào advisory lock xuyên database.'

# The original evidence page must not present local metrics as new multihost tests.
s=original[15];wipe(s);title(s,17,'Kiểm chứng Ver2','Kế thừa bằng chứng · đo đa máy riêng',dark=True)
for x,big,label in [(.7,'20 → 1','Bài tranh ghế ở checkpoint trước'),(4.95,'5 DB','Phân miền trong baseline Ver2'),(9.2,'3 MÁY','A/B/C kết nối qua Tailscale')]:
 text(s,x,2.2,3.6,.95,big,43,True,'white');text(s,x,3.25,3.5,.88,label,19,fill='B5C0D3')
line(s,.7,4.45,12.6,4.45,'34405A',1)
text(s,.75,4.9,5.5,.95,'Kế thừa\nCheckout · refund · idempotency',21,True,'white')
text(s,7.1,4.9,5.4,.95,'Nghiệm thu đa máy\nTắt host · ACK · RTO/RPO · rejoin',21,True,'white')
text(s,.75,6.35,11.8,.34,'Không dùng số đo một host để thay kết quả kiểm thử Tailscale.',15,fill='B5C0D3')
notes(s,'20 client một thắng/19 xung đột, regression và checkout/refund là bằng chứng kế thừa có nguồn từ checkpoint trước. Hai con số 5 DB và 3 máy trên slide là mô tả baseline chủ dự án chốt, không phải số phép thử pass mới. Nghiệm thu đa máy cần log host, trạng thái quorum/ISR/sync, ACK journal ngoài host lỗi, RTO/RPO và rejoin; không tạo số đo khi chưa có biên bản. Cần thử đúng CONNECT ngoài database và race journal/barrier. Tắt B/C phải phân biệt recovery database với đổi URL web thủ công; strict=false không được gán bảo đảm strict cũ.')

# Closing page: replace the old one-host limitation and future deployment claim.
s=original[16]
swap(s,'Service · database riêng\nIdempotency · outbox\nRecovery có đối soát','3 host · 5 database riêng\n10 instance ứng dụng\nOutbox · recovery',18)
swap(s,'1 host · 2 endpoint proxy\nPayment mock\nSMTP chưa bật','Hai PG · non-strict\nWeb đổi endpoint thủ công\nMock · SMTP chưa bật',17)
swap(s,'3 máy độc lập + VIP / LB\nKiểm chứng mất host\nMerchant thật','Đo lỗi host · ACK/RPO\nURL tự chuyển · fencing\nMerchant / SMTP thật',17)
notes(s,'Ver2 đã mô tả multihost với năm database độc lập theo yêu cầu. Giá trị cốt lõi vẫn là một ghế không bán trùng, một ý định không nhân payment và có đường phục hồi. Giới hạn còn lại gồm hai PG non-strict, chưa có một URL tự chuyển, chưa nghiệm thu mọi partition/fencing, Payment mock và SMTP chưa bật. Đề xuất tiếp theo là đo lỗi host/ACK/RTO/RPO và hoàn thiện những giới hạn này, không phải ghi tiếp việc đã tách database như còn chưa làm.')

# Add exactly one responsibility slide; original contains 17 slides, so target has 18.
s=slide(3,'Tổ chức thực hiện','Phân chia công việc','Đề xuất phân công theo phạm vi Ver2; nhóm xác nhận khi bàn giao.')
for x,w,value in [(.74,2.9,'THÀNH VIÊN'),(3.7,5.5,'PHẠM VI'),(9.45,3.1,'BÀN GIAO')]:text(s,x,2.35,w,.3,value,12,True,'muted')
assign=[
 ('Lương Trung Kiên','HLD · multihost · Tailscale','Tích hợp / tài liệu'),
 ('Dương Văn Ninh','Catalog · Admin · lịch chiếu','Quote / feed / UI'),
 ('Phạm Thế Hiệp','Payment · checkout · refund','Idempotency / review'),
 ('Bùi Văn Nam','Booking · Seat · giữ ghế','Barrier / tranh ghế'),
 ('Vũ Trọng Tiến','Notification · QA chịu lỗi','Inbox / evidence')]
for i,(name,scope,output) in enumerate(assign):
 y=2.95+i*.62;rect(s,.55,y,12.23,.52,'white',radius=True)
 text(s,.74,y+.1,2.82,.3,name,17,True)
 text(s,3.7,y+.1,5.45,.3,scope,17)
 text(s,9.45,y+.1,3.08,.3,output,16,fill='muted')
statement(s,'PHỐI HỢP','Mỗi phần bàn giao source/config, migration, test và hướng dẫn phục hồi.')
notes(s,'Bảng phân công là đề xuất cho phiên bản tài liệu này dựa trên năm thành viên có trong báo cáo gốc. Không đại diện cho thống kê đóng góp quá khứ hoặc xác nhận ai đã thực hiện một commit. Nhóm có thể điều chỉnh vai trò theo năng lực và biên bản thực tế. Người vận hành máy B/C chưa được suy ra từ IP. Mỗi người bàn giao hợp đồng/API, migration, test đã chạy, giới hạn và cách phục hồi; kiểm thử tích hợp là trách nhiệm phối hợp của cả nhóm.')
new=prs.slides._sldIdLst[-1];prs.slides._sldIdLst.remove(new);prs.slides._sldIdLst.insert(2,new)

# Make all page numbers match the actual 18-slide deck, retaining the original slide order.
for index,s in enumerate(prs.slides,1):
 for sh in s.shapes:
  if sh.has_text_frame and re.fullmatch(r'\d{2}\s*/\s*(16|18)',sh.text.strip()):replace_text(sh,f'{index:02d} / 18',10)
assert len(prs.slides)==18
prs.core_properties.title='CineMax Ver2 — Ba máy qua Tailscale, năm database độc lập'
prs.core_properties.subject='HLD, ERD, phân bố dữ liệu, use case và phân chia công việc'
prs.core_properties.author='Nhóm 2';prs.core_properties.last_modified_by='Nhóm 2';prs.core_properties.comments=''
prs.save(OUT)
assert hashlib.sha256(SRC.read_bytes()).hexdigest()==manifest['sourceSha256'][SRC.name]
print(json.dumps({'file':OUT.name,'slides':len(prs.slides),'nativeShapes':sum(len(s.shapes) for s in prs.slides),'notesSlides':sum(bool(s.notes_slide.notes_text_frame.text.strip()) for s in prs.slides),'originalUnchanged':True},ensure_ascii=False))
