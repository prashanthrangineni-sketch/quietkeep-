// src/lib/counter-sale.js
// Checks one Quick Counter sale before it is recorded (readiness item 4).

// One counter sale as sent by the phone (one tap, a basket, or a typed
// sale). Lines must have a quantity above 0 and a price of 0 or more; the
// total is worked out here from the lines, so the receipt always adds up.
const MAX_LINES = 100;
// A plain number, or a plain decimal written as text ("2", "1.5"). Not
// "0x10", "1e3", true or [5], which Number() would quietly turn into numbers.
const PLAIN = /^\s*\d+(\.\d+)?\s*$/;
function plainNumber(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && PLAIN.test(v)) return Number(v);
  return NaN;
}
export function checkSale(sale) {
  if (!sale || typeof sale !== 'object') return { error: 'sale required' };
  const raw = Array.isArray(sale.items) ? sale.items : (sale.item ? [sale.item] : []);
  if (raw.length === 0) return { error: 'at least one item required' };
  if (raw.length > MAX_LINES) return { error: 'too many items in one sale' };
  const items = [];
  let total = 0, priced = true;
  for (const li of raw) {
    if (!li || typeof li !== 'object') return { error: 'bad item' };
    const q = ('quantity' in li) ? li.quantity : (('qty' in li) ? li.qty : 1);
    const quantity = plainNumber(q);
    if (Number.isNaN(quantity) && typeof q !== 'number') return { error: 'quantity must be a number' };
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100000) return { error: 'quantity must be above 0' };
    const hasPrice = li.unit_price !== undefined && li.unit_price !== null && li.unit_price !== '';
    const unit_price = hasPrice ? plainNumber(li.unit_price) : null;
    if (hasPrice && (!Number.isFinite(unit_price) || unit_price < 0)) return { error: 'price must be 0 or more' };
    if (!hasPrice) priced = false;
    const name = String(li.name || '').slice(0, 120);
    const item_id = li.item_id ? String(li.item_id) : undefined;
    if (!name && !item_id) return { error: 'item name required' };
    items.push({ ...(item_id ? { item_id } : {}), name, quantity, ...(hasPrice ? { unit_price, total_price: Math.round(quantity * unit_price * 100) / 100 } : {}) });
    if (hasPrice) total += quantity * unit_price;
  }
  // Either every line has a price (the total is worked out here) or none has
  // (an old typed sale: its total is taken as sent). Mixed is refused, so a
  // total sent by the phone can never replace the priced lines.
  if (!priced && items.some((i) => i.unit_price !== undefined)) return { error: 'every item needs a price' };
  if (!priced) {
    const sent = plainNumber(sale.total_amount ?? sale.amount ?? 0);
    if (!Number.isFinite(sent) || sent < 0) return { error: 'total must be 0 or more' };
    total = sent;
  }
  return { items, total: Math.round(total * 100) / 100 };
}
