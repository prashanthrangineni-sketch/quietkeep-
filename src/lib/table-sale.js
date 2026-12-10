// src/lib/table-sale.js — records the sale for a table's bill (readiness
// item 10, part 4). Server only.
//
// Three steps, in this order, each with a fixed id made from the order:
//   1. the sale itself (business_sales);
//   2. the stock it takes (stock records with fixed ids);
//   3. the income line (business_ledger, fixed id).
// Nothing is taken from stock or booked as income unless step 1 has really
// stored the sale and it matches the bill. Running it again after a failure
// (the table's "Finish the bill") does only what is still missing, never
// anything twice. The stock and income are recorded the same way as a counter
// sale, so the counter's undo (owner only, after the first minutes) can take
// a table bill back as well.
import { decrementStockForSale, returnRecordId, counterLedgerRef } from './inventory-stock.js';
import { billClientId } from './table-bill.js';

const SALE_COLS = 'id,client_sale_id,items,total_amount,payment_mode,status,source,created_at';
const dup = (e) => !!e && (e.code === '23505' || /duplicate key/i.test(String(e.message || '')));

/** The fixed id of a table order's sale. */
export function tableSaleId(orderId) {
  return returnRecordId('table_sale', String(orderId).toLowerCase(), 'sale');
}

/**
 * @param p { orderId, items: [{ line_id, item_id?, name, quantity, unit_price, total_price }],
 *            total, paymentMode, createdBy, tableName, metadata }
 * @returns {{ ok: true, sale } | { ok: false, error: 'sale_not_saved'|'bill_key_taken'|'stock_not_saved'|'income_not_saved' }}
 */
export async function recordTableSale(db, workspaceId, p) {
  const orderId = String(p.orderId).toLowerCase();
  const id = tableSaleId(orderId);

  // 1. The sale.
  let { data: sale, error } = await db.from('business_sales').select(SALE_COLS)
    .eq('workspace_id', workspaceId).eq('id', id).maybeSingle();
  if (error) return { ok: false, error: 'sale_not_saved' };
  if (!sale) {
    const row = {
      id, workspace_id: workspaceId, client_sale_id: billClientId(orderId),
      items: p.items, total_amount: p.total, payment_mode: p.paymentMode,
      status: 'completed', source: 'table', created_by: p.createdBy || null,
      metadata: p.metadata || {}, created_at: new Date().toISOString(),
    };
    const ins = await db.from('business_sales').insert(row).select(SALE_COLS).single();
    if (ins.error) {
      if (!dup(ins.error)) return { ok: false, error: 'sale_not_saved' };
      // Made at the same moment by another tap, or the key is held by a
      // different sale: only our own fixed id counts.
      const again = await db.from('business_sales').select(SALE_COLS).eq('workspace_id', workspaceId).eq('id', id).maybeSingle();
      if (again.error) return { ok: false, error: 'sale_not_saved' };
      if (!again.data) return { ok: false, error: 'bill_key_taken' };
      sale = again.data;
    } else {
      sale = ins.data;
    }
  }
  if (!sale || sale.source !== 'table' || sale.payment_mode !== p.paymentMode
      || Math.round(Number(sale.total_amount) * 100) !== Math.round(Number(p.total) * 100)) {
    return { ok: false, error: 'bill_key_taken' };
  }

  // 2. The stock it takes (each line once).
  const stock = await decrementStockForSale(db, workspaceId, p.items, {
    referenceId: sale.id, reason: 'counter_sale', paymentMode: p.paymentMode, onceKey: (li) => li.line_id,
  });
  if (stock.error) return { ok: false, error: 'stock_not_saved' };

  // 3. The income line (once).
  if (Number(p.total) > 0) {
    const today = new Date().toISOString().split('T')[0];
    const { error: ledErr } = await db.from('business_ledger').insert({
      id: returnRecordId('table_income', orderId, 'ledger'),
      workspace_id: workspaceId, entry_type: 'credit', category: 'sales', amount: Number(p.total),
      party_name: `${p.paymentMode.toUpperCase()} ${p.tableName || 'Table'} bill`,
      description: `Table bill (${p.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')})`.slice(0, 500),
      payment_method: p.paymentMode, payment_status: 'paid', amount_pending: 0,
      transaction_date: today, source: 'counter', created_by: p.createdBy || null,
      invoice_number: counterLedgerRef(sale.id),
    });
    if (ledErr && !dup(ledErr)) return { ok: false, error: 'income_not_saved' };
  }
  return { ok: true, sale };
}
