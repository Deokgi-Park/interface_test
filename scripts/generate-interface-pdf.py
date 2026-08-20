import json
import os
import sys
from html import escape
from io import BytesIO

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def register_font():
    candidates = [
        os.environ.get("PDF_FONT"),
        r"C:\Windows\Fonts\malgun.ttf",
        r"C:\Windows\Fonts\gulim.ttc",
    ]
    for path in candidates:
        if path and os.path.exists(path):
            pdfmetrics.registerFont(TTFont("Korean", path))
            return "Korean"
    return "Helvetica"


def main():
    item = json.load(sys.stdin)
    font = register_font()
    output = BytesIO()
    doc = SimpleDocTemplate(output, pagesize=A4, rightMargin=18*mm, leftMargin=18*mm, topMargin=16*mm, bottomMargin=16*mm,
                            title=f"{item['name']} 인터페이스 정의서")
    styles = getSampleStyleSheet()
    title = ParagraphStyle("TitleKo", parent=styles["Title"], fontName=font, fontSize=20, leading=26, alignment=TA_CENTER, textColor=colors.HexColor("#153d37"))
    heading = ParagraphStyle("HeadingKo", parent=styles["Heading2"], fontName=font, fontSize=12, leading=16, textColor=colors.HexColor("#176b5b"), spaceBefore=10, spaceAfter=6)
    body = ParagraphStyle("BodyKo", parent=styles["BodyText"], fontName=font, fontSize=8.5, leading=12)
    header_text = ParagraphStyle("HeaderKo", parent=body, textColor=colors.white)
    story = [Paragraph("API 인터페이스 정의서", title), Spacer(1, 5*mm)]

    def p(value): return Paragraph(escape(str(value or "-")), body)
    def ph(value): return Paragraph(escape(str(value)), header_text)
    def display_value(row):
        name = str(row.get("name", "")).lower()
        return "********" if name in ("k", "authorization") or any(word in name for word in ("token", "secret", "password")) else row.get("value")
    info = [[p("인터페이스명"), p(item["name"])], [p("HTTP Method"), p(item["method"])], [p("Endpoint URL"), p(item["endpoint"])], [p("설명"), p(item.get("description"))]]
    table = Table(info, colWidths=[35*mm, 137*mm])
    table.setStyle(TableStyle([("FONTNAME", (0,0), (-1,-1), font), ("BACKGROUND", (0,0), (0,-1), colors.HexColor("#e8f3f0")), ("GRID", (0,0), (-1,-1), .5, colors.HexColor("#9db8b2")), ("VALIGN", (0,0), (-1,-1), "TOP"), ("LEFTPADDING", (0,0), (-1,-1), 7), ("RIGHTPADDING", (0,0), (-1,-1), 7), ("TOPPADDING", (0,0), (-1,-1), 6), ("BOTTOMPADDING", (0,0), (-1,-1), 6)]))
    story += [table, Spacer(1, 4*mm)]
    settings = item.get("settings") or {}
    for label, key in [("Request Headers", "headers"), ("Query Parameters", "query")]:
        story.append(Paragraph(label, heading))
        rows = [[ph("항목"), ph("필수"), ph("테스트 값"), ph("설명")]]
        rows += [[p(row.get("name")), p("Y" if row.get("required") else "N"), p(display_value(row)), p(row.get("description"))] for row in settings.get(key, [])]
        if len(rows) == 1: rows.append([p("-"), p("-"), p("-"), p("등록된 항목 없음")])
        param_table = Table(rows, colWidths=[38*mm, 16*mm, 50*mm, 68*mm], repeatRows=1)
        param_table.setStyle(TableStyle([("FONTNAME", (0,0), (-1,-1), font), ("BACKGROUND", (0,0), (-1,0), colors.HexColor("#176b5b")), ("TEXTCOLOR", (0,0), (-1,0), colors.white), ("GRID", (0,0), (-1,-1), .4, colors.HexColor("#aabbb7")), ("VALIGN", (0,0), (-1,-1), "TOP"), ("LEFTPADDING", (0,0), (-1,-1), 6), ("RIGHTPADDING", (0,0), (-1,-1), 6), ("TOPPADDING", (0,0), (-1,-1), 5), ("BOTTOMPADDING", (0,0), (-1,-1), 5)]))
        story.append(param_table)
    story.append(Paragraph("Multipart Form Data", heading))
    form_rows = [[ph("항목"), ph("종류"), ph("필수"), ph("테스트 값"), ph("설명")]]
    for row in settings.get("formFields", []):
        value = "호출 시 파일 선택" if row.get("type") == "file" else display_value(row)
        form_rows.append([p(row.get("name")), p(row.get("type", "text").upper()), p("Y" if row.get("required") else "N"), p(value), p(row.get("description"))])
    if len(form_rows) == 1: form_rows.append([p("-"), p("-"), p("-"), p("-"), p("등록된 항목 없음")])
    form_table = Table(form_rows, colWidths=[31*mm, 20*mm, 15*mm, 43*mm, 63*mm], repeatRows=1)
    form_table.setStyle(TableStyle([("FONTNAME", (0,0), (-1,-1), font), ("BACKGROUND", (0,0), (-1,0), colors.HexColor("#176b5b")), ("GRID", (0,0), (-1,-1), .4, colors.HexColor("#aabbb7")), ("VALIGN", (0,0), (-1,-1), "TOP"), ("LEFTPADDING", (0,0), (-1,-1), 6), ("RIGHTPADDING", (0,0), (-1,-1), 6), ("TOPPADDING", (0,0), (-1,-1), 5), ("BOTTOMPADDING", (0,0), (-1,-1), 5)]))
    story.append(form_table)
    request_type = settings.get("requestType", "json")
    story.append(Paragraph(f"{request_type.upper()} Body", heading))
    body_text = (settings.get("rawBody") if request_type in ("xml", "html") else settings.get("body")) or "등록된 Body 없음"
    story.append(Table([[Paragraph(escape(body_text).replace("\n", "<br/>"), body)]], colWidths=[172*mm], style=TableStyle([("BACKGROUND",(0,0),(-1,-1),colors.HexColor("#f4f7f6")),("BOX",(0,0),(-1,-1),.5,colors.HexColor("#aabbb7")),("LEFTPADDING",(0,0),(-1,-1),8),("RIGHTPADDING",(0,0),(-1,-1),8),("TOPPADDING",(0,0),(-1,-1),7),("BOTTOMPADDING",(0,0),(-1,-1),7)])))
    story.append(Paragraph("필수 Body 경로", heading))
    path_defs = settings.get("bodyPathDefinitions") or [{"name": name, "description": ""} for name in settings.get("bodyRequiredPaths", [])]
    path_rows = [[ph("경로"), ph("설명")]] + [[p(row.get("name")), p(row.get("description"))] for row in path_defs]
    if len(path_rows) == 1: path_rows.append([p("-"), p("등록된 항목 없음")])
    path_table = Table(path_rows, colWidths=[60*mm, 112*mm], repeatRows=1)
    path_table.setStyle(TableStyle([("FONTNAME", (0,0), (-1,-1), font), ("BACKGROUND", (0,0), (-1,0), colors.HexColor("#176b5b")), ("GRID", (0,0), (-1,-1), .4, colors.HexColor("#aabbb7")), ("VALIGN", (0,0), (-1,-1), "TOP"), ("LEFTPADDING", (0,0), (-1,-1), 6), ("RIGHTPADDING", (0,0), (-1,-1), 6), ("TOPPADDING", (0,0), (-1,-1), 5), ("BOTTOMPADDING", (0,0), (-1,-1), 5)]))
    story.append(path_table)
    def footer(canvas, document):
        canvas.saveState()
        canvas.setFont(font, 8)
        canvas.setFillColor(colors.HexColor("#657a75"))
        canvas.drawCentredString(A4[0] / 2, 8 * mm, f"API Interface Definition  |  {document.page}")
        canvas.restoreState()

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    sys.stdout.buffer.write(output.getvalue())


if __name__ == "__main__":
    main()
