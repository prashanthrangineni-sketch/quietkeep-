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
// Rows read from a file: well past MAX_ROWS so the "N more" count is true.
const READ_LIMIT = 100000;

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
  const all = xml.match(/<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g) || [];
  // Past READ_LIMIT rows are only counted, so the "N more" figure stays true.
  rows.extra = Math.max(0, all.length - READ_LIMIT);
  for (const row of all.slice(0, READ_LIMIT)) {
    const cells = [];
    for (const c of row.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []) {
      const attrs = c.match(/^<c\b[^>]*/)[0];
      const ref = (attrs.match(/\br="([A-Z]+)\d+"/i) || [])[1];
      const type = (attrs.match(/\bt="([^"]+)"/) || [])[1];
      let v = '';
      if (type === 'inlineStr') v = unxml((c.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));
      else {
        const raw = (c.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        if (raw != null) v = type === 's' ? (shared[+raw] ?? '') : unxml(raw);
      }
      const i = ref ? colIndex(ref) : cells.length;
      cells[i] = String(v).trim();
    }
    rows.push(Array.from(cells, (x) => x ?? ''));
  }
  return rows;
}

/** Rows of a .csv file (quotes, commas inside quotes, CRLF). */
export function readCsv(text) {
  const s = String(text).replace(/^\uFEFF/, '');
  // Comma, or the semicolon / tab some exports use, whichever the first line has most of.
  const head = s.split(/\r?\n/).filter((l) => l.trim()).slice(0, 10).join('\n');
  const count = (ch) => head.split(ch).length - 1;
  const SEP = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
  // A quote that never closes, or whose closing mark is not followed by a
  // separator or the end of the line (so it was really an opening quote of a
  // later field), was not a real quote: read again with that quote mark as
  // an ordinary character. A quoted address over several lines stays whole.
  const literal = new Set();
  for (;;) {
    const bad = parseCsv(s, SEP, literal);
    if (typeof bad !== 'number') return bad;
    literal.add(bad);
  }
}

function parseCsv(s, SEP, literal) {
  const rows = [];
  rows.extra = 0;
  let row = [], cell = '', q = false, qAt = -1, lit = false;
  // Past READ_LIMIT rows are only counted (same quote rules, so a line break
  // inside a quoted address is not a row; blank and Total rows are not counted).
  const end = () => {
    row.push(cell.trim());
    // A row read with a quote mark taken as ordinary text: its columns may
    // have shifted, so understand() checks its column count.
    if (lit) row.lit = true;
    lit = false;
    if (rows.length < READ_LIMIT) rows.push(row);
    else if (row.some((x) => x) && !row.some((x) => TOTAL_ROW.test(x))) rows.extra++;
    row = []; cell = '';
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') {
        q = false;
        let k = i + 1;
        while (s[k] === ' ' || (s[k] === '\t' && SEP !== '\t')) k++;
        if (k < s.length && s[k] !== SEP && s[k] !== '\n' && s[k] !== '\r') return qAt;
      } else cell += ch;
    } else if (ch === '"' && !cell.trim() && !literal.has(i)) { q = true; qAt = i; }
    else if (ch === SEP) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      end();
    } else {
      if (ch === '"' && literal.has(i)) lit = true;
      if (rows.length < READ_LIMIT || cell.length < 40) cell += ch;
    }
  }
  if (q) return qAt;
  if (cell !== '' || row.length) end();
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

