// src/lib/gst-invoice-number.js
// GST bill numbers and HSN codes (readiness item 3, 10 Dec 2026).
//
// Bills used to be numbered INV-<random letters>. A GST tax invoice needs a
// running number, unique within the financial year, of at most 16 characters
// (CGST Rules, rule 46(b)). The format used here is
//
//     <PREFIX>/<YY-YY>/<NNNN>     e.g.  INV/26-27/0001
//
// PREFIX is the shop's own (default INV), up to 5 letters or digits, so the
// whole number never exceeds 16 characters. The number restarts at 0001 each
// financial year (1 April to 31 March).
//
// Plain functions only, so the tests can run them directly.

export const DEFAULT_PREFIX = 'INV';
export const MAX_NUMBER_LENGTH = 16;

// Shop prefix: letters and digits only, upper case, at most 5; else INV.
export function cleanPrefix(p) {
  const s = String(p ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  return s || DEFAULT_PREFIX;
}

// Indian financial year of a date (YYYY-MM-DD or Date): '26-27' for any day
// from 1 Apr 2026 to 31 Mar 2027. Dates are read as calendar dates, so a bill
// dated 31 March stays in the old year whatever the server's time zone.
export function financialYear(date) {
  let y, m;
  const s = typeof date === 'string' ? date : '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (match) { y = Number(match[1]); m = Number(match[2]); }
  else {
    // No usable date: today in India.
    const ist = new Date((date instanceof Date ? date.getTime() : Date.now()) + 330 * 60000);
    y = ist.getUTCFullYear(); m = ist.getUTCMonth() + 1;
  }
  const start = m >= 4 ? y : y - 1;
  const two = (n) => String(n % 100).padStart(2, '0');
  return `${two(start)}-${two(start + 1)}`;
}

export function formatInvoiceNumber(prefix, fy, seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `${cleanPrefix(prefix)}/${fy}/${String(n).padStart(4, '0')}`;
}

// The running number inside a bill number of this shop and year, or 0.
export function seqOf(number, prefix, fy) {
  const head = `${cleanPrefix(prefix)}/${fy}/`;
  const s = String(number || '');
  if (!s.startsWith(head)) return 0;
  const n = Number(s.slice(head.length));
  return Number.isInteger(n) && n > 0 ? n : 0;
}

// HSN (goods) or SAC (services) code: 4, 6 or 8 digits. Empty is allowed
// (small shops below the turnover limit need not print one).
export function cleanHsn(v) {
  return String(v ?? '').replace(/\s+/g, '');
}
export function isValidHsn(v) {
  const s = cleanHsn(v);
  return s === '' || /^(\d{4}|\d{6}|\d{8})$/.test(s);
}
