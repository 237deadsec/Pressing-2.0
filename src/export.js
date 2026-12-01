'use strict';
// Export des rapports en Excel (.xlsx) et Word (.docx), sans dépendance.
// Un document = { title, subtitle, sections: [{ heading, kv: [[libellé, valeur]], table: { cols, rows, total } }] }.
// Les deux formats sont des archives ZIP de fichiers XML (Office Open XML) :
// on écrit le ZIP nous-mêmes (méthode deflate, CRC32 maison).
const zlib = require('zlib');

/* ── ZIP ─────────────────────────────────────────────────────── */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function zip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  // Date DOS fixe (1/1/2026) : le contenu ne dépend pas de l'heure.
  const dosTime = 0, dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const [name, content] of files) {
    const data = Buffer.from(content, 'utf8');
    const comp = zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8); lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10); ch.writeUInt16LE(dosTime, 12); ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

/* ── Validation du document reçu ─────────────────────────────── */
const str = (v, max = 500) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '').slice(0, max);
const cell = v => (typeof v === 'number' && Number.isFinite(v)) ? v : str(v);

function normalize(doc) {
  if (!doc || typeof doc !== 'object') throw new Error('Document invalide');
  const sections = Array.isArray(doc.sections) ? doc.sections.slice(0, 40) : [];
  let cells = 0;
  const out = {
    title: str(doc.title, 200) || 'Rapport',
    subtitle: str(doc.subtitle, 300),
    sections: sections.map(s => {
      const sec = { heading: str(s && s.heading, 200) };
      if (Array.isArray(s && s.kv)) sec.kv = s.kv.slice(0, 100).map(r => [str(r && r[0], 200), cell(r && r[1])]);
      if (s && s.table && Array.isArray(s.table.cols)) {
        const cols = s.table.cols.slice(0, 20).map(c => str(c, 100));
        const rows = (Array.isArray(s.table.rows) ? s.table.rows : []).slice(0, 5000)
          .map(r => (Array.isArray(r) ? r : []).slice(0, cols.length).map(cell));
        cells += rows.length * cols.length;
        sec.table = { cols, rows, total: Array.isArray(s.table.total) ? s.table.total.slice(0, cols.length).map(cell) : null };
      }
      return sec;
    }),
  };
  if (cells > 60000) throw new Error('Document trop volumineux');
  return out;
}

const x = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ── Excel ───────────────────────────────────────────────────── */
function colName(i) { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }

function toXlsx(doc) {
  doc = normalize(doc);
  const rows = []; // [{cells:[{v, style}]}]
  const S = { normal: 0, title: 1, head: 2, bold: 3, money: 4, moneyBold: 5, sub: 6 };
  const push = (cells) => rows.push(cells);
  push([{ v: doc.title, s: S.title }]);
  if (doc.subtitle) push([{ v: doc.subtitle, s: S.sub }]);
  let maxCols = 2;
  for (const sec of doc.sections) {
    push([]);
    if (sec.heading) push([{ v: sec.heading, s: S.bold }]);
    if (sec.kv) for (const [k, v] of sec.kv) push([{ v: k }, { v, s: typeof v === 'number' ? S.money : S.normal }]);
    if (sec.table) {
      maxCols = Math.max(maxCols, sec.table.cols.length);
      push(sec.table.cols.map(c => ({ v: c, s: S.head })));
      for (const r of sec.table.rows) push(r.map(v => ({ v, s: typeof v === 'number' ? S.money : S.normal })));
      if (sec.table.total) push(sec.table.total.map(v => ({ v, s: typeof v === 'number' ? S.moneyBold : S.bold })));
    }
  }
  // Chaînes en ligne (inlineStr) : jamais interprétées comme formules.
  const sheetRows = rows.map((r, i) => `<row r="${i + 1}">${r.map((c, j) => {
    const ref = colName(j) + (i + 1);
    if (c.v === '' || c.v == null) return '';
    if (typeof c.v === 'number') return `<c r="${ref}" s="${c.s || 0}"><v>${c.v}</v></c>`;
    return `<c r="${ref}" s="${c.s || 0}" t="inlineStr"><is><t xml:space="preserve">${x(c.v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const widths = Array.from({ length: maxCols }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${i === 0 ? 34 : 18}" customWidth="1"/>`).join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${widths}</cols><sheetData>${sheetRows}</sheetData><pageSetup paperSize="9" orientation="portrait"/></worksheet>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF666666"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEAF6E7"/></patternFill></fill></fills>
<borders count="2"><border/><border><bottom style="thin"><color rgb="FF999999"/></bottom></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
  const sheetName = x(doc.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Rapport');
  return zip([
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', sheet],
    ['xl/styles.xml', styles],
  ]);
}

/* ── Word ────────────────────────────────────────────────────── */
const fmtNum = v => typeof v === 'number' ? v.toLocaleString('fr-FR').replace(/ | /g, ' ') : String(v);

function toDocx(doc) {
  doc = normalize(doc);
  const p = (text, { bold, size, color, align, italic } = {}) =>
    `<w:p>${align ? `<w:pPr><w:jc w:val="${align}"/></w:pPr>` : ''}<w:r><w:rPr>${bold ? '<w:b/>' : ''}${italic ? '<w:i/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}${size ? `<w:sz w:val="${size}"/>` : ''}</w:rPr><w:t xml:space="preserve">${x(text)}</w:t></w:r></w:p>`;
  const tc = (v, { head, bold } = {}) => {
    const num = typeof v === 'number';
    return `<w:tc><w:tcPr>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="EAF6E7"/>' : ''}</w:tcPr>${p(fmtNum(v), { bold: head || bold, align: num ? 'right' : null, size: 18 })}</w:tc>`;
  };
  const table = (cols, rows, total) => `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(b => `<w:${b} w:val="single" w:sz="4" w:color="BBBBBB"/>`).join('')}</w:tblBorders></w:tblPr>
<w:tr>${cols.map(c => tc(c, { head: true })).join('')}</w:tr>${rows.map(r => `<w:tr>${cols.map((_, i) => tc(r[i] == null ? '' : r[i])).join('')}</w:tr>`).join('')}${total ? `<w:tr>${cols.map((_, i) => tc(total[i] == null ? '' : total[i], { bold: true })).join('')}</w:tr>` : ''}</w:tbl>`;
  let body = p(doc.title, { bold: true, size: 32, color: '0F3D2E' });
  if (doc.subtitle) body += p(doc.subtitle, { italic: true, color: '666666', size: 20 });
  for (const sec of doc.sections) {
    if (sec.heading) body += p('') + p(sec.heading, { bold: true, size: 24, color: '0F3D2E' });
    if (sec.kv && sec.kv.length) body += table(['Indicateur', 'Valeur'], sec.kv, null) + p('');
    if (sec.table) body += table(sec.table.cols, sec.table.rows, sec.table.total) + p('');
  }
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="500" w:footer="500" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return zip([
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', document],
  ]);
}

module.exports = { toXlsx, toDocx, normalize, crc32, zip };
