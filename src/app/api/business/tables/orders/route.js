// src/app/api/business/tables/orders/route.js — an order per restaurant table
// (readiness item 10, part 2).
//   GET                         open orders of the shop: table, total, lines   (billing create or view)
//   GET ?table_id=…             one table: its open order, lines, total, and the shop's items to pick from
//   POST  { table_id, line_id, item_id? | name + unit_price, quantity, note? }   add a line (billing create)
//   PATCH { line_id, quantity } | { line_id, cancel: true }                    change a line (billing create)
//   DELETE { order_id }         cancel the whole open order                    (billing create)
// Lines sent to the kitchen (part 3) can be changed only by someone with
// settings edit (the owner). Nothing is deleted: lines and orders are marked
// cancelled. The line id comes from the phone, so a retry never adds twice.
// Prices of the shop's items come from the item list, never from the phone.
export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import { tablesMissing, isDuplicate } from '@/lib/restaurant-tables';
import { UUID, cleanLine, cleanQty, lineName, orderTotal, menuItems, ordersMissing, MAX_LINES } from '@/lib/table-orders';

const LINE_COLS = 'id,order_id,item_id,name,unit_price,quantity,note,status,created_at';
const missing = (e) => ordersMissing(e) || tablesMissing(e);
const NOT_READY = () => Response.json({ error: 'orders_not_ready', message: 'Table orders need a database update first.' }, { status: 503 });
const FAIL = (what) => Response.json({ error: what }, { status: 500 });
class DbError extends Error { constructor(e) { super(e?.message || 'db'); this.db = e; } }
const must = ({ data, error }) => { if (error) throw new DbError(error); return data; };

async function body(req) { try { return await req.json(); } catch { return null; } }

async function waiterCtx(req, view = false) {
  let ctx = await requireBizPermission(req, 'billing', 'create');
  if (view && ctx.error && ctx.user) ctx = await requireBizPermission(req, 'billing', 'view');
  return ctx;
}
// Someone who may change what the kitchen already has (the owner, or settings edit).
async function mayChangeSent(req) {
  const ctx = await requireBizPermission(req, 'settings', 'edit');
  return !ctx.error;
}

/** One table's state: the table, its open order (or null), its lines and total. */
async function tableState(db, wsId, tableId) {
  const table = must(await db.from('business_tables').select('id,name,seats,is_active')
    .eq('id', tableId).eq('workspace_id', wsId).maybeSingle());
  if (!table) return null;
  const order = must(await db.from('business_table_orders').select('id,table_id,status,opened_at')
    .eq('workspace_id', wsId).eq('table_id', tableId).eq('status', 'open').maybeSingle());
  const lines = order
    ? must(await db.from('business_table_order_items').select(LINE_COLS)
        .eq('order_id', order.id).eq('workspace_id', wsId).order('created_at', { ascending: true }).limit(MAX_LINES * 2))
    : [];
  return { table: { id: table.id, name: table.name, seats: table.seats, is_active: table.is_active !== false }, order: order || null, lines: lines || [], total: orderTotal(lines) };
}

function fail(e, tag) {
  if (e instanceof DbError) {
    if (missing(e.db)) return NOT_READY();
    console.error(`[TABLE ORDERS ${tag}]`, e.db?.code, e.message);
    return FAIL('orders_not_loaded');
  }
  console.error(`[TABLE ORDERS ${tag}]`, e?.message);
  return Response.json({ error: 'Internal error' }, { status: 500 });
}

