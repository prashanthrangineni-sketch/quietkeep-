// src/lib/table-bill.js — the bill from a table (readiness item 10, part 4).
// Plain functions, so the checks are tested without a browser.
import { linePaise } from './table-orders.js';

/** The sale's key for a table's order: a retried bill finds the same sale. */
export function billClientId(orderId) {
  return `table:${String(orderId).toLowerCase()}`;
}

/**
 * The counter-sale lines for a table's dishes (cancelled ones left out), and
 * their total. Each dish is rounded to the paisa and then added up, exactly
 * as the database works out the bill total.
 */
export function billSaleItems(lines) {
  let paise = 0;
  const items = [];
  for (const l of lines || []) {
    if (!l || l.status === 'cancelled') continue;
    const p = linePaise(l);
    paise += p;
    items.push({
      ...(l.id ? { line_id: String(l.id) } : {}),
      ...(l.item_id ? { item_id: String(l.item_id) } : {}),
      name: String(l.name || ''),
      quantity: Number(l.quantity),
      unit_price: Number(l.unit_price),
      total_price: p / 100,
    });
  }
  return { items, total: paise / 100 };
}

/** The bill columns or step are not there yet (migration 20261210200000 not applied). */
export function billMissing(e) {
  if (!e) return false;
  const m = String(e.message || '');
  if ((e.code === 'PGRST202' || e.code === '42883') && /table_order_bill|table_bill_record/.test(m)) return true;
  if ((e.code === '42703' || e.code === 'PGRST204') && /bill_total|sale_id|payment_mode/.test(m)) return true;
  return false;
}
