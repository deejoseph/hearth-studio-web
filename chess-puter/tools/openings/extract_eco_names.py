"""Re-extract the ECO sheet from the teacher's .docx into tools/openings/eco-names.txt.

The document keeps every row in one paragraph ("A02 伯德开局，1 f4"), so reading
word/document.xml directly is enough - no Word/COM involved.
Usage: python extract_eco_names.py <docx-path>
"""
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

W_P = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}p"
W_T = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t"
ROW = re.compile(r"^[A-E]\d\d\s")


def paragraph_texts(path):
    with zipfile.ZipFile(path) as archive:
        root = ET.fromstring(archive.read("word/document.xml"))
    for p in root.iter(W_P):
        text = "".join(node.text or "" for node in p.iter(W_T)).strip()
        if text:
            yield text


def main():
    rows = [line for line in paragraph_texts(sys.argv[1]) if ROW.match(line)]
    if not rows:
        raise SystemExit("no ECO rows found in %s" % sys.argv[1])
    out = sys.stdout
    out.write("# 国际象棋开局名称一览表（ECO A00-E99，%d 行）\n" % len(rows))
    out.write("# 抽取自老师提供的 Word 文档「国际象棋开局名称一览表.docx」(27,756 字节, 2026-12-01)\n")
    out.write("# 逐段抽取，只保留「ECO 码 + 中文名 + 走法顺序」的行；节标题（A类开局…）与说明行已去掉。\n")
    out.write("# 重新抽取: python tools/openings/extract_eco_names.py <docx> > tools/openings/eco-names.txt\n")
    out.write("# 消费方: node tools/openings/build-opening-lines.mjs -> src/data/openingLines.js\n\n")
    for row in rows:
        out.write(row + "\n")


if __name__ == "__main__":
    main()
