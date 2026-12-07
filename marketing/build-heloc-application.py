#!/usr/bin/env python3
"""
Build the fillable HELOC application PDF.

Produces marketing/out/heloc-application.pdf -- one US Letter page with
typeable boxes (fill it in on screen in any PDF reader, or print it). The
questions mirror the online form at /heloc, so an application that arrives
on paper carries the same information. Like the online form it does NOT ask
for a Social Security number; the team collects that directly later.

Rebuild after a wording or brand change:  python3 marketing/build-heloc-application.py
Needs: pip install reportlab pillow
"""
import pathlib
from PIL import Image
from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import letter
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

ROOT = pathlib.Path(__file__).resolve().parent
OUT = ROOT / 'out'
OUT.mkdir(exist_ok=True)
PDF = OUT / 'heloc-application.pdf'

NAVY = HexColor('#04162A')
NAVY_MED = HexColor('#0E2A47')
GOLD = HexColor('#C0954A')
LABEL = HexColor('#2A3A4F')
MUTED = HexColor('#6B7A90')
BORDER = HexColor('#C2CFDE')
FILL = HexColor('#FBFCFE')

PHONE = '(845) 828-0731'
EMAIL = 'Info@JayCapitalFunding.com'
URL = 'www.jaycapitalfunding.com/heloc'
ADDRESS = '8 Murin Street, Spring Valley, NY 10977'

W, H = letter
M = 46                      # side margin
CW = W - 2 * M              # content width
GAP = 14                    # space between boxes on one row
BOX_H = 21
LABEL_GAP = 4               # label baseline to box top
ROW = 40                    # one label + box row, top to top


def logo() -> tuple[ImageReader, float]:
    im = Image.open(ROOT.parent / 'brand/png/jcf-logo-horizontal.png')
    im = im.crop(im.getbbox())
    bg = Image.new('RGB', im.size, (255, 255, 255))   # print dislikes alpha
    bg.paste(im, mask=im.split()[3])
    return ImageReader(bg), im.width / im.height


class Form:
    def __init__(self, c: canvas.Canvas):
        self.c = c
        self.y = 0.0          # top of the next row

    def label(self, x: float, y: float, text: str, hint: str = ''):
        c = self.c
        c.setFillColor(LABEL)
        c.setFont('Helvetica-Bold', 8.5)
        c.drawString(x, y, text)
        if hint:
            c.setFillColor(MUTED)
            c.setFont('Helvetica', 8)
            c.drawString(x + c.stringWidth(text, 'Helvetica-Bold', 8.5) + 4, y, hint)

    def box(self, name: str, x: float, y: float, w: float, h: float = BOX_H,
            tip: str = '', money: bool = False, multiline: bool = False, maxlen: int = 0):
        """A typeable box with its top edge at y."""
        c = self.c
        c.setStrokeColor(BORDER)
        c.setFillColor(FILL)
        c.setLineWidth(0.8)
        c.roundRect(x, y - h, w, h, 4, stroke=1, fill=1)
        pad = 4
        if money:
            c.setFillColor(MUTED)
            c.setFont('Helvetica', 10)
            c.drawString(x + 7, y - h + 6.5, '$')
            pad = 14
        kwargs = dict(
            name=name, tooltip=tip or name, x=x + pad, y=y - h + 1, width=w - pad - 3,
            height=h - 2, borderWidth=0, borderColor=None, fillColor=None,
            textColor=NAVY, fontName='Helvetica', fontSize=10, forceBorder=False,
        )
        if multiline:
            kwargs['fieldFlags'] = 'multiline'
        if maxlen:
            kwargs['maxlen'] = maxlen
        c.acroForm.textfield(**kwargs)

    def row(self, cells):
        """cells: [(label, name, share, opts)] laid out across the content width."""
        total = sum(s for _, _, s, _ in cells)
        free = CW - GAP * (len(cells) - 1)
        x = M
        for label, name, share, opts in cells:
            w = free * share / total
            if label:
                self.label(x, self.y - 9, label, opts.pop('hint', ''))
                self.box(name, x, self.y - 9 - LABEL_GAP, w, tip=label, **opts)
            x += w + GAP
        self.y -= ROW

    def legend(self, text: str, hint: str = ''):
        c = self.c
        self.y -= 4
        c.setFillColor(NAVY)
        c.setFont('Helvetica-Bold', 10)
        c.drawString(M, self.y - 10, text)
        if hint:
            c.setFillColor(MUTED)
            c.setFont('Helvetica-Oblique', 8.5)
            c.drawString(M + c.stringWidth(text, 'Helvetica-Bold', 10) + 6, self.y - 10, hint)
        self.y -= 18

    def address(self, prefix: str, tip: str):
        self.row([('Street', f'{prefix}_street', 1, {})])
        self.row([
            ('City', f'{prefix}_city', 2.1, {}),
            ('State', f'{prefix}_state', 0.7, {'maxlen': 2}),
            ('ZIP', f'{prefix}_zip', 1.1, {'maxlen': 10}),
        ])