export async function GET(req) {
  try {
    const ctx = await waiterCtx(req, true);
    if (ctx.error) return ctx.error;
    const db = createWriteClient();
    const wsId = ctx.workspace.id;
    const tableId = new URL(req.url).searchParams.get('table_id');
    if (tableId) {
      if (!UUID.test(tableId)) return Response.json({ error: 'table_not_found' }, { status: 404 });
      const st = await tableState(db, wsId, tableId);
      if (!st || !st.table.is_active) return Response.json({ error: 'table_not_found' }, { status: 404 });
      const items = must(await db.from('inventory_items').select('id,name,selling_price,unit,status')
        .eq('workspace_id', wsId).order('name', { ascending: true }).limit(1000));
      return Response.json({ ...st, menu: menuItems(items) });
    }
    const orders = must(await db.from('business_table_orders').select('id,table_id,opened_at')
      .eq('workspace_id', wsId).eq('status', 'open').limit(1000));
    const ids = (orders || []).map((o) => o.id);
    const lines = ids.length
      ? must(await db.from('business_table_order_items').select('order_id,unit_price,quantity,status')
          .eq('workspace_id', wsId).in('order_id', ids).limit(MAX_LINES * 1000))
      : [];
    return Response.json({
      orders: (orders || []).map((o) => {
        const mine = lines.filter((l) => l.order_id === o.id);
        return { id: o.id, table_id: o.table_id, opened_at: o.opened_at, total: orderTotal(mine),
          lines: mine.filter((l) => l.status !== 'cancelled').length };
      }),
    });
  } catch (e) { return fail(e, 'GET'); }
}

export async function POST(req) {
  try {
    const ctx = await waiterCtx(req);
    if (ctx.error) return ctx.error;
    const b = await body(req);
    if (!b) return Response.json({ error: 'Invalid JSON' }, { status: 400 });
    const c = cleanLine(b);
    if (c.error) return Response.json({ error: c.error }, { status: c.error === 'table_not_found' ? 404 : 400 });
    const f = c.fields;
    const db = createWriteClient();
    const wsId = ctx.workspace.id;

    const table = must(await db.from('business_tables').select('id,is_active')
      .eq('id', f.table_id).eq('workspace_id', wsId).maybeSingle());
    if (!table || table.is_active === false) return Response.json({ error: 'table_not_found' }, { status: 404 });

    // The same line sent again (a retry): nothing is added.
    const seen = async () => {
      const prev = must(await db.from('business_table_order_items').select('id,order_id,workspace_id').eq('id', f.id).maybeSingle());
      if (!prev) return null;
      if (prev.workspace_id !== wsId) return Response.json({ error: 'line_id_taken' }, { status: 409 });
      const st = await tableState(db, wsId, f.table_id);
      if (!st.order || st.order.id !== prev.order_id) return Response.json({ error: 'line_id_taken' }, { status: 409 });
      return Response.json({ ...st, already: true });
    };
    const again = await seen();
    if (again) return again;

    let name = f.name;
    let price = f.unit_price;
    if (f.item_id) {
      const item = must(await db.from('inventory_items').select('id,name,selling_price,status')
        .eq('id', f.item_id).eq('workspace_id', wsId).maybeSingle());
      if (!item || (item.status != null && item.status !== 'active')) return Response.json({ error: 'item_not_found' }, { status: 404 });
      name = lineName(item.name);
      // The shop's own price wins; a price from the phone only when the item has none.
      if (item.selling_price != null) price = Number(item.selling_price);
      if (price == null) return Response.json({ error: 'price_missing' }, { status: 400 });
    }

    // The table's open order, or a new one. Two waiters starting it at the
    // same moment: the second insert hits the one-open-order rule and reads
    // the first one's order.
    const openOrder = async () => must(await db.from('business_table_orders').select('id')
      .eq('workspace_id', wsId).eq('table_id', f.table_id).eq('status', 'open').maybeSingle());
    let order = await openOrder();
    if (!order) {
      const ins = await db.from('business_table_orders')
        .insert({ id: crypto.randomUUID(), workspace_id: wsId, table_id: f.table_id, status: 'open', opened_by: ctx.user.id })
        .select('id').single();
      if (ins.error && isDuplicate(ins.error)) order = await openOrder();
      else order = must(ins);
      if (!order) return FAIL('order_not_saved');
    }

    const cnt = await db.from('business_table_order_items').select('id', { count: 'exact', head: true })
      .eq('order_id', order.id).eq('workspace_id', wsId);
    if (cnt.error) throw new DbError(cnt.error);
    if ((cnt.count || 0) >= MAX_LINES) return Response.json({ error: 'too_many_lines' }, { status: 400 });
    const ins = await db.from('business_table_order_items').insert({
      id: f.id, order_id: order.id, workspace_id: wsId, item_id: f.item_id, name, unit_price: price,
      quantity: f.quantity, note: f.note, status: 'new', added_by: ctx.user.id,
    }).select('id').single();
    if (ins.error && isDuplicate(ins.error)) {
      const r = await seen();
      return r || Response.json({ error: 'line_id_taken' }, { status: 409 });
    }
    must(ins);
    return Response.json(await tableState(db, wsId, f.table_id));
  } catch (e) { return fail(e, 'POST'); }
}

