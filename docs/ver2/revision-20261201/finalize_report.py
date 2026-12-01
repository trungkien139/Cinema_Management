from pathlib import Path
import json,re,hashlib,zipfile,shutil
import pymupdf
from docx import Document
from docx.oxml.ns import qn
ROOT=Path(__file__).resolve().parents[3];REV=Path(__file__).resolve().parent
candidate=REV/'BaoCaoTongKetVer2.review.docx';pdf=pymupdf.open(candidate.with_suffix('.pdf'))
def norm(s):return re.sub(r'\s+','',s).lower()
pages=[norm(p.get_text()) for p in pdf]
records=json.loads((REV/'page-references.json').read_text());doc=Document(candidate)
refs={};missing=[]
for r in records:
 hits=[i+1 for i,t in enumerate(pages) if norm(r['text']) in t]
 if hits:refs[r['bookmark']]=hits[-1]
 else:missing.append(r)
assert not missing,missing
for field in doc._element.xpath('.//w:fldSimple'):
 instr=field.get(qn('w:instr'),'');m=re.search(r'PAGEREF\s+(\w+)',instr)
 if m and m[1] in refs:
  field.find('.//'+qn('w:t')).text=str(refs[m[1]])
# Assert content, key invariants, and complete body typography before publication.
full='\n'.join(p.text for p in doc.paragraphs)+'\n'+'\n'.join(c.text for t in doc.tables for row in t.rows for c in row.cells)
for stale in ['mười instance','100.91.49.103','do chủ dự án yêu cầu coi','Hai PostgreSQL/Patroni B/C','SMTP chưa cấu hình']:
 assert stale not in full,stale
for required in ['15 instance','100.93.150.22','synchronous_mode_strict=false','cinema_notification','1 HTTP201, 19 HTTP409','STARTTLS','Dữ liệu nào được đặt ở nhiều nơi']:
 assert required in full,required
bad_fonts=[]
for r in doc._element.xpath('.//w:r[w:t]'):
 f=r.find('./'+qn('w:rPr')+'/'+qn('w:rFonts'));size=r.find('./'+qn('w:rPr')+'/'+qn('w:sz'))
 if f is None or f.get(qn('w:ascii'))!='Times New Roman' or size is None or size.get(qn('w:val'))!='28':bad_fonts.append(''.join(r.xpath('./w:t/text()')))
assert not bad_fonts,bad_fonts[:10]
assert len(doc.inline_shapes)==31
assert len([p for p in doc.paragraphs if re.match(r'^Hình \d+\.',p.text) and not p._p.xpath('.//w:fldSimple')])==31
assert not doc._element.xpath('.//w:ins | .//w:del | .//w:commentRangeStart')
assert all(len(p.get_text().strip())>12 for p in pdf),'Blank page'
# Check visible text and image extents against physical page bounds.
outside=[]
for i,p in enumerate(pdf):
 for block in p.get_text('dict')['blocks']:
  rect=pymupdf.Rect(block['bbox'])
  if rect.x0 < -1 or rect.y0 < -1 or rect.x1>p.rect.width+1 or rect.y1>p.rect.height+1:outside.append({'page':i+1,'box':list(rect)})
assert not outside,outside
protected=json.loads((REV/'protected-sources.json').read_text())
assert all(hashlib.sha256((ROOT/name).read_bytes()).hexdigest()==value for name,value in protected.items())
# Do not overwrite an externally edited report between preparation and publication.
backup=ROOT/'docs/ver2/.runtime/backups/BaoCaoTongKetVer2-before-20261201.docx'
target=ROOT/'BaoCaoTongKetVer2.docx'
assert target.read_bytes()==backup.read_bytes(),'Target changed since backup; reconcile before saving.'
doc.save(candidate)
shutil.copy2(candidate,target)
validation={'updatedDate':'2026-12-01','evidenceThrough':'2026-11-30','pagesRendered':len(pdf),'figures':31,'newDiagrams':6,'redrawnDiagrams':9,'tables':len(doc.tables),'paragraphs':len(doc.paragraphs),'pageReferences':len(refs),'font':'Times New Roman','fontSizePt':14,'blankPages':0,'outOfPageBlocks':0,'trackedChanges':0,'protectedSourcesUnchanged':True,'originalBackup':str(backup.relative_to(ROOT)),'sha256':hashlib.sha256(target.read_bytes()).hexdigest(),'scope':'Document only; no new live fault tests, payments or emails performed.'}
(REV/'validation.json').write_text(json.dumps(validation,ensure_ascii=False,indent=2))
print(json.dumps(validation,ensure_ascii=False,indent=2))
