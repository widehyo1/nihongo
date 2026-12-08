"""사전 테스트용 작은 가짜 자료를 만든다 (tests/server/dict.test.ts).
실행: python3 -I tests/fixtures/dict/make.py  (저장소 루트에서)
- jmdict.json.zip : jmdict.json 을 zip으로
- kanji.zip       : 상용한자 zip 흉내. 안의 xlsx 이름을 CP949로 적는다(실제 자료처럼)
"""
import io, os, zipfile
from xml.sax.saxutils import escape

here = os.path.dirname(os.path.abspath(__file__))

def cp949_name(name):
    # zipfile은 cp437로 인코딩하므로, CP949 바이트를 cp437로 풀어 넘기면 그 바이트가 그대로 적힌다.
    return name.encode("cp949").decode("cp437")

def col(i):
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s

def xlsx(sheets):
    """sheets: [(이름, 행 목록)]. 문자열은 공유 문자열, 수는 숫자 칸, ('inline', s)는 인라인 문자열."""
    sst, idx = [], {}
    def si(s):
        if s not in idx:
            idx[s] = len(sst); sst.append(s)
        return idx[s]
    sheet_xml = []
    for _, rows in sheets:
        out = []
        for r, row in enumerate(rows, 1):
            cells = []
            for c, v in enumerate(row):
                ref = f"{col(c)}{r}"
                if v is None or v == "":
                    cells.append(f'<c r="{ref}" s="1"/>')
                elif isinstance(v, tuple):
                    cells.append(f'<c r="{ref}" t="inlineStr"><is><t>{escape(v[1])}</t></is></c>')
                elif isinstance(v, (int, float)):
                    cells.append(f'<c r="{ref}" s="1"><v>{v}</v></c>')
                else:
                    cells.append(f'<c r="{ref}" s="1" t="s"><v>{si(v)}</v></c>')
            out.append(f'<row r="{r}" spans="1:{len(row)}">{"".join(cells)}</row>')
        sheet_xml.append('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="9"/></cols><sheetData>' + "".join(out) + "</sheetData></worksheet>")
    # 첫 공유 문자열에는 후리가나(rPh)를 붙여 읽기에서 빠지는지 본다
    def si_xml(i, s):
        if i == 0:
            return f"<si><r><t>{escape(s)}</t></r><rPh sb=\"0\" eb=\"1\"><t>ふりがな</t></rPh></si>"
        return f"<si><t>{escape(s)}</t></si>"
    sst_xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + "".join(si_xml(i, s) for i, s in enumerate(sst)) + "</sst>"
    # 시트 순서와 파일 번호를 일부러 어긋나게 둔다(실제 자료처럼 rId → sheetN 대응을 따라가야 한다)
    n = len(sheets)
    wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + "".join(
        f'<sheet name="{escape(name)}" sheetId="{i+1}" r:id="rId{i+1}"/>' for i, (name, _) in enumerate(sheets)) + "</sheets></workbook>"
    rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + "".join(
        f'<Relationship Id="rId{i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{n-i}.xml"/>' for i in range(n)) + \
        f'<Relationship Id="rId{n+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        z.writestr("xl/workbook.xml", wb)
        z.writestr("xl/_rels/workbook.xml.rels", rels)
        z.writestr("xl/sharedStrings.xml", sst_xml)
        for i, x in enumerate(sheet_xml):
            z.writestr(f"xl/worksheets/sheet{n-i}.xml", x)
    return buf.getvalue()

HEAD = ["대표훈음", "일본한자", "한국한자", "일본한자", "한국한자", "일본획수", "한검급수", "한검급수", "학년", "어문회급수", "대표음", "일본음훈", "일본음", "일본훈"]
ROWS = [
    ["집 가", "家", "家", "", "", 10, 90, "한검9급", "소학교2학년", 72, "가", "音⇒ か、け|訓⇒ いえ、や", "音⇒ か、け", "訓⇒ いえ、や"],
    ["볼 견: | 뵈올 현:", "見", "見", "", "", 7, 100, "한검10급", "소학교1학년", 52, "견", "", "音⇒ けん", "訓⇒ みる、みえる、みせる"],
    ["사이 간(:)", "間", "間", "", "", 12, 90, "한검9급", "소학교2학년", 72, "간", "", "音⇒ かん、けん", "訓⇒ あいだ、ま"],
    ["떠들 소", "騒", "騷", "騒", "騷", 18, 40, "한검4급", "중학교", 30, "소", "", "音⇒ そう", "訓⇒ さわぐ"],
    ["소용돌이 와", "渦", "渦", "", "", 12, 25, "한검준2급", "중학교", 10, "와", "", "音⇒ か", ("inline", "訓⇒ うず")],
    ["향내 내", "匂", "匂", "", "", 4, 25, "한검준2급", "중학교", 10, "내", "", "音⇒ 無し", "訓⇒ におう"],
    ["격할 격", "激", "激", "", "", 16, 50, "한검5급", "소학교6학년", 40, "격", "", "音⇒ げき", "訓⇒ はげしい"],
    ["성낼 노:", "怒", "怒", "", "", 9, 30, "한검3급", "중학교", 42, "노", "", "音⇒ ど、ぬ", "訓⇒ いかる、おこる"],
]

main_book = xlsx([("편집자설명", [["설명 & 참고"]]), ("상용한자2136자", [HEAD] + ROWS), ("한검10급", [HEAD] + ROWS[1:2])])
decoy = xlsx([("한국어문회한자", [["대표훈음"], ["집 가"]])])

with zipfile.ZipFile(os.path.join(here, "kanji.zip"), "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr(cp949_name("한국어문회한자 5978자 Ver 2.01 20200729.xlsx"), decoy)
    z.writestr(cp949_name("일본상용한자 2136자 Ver 2.01 20200729.xlsx"), main_book)

with zipfile.ZipFile(os.path.join(here, "jmdict.json.zip"), "w", zipfile.ZIP_DEFLATED) as z:
    z.write(os.path.join(here, "jmdict.json"), "jmdict-eng-common-3.6.2.json")
