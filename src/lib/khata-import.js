// src/lib/khata-import.js
// ─────────────────────────────────────────────────────────────────────────────
// Bring a shop's customers and items over from Khatabook or Vyapar.
//
// The owner exports a list from the other app (Excel .xlsx or .csv) and picks
// the file here. Everything is read on the phone: no upload of the file, no
// new library (an .xlsx is a zip of XML files; the browser's own
// DecompressionStream unpacks it). The rows are shown for a check before
// anything is saved.
//
// Column names differ between apps and versions, so columns are found by
// words in the header ("Party Name", "Phone No.", "Receivable Balance",
// "Sale Price", ...), and the header row may sit below a few title rows.
// ─────────────────────────────────────────────────────────────────────────────

const MAX_ROWS = 2000;

// ── Reading the file ────────────────────────────────────────────────────────

async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The files inside a zip, as { name: Uint8Array } (only the ones asked for). */
export async function unzip(buf, wanted = () => true) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not_a_zip');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = {};
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('bad_zip');
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!wanted(name)) continue;
    const lNameLen = dv.getUint16(local + 26, true);
    const lExtraLen = dv.getUint16(local + 28, true);
    const start = local + 30 + lNameLen + lExtraLen;
    const data = b.subarray(start, start + csize);
    if (method === 0) out[name] = data;
    else if (method === 8) out[name] = await inflateRaw(data);
    else throw new Error('bad_zip');
  }
  return out;
}

const unxml = (s) => String(s)
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&amp;/g, '&');

function colIndex(ref) {
  const letters = (String(ref).match(/^[A-Z]+/i) || [''])[0].toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Rows (arrays of strings) of the first sheet of an .xlsx file. */
export async function readXlsx(buf) {
  const files = await unzip(buf, (n) => /^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml)$/.test(n));
  const dec = new TextDecoder();
  const text = (n) => (files[n] ? dec.decode(files[n]) : '');

  const shared = [];
  for (const si of text('xl/sharedStrings.xml').match(/<si>[\s\S]*?<\/si>/g) || []) {
    shared.push(unxml((si.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join('')));
  }

  // First sheet in the workbook's order (not always sheet1.xml).
  let sheet = 'xl/worksheets/sheet1.xml';
  const firstId = (text('xl/workbook.xml').match(/<sheet\b[^>]*\br:id="([^"]+)"/) || [])[1];
  if (firstId) {
    const rel = text('xl/_rels/workbook.xml.rels').match(new RegExp(`<Relationship\\b[^>]*Id="${firstId}"[^>]*>`));
    const target = rel && (rel[0].match(/Target="([^"]+)"/) || [])[1];
    if (target) sheet = 'xl/' + target.replace(/^\/?xl\//, '').replace(/^\//, '');
  }
  if (!files[sheet]) sheet = Object.keys(files).find((n) => /worksheets\/sheet\d+\.xml$/.test(n)) || sheet;
  const xml = text(sheet);
  if (!xml) throw new Error('no_sheet');

  const rows = [];
  for (const row of xml.match(/<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g) || []) {
    const cells = [];
    for (const c of row.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []) {
      const attrs = c.match(/^<c\b[^>]*/)[0];
      const ref = (attrs.match(/\br="([A-Z]+)\d+"/i) || [])[1];
      const type = (attrs.match(/\bt="([^"]+)"/) || [])[1];
      let v = '';
      if (type === 'inlineStr') v = unxml((c.match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1] || '');
      else {
        const raw = (c.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        if (raw != null) v = type === 's' ? (shared[+raw] ?? '') : unxml(raw);
      }
      const i = ref ? colIndex(ref) : cells.length;
      cells[i] = String(v).trim();
    }
    rows.push(Array.from(cells, (x) => x ?? ''));
    if (rows.length > MAX_ROWS + 20) break;
  }
  return rows;
}

/** Rows of a .csv file (quotes, commas inside quotes, CRLF). */
export function readCsv(text) {
  const s = String(text).replace(/^﻿/, '');
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell.trim()); rows.push(row); row = []; cell = '';
      if (rows.length > MAX_ROWS + 20) return rows;
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}

/** Rows of a picked file: .xlsx or .csv. Old .xls is not readable. */
export async function readSheetFile(name, buf) {
  const b = new Uint8Array(buf);
  if (b[0] === 0x50 && b[1] === 0x4b) return readXlsx(b);           // "PK": a zip, so .xlsx
  if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error('old_xls');     // Excel 97 format
  if (/\.pdf$/i.test(name) || (b[0] === 0x25 && b[1] === 0x50)) throw new Error('pdf');
  return readCsv(new TextDecoder().decode(b));
}

// ── Understanding the rows ──────────────────────────────────────────────────

const H = {
  name: /\b(?:party|customer|client|item|product)\s*name\b|^name$|^party$|^customer$|^item$|^product$/i,
  phone: /phone|mobile|contact\s*(?:no|number)|whatsapp/i,
  // What the customer owes the shop.
  get: /receivable|you'?ll\s*get|you\s*will\s*get|to\s*collect|lena|^due$|amount\s*due|net\s*balance|closing\s*balance|^balance$|current\s*balance|outstanding/i,
  // What the shop owes the customer.
  give: /payable|you'?ll\s*give|you\s*will\s*give|dena|advance/i,
  sale: /sale\s*price|selling\s*price|^mrp$|^price$|^rate$|sales\s*price/i,
  buy: /purchase\s*price|cost\s*price|buying\s*price/i,
  stock: /stock|quantity|^qty$|opening\s*qty/i,
  unit: /^unit$|base\s*unit|primary\s*unit/i,
  code: /item\s*code|sku|^code$/i,
  barcode: /barcode/i,
  hsn: /hsn/i,
  gstin: /gstin|gst\s*(?:no|number)/i,
  email: /e-?mail/i,
  address: /address/i,
};

function findHeader(rows) {
  let best = { score: 0, at: -1, cols: {} };
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const cols = {};
    rows[r].forEach((cell, i) => {
      const h = String(cell || '').trim();
      if (!h) return;
      for (const key of Object.keys(H)) {
        if (cols[key] == null && H[key].test(h)) {
          // "Phone" must not also be read as a name column, etc.
          if (key === 'name' && (H.phone.test(h) || H.email.test(h))) continue;
          cols[key] = i;
          break;
        }
      }
    });
    const score = Object.keys(cols).length + (cols.name != null ? 2 : 0);
    if (score > best.score) best = { score, at: r, cols };
  }
  return best.cols.name != null ? best : null;
}

/** "₹1,250.50 Dr", "(300)", "-300", "300 Cr" → number (NaN if none). */
export function money(v) {
  const s = String(v ?? '').trim().replace(/^(?:₹|rs\.?|inr)\s*/i, '').replace(/\s*(?:₹|rs\.?|inr)\s*/gi, ' ').trim();
  if (!s) return NaN;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s);
  const n = parseFloat(s.replace(/[^\d.]/g, ''));
  if (!isFinite(n)) return NaN;
  return neg ? -n : n;
}

