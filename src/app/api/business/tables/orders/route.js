// src/app/api/business/tables/orders/route.js — an order per restaurant table
// (readiness item 10, part 2).
//   GET                         open orders of the shop: table, total, lines   (billing create or view)
//   GET ?table_id=…             one table: its open order, lines, total, and the shop's items to pick from
//   POST  { table_id, line_id, item_id? | name + unit_price, quantity, note? }   add a line (billing create)
//   PATCH { line_id, quantity } | { line_id, cancel: true }                    change a line (billing create)
//   DELETE { order_id }         cancel the whole open order                    (billing create)
// Every change is one database function (migration 20261210180000) that
// locks the table first, so changes from two phones never cross.
// Lines sent to the kitchen (part 3) can be changed only by someone with
// settings edit (the owner, or a manager the owner allowed). Nothing is
// deleted: lines and orders are marked cancelled. The line id comes from the
// phone, so a retry never adds twice. A dish from the shop's list always
// takes the shop's price; only a dish typed by hand carries a typed price.
export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import { tablesMissing } from '@/lib/restaurant-tables';
import { UUID, cleanLine, cleanQty, orderTotal, menuItems, ordersMissing } from '@/lib/table-orders';

const LINE_COLS = 'id,order_id,item_id,name,unit_price,quantity,note,status,created_at';
const missing = (e) => ordersMissing(e) || tablesMissing(e)
  || (!!e && (e.code === 'PGRST202' || e.code === '42883') && /table_order|table_remove/.test(String(e.message || '')));
// What a function refused, by the name it raised.
const REFUSALS = {
  table_not_found: 404, item_not_found: 404, line_not_found: 404, order_not_found: 404,
  price_missing: 400, price_invalid: 400, item_price_invalid: 400, too_many_lines: 400,
  order_closed: 409, line_cancelled: 409, line_id_taken: 409, line_sent: 403,
};
function refusal(e) {
  const k = String(e?.message || '').trim();
  return Object.prototype.hasOwnProperty.call(REFUSALS, k) ? Response.json({ error: k }, { status: REFUSALS[k] }) : null;
}
const NOT_READY = () => Response.json({ error: 'orders_not_ready', message: 'Table orders need a database update first.' }, { status: 503 });
const FAIL = (what) => Response.json({ error: what }, { status: 500 });
class DbError extends Error { constructor(e) { super(e?.message || 'db'); this.db = e; } }
const must = ({ data, error }) => { if (error) throw new DbError(error); return data; };

async function body(req) { try { return await req.json(); } catch { return null; } }

async function waiterCtx(req, view = false) {
  let ctx = await requireBizPermission(req, 'billing', 'create');
  if (!ctx.error) return { ...ctx, canTake: true };
  if (view && ctx.user) ctx = await requireBizPermission(req, 'billing', 'view');
  return { ...ctx, canTake: false };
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
        .eq('order_id', order.id).eq('workspace_id', wsId).order('created_at', { ascending: true }).limit(1000))   // at most 300 dishes in use; cancelled ones beyond 1000 are not shown
    : [];
  return { table: { id: table.id, name: table.name, seats: table.seats, is_active: table.is_active !== false }, order: order || null, lines: lines || [], total: orderTotal(lines) };
}

function fail(e, tag) {
  if (e instanceof DbError) {
    if (missing(e.db)) return NOT_READY();
    const r = refusal(e.db);
    if (r) return r;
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
      return Response.json({ ...st, menu: menuItems(items), can_take: ctx.canTake });
    }
    // Totals are added up in the database (no row limit can drop dishes).
    const orders = must(await db.rpc('table_orders_summary', { p_workspace_id: wsId }));
    return Response.json({ orders: (Array.isArray(orders) ? orders : []).map((o) => ({
      id: o.id, table_id: o.table_id, opened_at: o.opened_at, total: Number(o.total) || 0, lines: Number(o.lines) || 0 })) });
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
    const r = must(await db.rpc('table_order_add_line', {
      p_workspace_id: wsId, p_table_id: f.table_id, p_line_id: f.id, p_item_id: f.item_id,
      // A dish from the list: its name and price come from the list, nothing from the phone.
      p_name: f.item_id ? null : f.name, p_unit_price: f.item_id ? null : f.unit_price,
      p_quantity: f.quantity, p_note: f.note, p_user: ctx.user.id,
    }));
    const st = await tableState(db, wsId, f.table_id);
    if (!st) return Response.json({ error: 'table_not_found' }, { status: 404 });
    return Response.json({ ...st, ...(r?.status === 'already' ? { already: true } : {}) });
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
    // The quantity the phone saw: a change made meanwhile on another phone is never overwritten.
    const from = cancel ? null : cleanQty(b.from);
    if (!cancel && (qty === null || from === null)) return Response.json({ error: 'quantity_invalid' }, { status: 400 });
    const db = createWriteClient();
    const wsId = ctx.workspace.id;
    const call = (maySent) => db.rpc('table_order_change_line', {
      p_workspace_id: wsId, p_line_id: b.line_id.toLowerCase(), p_cancel: cancel, p_from: from, p_quantity: qty, p_may_change_sent: maySent });
    let res = await call(false);
    // Only for a dish the kitchen has: may this person change it?
    if (res.error && String(res.error.message).trim() === 'line_sent' && (await mayChangeSent(req))) res = await call(true);
    const r = must(res);
    const st = await tableState(db, wsId, r.table_id);
    if (r.status === 'changed') return Response.json({ error: 'line_changed', ...st }, { status: 409 });
    return Response.json({ ...st, ...(r.status === 'already' ? { already: true } : {}) });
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
    const call = (maySent) => db.rpc('table_order_cancel', { p_workspace_id: wsId, p_order_id: b.order_id, p_user: ctx.user.id, p_may_change_sent: maySent });
    let res = await call(false);
    if (res.error && String(res.error.message).trim() === 'line_sent' && (await mayChangeSent(req))) res = await call(true);
    const r = must(res);
    return Response.json({ ok: true, order_id: b.order_id, table_id: r.table_id });
  } catch (e) { return fail(e, 'DELETE'); }
}
