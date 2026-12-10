// src/app/api/business/tables/bill/route.js — the bill from a table
// (readiness item 10, part 4).
//   POST { order_id, payment_mode: 'cash' | 'upi', expected_total, expected_lines }
//                                                      bill the table's order (billing create);
//                                                      expected_*: the dishes the waiter saw, needed
//                                                      to bill an open order, not to finish a bill
//   GET                                                every table with a bill not finished yet
//   GET  ?table_id=…                                   bills of this table not finished yet,
//                                                       and its latest bill, with the shop details
//                                                       a receipt needs (billing create or view)
// Billing is two locked database steps (migration 20261210200000). (1) Close
// the order and keep its total and payment mode, only if its dishes are still
// the ones the waiter saw. (2) Record the sale, the stock it takes and its
// income in one transaction (src/lib/table-sale.js): all or nothing, and the
// order is marked finished (sale_id) in the same step. If (2) fails, the bill
// shows on the table screen as "Finish the bill", which runs (2) again.
export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import { recordTableSale } from '@/lib/table-sale';
import { UUID, ordersMissing } from '@/lib/table-orders';
import { billSaleItems, billMissing } from '@/lib/table-bill';

const NOT_READY = () => Response.json({ error: 'bill_not_ready', message: 'Table bills need a database update first.' }, { status: 503 });
const REFUSALS = { order_not_found: 404, order_closed: 409, nothing_to_bill: 409, payment_mode_invalid: 400, total_changed: 409, expected_missing: 400 };
const SALE_COLS = 'id,client_sale_id,items,total_amount,payment_mode,status,source,created_at';
const SHOP_COLS = 'name,address,phone,gstin,upi_id,customer_languages';
// [{ id, quantity, unit_price }] with real ids and numbers, or null.
function cleanExpectedLines(v) {
  if (!Array.isArray(v) || v.length === 0 || v.length > 1000) return null;
  const out = [];
  for (const l of v) {
    if (!l || typeof l.id !== 'string' || !UUID.test(l.id)) return null;
    const quantity = Number(l.quantity), unit_price = Number(l.unit_price);
    if (!Number.isFinite(quantity) || !Number.isFinite(unit_price)) return null;
    out.push({ id: l.id.toLowerCase(), quantity, unit_price });
  }
  return out;
}
class DbError extends Error { constructor(e) { super(e?.message || 'db'); this.db = e; } }
const must = ({ data, error }) => { if (error) throw new DbError(error); return data; };

function fail(e, tag) {
  if (e instanceof DbError) {
    if (billMissing(e.db) || ordersMissing(e.db)) return NOT_READY();
    const k = String(e.db?.message || '').trim();
    if (Object.prototype.hasOwnProperty.call(REFUSALS, k)) return Response.json({ error: k }, { status: REFUSALS[k] });
    console.error(`[TABLE BILL ${tag}]`, e.db?.code, e.message);
    return Response.json({ error: 'bill_not_loaded' }, { status: 500 });
  }
  console.error(`[TABLE BILL ${tag}]`, e?.message);
  return Response.json({ error: 'Internal error' }, { status: 500 });
}

export async function GET(req) {
  try {
    let ctx = await requireBizPermission(req, 'billing', 'create');
    if (ctx.error && ctx.user) ctx = await requireBizPermission(req, 'billing', 'view');
    if (ctx.error) return ctx.error;
    const tableId = new URL(req.url).searchParams.get('table_id');
    const db = createWriteClient();
    const wsId = ctx.workspace.id;
    if (!tableId) {
      // Every table of the shop with a bill still to finish (for the Tables screen).
      const rows = must(await db.from('business_table_orders').select('id,table_id,bill_total')
        .eq('workspace_id', wsId).eq('status', 'billed').is('sale_id', null).limit(200));
      return Response.json({ unfinished: (rows || []).map((o) => ({ order_id: o.id, table_id: o.table_id, total: Number(o.bill_total) })) });
    }
    if (!UUID.test(tableId)) return Response.json({ error: 'table_not_found' }, { status: 404 });
    const unfinished = must(await db.from('business_table_orders').select('id,bill_total,payment_mode,closed_at')
      .eq('workspace_id', wsId).eq('table_id', tableId).eq('status', 'billed').is('sale_id', null)
      .order('closed_at', { ascending: true }).limit(20));
    const last = must(await db.from('business_table_orders').select('id,sale_id,closed_at')
      .eq('workspace_id', wsId).eq('table_id', tableId).eq('status', 'billed').not('sale_id', 'is', null)
      .order('closed_at', { ascending: false }).limit(1).maybeSingle());
    const found = last ? must(await db.from('business_sales').select(SALE_COLS)
      .eq('workspace_id', wsId).eq('id', last.sale_id).maybeSingle()) : null;
    // A bill taken back with the counter's undo is not offered for printing.
    const sale = found && found.status !== 'cancelled' ? found : null;
    const shop = must(await db.from('business_workspaces').select(SHOP_COLS).eq('id', wsId).maybeSingle());
    return Response.json({
      unfinished: (unfinished || []).map((o) => ({ order_id: o.id, total: Number(o.bill_total), payment_mode: o.payment_mode, closed_at: o.closed_at })),
      last: sale ? { ...sale, closed_at: last.closed_at } : null,
      shop: shop || null,
    });
  } catch (e) { return fail(e, 'GET'); }
}