/** Ten-digit Indian mobile, or '' ("+91 98480 12345" → "9848012345"). */
export function mobile(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  const ten = d.length > 10 ? d.slice(-10) : d;
  return /^[6-9]\d{9}$/.test(ten) ? ten : '';
}

/**
 * What kind of list the rows are and the rows themselves, cleaned:
 *  { kind: 'customers', rows: [{ name, phone, owes, email, gstin, address }], skipped }
 *  { kind: 'items',     rows: [{ name, sale, buy, stock, unit, code, barcode, hsn }], skipped }
 * `owes` > 0: the customer owes the shop; < 0: the shop owes the customer.
 */
export function understand(rows) {
  const head = findHeader(rows || []);
  if (!head) return { kind: null, rows: [], skipped: 0 };
  const { cols, at } = head;
  const isItems = cols.sale != null || cols.buy != null || cols.stock != null;
  const kind = isItems ? 'items' : 'customers';
  const out = [];
  let skipped = 0;
  const seen = new Set();
  const cell = (row, k) => (cols[k] == null ? '' : String(row[cols[k]] ?? '').trim());

  for (const row of rows.slice(at + 1)) {
    const name = cell(row, 'name').replace(/\s+/g, ' ');
    if (!name || /^(?:total|grand\s*total|net\s*total)\b/i.test(name)) { if (row.some((x) => String(x || '').trim())) skipped++; continue; }
    if (out.length >= MAX_ROWS) { skipped++; continue; }
    if (kind === 'customers') {
      const phone = mobile(cell(row, 'phone'));
      const dupKey = phone || name.toLowerCase();
      if (seen.has(dupKey)) { skipped++; continue; }
      seen.add(dupKey);
      let owes = 0;
      const get = money(cell(row, 'get'));
      const give = money(cell(row, 'give'));
      if (isFinite(get)) {
        owes = get;
        // "300 Cr" / "Advance" style balances: the shop owes.
        if (/\bcr\b|advance|you'?ll\s*give/i.test(cell(row, 'get'))) owes = -Math.abs(get);
      }
      if (isFinite(give) && give) owes -= Math.abs(give);
      out.push({
        name: name.slice(0, 120),
        phone,
        owes: Math.round(owes * 100) / 100,
        email: cell(row, 'email').slice(0, 120),
        gstin: cell(row, 'gstin').toUpperCase().replace(/\s/g, '').slice(0, 15),
        address: cell(row, 'address').slice(0, 300),
      });
    } else {
      const key = name.toLowerCase();
      if (seen.has(key)) { skipped++; continue; }
      seen.add(key);
      const num = (k) => { const n = money(cell(row, k)); return isFinite(n) ? n : null; };
      out.push({
        name: name.slice(0, 120),
        sale: num('sale'),
        buy: num('buy'),
        stock: num('stock'),
        unit: cell(row, 'unit').slice(0, 20),
        code: cell(row, 'code').slice(0, 60),
        barcode: cell(row, 'barcode').slice(0, 60),
        hsn: cell(row, 'hsn').replace(/\s/g, '').slice(0, 12),
      });
    }
  }
  return { kind, rows: out, skipped };
}

export const IMPORT_MAX_ROWS = MAX_ROWS;
