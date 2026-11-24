"""Validate release artifacts and links without claiming a Word pagination/render test."""
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as E
import re,json,hashlib,argparse
root=Path(__file__).resolve().parents[2]
parser=argparse.ArgumentParser()
parser.add_argument('--docx',default='BaoCaoTongKet.docx')
parser.add_argument('--output',default='docs/report/validation.json')
args=parser.parse_args()
md=(root/'BaoCaoTongKet.md').read_text()
assert not re.search(r'\{\{[A-Z_]+\}\}|\bTODO\b|\bTBD\b',md)
refs=re.findall(r'!?\[[^\]]*\]\(([^)]+)\)',md)
for ref in refs:
 if not ref.startswith(('https://','http://','#')):assert(root/ref).exists(),ref
images=re.findall(r'!\[[^\]]*\]\(([^)]+)\)',md);assert len(images)==25
sources=list((root/'docs/report/diagrams').glob('*.mmd'));assert len(sources)==21
for source in sources:
 png=root/'docs/report/assets'/f'{source.stem}.png';assert png.exists()
 assert png.stat().st_mtime>=source.stat().st_mtime,source
for evidence in ['docs/verification/phase5/backend-tests.txt','docs/verification/phase5/browser-tests.txt','docs/verification/phase5/final-after-review/result.json','docs/verification/phase2/final/result.json']:
 assert(root/evidence).exists(),evidence
x=json.loads((root/'docs/report/data-dictionary.json').read_text())
assert len(x['columns'])==198
assert len({(c['table_schema'],c['table_name'])for c in x['columns']})==23
ns={'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
with ZipFile(root/args.docx)as z:
 for name in z.namelist():
  if name.endswith(('.xml','.rels')):E.fromstring(z.read(name))
 doc=E.fromstring(z.read('word/document.xml'));styles=E.fromstring(z.read('word/styles.xml'))
 for run in doc.findall('.//w:r',ns):
  if not ''.join(t.text or ''for t in run.findall('w:t',ns)):continue
  size=run.find('w:rPr/w:sz',ns);assert size is not None and size.get('{'+ns['w']+'}val')=='28'
  f=run.find('w:rPr/w:rFonts',ns);assert f is not None and f.get('{'+ns['w']+'}ascii')=='Times New Roman'
 for key in ['Normal','Heading1','Heading2','Heading3','Heading4']:
  s=next(s for s in styles.findall('w:style',ns)if s.get('{'+ns['w']+'}styleId')==key)
  assert s.find('w:rPr/w:sz',ns).get('{'+ns['w']+'}val')=='28'
 media=[n for n in z.namelist()if n.startswith('word/media/')];assert len(media)==25
 assert sorted(hashlib.sha256(z.read(n)).hexdigest()for n in media)==sorted(hashlib.sha256((root/ref).read_bytes()).hexdigest()for ref in images)
result={'markdownLinksChecked':len(refs),'diagrams':21,'uiScreenshots':4,'databaseTables':23,'databaseColumns':198,'docxEmbeddedImages':25,'font':'Times New Roman','fontSizePt':14,'xmlValid':True,'wordPaginationRendered':False}
(root/args.output).write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps(result,indent=2))
