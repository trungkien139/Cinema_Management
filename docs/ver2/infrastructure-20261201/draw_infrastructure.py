"""Native SVG diagrams matching the reference's deployment layers, with CineMax data."""
from pathlib import Path
from html import escape
ROOT=Path(__file__).resolve().parent
BLUE='#173b60';LINE='#506f8c';PALE='#eff5fb';GREEN='#eaf4ef';INK='#142c43'
def begin(w,h):
 return [f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10z" fill="{LINE}"/></marker></defs><rect width="100%" height="100%" fill="white"/><g font-family="Times New Roman" fill="{INK}">']
def box(s,x,y,w,h,fill=PALE,stroke=LINE,r=8,dash=False):s.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="2"'+(' stroke-dasharray="10 6"' if dash else '')+'/>')
def txt(s,x,y,lines,size=28,bold=False,anchor='middle',color=INK,leading=None):
 if isinstance(lines,str):lines=[lines]
 leading=leading or size*1.2
 s.append(f'<text x="{x}" y="{y}" text-anchor="{anchor}" font-size="{size}" font-weight="{"bold" if bold else "normal"}" fill="{color}">')
 for i,line in enumerate(lines):s.append(f'<tspan x="{x}" dy="{0 if i==0 else leading}">{escape(line)}</tspan>')
 s.append('</text>')
def arrow(s,x1,y1,x2,y2,label=None,dash=False):
 s.append(f'<path d="M{x1},{y1} L{x2},{y2}" fill="none" stroke="{LINE}" stroke-width="2.5" marker-end="url(#arrow)"'+(' stroke-dasharray="8 5"' if dash else '')+'/>')
 if label:txt(s,(x1+x2)/2,(y1+y2)/2-9,label,24)
def finish(s,name):
 s.append('</g></svg>');(ROOT/(name+'.svg')).write_text('\n'.join(s))
# Reference-inspired infrastructure plate: access, three hosts, shared cluster layer, role matrix.
s=begin(2100,1280)
txt(s,1050,48,'HẠ TẦNG TRIỂN KHAI CINEMAX: BA MÁY VẬT LÝ',40,True)
box(s,30,90,270,100);txt(s,165,128,['Khách hàng / ADMIN','Trình duyệt'],28,True)
box(s,480,90,710,100);txt(s,835,126,['Tailscale Services · HTTPS/WSS 443','https://cinemax.tail411db8.ts.net'],28,True)
arrow(s,300,140,480,140,'HTTPS / WSS')
box(s,30,220,560,82,GREEN);txt(s,310,253,['Frontend React SPA · cùng artifact','API và WebSocket dùng cùng origin'],27)
box(s,710,220,480,82,GREEN);txt(s,950,252,['Notification → SMTP STARTTLS 587','Email xác nhận · tên gửi CineMax'],27)

# Physical machines are peers; no Kubernetes master is invented.
box(s,20,330,1400,690,'#f9fbfd',dash=True)
txt(s,720,367,'Mạng riêng Tailscale · Docker Desktop trên từng máy',31,True)
xs=[40,500,960];names=['A · macOS ARM64','B · Windows AMD64','C · Windows AMD64'];ips=['100.90.1.98','100.89.119.61','100.93.150.22']
for x,name,ip in zip(xs,names,ips):
 box(s,x,391,440,600,'white')
 box(s,x,391,440,84,BLUE,BLUE);txt(s,x+220,426,[name,ip],29,True,color='white')
 box(s,x+14,491,412,76);txt(s,x+220,523,['Entry Tailscale · HAProxy web','Nginx: web / API / WebSocket'],26)
 box(s,x+14,583,412,126);txt(s,x+220,617,['Catalog · Seat · Booking/Auth','Payment · Notification','5 instance ứng dụng / máy'],28,True)
 box(s,x+14,725,412,100,GREEN);txt(s,x+220,758,['PostgreSQL 16 + Patroni','Đủ 5 database theo service','HAProxy SQL · cổng 6432'],26)
 box(s,x+14,841,412,80);txt(s,x+220,873,['etcd · Redis + Sentinel','Kafka broker/controller'],28)
 txt(s,x+220,958,'12 container + 1 entry riêng',26)
# One service identity fans out to three independently deployed entries.
arrow(s,835,190,1310,190);arrow(s,1310,190,1310,379)
s.append(f'<path d="M260 379 H1310" stroke="{LINE}" stroke-width="2.5" fill="none"/>')
for center in [260,720,1180]:arrow(s,center,379,center,390)
box(s,30,1050,1390,170,GREEN,dash=True)
txt(s,725,1089,'CÁC CỤM DỮ LIỆU DÙNG CHUNG VỀ MẶT LOGIC',31,True)
txt(s,725,1131,['PostgreSQL: 1 primary + 2 standby · WAL sao chép cả 5 database','etcd: quorum 2/3 · Redis: 1 primary + 2 replica, 3 Sentinel','Kafka: 3 broker/controller · RF3 · min ISR2 · producer acks=all'],28)
# Right-side roles, platform and operational constraints.
box(s,1460,90,610,470,'white')
box(s,1460,90,610,70,BLUE,BLUE);txt(s,1765,135,'VAI TRÒ VÀ NỀN TẢNG',32,True,color='white')
for n,(name,ip) in enumerate(zip(names,ips)):
 y=160+n*125
 if n%2==0:box(s,1462,y,606,125,'#f5f8fb',stroke='#f5f8fb',r=0)
 txt(s,1482,y+38,name,29,True,anchor='start')
 txt(s,1482,y+78,'Đủ 5 app + thành viên các cụm HA',26,anchor='start')
 txt(s,1482,y+110,ip,26,anchor='start')
box(s,1460,590,610,270,GREEN)
txt(s,1490,631,'PHÂN BỐ VÀ DỰ PHÒNG',30,True,anchor='start')
txt(s,1490,680,['• 15 app instance, cùng phục vụ.','• 5 database / role, không JOIN chéo.','• Primary được Patroni điều phối;','  không gắn cố định với máy A/B/C.','• Chịu mất 1 máy khi đủ điều kiện.'],28,anchor='start',leading=34)
box(s,1460,890,610,330)
txt(s,1490,933,'QUẢN TRỊ VÀ GIỚI HẠN',30,True,anchor='start')
txt(s,1490,978,['Portainer, Prometheus, Grafana,','Alertmanager, exporter đặt trên A.','Payment mock; SMTP đã tích hợp.','URL dùng trong tailnet, không public.','Thiếu quorum: không cam kết ghi.','Giám sát hiện chưa có dự phòng.'],27,anchor='start',leading=35)
txt(s,30,1260,'Luồng API: Trình duyệt → TailVIP / entry A/B/C → HAProxy → Nginx → service → database owner qua SQL proxy.',27,anchor='start')
finish(s,'infrastructure-overview')
# Detail plate: same three-node deployment, explicit container/host ports and replication protocols.
s=begin(2100,1250)
txt(s,1050,49,'PHÂN BỐ CONTAINER VÀ GIAO THỨC LIÊN MÁY',39,True)
txt(s,1050,96,'A: 100.90.1.98  |  B: 100.89.119.61  |  C: 100.93.150.22',29)
for x,name,ip in zip([30,720,1410],names,ips):
 box(s,x,135,660,815,'#f9fbfd');box(s,x,135,660,67,BLUE,BLUE);txt(s,x+330,180,name,32,True,color='white')
 box(s,x+18,222,624,105);txt(s,x+330,257,['Entry HTTPS/WSS :443 → HAProxy web :5174','Nginx web; gateway nội bộ :18082 → :8081'],29)
 txt(s,x+330,376,'5 SERVICE · CONTAINER → HOST PORT',28,True)
 for n,(a,b) in enumerate([('Catalog','4006 → 14006'),('Seat','4001 → 14001'),('Booking/Auth','4003 → 14003'),('Payment','4004 → 14004'),('Notification','4005 → 14005')]):
  yy=403+n*59;box(s,x+18,yy,624,52,'white');txt(s,x+38,yy+35,a,28,True,anchor='start');txt(s,x+595,yy+35,b,28,anchor='end')
 box(s,x+18,720,624,202,GREEN)
 txt(s,x+330,759,['PostgreSQL/Patroni + HAProxy SQL :6432','PG :25432 → :5432 · Patroni :18080 → :8008','etcd :2379 / :2380 · Redis :16379','Sentinel :26379 · Kafka :29092 / :29093'],28,leading=40)
box(s,30,982,2040,213,GREEN,dash=True)
txt(s,1050,1024,'GIAO TIẾP VÀ SAO CHÉP QUA TAILSCALE',32,True)
txt(s,1050,1069,['HTTP/JSON owner API: local-first, hai máy còn lại làm dự phòng; có secret, correlation và deadline.','WAL: sao chép cả năm DB; etcd/Raft: metadata và lease; Redis: async replication + Sentinel discovery.','Kafka protocol: sao chép partition/offset; outbox → Kafka → inbox → SMTP; xử lý lặp theo eventId.'],29,leading=43)
txt(s,1050,1230,'Cổng là cấu hình publish của lab; không thể hiện các dịch vụ này được mở công khai trên Internet.',27)
finish(s,'node-protocols')
