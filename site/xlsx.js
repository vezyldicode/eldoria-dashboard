// Reads and writes .xlsx (a zip with XML inside) without any library. Cells: numbers, text, dates and times (UTC, as real Excel dates).
const enc = new TextEncoder(), dec = new TextDecoder();
const pump = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
let table; const crc = (b) => { table ??= Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; }); let c = -1; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const EPOCH = Date.UTC(1899, 11, 30), DAY = 864e5, MOST = 1_048_575;
export const toSerial = (ms) => (ms - EPOCH) / DAY;
export const fromSerial = (n) => Math.round((n * DAY) / 1000) * 1000 + EPOCH;

const esc = (t) => String(t).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const col = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

async function zip(files) {
  const out = [], index = []; let at = 0;
  const push = (...a) => { for (const x of a) { out.push(x); at += x.length; } };
  for (const [name, body] of files) {
    const raw = enc.encode(body), data = await pump(raw, new CompressionStream('deflate-raw')), id = enc.encode(name), h = new DataView(new ArrayBuffer(30)), sum = crc(raw), start = at;
    [[0, 0x04034b50, 4], [4, 20], [6, 0x800], [8, 8], [12, 33], [14, sum, 4], [18, data.length, 4], [22, raw.length, 4], [26, id.length]].forEach(([o, v, n]) => (n ? h.setUint32(o, v, true) : h.setUint16(o, v, true)));
    push(new Uint8Array(h.buffer), id, data);
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20], [6, 20], [8, 0x800], [10, 8], [14, 33], [16, sum, 4], [20, data.length, 4], [24, raw.length, 4], [28, id.length], [42, start, 4]].forEach(([o, v, n]) => (n ? c.setUint32(o, v, true) : c.setUint16(o, v, true)));
    index.push(new Uint8Array(c.buffer), id);
  }
  const start = at; push(...index);
  const e = new DataView(new ArrayBuffer(22)); [[0, 0x06054b50, 4], [8, files.length], [10, files.length], [12, at - start, 4], [16, start, 4]].forEach(([o, v, n]) => (n ? e.setUint32(o, v, true) : e.setUint16(o, v, true)));
  push(new Uint8Array(e.buffer));
  const all = new Uint8Array(at); let p = 0; for (const x of out) { all.set(x, p); p += x.length; } return all;
}
async function unzip(bytes, limit = 400e6) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let e = bytes.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not-xlsx');
  const files = new Map(); let p = v.getUint32(e + 16, true), size = 0;
  for (let i = v.getUint16(e + 10, true); i > 0; i--) {
    const how = v.getUint16(p + 10, true), len = v.getUint32(p + 20, true), full = v.getUint32(p + 24, true), n = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true), name = dec.decode(bytes.subarray(p + 46, p + 46 + n));
    if ((size += full) > limit) throw new Error('too-big'); // a small file that unpacks to gigabytes
    const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), data = bytes.subarray(from, from + len);
    files.set(name.replace(/^\//, ''), async () => dec.decode(how === 8 ? await pump(data, new DecompressionStream('deflate-raw')) : data));
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return files;
}

// sheets: [{ name, head: [{ title, type?: 'date' | 'time' }], rows: [[...]] }]. Returns the bytes of the file.
export async function writeXlsx(sheets) {
  const files = [
    ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
  ];
  sheets.forEach((s, n) => {
    const letters = s.head.map((_, i) => col(i)), rows = s.rows.slice(-MOST);
    const cell = (v, i, r) => {
      if (v == null || v === '' || (typeof v === 'number' && !Number.isFinite(v))) return '';
      const at = `${letters[i]}${r}`, type = s.head[i].type;
      if (type) return `<c r="${at}" s="${type === 'date' ? 1 : 2}"><v>${+toSerial(v).toFixed(8)}</v></c>`;
      return typeof v === 'number' ? `<c r="${at}"><v>${+v.toPrecision(12)}</v></c>` : `<c r="${at}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`; // text is never a formula
    };
    files.push([`xl/worksheets/sheet${n + 1}.xml`, `${HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"${n ? '' : ' tabSelected="1"'}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${s.head.map((h, i) => `<col min="${i + 1}" max="${i + 1}" width="${h.width ?? Math.max(12, h.title.length + 3)}" customWidth="1"/>`).join('')}</cols><sheetData><row r="1">${s.head.map((h, i) => `<c r="${letters[i]}1" s="3" t="inlineStr"><is><t>${esc(h.title)}</t></is></c>`).join('')}</row>${rows.map((row, r) => `<row r="${r + 2}">${row.map((v, i) => cell(v, i, r + 2)).join('')}</row>`).join('')}</sheetData></worksheet>`]);
  });
  return zip(files);
}

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (t) => t.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : ENTITY[n] ?? all));
const texts = (xml) => plain([...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => m[1]).join(''));
const attr = (tag, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m && plain(m[1]); };

// -> Map(sheet name -> [{ column title in lower case: value }])
export async function readXlsx(bytes) {
  const files = await unzip(new Uint8Array(bytes)), read = async (n) => (files.has(n) ? files.get(n)() : null), book = await read('xl/workbook.xml'); if (!book) throw new Error('not-xlsx');
  const links = new Map([...(await read('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<(?:\w+:)?Relationship\s[^>]*>/g)].map(([t]) => [attr(t, 'Id'), attr(t, 'Target')]));
  const shared = [...((await read('xl/sharedStrings.xml')) ?? '').matchAll(/<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => texts(m[1])), early = /<(?:\w+:)?workbookPr[^>]*date1904="(1|true)"/.test(book);
  const out = new Map(); out.early = early;
  for (const [tag] of book.matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)) {
    const target = links.get(attr(tag, 'r:id') ?? attr(tag, '\\w+:id')), xml = target && (await read(target.startsWith('/') ? target.slice(1) : `xl/${target}`)); if (!xml) continue;
    let head = null; const rows = [];
    for (const m of xml.matchAll(/<(?:\w+:)?row(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const row = []; let next = 0;
      for (const c of m[1].matchAll(/<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const a = c[1] ?? '', at = attr(a, 'r'), i = at ? [...at.replace(/\d+/, '')].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1 : next; next = i + 1; if (!c[2] || i > 500) continue;
        const type = attr(a, 't'), v = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(c[2])?.[1];
        row[i] = type === 'inlineStr' ? texts(c[2]) : v == null ? undefined : type === 's' ? shared[+v] : type === 'str' || type === 'd' ? plain(v) : type === 'b' ? +v : type === 'e' ? undefined : Number(v);
      }
      if (!row.some((v) => v !== undefined && v !== '')) continue;
      if (!head) head = row.map((h) => String(h ?? '').trim().toLowerCase()); else rows.push(Object.fromEntries(head.flatMap((h, i) => (h && row[i] !== undefined && row[i] !== '' ? [[h, row[i]]] : []))));
    }
    out.set(attr(tag, 'name'), rows);
  }
  return out;
}