export async function PATCH(req) {
  try {
    const ctx = await waiterCtx(req);
    if (ctx.error) return ctx.error;
    const b = await body(req);
    if (!b) return Response.json({ error: 'Invalid JSON' }, { status: 400 });
    if (typeof b.line_id !== 'string' || !UUID.test(b.line_id)) return Response.json({ error: 'line_not_found' }, { status: 404 });
    const cancel = b.cancel === true;
    const qty = cancel ? null : cleanQty(b.quantity);
    if (!cancel && qty === null) return Response.json({ error: 'quantity_invalid' }, { status: 400 });
    const db = createWriteClient();
    const wsId = ctx.workspace.id;

    const line = must(await db.from('business_table_order_items').select('id,order_id,status')
      .eq('id', b.line_id.toLowerCase()).eq('workspace_id', wsId).maybeSingle());
    if (!line) return Response.json({ error: 'line_not_found' }, { status: 404 });
    const order = must(await db.from('business_table_orders').select('id,table_id,status')
      .eq('id', line.order_id).eq('workspace_id', wsId).maybeSingle());
    if (!order) return Response.json({ error: 'line_not_found' }, { status: 404 });
    if (order.status !== 'open') return Response.json({ error: 'order_closed' }, { status: 409 });
    if (line.status === 'cancelled') {
      if (cancel) return Response.json({ ...(await tableState(db, wsId, order.table_id)), already: true });
      return Response.json({ error: 'line_cancelled' }, { status: 409 });
    }
    // What the kitchen already has is changed only by the owner.
    if (line.status === 'sent' && !(await mayChangeSent(req))) {
      return Response.json({ error: 'line_sent' }, { status: 403 });
    }
    const patch = cancel ? { status: 'cancelled' } : { quantity: qty };
    const done = must(await db.from('business_table_order_items')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', line.id).eq('workspace_id', wsId).eq('status', line.status)
      .select('id').maybeSingle());
    // Changed by someone else in between (sent to the kitchen, or cancelled).
    if (!done) return Response.json({ error: 'line_changed' }, { status: 409 });
    return Response.json(await tableState(db, wsId, order.table_id));
  } catch (e) { return fail(e, 'PATCH'); }
}

export async function DELETE(req) {
  try {
    const ctx = await waiterCtx(req);
    if (ctx.error) return ctx.error;
    const b = await body(req);
    if (!b || typeof b.order_id !== 'string' || !UUID.test(b.order_id)) return Response.json({ error: 'order_not_found' }, { status: 404 });
    const db = createWriteClient();
    const wsId = ctx.workspace.id;
    const order = must(await db.from('business_table_orders').select('id,table_id,status')
      .eq('id', b.order_id).eq('workspace_id', wsId).maybeSingle());
    if (!order) return Response.json({ error: 'order_not_found' }, { status: 404 });
    if (order.status !== 'open') return Response.json({ error: 'order_closed' }, { status: 409 });
    const sent = must(await db.from('business_table_order_items').select('id')
      .eq('order_id', order.id).eq('workspace_id', wsId).eq('status', 'sent').limit(1));
    if ((sent || []).length && !(await mayChangeSent(req))) return Response.json({ error: 'line_sent' }, { status: 403 });
    const now = new Date().toISOString();
    const done = must(await db.from('business_table_orders')
      .update({ status: 'cancelled', closed_at: now, closed_by: ctx.user.id, updated_at: now })
      .eq('id', order.id).eq('workspace_id', wsId).eq('status', 'open')
      .select('id').maybeSingle());
    if (!done) return Response.json({ error: 'order_closed' }, { status: 409 });
    return Response.json({ ok: true, order_id: order.id, table_id: order.table_id });
  } catch (e) { return fail(e, 'DELETE'); }
}
