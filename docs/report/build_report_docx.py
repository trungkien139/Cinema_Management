"""Build the Word companion from BaoCaoTongKet.md. No business data or credentials are read."""
from pathlib import Path
import re
import argparse
import shutil
import os
from datetime import datetime, timezone
from docx import Document
from docx.shared import Pt, Cm, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.section import WD_SECTION_START, WD_ORIENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from PIL import Image

ROOT=Path(__file__).resolve().parents[2]
SOURCE=ROOT/'BaoCaoTongKet.md'
parser=argparse.ArgumentParser()
parser.add_argument('--output',default='BaoCaoTongKet.docx')
parser.add_argument('--replace-open',action='store_true',help='Explicitly replace the requested open report after making a private backup.')
args=parser.parse_args()
OUTPUT=ROOT/args.output
if (OUTPUT.parent/('.~lock.'+OUTPUT.name+'#')).exists() and not args.replace_open:
    raise SystemExit('Report is open in an editor; use --output or explicitly --replace-open with the owner request.')
if OUTPUT.exists() and args.replace_open:
    backup=ROOT/'database/backups'/('report-'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ'))
    backup.mkdir(parents=True,mode=0o700)
    shutil.copy2(OUTPUT,backup/OUTPUT.name)
    os.chmod(backup/OUTPUT.name,0o600)
FONT='Times New Roman'
DARK='17324D'
doc=Document()
def font(run,bold=None):
    run.font.name=FONT;run.font.size=Pt(14)
    if bold is not None:run.bold=bold
    props=run._element.get_or_add_rPr()
    fonts=props.rFonts
    if fonts is None:fonts=OxmlElement('w:rFonts');props.insert(0,fonts)
    for key in ('ascii','hAnsi','eastAsia','cs'):fonts.set(qn('w:'+key),FONT)
    size=props.find(qn('w:szCs'))
    if size is None:size=OxmlElement('w:szCs');props.append(size)
    size.set(qn('w:val'),'28')
    return run

def section_config(s,landscape=False):
    s.orientation=WD_ORIENT.LANDSCAPE if landscape else WD_ORIENT.PORTRAIT
    s.page_width=Cm(29.7 if landscape else 21);s.page_height=Cm(21 if landscape else 29.7)
    s.top_margin=Cm(2);s.bottom_margin=Cm(2);s.left_margin=Cm(3);s.right_margin=Cm(2)
    s.header_distance=Cm(.8);s.footer_distance=Cm(.8)
section_config(doc.sections[0])
for style in doc.styles:
    if style.type in (1,2):
        style.font.name=FONT;style.font.size=Pt(14)
        rpr=style.element.get_or_add_rPr();rf=rpr.rFonts
        if rf is None:rf=OxmlElement('w:rFonts');rpr.insert(0,rf)
        for key in ('ascii','hAnsi','eastAsia','cs'):rf.set(qn('w:'+key),FONT)
normal=doc.styles['Normal'];normal.paragraph_format.line_spacing=1.5
normal.paragraph_format.space_after=Pt(6)
for name in ['Heading 1','Heading 2','Heading 3','Heading 4']:
    s=doc.styles[name];s.font.color.rgb=RGBColor.from_string(DARK);s.font.bold=True
    s.paragraph_format.space_before=Pt(12);s.paragraph_format.space_after=Pt(6)
    s.paragraph_format.keep_with_next=True
footer=doc.sections[0].footer.paragraphs[0];footer.alignment=WD_ALIGN_PARAGRAPH.CENTER
font(footer.add_run(''))
fld=OxmlElement('w:fldSimple');fld.set(qn('w:instr'),'PAGE')
r=OxmlElement('w:r');rpr=OxmlElement('w:rPr');rfonts=OxmlElement('w:rFonts');rfonts.set(qn('w:ascii'),FONT);rfonts.set(qn('w:hAnsi'),FONT);rpr.append(rfonts);size=OxmlElement('w:sz');size.set(qn('w:val'),'28');rpr.append(size);r.append(rpr);t=OxmlElement('w:t');t.text='1';r.append(t);fld.append(r);footer._p.append(fld)

inline=re.compile(r'(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))')
def add_inline(par,text,bold=False):
    for part in inline.split(text):
        if not part:continue
        if part.startswith('**') and part.endswith('**'):font(par.add_run(part[2:-2]),True)
        elif part.startswith('`') and part.endswith('`'):font(par.add_run(part[1:-1]),bold)
        elif re.match(r'^\[[^\]]+\]\([^)]+\)$',part):
            label,url=re.match(r'^\[([^\]]+)\]\(([^)]+)\)$',part).groups()
            if url.startswith('https://'):
                h=OxmlElement('w:hyperlink');h.set(qn('r:id'),par.part.relate_to(url,RT.HYPERLINK,is_external=True))
                rr=OxmlElement('w:r');pr=OxmlElement('w:rPr');rf=OxmlElement('w:rFonts')
                for key in ('ascii','hAnsi','eastAsia','cs'):rf.set(qn('w:'+key),FONT)
                pr.append(rf);sz=OxmlElement('w:sz');sz.set(qn('w:val'),'28');pr.append(sz)
                color=OxmlElement('w:color');color.set(qn('w:val'),'244F78');pr.append(color);rr.append(pr)
                tx=OxmlElement('w:t');tx.text=label;rr.append(tx);h.append(rr);par._p.append(h)
            else:font(par.add_run(label),bold)
        else:font(par.add_run(part.replace('\\|','|')),bold)

def paragraph(text='',style=None):
    p=doc.add_paragraph(style=style)
    if style is None:p.alignment=WD_ALIGN_PARAGRAPH.JUSTIFY
    add_inline(p,text)
    return p

def table_rows(lines):
    rows=[]
    for line in lines:
        cells=[x.strip()for x in re.split(r'(?<!\\)\|',line.strip().strip('|'))]
        if all(re.fullmatch(r':?-{3,}:?',x.replace(' ',''))for x in cells):continue
        rows.append(cells)
    return rows

def add_table(lines):
    rows=table_rows(lines);cols=max(map(len,rows));tab=doc.add_table(rows=1,cols=cols)
    tab.style='Table Grid';tab.autofit=False
    widths=([4.3,11.7] if cols==2 else [16/cols]*cols)
    for idx,row in enumerate(rows):
        cells=tab.rows[0].cells if idx==0 else tab.add_row().cells
        trpr=tab.rows[idx]._tr.get_or_add_trPr();no=OxmlElement('w:cantSplit');trpr.append(no)
        if idx==0:
            repeat=OxmlElement('w:tblHeader');repeat.set(qn('w:val'),'true');trpr.append(repeat)
        for j,cell in enumerate(cells):
            cell.width=Cm(widths[j]);p=cell.paragraphs[0]
            p.paragraph_format.space_after=Pt(3);p.paragraph_format.space_before=Pt(3);p.paragraph_format.line_spacing=1.15
            add_inline(p,row[j]if j<len(row)else'',idx==0)
            if idx==0:
                shade=OxmlElement('w:shd');shade.set(qn('w:fill'),DARK);cell._tc.get_or_add_tcPr().append(shade)
                for run in p.runs:run.font.color.rgb=RGBColor(255,255,255)
    paragraph()

WIDE={'07-create','08-payment','09-refund','13-events','16-erd','18-erd-catalog','19-erd-booking','20-erd-seat-payment-notification','21-multihost-target'}
images=[]
def add_image(alt,ref):
    path=ROOT/ref
    if not path.exists():raise FileNotFoundError(path)
    wide=path.stem in WIDE
    if wide:section_config(doc.add_section(WD_SECTION_START.NEW_PAGE),True)
    p=doc.add_paragraph();p.alignment=WD_ALIGN_PARAGRAPH.CENTER;p.paragraph_format.keep_with_next=True
    with Image.open(path)as im:w,h=im.size
    maxw=(24.7 if wide else 16)/2.54
    maxh=(13.7 if wide else 22)/2.54
    width=min(maxw,maxh*w/h)
    p.add_run().add_picture(str(path),width=Inches(width))
    caption=paragraph(alt);caption.alignment=WD_ALIGN_PARAGRAPH.CENTER
    caption.paragraph_format.space_after=Pt(12)
    for run in caption.runs:run.italic=True
    images.append(ref)
    if wide:section_config(doc.add_section(WD_SECTION_START.NEW_PAGE),False)

lines=SOURCE.read_text().splitlines();i=0;in_style=False;in_code=False
while i<len(lines):
    line=lines[i]
    if line.startswith('<style>'):in_style=True;i+=1;continue
    if in_style:
        if '</style>'in line:in_style=False
        i+=1;continue
    if line.startswith('```'):in_code=not in_code;i+=1;continue
    if in_code:
        # Wrap command lines at shell argument boundaries without changing text content.
        chunks=[];current=''
        for word in line.split(' '):
            if len(current)+len(word)>90:chunks.append(current);current=word
            else:current+=((' 'if current else'')+word)
        if current:chunks.append(current)
        for chunk in chunks or ['']:
            p=paragraph(chunk);p.paragraph_format.line_spacing=1.0;p.paragraph_format.space_after=Pt(2)
            shade=OxmlElement('w:shd');shade.set(qn('w:fill'),'F2F5F8');p._p.get_or_add_pPr().append(shade)
        i+=1;continue
    if not line.strip():i+=1;continue
    if line.startswith('|'):
        block=[]
        while i<len(lines)and lines[i].startswith('|'):block.append(lines[i]);i+=1
        add_table(block);continue
    m=re.fullmatch(r'!\[([^\]]+)\]\(([^)]+)\)',line)
    if m:add_image(*m.groups());i+=1;continue
    m=re.match(r'^(#{1,4}) (.*)',line)
    if m:
        level=len(m.group(1));text=m.group(2);p=paragraph(text,'Heading '+str(level))
        if text.startswith(('PHẦN ','PHỤ LỤC ','TÀI LIỆU THAM KHẢO'))or text=='MỤC LỤC':p.paragraph_format.page_break_before=True
        if text.startswith(('HỌC VIỆN ','TÀI LIỆU PHÂN TÍCH ','HỆ THỐNG QUẢN LÝ')):
            p.alignment=WD_ALIGN_PARAGRAPH.CENTER;p.paragraph_format.space_before=Pt(24);p.paragraph_format.space_after=Pt(24)
        i+=1;continue
    stripped=line.lstrip()
    if stripped.startswith('- '):
        indent_level=(len(line)-len(stripped))//2
        p=paragraph('• '+stripped[2:])
        p.paragraph_format.left_indent=Cm(.5 + .5*indent_level)
        p.paragraph_format.first_line_indent=Cm(-.5)
    else:
        p=paragraph(line)
        if re.match(r'^\d+\. ',line):p.paragraph_format.left_indent=Cm(.6);p.paragraph_format.first_line_indent=Cm(-.6)
    i+=1
props=doc.core_properties
props.title='CineMax – Tài liệu phân tích thiết kế phần mềm và tổng kết hệ thống'
props.subject='Cinema_Management: nghiệp vụ đặt vé, hệ thống phân tán và kết quả kiểm chứng'
props.author='Cinema_Management';props.last_modified_by='Cinema_Management'
props.keywords='CineMax, phân tích thiết kế, PostgreSQL, distributed systems'
props.comments='';props.language='vi-VN'
props.created=datetime.now(timezone.utc);props.modified=datetime.now(timezone.utc)
# Remove theme-font overrides so Word cannot substitute Calibri/Cambria for the requested font.
for rf in doc.styles.element.iter(qn('w:rFonts')):
    for key in list(rf.attrib):
        if key.endswith('Theme'):del rf.attrib[key]
    for key in ('ascii','hAnsi','eastAsia','cs'):rf.set(qn('w:'+key),FONT)
for language in doc.styles.element.iter(qn('w:lang')):language.set(qn('w:val'),'vi-VN')
temporary=OUTPUT.with_name('.'+OUTPUT.name+'.tmp')
doc.save(temporary)
os.replace(temporary,OUTPUT)
print(f'{OUTPUT.name}: {len(doc.paragraphs)} paragraphs; {len(doc.tables)} tables; {len(images)} images; Times New Roman 14 pt')
