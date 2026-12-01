"""Generate ordinary, password-encrypted QA files; never open user documents.

Requires offline QA-only msoffcrypto-tool==5.4.2 and olefile==0.47 plus the
bundled docx/openpyxl/reportlab/pypdf/cryptography runtime. Not an app dependency.
"""
from __future__ import annotations

import hashlib
import importlib.metadata
import io
import json
from pathlib import Path
import sys
import uuid

packages, parent = (Path(value).resolve(strict=True) for value in sys.argv[1:])
sys.path.insert(0, str(packages))
import msoffcrypto
from msoffcrypto.format.ooxml import OOXMLFile
from docx import Document
from openpyxl import Workbook
from pypdf import PdfReader, PdfWriter
from reportlab.pdfgen import canvas

assert importlib.metadata.version("msoffcrypto-tool") == "5.4.2"
assert importlib.metadata.version("olefile") == "0.47"
assert parent.name == "心影Pro-本机验收"
directory = parent / ("文档加密验收-r35-" + uuid.uuid4().hex[:8])
directory.mkdir(exist_ok=False)
password = "public-synthetic-document-fixture-only"
plain = {}

doc = Document()
doc.add_paragraph("导演加密文档验收：只在本地预览，不发送、不上传、不生成。")
buffer = io.BytesIO()
doc.save(buffer)
plain["01-正常Word.docx"] = buffer.getvalue()

book = Workbook()
sheet = book.active
sheet.title = "本地预算"
sheet.append(["验收素材", "数量"])
sheet.append(["合成镜头", 3])
buffer = io.BytesIO()
book.save(buffer)
book.close()
plain["02-正常Excel.xlsx"] = buffer.getvalue()

buffer = io.BytesIO()
page = canvas.Canvas(buffer)
page.drawString(40, 760, "Encrypted document acceptance QA. Synthetic text only.")
page.save()
plain["03-正常PDF.pdf"] = buffer.getvalue()

files = dict(plain)
proof = []
for source, destination in [("01-正常Word.docx", "04-加密Word.docx"), ("02-正常Excel.xlsx", "05-加密Excel.xlsx")]:
    encrypted = io.BytesIO()
    OOXMLFile(io.BytesIO(plain[source])).encrypt(password, encrypted)
    data = encrypted.getvalue()
    assert data.startswith(bytes.fromhex("d0cf11e0a1b11ae1"))
    protected = msoffcrypto.OfficeFile(io.BytesIO(data))
    assert protected.is_encrypted() and protected.type == "agile"
    protected.load_key(password=password, verify_password=True)
    restored = io.BytesIO()
    protected.decrypt(restored)
    assert restored.getvalue() == plain[source]
    files[destination] = data
    proof.append({"name": destination, "encryption": "Office Agile", "passwordVerified": True, "roundTripBytesEqual": True})

writer = PdfWriter(clone_from=io.BytesIO(plain["03-正常PDF.pdf"]))
writer.encrypt(password, owner_password=password + "-owner", algorithm="AES-256")
buffer = io.BytesIO()
writer.write(buffer)
writer.close()
files["06-加密PDF.pdf"] = buffer.getvalue()
protected_pdf = PdfReader(io.BytesIO(files["06-加密PDF.pdf"]))
assert protected_pdf.is_encrypted
assert protected_pdf.decrypt("") == 0
assert protected_pdf.decrypt(password) != 0
assert protected_pdf.pages[0].extract_text() == PdfReader(io.BytesIO(plain["03-正常PDF.pdf"])).pages[0].extract_text()
proof.append({"name": "06-加密PDF.pdf", "encryption": "PDF AES-256", "emptyPasswordRejected": True, "passwordVerified": True, "roundTripTextEqual": True})

for name, data in files.items():
    with (directory / name).open("xb") as output:
        output.write(data)
manifest = {"directory": str(directory), "scope": "New synthetic QA documents only. No model, upload or generation.", "dependencies": {
    name: importlib.metadata.version(name) for name in ["msoffcrypto-tool", "olefile", "python-docx", "openpyxl", "pypdf", "reportlab", "cryptography"]},
    "files": {name: {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()} for name, data in files.items()}, "proof": proof}
with (directory / "fixture-manifest.json").open("x", encoding="utf-8") as output:
    json.dump(manifest, output, ensure_ascii=False, indent=2)
print(json.dumps(manifest, ensure_ascii=False, indent=2))