// Order matters: the first key whose words match a header takes it, so
// "Payable Balance" is 'give' before the general 'balance' words of 'get'.
const H = {
  name: /\b(?:party|customer|client|item|product|ledger)\s*name\b|^name(?:\s+of\s+(?:the\s+)?(?:party|customer))?$|^party$|^customer$|^item$|^product$|^(?:ग्राहक(?:\s*का)?\s*)?नाम$|^पार्टी(?:\s*का\s*नाम)?$|^(?:కస్టమర్\s*)?పేరు$/i,
  phone: /phone|mobile|contact\s*(?:no|number)|^contact$|whatsapp|मोबाइल|फ़ोन|फोन|ఫోన్|మొబైల్/i,
  // What the shop owes the customer.
  give: /^(?!.*(?:date|type|limit|receivable)).*(?:payable|you'?ll\s*give|you\s*will\s*give|dena|advance|to\s*pay\b|देना|ఇవ్వాలి)/i,
  // What the customer owes the shop (or a balance whose sign says which way).
  // Never a date, a type, a limit or the opening balance (that is only a
  // fallback, below, for files with no current balance).
  get: /^(?!(?!.*\bas\s+(?:of|on)\b).*\bdate\b)(?!.*(?:type|limit|opening|\bop\b|o\/b|\bmin(?:imum)?\b))(?:.*(?:receivable|you'?ll\s*get|you\s*will\s*get|to\s*(?:collect|receive)|lena|amount\s*due|balance|\bbal\b\.?|outstanding|बकाया|उधार|బాకీ|బకాయి)|^due$|^amount$)/i,
  getOpen: /^(?!.*date).*(?:opening\s*bal|\bop\b\.?\s*bal|o\/b)/i,
  // A separate "Type" / "Dr/Cr" column next to a balance.
  type: /^type$|^dr\s*\/\s*cr$|^cr\s*\/\s*dr$|bal(?:ance|\.)?\s*type/i,
  sale: /sale\s*price|selling\s*price|^mrp$|^price$|^rate$|sales\s*price/i,
  buy: /purchase\s*price|cost\s*price|buying\s*price/i,
  // Quantity, never "Stock Value" (money).
  stock: /^(?!.*(?:value|amount|price|\bmin(?:imum)?\b|reorder|alert|\blow\b|opening))(?:.*(?:stock|quantity|\bqty\b))/i,
  stockOpen: /^(?!.*(?:value|amount|price)).*opening\s*(?:stock|qty|quantity)/i,
  unit: /^unit$|base\s*unit|primary\s*unit/i,
  code: /item\s*code|sku|^code$/i,
  barcode: /barcode/i,
  hsn: /hsn/i,
  gstin: /gstin|gst\s*(?:no|number)/i,
  email: /e-?mail/i,
  address: /address/i,
};

// A Total / Sub Total / कुल / మొత్తం row at the bottom is not a customer.
// A row with no mobile whose name starts with a total word ("Total Amount",
// "कुल योग", "మొత్తం బాకీ") is a total too; "Total Stores" with a mobile is a customer.
// A total LABEL: the total word plus only label words ("Total Amount",
// "Total Customers: 2", "कुल योग", "మొత్తం బాకీ"), or a footer such as
// "Net Balance" / "Closing Balance" with no mobile.
// Words that make up footer and total labels ("Closing Balance (₹)",
// "Balance as on 31-03-2026", "Net Amount", "शेष राशि", "నికర బాకీ", "Sum").
const LABEL_WORDS = new Set(('total totals grand net sub closing opening overall final balance bal amount amt due dues ' +
  'receivable payable outstanding sum value stock items item customers customer parties party qty quantity count ' +
  'dr cr as on of at till upto to date rs inr carried forward brought cf bf bd cd by previous prev remaining current pending ' +
  'पिछला पिछली बाकी बाक़ी शेष మిగిలిన గత कुल योग शेष बकाया राशि रकम ग्राहक మొత్తం నికర బాకీ కస్టమర్లు మొత్తము').split(' '));
// At least one of these must be there for a customer row to be a footer;
// a name of only weaker words ("शेष", "राशि" = Rashi, "Bal", "Due") could be a
// person, so it is checked by hand instead.
const STRONG_LABEL = new Set('total totals balance amount amt outstanding receivable payable sum कुल योग बकाया మొత్తం నికర'.split(' '));
// For an item with a price, only a real total word makes it a total row
// ("Balance" is a weighing scale, "Net" a fishing net).
const TOTAL_WORD = new Set('total totals sum कुल योग మొత్తం మొత్తము'.split(' '));
function labelWords(name) {
  // c/f, b/f, b/d, c/d (carried / brought forward) as one word, so a person
  // called "B" or "D" is never read as a label.
  return straight(name).replace(/\b([bc])\s*\/\s*([fd])\b/gi, ' $1$2 ').toLowerCase().replace(/[₹]/g, ' ').replace(/\d[\d\/.\-]*/g, ' ').replace(/[()\[\]:=\-–—.,/|*#+]/g, ' ').split(/\s+/).filter(Boolean);
}
const hasStrong = (name) => labelWords(name).some((x) => STRONG_LABEL.has(x) || TOTAL_WORD.has(x));
function labelOnly(name) {
  const w = labelWords(name);
  if (!w.length || !w.every((x) => LABEL_WORDS.has(x))) return 0;
  if (w.some((x) => TOTAL_WORD.has(x))) return 3;      // a total
  return w.some((x) => STRONG_LABEL.has(x)) ? 2 : 1;   // 2: a footer label; 1: maybe a name
}
const TOTAL_LABEL = /^(?:(?:grand|net|sub)\s*-?\s*)?totals?\s*(?:amount|balance|bal\.?|customers?|parties|party|items?|receivable|payable|due|dues|stock|value|qty|quantity|count|outstanding)?\s*[:=\-]*\s*\d*\s*(?:\(.*\))?\s*$|^(?:कुल|योग)\s*(?:योग|राशि|रकम|बकाया|ग्राहक)?\s*:?\s*$|^మొత్తం\s*(?:బాకీ|మొత్తం|కస్టమర్లు)?\s*:?\s*$/i;
const TOTAL_START = /^(?:grand\s*|net\s*|sub\s*-?\s*)?totals?\b|^(?:कुल|योग|మొత్తం)(?:\s|:|$)/i;
const TOTAL_ROW = /^(?:grand\s*|net\s*|sub\s*-?\s*)?totals?\s*:?\s*(?:\(.*\))?\s*$|^(?:कुल|योग|మొత్తం)\s*:?\s*(?:\(.*\))?\s*$/i;

// Words in a balance cell or a Type column that mean the SHOP owes.
// The SIGN of a balance is read only from wording we know, in the words of
// Khatabook, Vyapar, common ledgers and QuietKeep's own screen (en/hi/te).
// Anything else written next to the amount or in a Type column is not
// guessed: that customer goes on the "check by hand" list. A wrong sign tells
// the owner a customer owes money they do not, so not guessing is the rule.
const CUSTOMER_OWES_WORDS = [
  'dr', 'debit', 'debit balance', 'dr balance', "you'll get", 'you will get', 'get', 'receivable', 'to receive', 'to collect',
  'lena', 'lena hai', 'due', 'udhaar', 'udhar', 'owes you', 'customer owes', 'customer will give', 'customer will pay',
  'customer to pay', 'customer to give', 'party to pay', 'party will pay', 'they will pay', 'they will give', 'credit given', 'you gave',
  'आपको मिलेंगे', 'आपको मिलने हैं', 'मिलने हैं', 'मिलेंगे', 'लेना', 'लेना है', 'लेने हैं', 'ग्राहक देगा', 'ग्राहक से लेना है', 'ग्राहक को देने हैं ग्राहक से', 'उधार', 'बकाया',
  'dr due', 'baki', 'baaki', 'to be received', 'you will receive', 'pending', 'balance due', 'd', 'बाकी', 'बाकी है', 'बाक़ी', 'बाक़ी है',
  'బాకీ ఉంది', 'రావాల్సింది', 'వసూలు చేయాలి', 'మీకు రావాలి', 'రావాలి', 'మీకు ఇవ్వాలి', 'వారు ఇవ్వాలి', 'కస్టమర్ ఇవ్వాలి', 'కస్టమర్ చెల్లించాలి', 'వారు చెల్లించాలి', 'బాకీ',
];
const SHOP_OWES_WORDS = [
  'cr', 'credit', 'credit balance', 'cr balance', "you'll give", 'you will give', 'give', 'payable', 'to pay', 'to give', 'dena', 'dena hai',
  'advance', 'advance received', 'shop will give', 'shop will pay', 'shop to pay', 'we will give', 'we will pay', 'you will pay', 'you owe',
  'आपको देने हैं', 'देने हैं', 'देना', 'देना है', 'ग्राहक को देना है', 'आपको लौटाने हैं', 'लौटाने हैं', 'ग्राहक को लौटाना है', 'लौटाना है', 'एडवांस',
  'adv', 'jama', 'due to customer', 'c', 'जमा', 'ఇవ్వాల్సింది', 'మీరు ఇవ్వాలి', 'ఇవ్వాలి', 'మీరు చెల్లించాలి', 'చెల్లించాలి', 'మీరు తిరిగి ఇవ్వాలి', 'అడ్వాన్స్',
];
// Words that say nothing about the direction (a party type, an empty mark).
const NEUTRAL_WORDS = ['', 'customer', 'customers', 'supplier', 'party', 'balance', 'bal', 'amount', 'na', 'n/a', 'nil', 'none', 'ग्राहक', 'కస్టమర్'];
const CUSTOMER_SET = new Set(CUSTOMER_OWES_WORDS);
const SHOP_SET = new Set(SHOP_OWES_WORDS);
const NEUTRAL_SET = new Set(NEUTRAL_WORDS);
/** The words around an amount, with the amount, currency and marks taken out. */
function signWords(t) {
  return straight(t).toLowerCase()
    .replace(/₹|\brs\b\.?|\binr\b/g, ' ')
    .replace(/\d[\d,.]*(?:e[+-]?\d+)?|[,.]+/gi, ' ')
    .replace(/[()\[\]:=\-–—\u2212/|*#+]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
/** +1 customer owes, -1 shop owes, 0 no words, null: words we do not know. */
function sideOf(words) {
  if (NEUTRAL_SET.has(words)) return 0;
  if (CUSTOMER_SET.has(words)) return 1;
  if (SHOP_SET.has(words)) return -1;
  return null;
}

const straight = (s) => String(s ?? '').replace(/[\u2018\u2019\u02bc\u0060\u00b4]/g, "'");

function findHeader(rows) {
  let best = { score: 0, at: -1, cols: {} };
  for (let r = 0; r < Math.min(rows.length, 60); r++) {
    const cols = {};
    rows[r].forEach((cell, i) => {
      const h = straight(cell).trim();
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
  if (best.cols.get == null && best.cols.getOpen != null) best.cols.get = best.cols.getOpen;
  if (best.cols.stock == null && best.cols.stockOpen != null) best.cols.stock = best.cols.stockOpen;
  return best.cols.name != null ? best : null;
}

/** "₹1,250.50 Dr", "(300)", "-300", "300 Cr" → number (NaN if none). */
export function money(v) {
  let s = String(v ?? '').trim().replace(/\u2212/g, '-')
    .replace(/^(?:₹|rs\.?|inr)\s*/i, '').replace(/\s*(?:₹|rs\.?|inr)\s*/gi, ' ').trim();
  if (!s || /[\r\n]/.test(s)) return NaN;   // an amount over two lines is not guessed
  // A plain number as Excel stores it, E-notation included ("1.1368683772161603E-13").
  if (/^-?\d*\.?\d+(?:e[+-]?\d+)?$/i.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) && Math.abs(n) < 999999999 ? n : NaN;
  }
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /^[\d,.\s]+-$/.test(s);
  const digits = (s.match(/\d[\d,]*(?:\.\d+)?/) || [''])[0].replace(/,/g, '');
  const n = parseFloat(digits);
  if (!Number.isFinite(n) || n >= 999999999) return NaN;
  return neg ? -n : n;
}

/** Ten-digit Indian mobile, or '' ("+91 98480 12345" → "9848012345"). */
export function mobile(v) {
  // Devanagari and Telugu digits, as typed on a local keyboard.
  let raw = String(v ?? '').trim()
    .replace(/[\u0966-\u096f]/g, (c) => String(c.charCodeAt(0) - 0x966))
    .replace(/[\u0c66-\u0c6f]/g, (c) => String(c.charCodeAt(0) - 0xc66));
  // Excel's display form "9.85E+09" has lost digits: never guess a number.
  if (/^\d(?:\.\d+)?e\+?\d+$/i.test(raw) && raw.replace(/e.*$/i, '').replace(/\D/g, '').length < 10) return '';
  // A number Excel or a CSV wrote as a decimal: "9848012345.0", "9.848012345E9".
  if (/^\d+\.0+$/.test(raw)) raw = raw.replace(/\.0+$/, '');
  else if (/^\d(?:\.\d+)?e\+?\d+$/i.test(raw)) raw = Number(raw).toFixed(0);
  let d = raw.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 13 && d.startsWith('091')) d = d.slice(3);
  else if (d.length === 14 && d.startsWith('0091')) d = d.slice(4);
  return /^[6-9]\d{9}$/.test(d) ? d : '';
}

/**
 * What kind of list the rows are and the rows themselves, cleaned:
 *  { kind: 'customers', rows: [{ name, phone, owes, email, gstin, address }], skipped, unsure, cut }
 *  { kind: 'items',     rows: [{ name, sale, buy, stock, unit, code, barcode, hsn }], skipped, cut }
 * `owes` > 0: the customer owes the shop; < 0: the shop owes the customer.
 * `unsure`: names that appear more than once with different balances. They
 *   are left out (not guessed) and shown to the owner to add by hand.
 * `cut`: rows past the 2,000 a single import takes.
 */
export function understand(rows) {
  const head = findHeader(rows || []);
  if (!head) return { kind: null, rows: [], skipped: 0, unsure: [], cut: 0 };
  const { cols, at } = head;
  const extra = rows.extra || 0;
  const isItems = cols.sale != null || cols.buy != null || cols.stock != null;
  const kind = isItems ? 'items' : 'customers';
  let skipped = 0;
  let cut = 0;
  const cell = (row, k) => (cols[k] == null ? '' : straight(row[cols[k]] ?? '').trim());

  const body = [];
  const unsureEarly = new Set();
  const headerLen = rows[at].length;
  // The header row again: the name cell is a header word AND another column
  // also holds a header word (so a real party called "Customer" with a
  // mobile and a balance is kept).
  const norm = (x) => straight(x ?? '').trim().toLowerCase();
  // A header has no numbers and no email address in it: a row with a mobile,
  // an amount or an email is a real row, whatever words it holds.
  const isHeaderAgain = (row) => !row.some((x) => /[\d@\u0966-\u096f\u0c66-\u0c6f]/.test(String(x ?? ''))) && H.name.test(norm(cell(row, 'name'))) && Object.keys(cols).some((k) => {
    if (k === 'name' || cols[k] == null) return false;
    const v = norm(row[cols[k]]);
    return v && (v === norm(rows[at][cols[k]]) || (H[k] && H[k].test(v)));
  });
  for (const row of rows.slice(at + 1)) {
    const name = cell(row, 'name').replace(/\s+/g, ' ');
    // The header row again (a page break in a PDF-to-Excel file): skipped.
    // Every other filled cell is exactly its column's header ("Sale Price
    // (GST 18%)"): a repeat, numbers or not. Only some are: checked by hand.
    if (name && H.name.test(norm(name))) {
      const others = Object.keys(cols).filter((k) => k !== 'name' && cols[k] != null && norm(row[cols[k]]));
      const same = others.filter((k) => norm(row[cols[k]]) === norm(rows[at][cols[k]]));
      if (others.length && same.length === others.length) { skipped++; continue; }
      if (isHeaderAgain(row)) { skipped++; continue; }
      if (same.length) { unsureEarly.add(row.filter(Boolean).join(', ').slice(0, 120)); continue; }
    }
    // A quote taken as ordinary text that changed the number of columns: the
    // amounts may be in the wrong place, so the whole line is checked by hand.
    if (row.lit && row.length !== headerLen) { unsureEarly.add(row.filter(Boolean).join(', ').slice(0, 120)); continue; }
    const noKey = isItems ? !cell(row, 'sale') && !cell(row, 'buy') : !mobile(cell(row, 'phone'));
    const label = labelOnly(name);
    // Items: a name made only of total words ("Total Value", "Sum") is a total
    // even with a price. Customers: only when there is no mobile.
    const isLabel = label === 3 || (label === 2 && noKey);
    if (!name || TOTAL_ROW.test(name) || isLabel || (noKey && TOTAL_LABEL.test(name))) { if (row.some((x) => String(x || '').trim())) skipped++; continue; }
    // Only label words but not clearly a total: maybe a name ("राशि", "Bal",
    // an item called "Balance"): checked by hand, never dropped.
    if (label && (noKey || isItems)) { unsureEarly.add(name.slice(0, 120)); continue; }
    // "Total Traders" with no mobile might be a real customer or a total: not guessed.
    if (noKey && TOTAL_START.test(name)) { unsureEarly.add(name.slice(0, 120)); continue; }
    // A balance word with other words and no mobile ("Balance Fitness", or a
    // footer we do not know such as "Opening Balance as per books"): not guessed.
    if (!isItems && noKey && hasStrong(name)) { unsureEarly.add(name.slice(0, 120)); continue; }
    // A name and nothing else (a section heading such as "Sundry Debtors" or
    // "Stock Summary"): checked by hand.
    const empty = (k) => cols[k] == null || !String(row[cols[k]] ?? '').trim();
    if (isItems ? empty('sale') && empty('buy') && empty('stock') && empty('stockOpen') : noKey && empty('get') && empty('give') && empty('getOpen') && empty('type')) { unsureEarly.add(name.slice(0, 120)); continue; }
    body.push({ row, name });
  }

  // The balance column's own direction: Receivable / You'll Get / Lena say the
  // customer owes; a plain "Balance" or "Receivable/(Payable)" says nothing.
  const getHead = cols.get == null ? '' : straight(rows[at][cols.get] || '');
  const getHeadSide = /payable/i.test(getHead) ? 0 : /receivable|you'?ll\s*get|you\s*will\s*get|to\s*(?:collect|receive)|lena|udhaar|बकाया|బాకీ|బకాయి/i.test(getHead) ? 1 : 0;
  const typeHasS = cols.type != null && body.some(({ row }) => /^s$/i.test(String(row[cols.type] ?? '').trim()));
  if (kind === 'customers') {
    const groups = new Map();
    const unsureNames = new Set(unsureEarly);
    for (const { row, name } of body) {
      const phone = mobile(cell(row, 'phone'));
      let owes = 0;
      const getText = cell(row, 'get');
      const get = money(getText);
      // Text in an amount cell that is not an amount ("Main Rd (near temple)"),
      // or digits we cannot read: not guessed.
      // A word with no amount ("Due", "Cr") says someone owes an unknown sum.
      const badMoney = (t) => t && !/^(?:-|–|—|nil|na|n\/a|none|0)$/i.test(t.trim()) && (/\d/.test(t) ? !Number.isFinite(money(t)) : true);
      if (Number.isFinite(get)) {
        owes = get;
        const typeWords = signWords(cell(row, 'type'));
        const a = sideOf(signWords(getText));
        // In a Type column that also has "S" (C = customer, S = supplier), a
        // single "C" or "D" is a party type, not Cr / Dr: not guessed.
        const b = typeHasS && /^[cd]$/.test(typeWords) ? null : sideOf(typeWords);
        // Every hint about the direction must agree: the number's own minus
        // or brackets, the column's header (Receivable / You'll Get), the
        // words in the cell and the Type column. Unknown words, or any two
        // disagreeing, go to "check by hand"; nothing is guessed.
        const signs = [get < 0 ? -1 : 0, get ? getHeadSide : 0, a, b];
        if (a === null || b === null || new Set(signs.filter((x) => x)).size > 1) { unsureNames.add(name.slice(0, 120)); continue; }
        const side = signs.find((x) => x) || 0;
        if (side) owes = side * Math.abs(get);
      }
      const giveText = cell(row, 'give');
      const give = money(giveText);
      if (Number.isFinite(give) && give) {
        // A "You'll Give" / Payable amount: its own words, and the Type column
        // when no other balance is on the row, must not say the customer owes.
        const g = sideOf(signWords(giveText));
        const t = Number.isFinite(get) && get ? 0 : sideOf(signWords(cell(row, 'type')));
        if (g === null || t === null || g === 1 || t === 1) { unsureNames.add(name.slice(0, 120)); continue; }
        owes -= Math.abs(give);
      }
      owes = Math.round(owes * 100) / 100 || 0;
      const key = name.toLowerCase() + '|' + phone;
      const bigWord = (t) => /\d\.\d\s*cr\b|\bcrores?\b|\blakhs?\b|\blacs?\b|करोड़|लाख|కోట్లు|లక్ష/i.test(t);
      if (badMoney(getText) || badMoney(cell(row, 'give')) || bigWord(getText) || bigWord(cell(row, 'give'))) { unsureNames.add(name.slice(0, 120)); continue; }
      const r = {
        name: name.slice(0, 120),
        phone,
        owes,
        email: cell(row, 'email').slice(0, 120),
        gstin: cell(row, 'gstin').toUpperCase().replace(/\s/g, '').slice(0, 15),
        address: cell(row, 'address').slice(0, 300),
      };
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    const out = [];
    const unsure = [...unsureNames];
    for (const list of groups.values()) {
      if (list.some((r) => r.owes !== list[0].owes)) { unsure.push(list[0].name); continue; }
      skipped += list.length - 1;                     // the same row again
      if (out.length >= MAX_ROWS) { cut++; continue; }
      out.push(list[0]);
    }
    return { kind, rows: out, skipped, unsure, cut: cut + extra };
  }

  const out = [];
  const seen = new Set();
  for (const { row, name } of body) {
    const key = name.toLowerCase();
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);
    if (out.length >= MAX_ROWS) { cut++; continue; }
    // Price and stock cells must hold one clear number. Anything else (a
    // date, "45/50", "5 (2 damaged)", a price per kg, a negative price, a
    // stock unit that differs from the Unit column) is not guessed: the item
    // is checked by hand.
    let unclear = false;
    const NUM = /^-?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?$|^-?\d*\.?\d+e[+-]?\d+$/i;
    const empty = (t) => !t || /^(?:-|–|—|nil|na|n\/a|none)$/i.test(t);
    const price = (k) => {
      const t = cell(row, k);
      if (empty(t)) return null;
      const core = t.replace(/^(?:\s*(?:mrp|₹|rs\.?|inr)\s*:?)+/i, '')
        .replace(/\s*(?:\/-|\+\s*gst|incl\.?\s*gst|each|mrp|rs\.?|₹)\s*$/i, '')
        .replace(/\s*\/-\s*$/, '').trim();
      const n = NUM.test(core) ? money(core) : NaN;
      if (!Number.isFinite(n) || n < 0) { unclear = true; return null; }
      return Math.round(n * 1000) / 1000;
    };
    const UNIT_OF = [
      [/^(?:pcs?|nos?|units?|pieces?)$/i, 'pcs'], [/^kgs?$/i, 'kg'], [/^(?:g|gms?|grams?)$/i, 'g'],
      [/^(?:l|ltrs?|litres?|liters?)$/i, 'ltr'], [/^ml$/i, 'ml'], [/^box(?:es)?$/i, 'box'],
      [/^(?:pkts?|packets?)$/i, 'pkt'], [/^bags?$/i, 'bag'], [/^bottles?$/i, 'bottle'],
    ];
    const unitOf = (u) => { const w = String(u || '').trim().replace(/\.$/, ''); if (!w) return ''; const f = UNIT_OF.find(([re]) => re.test(w)); return f ? f[1] : null; };
    let stockUnit = '';
    const stock = () => {
      const t = cell(row, 'stock');
      if (empty(t)) return null;
      const m = t.match(/^\(?\s*(-?[\d,.e+]+)\s*\)?\s*([a-z]+\.?)?\s*$/i);
      const u = m && m[2] ? unitOf(m[2]) : '';
      let n = m && NUM.test(m[1]) && u !== null ? money(m[1]) : NaN;
      if (Number.isFinite(n) && /^\(.*\)/.test(t.trim())) n = -Math.abs(n);   // (3): Vyapar's negative stock
      if (!Number.isFinite(n)) { unclear = true; return null; }
      stockUnit = u;
      return Math.round(n * 1000) / 1000;
    };
    const item = {
      name: name.slice(0, 120),
      sale: price('sale'),
      buy: price('buy'),
      stock: stock(),
      unit: cell(row, 'unit').slice(0, 20),
      code: cell(row, 'code').slice(0, 60),
      barcode: cell(row, 'barcode').slice(0, 60),
      hsn: cell(row, 'hsn').replace(/\s/g, '').slice(0, 12),
    };
    // "500 ml" against a Unit of LTR: not converted, not guessed.
    if (stockUnit) {
      if (!item.unit) item.unit = stockUnit;
      else if (unitOf(item.unit) !== stockUnit) unclear = true;
    }
    if (unclear) { unsureEarly.add(name.slice(0, 120)); continue; }
    out.push(item);
  }
  return { kind, rows: out, skipped, unsure: [...unsureEarly], cut: cut + extra };
}

export const IMPORT_MAX_ROWS = MAX_ROWS;
