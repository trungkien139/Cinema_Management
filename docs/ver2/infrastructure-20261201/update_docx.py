from pathlib import Path
import json,hashlib,io
from docx import Document
from docx.oxml.ns import qn
from docx.shared import Pt
from PIL import Image
ROOT=Path(__file__).resolve().parents[3];DIR=Path(__file__).resolve().parent
SOURCE=ROOT/'docs/ver2/.runtime/backups/BaoCaoTongKetVer2-before-infrastructure-20261201.docx'
TARGET=DIR/'BaoCaoTongKetVer2.infrastructure.docx'
doc=Document(SOURCE)
def rewrite(p,text):
 nodes=list(p._p.iter(qn('w:t')))
 if nodes:
  nodes[0].text=text
  for n in nodes[1:]:n.text=''
 else:p.add_run(text)
# Use the current user-edited report, preserving its complex fields, bookmarks and sections.
figures={}
for i,p in enumerate(doc.paragraphs):
 if p._p.xpath('.//w:drawing'):
  caption=doc.paragraphs[i+1]
  number=int(caption.text.split('.')[0].split()[-1]);figures[number]=(p,caption)
updates={3:('infrastructure-overview','Hình 3. Hạ tầng triển khai CineMax trên ba máy vật lý'),31:('node-protocols','Hình 31. Phân bố container và giao thức trên A/B/C')}
for num,(name,title) in updates.items():
 p,cap=figures[num];rid=p._p.xpath('.//a:blip/@r:embed')[0]
 part=doc.part.related_parts[rid];part._blob=(DIR/(name+'.png')).read_bytes()
 if hasattr(part,'_image'):part._image=None
 with Image.open(io.BytesIO(part.blob)) as im:w,h=im.size
 # Landscape section: reserve caption and running footer.
 maxw=24.7*360000;maxh=14.7*360000
 width=min(maxw,maxh*w/h);height=width*h/w
 for e in p._p.xpath('.//wp:extent | .//a:xfrm/a:ext'):
  e.set('cx',str(int(width)));e.set('cy',str(int(height)))
 p.paragraph_format.keep_with_next=True;rewrite(cap,title)
 # Change the label in the list of figures, retaining its PAGEREF cache and bookmark link.
 for other in doc.paragraphs:
  if other is cap:continue
  if other.text.startswith(f'Hình {num}.') and other._p.xpath('.//w:instrText'):
   texts=list(other._p.iter(qn('w:t')))
   if texts:texts[0].text=title
for p in doc.paragraphs:
 if p.text.startswith('Kiến trúc gồm tầng truy cập, tầng biên, năm miền nghiệp vụ'):
  rewrite(p,'Hạ tầng CineMax được tổ chức thành luồng truy cập chung, ba máy triển khai ngang hàng và các cụm dữ liệu phân bố trên cả ba máy. Người dùng và quản trị viên truy cập cùng website qua Tailscale Services. Mỗi máy có đủ tầng biên, năm service và các thành viên hạ tầng, tổng cộng 15 app instance. Sơ đồ thể hiện vị trí triển khai vật lý; quyền sở hữu dữ liệu và giao tiếp giữa các miền được phân tích ở các mục tiếp theo.')
 elif p.text=='Các tầng chức năng, vị trí triển khai và giao thức được xác định như sau:':
  rewrite(p,'Sơ đồ đọc từ trên xuống: client và URL chung; entry/proxy trên từng máy; năm service; PostgreSQL và các thành viên etcd, Redis/Sentinel, Kafka. Khung dữ liệu phía dưới mô tả cụm logic hình thành từ các thành viên trên A/B/C, không phải một máy trung tâm thứ tư. Bảng bên phải tổng hợp vai trò, nền tảng và phạm vi dự phòng.')
 elif p.text.startswith('A, B và C đều chạy Catalog, Seat, Booking/Auth'):
  rewrite(p,'Ba máy có cùng bộ thành phần nghiệp vụ: Catalog, Seat, Booking/Auth, Payment và Notification; mỗi service có một instance trên từng máy. Mỗi host còn có PostgreSQL/Patroni, etcd, Redis, Sentinel, Kafka, HAProxy và Nginx: 12 container trong stack nghiệp vụ và một entry riêng. Sơ đồ dưới đây thể hiện cổng container/cổng host để đối chiếu cấu hình; các tuyến liên máy đi qua Tailscale, còn tuyến local dùng Docker DNS.')
# Platform/role table analogous to the reference; no invented vCPU/RAM allocation.
for t in doc.tables:
 if t.cell(0,0).text=='Máy / IP Tailscale':
  values=[['Máy / IP Tailscale','Nền tảng và vai trò','Bộ thành phần triển khai'],['A · 100.90.1.98','macOS ARM64; node ứng dụng, dữ liệu và quản trị. App native ARM64; PostgreSQL image amd64 qua lớp tương thích.','5 service; PG/Patroni, etcd, Redis/Sentinel, Kafka, HAProxy/Nginx, entry. Thêm Portainer và giám sát.'],['B · 100.89.119.61','Windows AMD64; node ứng dụng và dữ liệu; Docker Desktop chạy Linux containers.','5 service; PG/Patroni, etcd, Redis/Sentinel, Kafka, HAProxy/Nginx, entry.'],['C · 100.93.150.22','Windows AMD64; node ứng dụng và dữ liệu; Docker Desktop chạy Linux containers.','5 service; PG/Patroni, etcd, Redis/Sentinel, Kafka, HAProxy/Nginx, entry.']]
  for row,vals in zip(t.rows,values):
   for cell,text in zip(row.cells,vals):
    cell.text=text
    for p in cell.paragraphs:
     p.paragraph_format.line_spacing=1.0
     for run in p.runs:run.font.name='Times New Roman';run.font.size=Pt(14)
  for c in t.rows[0].cells:
   for p in c.paragraphs:
    for run in p.runs:run.bold=True
# Keep user edits and neutral authorship metadata.
doc.core_properties.last_modified_by='Nhóm thực hiện đề tài CineMax'
doc.save(TARGET)
manifest={'sourceSha256':hashlib.sha256(SOURCE.read_bytes()).hexdigest(),'candidate':str(TARGET.relative_to(ROOT)),'figuresReplaced':[3,31],'imageReference':'IMG_6326.HEIC','implementationChanged':False}
(DIR/'changes.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2))
print(json.dumps(manifest,ensure_ascii=False))
