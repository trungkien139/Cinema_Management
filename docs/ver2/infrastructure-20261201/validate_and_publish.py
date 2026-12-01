from pathlib import Path
import hashlib,json,re,shutil
from docx import Document
from docx.oxml.ns import qn
import pymupdf
ROOT=Path(__file__).resolve().parents[3];DIR=Path(__file__).resolve().parent
source=ROOT/'docs/ver2/.runtime/backups/BaoCaoTongKetVer2-before-infrastructure-20261201.docx'
candidate=DIR/'BaoCaoTongKetVer2.infrastructure.docx';target=ROOT/'BaoCaoTongKetVer2.docx'
pdf=pymupdf.open(candidate.with_suffix('.pdf'));doc=Document(candidate);before=Document(source)
def norm(t):return re.sub(r'\s+','',t).lower()
pages=[norm(p.get_text()) for p in pdf]
bookmarks={}
for b in doc._element.xpath('.//w:bookmarkStart'):
 name=b.get(qn('w:name'),'')
 if not name.startswith('cmx_'):continue
 p=b.getparent()
 while p is not None and p.tag!=qn('w:p'):p=p.getparent()
 if p is not None:
  text=''.join(p.itertext()) if False else ''.join(x.text or '' for x in p.iter(qn('w:t')))
  hits=[i+1 for i,t in enumerate(pages) if norm(text) in t]
  if hits:bookmarks[name]=hits[-1]
updated=0;missing=[]
for instr in doc._element.xpath('.//w:instrText'):
 m=re.search(r'PAGEREF\s+(\w+)',instr.text or '')
 if not m:continue
 if m[1] not in bookmarks:missing.append(m[1]);continue
 p=instr.getparent()
 while p.tag!=qn('w:p'):p=p.getparent()
 seen=False
 for e in p.iter():
  if e is instr:seen=True;continue
  if seen and e.tag==qn('w:t'):
   e.text=str(bookmarks[m[1]]);updated+=1;break
assert not missing,missing
assert updated==88,updated
assert len(doc.inline_shapes)==len(before.inline_shapes)==31
assert len(doc.tables)==len(before.tables)==51
assert doc.tables[0]._tbl.xpath('.//w:t/text()')==before.tables[0]._tbl.xpath('.//w:t/text()')
assert len(doc._element.xpath('.//w:bookmarkStart'))==len(before._element.xpath('.//w:bookmarkStart'))
assert not doc._element.xpath('.//w:ins | .//w:del')
assert all(len(p.get_text().strip())>12 for p in pdf)
outside=[]
for i,p in enumerate(pdf):
 for b in p.get_text('dict')['blocks']:
  r=pymupdf.Rect(b['bbox'])
  if r.x0<-1 or r.y0<-1 or r.x1>p.rect.width+1 or r.y1>p.rect.height+1:outside.append((i+1,list(r)))
assert not outside,outside
# No infrastructure changes; preserve the user's current report until this version passes validation.
assert source.read_bytes()==target.read_bytes(),'Report was edited externally; reconcile before overwrite.'
protected={}
for name in ['BaoCaoTongKet.docx','Mẫu PTTK.docx','CineMax_BaoVe_16Slides.pptx','CineMax_BaoVe_16Slide_Ver2.pptx']:
 if (ROOT/name).exists():protected[name]=hashlib.sha256((ROOT/name).read_bytes()).hexdigest()
doc.save(candidate);shutil.copy2(candidate,target)
assert all(hashlib.sha256((ROOT/n).read_bytes()).hexdigest()==h for n,h in protected.items())
validation={'updatedDate':'2026-12-01','reference':'IMG_6326.HEIC','layout':'access flow / three physical hosts / cluster infrastructure / roles and platform / communication protocols','diagramsReplaced':[3,31],'pagesRendered':len(pdf),'figures':31,'tables':51,'pageReferencesUpdated':updated,'blankPages':0,'outOfPageBlocks':0,'coverPreserved':True,'bookmarksPreserved':True,'originalDocumentsUnchanged':protected,'sourceSha256':hashlib.sha256(source.read_bytes()).hexdigest(),'resultSha256':hashlib.sha256(target.read_bytes()).hexdigest(),'infrastructureChanged':False}
(DIR/'validation.json').write_text(json.dumps(validation,ensure_ascii=False,indent=2));print(json.dumps(validation,ensure_ascii=False,indent=2))