export async function POST(req) {
  try {
    const ctx = await requireBizPermission(req, 'billing', 'create');
    if (ctx.error) return ctx.error;
    let b;
    try { b = await req.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
    if (!b || typeof b.order_id !== 'string' || !UUID.test(b.order_id)) return Response.json({ error: 'order_not_found' }, { status: 404 });
    if (b.payment_mode !== 'cash' && b.payment_mode !== 'upi') return Response.json({ error: 'payment_mode_invalid' }, { status: 400 });
    const db = createWriteClient();
    const wsId = ctx.workspace.id;
    const orderId = b.order_id.toLowerCase();

    // The dishes the waiter saw and their total; the database refuses the bill
    // if the order changed since (another phone added, removed or changed a dish).
    let expected = null, expectedLines = null;
    if (b.expected_total !== undefined && b.expected_total !== null) {
      expected = Number(b.expected_total);
      if (!Number.isFinite(expected) || expected < 0) return Response.json({ error: 'total_invalid' }, { status: 400 });
    }
    if (b.expected_lines !== undefined && b.expected_lines !== null) {
      expectedLines = cleanExpectedLines(b.expected_lines);
      if (!expectedLines) return Response.json({ error: 'total_invalid' }, { status: 400 });
    }

    // (1) Close the order with its bill. A retry gets the stored bill back.
    const r = must(await db.rpc('table_order_bill', {
      p_workspace_id: wsId, p_order_id: orderId, p_payment_mode: b.payment_mode, p_user: ctx.user.id,
      p_expected_total: expected, p_expected_lines: expectedLines,
    }));

    let saleId = r.sale_id || null;
    if (!saleId) {
      // (2) The sale, its stock and its income, from the dishes as the database has them.
      const lines = must(await db.from('business_table_order_items').select('id,item_id,name,unit_price,quantity,status,created_at')
        .eq('workspace_id', wsId).eq('order_id', orderId).neq('status', 'cancelled')
        .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1000));
      const { items, total } = billSaleItems(lines || []);
      const table = must(await db.from('business_tables').select('name').eq('workspace_id', wsId).eq('id', r.table_id).maybeSingle());
      const res = await recordTableSale(db, wsId, {
        orderId, items, total, paymentMode: r.payment_mode, createdBy: ctx.user.id,
        tableName: table?.name || null, metadata: { table_id: r.table_id, table_name: table?.name || null, order_id: orderId },
      });
      if (!res.ok) {
        if (res.db && billMissing(res.db)) return NOT_READY();
        // Nothing was recorded: the bill stays "not finished" on the table.
        console.error('[TABLE BILL POST]', res.error, res.db?.code, orderId);
        return Response.json({ error: res.error === 'bill_key_taken' ? 'bill_key_taken' : 'bill_not_saved', order_id: orderId },
          { status: res.error === 'bill_key_taken' ? 409 : 500 });
      }
      saleId = res.saleId;
    }
    const sale = must(await db.from('business_sales').select(SALE_COLS).eq('workspace_id', wsId).eq('id', saleId).maybeSingle());
    if (!sale) return Response.json({ error: 'bill_not_loaded' }, { status: 500 });
    // Taken back with the counter's undo: not a bill to hand out again.
    if (sale.status === 'cancelled') return Response.json({ error: 'bill_cancelled', order_id: orderId }, { status: 409 });
    const shop = must(await db.from('business_workspaces').select(SHOP_COLS).eq('id', wsId).maybeSingle());
    return Response.json({ ok: true, ...(r.status === 'already' ? { already: true } : {}), sale, shop: shop || null });
  } catch (e) { return fail(e, 'POST'); }
}
