// src/lib/table-sale.js — records the sale for a table's bill (readiness
// item 10, part 4). Server only.
//
// The sale, the stock it takes and the day's income line are recorded by ONE
// database step (table_bill_record, migration 20261210200000): all of it
// happens or none of it, and the order is marked finished in the same step.
// So a bill is never half recorded, and a retry after a failure ("Finish the
// bill") either finds it finished or records it whole, once.
//
// This file only works out what to record: the sale's fixed id and key, and
// which stock the dishes take (matched the same way as a counter sale: the
// item itself, or the ingredients of its recipe).
import { returnRecordId, num, lc, lineQty, lineKeys } from './inventory-stock.js';
import { billClientId } from './table-bill.js';

/** The fixed id of a table order's sale. */
export function tableSaleId(orderId) {
  return returnRecordId('table_sale', String(orderId).toLowerCase(), 'sale');
}

/**
 * The stock a table's dishes take, from the shop's items. Pure.
 * Same matching as decrementStockForSale: item id, then SKU, barcode, name;
 * an item with a recipe takes its ingredients instead of itself.
 * @returns [{ item_id, qty, reason: 'counter_sale' | 'recipe_sale' }]
 */
export function planTableStock(lines, inventory) {
  const byId = new Map(), bySku = new Map(), byBarcode = new Map(), byName = new Map();
  for (const it of inventory || []) {
    byId.set(it.id, it);
    if (it.sku) bySku.set(lc(it.sku), it);
    if (it.barcode) byBarcode.set(lc(it.barcode), it);
    if (it.name) byName.set(lc(it.name), it);
  }
  const moves = [];
  for (const li of lines || []) {
    const qty = lineQty(li);
    if (qty <= 0) continue;
    const k = lineKeys(li);
    const match = (k.itemId && byId.get(k.itemId)) || (k.sku && bySku.get(k.sku))
      || (k.barcode && byBarcode.get(k.barcode)) || (k.name && byName.get(k.name));
    if (!match) continue;
    const recipe = Array.isArray(match.recipe) ? match.recipe
      : (match.recipe && typeof match.recipe === 'object' && Array.isArray(match.recipe.ingredients) ? match.recipe.ingredients : []);
    if (recipe.length > 0) {
      for (const ing of recipe) {
        const per = num(ing?.quantity ?? ing?.qty ?? 0);
        if (per <= 0) continue;
        const ingId = ing.ingredient_id ?? ing.item_id ?? ing.id;
        const ingName = lc(ing.name ?? ing.item);
        const m = (ingId && byId.get(ingId)) || (ingName && byName.get(ingName));
        if (!m) continue;
        moves.push({ item_id: m.id, qty: num(qty * per), reason: 'recipe_sale' });
      }
    } else {
      moves.push({ item_id: match.id, qty, reason: 'counter_sale' });
    }
  }
  return moves;
}

/**
 * @param p { orderId, items: [{ line_id, item_id?, name, quantity, unit_price, total_price }],
 *            total, paymentMode, createdBy, tableName, metadata }
 * @returns {{ ok: true, saleId, already } | { ok: false, error: 'stock_not_read'|'bill_key_taken'|'bill_mismatch'|'sale_not_saved', db? }}
 */
export async function recordTableSale(db, workspaceId, p) {
  const orderId = String(p.orderId).toLowerCase();
  // Every item of the shop, page by page in id order, each page starting
  // after the last id read: an item added or removed meanwhile never makes
  // another one be skipped, and a page shorter than asked does not end the
  // reading (only an empty page does). Without all of them the stock cannot
  // be worked out: record nothing.
  const inventory = [];
  for (let after = null, pages = 0; ; pages++) {
    if (pages > 1000) return { ok: false, error: 'stock_not_read' };
    let q = db.from('inventory_items')
      .select('id,name,sku,barcode,recipe').eq('workspace_id', workspaceId);
    if (after !== null) q = q.gt('id', after);
    const inv = await q.order('id', { ascending: true }).limit(1000);
    if (inv.error || !Array.isArray(inv.data)) return { ok: false, error: 'stock_not_read' };
    if (inv.data.length === 0) break;
    inventory.push(...inv.data);
    after = inv.data[inv.data.length - 1].id;
  }
  const moves = planTableStock(p.items, inventory);
  const id = tableSaleId(orderId);
  const r = await db.rpc('table_bill_record', {
    p_workspace_id: workspaceId,
    p_order_id: orderId,
    p_sale: {
      id, client_sale_id: billClientId(orderId), items: p.items, total: Number(p.total),
      payment_mode: p.paymentMode, created_by: p.createdBy || null, metadata: p.metadata || {},
      party_name: `${String(p.paymentMode).toUpperCase()} ${p.tableName || 'Table'} bill`,
      description: `Table bill (${p.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')})`,
    },
    p_moves: moves,
  });
  if (r.error) {
    const why = String(r.error.message || '').trim();
    if (why === 'bill_key_taken' || why === 'bill_mismatch') return { ok: false, error: why };
    return { ok: false, error: 'sale_not_saved', db: r.error };
  }
  if (!r.data || !r.data.sale_id) return { ok: false, error: 'sale_not_saved' };
  return { ok: true, saleId: r.data.sale_id, already: r.data.status === 'already' };
}