def build():
    c = canvas.Canvas(str(PDF), pagesize=letter)
    c.setTitle('HELOC Application — Jay Capital Funding')
    c.setAuthor('Jay Capital Funding Inc.')
    c.setSubject('Home equity line of credit application')
    f = Form(c)

    # ---- header
    img, ratio = logo()
    lh = 40
    c.drawImage(img, M, H - 38 - lh, width=lh * ratio, height=lh)
    c.setFillColor(GOLD)
    c.setFont('Helvetica-Bold', 8)
    c.drawRightString(W - M, H - 46, 'HOME EQUITY LINE OF CREDIT')
    c.setFillColor(NAVY)
    c.setFont('Helvetica-Bold', 19)
    c.drawRightString(W - M, H - 68, 'HELOC Application')
    c.setStrokeColor(GOLD)
    c.setLineWidth(1.4)
    c.line(M, H - 92, W - M, H - 92)

    c.setFillColor(LABEL)
    c.setFont('Helvetica', 9)
    c.drawString(M, H - 110,
                 'Type into the boxes on screen, or print and fill in by hand. It takes a couple of minutes.')
    c.drawString(M, H - 122,
                 'Nothing here affects your credit — this is an enquiry, not a formal credit application.')
    f.y = H - 138

    # ---- the questions, in the same order as the online form
    f.row([('First name', 'first_name', 1, {}), ('Last name', 'last_name', 1, {})])
    f.row([('Email address', 'email', 1, {}), ('Phone number', 'phone', 1, {})])
    f.row([('Date of birth', 'date_of_birth', 1, {'hint': 'MM/DD/YYYY', 'maxlen': 10}),
           ('', '', 1, {})])

    f.legend('Subject property address')
    f.address('property', 'Subject property')

    # property use: three tick boxes sharing one answer, beside the value
    half = (CW - GAP) / 2
    f.label(M, f.y - 9, 'Property use')
    opts = [('primary', 'Primary Home'), ('secondary', 'Secondary Home'), ('investment', 'Investment')]
    x = M
    for i, (val, text) in enumerate(opts):
        c.acroForm.radio(
            name='property_use', value=val, tooltip=f'Property use: {text}', selected=False,
            x=x, y=f.y - 9 - LABEL_GAP - 15, size=12, buttonStyle='check', shape='square',
            borderColor=BORDER, fillColor=FILL, textColor=NAVY, borderWidth=0.8, forceBorder=True,
        )
        c.setFillColor(LABEL)
        c.setFont('Helvetica', 9)
        c.drawString(x + 16, f.y - 9 - LABEL_GAP - 12, text)
        x += 16 + c.stringWidth(text, 'Helvetica', 9) + 14
    f.label(M + half + GAP, f.y - 9, 'Estimated current property value')
    f.box('property_value', M + half + GAP, f.y - 9 - LABEL_GAP, half,
          tip='Estimated current property value', money=True)
    f.y -= ROW

    f.legend('Your primary address', 'Only if the property above is not your primary home')
    f.address('primary', 'Primary')

    f.row([('Approximate outstanding mortgage balance', 'mortgage_balance', 1, {'money': True}),
           ('Approximate current monthly payment', 'monthly_payment', 1, {'money': True})])
    f.row([('Approximate annual income', 'annual_income', 1, {'money': True}), ('', '', 1, {})])

    f.label(M, f.y - 9, 'Additional notes', 'optional')
    f.box('notes', M, f.y - 9 - LABEL_GAP, CW, h=54, tip='Additional notes', multiline=True)
    f.y -= 9 + LABEL_GAP + 54 + 16

    c.setFillColor(LABEL)
    c.setFont('Helvetica', 8.5)
    c.drawString(M, f.y - 8,
                 'By signing, I confirm the information above is accurate to the best of my knowledge.')
    f.y -= 16
    f.row([('Signature', 'signature', 2.6, {}), ('Date', 'signed_date', 1, {'hint': 'MM/DD/YYYY'})])

    # ---- footer band: where to send it
    band = 54
    c.setFillColor(NAVY)
    c.rect(0, 0, W, band, stroke=0, fill=1)
    c.setFillColor(white)
    c.setFont('Helvetica-Bold', 9.5)
    c.drawString(M, band - 21, f'Send it back to {EMAIL}  ·  Questions? Call {PHONE}')
    c.setFillColor(HexColor('#E8C583'))
    c.setFont('Helvetica', 8.5)
    c.drawString(M, band - 36, f'Prefer to apply online? {URL}')
    c.setFillColor(HexColor('#AEBBCC'))
    c.drawRightString(W - M, band - 36, f'Jay Capital Funding Inc.  ·  {ADDRESS}')

    assert f.y > band + 6, f'content runs into the footer (y={f.y:.0f})'
    c.showPage()
    c.save()
    print(PDF)


if __name__ == '__main__':
    build()
