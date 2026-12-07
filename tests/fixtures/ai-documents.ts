import { crc32 } from "node:zlib";

/** Small genuine OOXML/PDF fixtures, not file extensions wrapped around text. */
export function documentZip(entries: Record<string, string | Uint8Array>): Buffer {
  const records: Buffer[] = []; const central: Buffer[] = []; let offset = 0;
  for (const [file, text] of Object.entries(entries)) {
    const name = Buffer.from(file); const bytes = typeof text === "string" ? Buffer.from(text) : Buffer.from(text); const checksum = crc32(bytes);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4);
    local.writeUInt32LE(checksum, 14); local.writeUInt32LE(bytes.length, 18); local.writeUInt32LE(bytes.length, 22); local.writeUInt16LE(name.length, 26);
    const header = Buffer.alloc(46); header.writeUInt32LE(0x02014b50); header.writeUInt16LE(20, 6);
    header.writeUInt32LE(checksum, 16); header.writeUInt32LE(bytes.length, 20); header.writeUInt32LE(bytes.length, 24); header.writeUInt16LE(name.length, 28); header.writeUInt32LE(offset, 42);
    records.push(local, name, bytes); central.push(header, name); offset += local.length + name.length + bytes.length;
  }
  const directory = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...records, directory, end]);
}
export function wordFixture(text = "导演脚本 & 素材顺序"): Buffer {
  return documentZip({
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>参考图一</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>人物全景</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`,
    "word/header1.xml": '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>宣传片资料</w:t></w:r></w:p></w:hdr>',
  });
}
export function workbookFixture(external = false, firstSheetText = "镜头一"): Buffer {
  return documentZip({
    "xl/workbook.xml": '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="分镜" sheetId="1" r:id="rId1"/><sheet name="预算" sheetId="2" r:id="rId2" state="hidden"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${external ? "https://fixture.invalid/never-fetch" : "worksheets/sheet1.xml"}"${external ? ' TargetMode="External"' : ""}/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/></Relationships>`,
    "xl/sharedStrings.xml": '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><r><t>海边</t></r><r><t>日出</t></r></si></sst>',
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>${firstSheetText.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</t></is></c><c r="H1" t="b"><v>1</v></c></row></sheetData></worksheet>`,
    "xl/worksheets/sheet2.xml": '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="4"><c r="B4"><v>200</v></c><c r="C4"><f>SUM(B1:B4)</f><v>500</v></c></row></sheetData></worksheet>',
  });
}
export function pdfFixture(pages = 1): Buffer {
  const objects: string[] = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  const pageIds = Array.from({ length: pages }, (_, index) => 4 + index * 2);
  objects.push(`<< /Type /Pages /Count ${pages} /Kids [${pageIds.map(id => `${id} 0 R`).join(" ")}] >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  for (let index = 0; index < pages; index++) {
    const stream = `BT /F1 18 Tf 40 760 Td (Director script page ${index + 1}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[index] + 1} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  let result = "%PDF-1.4\n"; const offsets = [0];
  for (let index = 0; index < objects.length; index++) { offsets.push(Buffer.byteLength(result)); result += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`; }
  const xref = Buffer.byteLength(result);
  result += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(result);
}
