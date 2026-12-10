// src/lib/table-orders.js — an order per restaurant table (readiness item 10,
// part 2). Plain functions, so the checks are tested without a browser.

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LINE_NAME_MAX = 80;
export const NOTE_MAX = 120;
export const MAX_QTY = 999;
export const MAX_PRICE = 1000000;
export const MAX_LINES = 300;

const DEC = /^\s*\d+(\.\d+)?\s*$/;
function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && DEC.test(v)) return Number(v);
  return NaN;
}

/** A quantity: more than 0, at most 999, up to 3 decimals (half a kilo of biryani). */
export function cleanQty(v) {
  const n = num(v);
  // Up to 3 decimals, allowing for how computers store decimals (1.005 is fine).
  if (!(n > 0) || n > MAX_QTY || Math.abs(Math.round(n * 1000) - n * 1000) > 1e-6) return null;
  return Math.round(n * 1000) / 1000;
}

/** A price in rupees: 0 or more, up to 2 decimals. */
export function cleanPrice(v) {
  const n = num(v);
  if (!(n >= 0) || n > MAX_PRICE || Math.abs(Math.round(n * 100) - n * 100) > 1e-6) return null;
  return Math.round(n * 100) / 100;
}

/** One line to add to a table's order, from the screen. */
export function cleanLine(b) {
  if (!b || typeof b !== 'object') return { error: 'invalid' };
  if (typeof b.table_id !== 'string' || !UUID.test(b.table_id)) return { error: 'table_not_found' };
  if (typeof b.line_id !== 'string' || !UUID.test(b.line_id)) return { error: 'line_id_invalid' };
  const quantity = cleanQty(b.quantity);
  if (quantity === null) return { error: 'quantity_invalid' };
  const f = { table_id: b.table_id, id: b.line_id.toLowerCase(), quantity, item_id: null, name: null, unit_price: null, note: null };
  if (b.note != null && b.note !== '') {
    if (typeof b.note !== 'string') return { error: 'invalid' };
    const note = b.note.replace(/\s+/g, ' ').trim();
    if (Array.from(note).length > NOTE_MAX) return { error: 'note_too_long' };
    f.note = note || null;
  }
  if (b.unit_price != null && b.unit_price !== '') {
    f.unit_price = cleanPrice(b.unit_price);
    if (f.unit_price === null) return { error: 'price_invalid' };
  }
  if (b.item_id != null && b.item_id !== '') {
    if (typeof b.item_id !== 'string' || !UUID.test(b.item_id)) return { error: 'item_not_found' };
    f.item_id = b.item_id;
    return { fields: f };
  }
  // A dish typed by hand (not in the shop's item list) needs a name and a price.
  if (typeof b.name !== 'string' || !b.name.trim()) return { error: 'name_required' };
  const name = b.name.replace(/\s+/g, ' ').trim();
  if (Array.from(name).length > LINE_NAME_MAX) return { error: 'name_too_long' };
  if (f.unit_price === null) return { error: 'price_invalid' };
  f.name = name;
  return { fields: f };
}

/** The name kept on a line, cut to fit (an item's name can be longer). */
export function lineName(name) {
  return Array.from(String(name || '').replace(/\s+/g, ' ').trim()).slice(0, LINE_NAME_MAX).join('');
}

/** One dish's amount in paise: price × quantity, rounded to the paisa (as the database does). */
export function linePaise(l) {
  // Whole paise × whole thousandths of a unit, so no decimal error creeps in
  // (₹1.00 × 0.575 is 57.5 paise, rounded up to 58, as Postgres rounds).
  const paise = Math.round(Number(l.unit_price) * 100);
  const milli = Math.round(Number(l.quantity) * 1000);
  return Math.round((paise * milli) / 1000);
}

/** The running total of an order in rupees: each dish rounded to the paisa, then added. Cancelled dishes are left out. */
export function orderTotal(lines) {
  let paise = 0;
  for (const l of lines || []) if (l.status !== 'cancelled') paise += linePaise(l);
  return paise / 100;
}

/** Items that can go on an order: active, with a name. */
export function menuItems(items) {
  return (items || [])
    .filter((i) => i && i.name && (i.status == null || i.status === 'active'))
    .map((i) => ({ id: i.id, name: i.name, price: i.selling_price == null ? null : Number(i.selling_price), unit: i.unit || null }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The database tables for orders are not there yet (migration 20261210180000 not applied). */
export function ordersMissing(e) {
  if (!e) return false;
  if (e.code === '42P01' || e.code === 'PGRST205') return true;
  const m = String(e.message || '');
  return /business_table_order/.test(m) && /does not exist|schema cache/.test(m);
}

/** A new line id made on the phone (so a retried "add" is recognised). */
export function newLineId(cryptoObj = globalThis.crypto) {
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') return cryptoObj.randomUUID();
  const b = new Uint8Array(16);
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') cryptoObj.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
