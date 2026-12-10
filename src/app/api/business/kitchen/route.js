// src/app/api/business/kitchen/route.js — kitchen order tickets (KOT),
// readiness item 10, part 3.
//   GET                     tickets the kitchen is still making, oldest first,
//                           and those made ready in the last hour      (billing create or view)
//   GET ?ticket_id=…        one ticket, to print
//   POST  { order_id, ticket_id }   send the order's new dishes to the kitchen (billing create)
//   PATCH { ticket_id }             the kitchen marks a ticket ready          (billing create)
// Both changes are database functions (migration 20261210190000): the
// ticket gets the next KOT number of the day, and a retried send (same
// ticket id) never makes a second ticket.
export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import { UUID } from '@/lib/table-orders';
import { kitchenMissing, ticketView } from '@/lib/kitchen-tickets';

const OPEN_LIMIT = 60;          // open tickets shown at once; the screen says when there are more
const LINE_BATCH = 3;
const READY_LIMIT = 50;
const ROW_CAP = 1000;
const NOT_READY = () => Response.json({ error: 'kitchen_not_ready', message: 'Kitchen tickets need a database update first.' }, { status: 503 });
const REFUSALS = { order_not_found: 404, ticket_not_found: 404, order_closed: 409, nothing_to_send: 409, ticket_id_taken: 409 };
class DbError extends Error { constructor(e) { super(e?.message || 'db'); this.db = e; } }
const must = ({ data, error }) => { if (error) throw new DbError(error); return data; };
async function body(req) { try { return await req.json(); } catch { return null; } }

async function ctxFor(req, view = false) {
  let ctx = await requireBizPermission(req, 'billing', 'create');
  if (!ctx.error) return { ...ctx, canMark: true };
  if (view && ctx.user) ctx = await requireBizPermission(req, 'billing', 'view');
  return { ...ctx, canMark: false };
}
function fail(e, tag) {
  if (e instanceof DbError) {
    if (kitchenMissing(e.db)) return NOT_READY();
    const k = String(e.db?.message || '').trim();
    if (Object.prototype.hasOwnProperty.call(REFUSALS, k)) return Response.json({ error: k }, { status: REFUSALS[k] });
    console.error(`[KITCHEN ${tag}]`, e.db?.code, e.message);
    return Response.json({ error: 'kitchen_not_loaded' }, { status: 500 });
  }
  console.error(`[KITCHEN ${tag}]`, e?.message);
  return Response.json({ error: 'Internal error' }, { status: 500 });
}

async function withLines(db, wsId, tickets) {
  if (!tickets.length) return [];
  const ids = tickets.map((t) => t.id);
  const tableIds = [...new Set(tickets.map((t) => t.table_id))];
  // A ticket holds at most one order's dishes (300 in use), so three tickets
  // at a time stay under the 1000-row reply limit. If a batch still fills
  // it, the reply says some dishes are not shown instead of hiding them.
  const batches = [];
  for (let i = 0; i < ids.length; i += LINE_BATCH) batches.push(ids.slice(i, i + LINE_BATCH));
  const parts = await Promise.all(batches.map(async (b) => must(await db.from('business_table_order_items')
    .select('id,ticket_id,name,quantity,sent_quantity,note,status,created_at')
    .eq('workspace_id', wsId).in('ticket_id', b).order('created_at', { ascending: true }).limit(ROW_CAP)) || []));
  const lines = parts.flat();
  const cut = new Set(parts.flatMap((p, i) => (p.length >= ROW_CAP ? batches[i] : [])));
  const tables = must(await db.from('business_tables').select('id,name').eq('workspace_id', wsId).in('id', tableIds).limit(1000));
  const orderIds = [...new Set(tickets.map((t) => t.order_id))];
  const orders = must(await db.from('business_table_orders').select('id,status').eq('workspace_id', wsId).in('id', orderIds).limit(1000));
  return tickets.map((t) => ({ ...ticketView(t, lines, tables || [], orders || []), ...(cut.has(t.id) ? { lines_cut: true } : {}) }));
}

export async function GET(req) {
  try {
    const ctx = await ctxFor(req, true);
    if (ctx.error) return ctx.error;
    const db = createWriteClient();
    const wsId = ctx.workspace.id;
    const cols = 'id,order_id,table_id,kot_no,kot_date,status,created_at,ready_at';
    const one = new URL(req.url).searchParams.get('ticket_id');
    if (one) {
      if (!UUID.test(one)) return Response.json({ error: 'ticket_not_found' }, { status: 404 });
      const t = must(await db.from('business_kitchen_tickets').select(cols).eq('id', one).eq('workspace_id', wsId).maybeSingle());
      if (!t) return Response.json({ error: 'ticket_not_found' }, { status: 404 });
      const shop = must(await db.from('business_workspaces').select('name').eq('id', wsId).maybeSingle());
      return Response.json({ ticket: (await withLines(db, wsId, [t]))[0], shop: shop?.name || null });
    }
    const open = must(await db.from('business_kitchen_tickets').select(cols)
      .eq('workspace_id', wsId).eq('status', 'new')
      .order('kot_date', { ascending: true }).order('kot_no', { ascending: true }).limit(OPEN_LIMIT + 1));
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const ready = must(await db.from('business_kitchen_tickets').select(cols)
      .eq('workspace_id', wsId).eq('status', 'ready').gte('ready_at', hourAgo).order('ready_at', { ascending: false }).limit(READY_LIMIT + 1));
    const more = (open || []).length > OPEN_LIMIT;
    return Response.json({
      tickets: await withLines(db, wsId, (open || []).slice(0, OPEN_LIMIT)),
      more,
      can_mark: ctx.canMark,
      ready_more: (ready || []).length > READY_LIMIT,
      ready: await withLines(db, wsId, (ready || []).slice(0, READY_LIMIT)),
    });
  } catch (e) { return fail(e, 'GET'); }
}

export async function POST(req) {
  try {
    const ctx = await ctxFor(req);
    if (ctx.error) return ctx.error;
    const b = await body(req);
    if (!b) return Response.json({ error: 'Invalid JSON' }, { status: 400 });
    if (typeof b.order_id !== 'string' || !UUID.test(b.order_id)) return Response.json({ error: 'order_not_found' }, { status: 404 });
    if (typeof b.ticket_id !== 'string' || !UUID.test(b.ticket_id)) return Response.json({ error: 'ticket_id_invalid' }, { status: 400 });
    const db = createWriteClient();
    const r = must(await db.rpc('kitchen_send', {
      p_workspace_id: ctx.workspace.id, p_order_id: b.order_id, p_ticket_id: b.ticket_id.toLowerCase(), p_user: ctx.user.id }));
    return Response.json({ ok: true, ticket_id: r.ticket_id, kot_no: r.kot_no, lines: r.lines ?? null, ...(r.status === 'already' ? { already: true } : {}) });
  } catch (e) { return fail(e, 'POST'); }
}

export async function PATCH(req) {
  try {
    const ctx = await ctxFor(req);
    if (ctx.error) return ctx.error;
    const b = await body(req);
    if (!b || typeof b.ticket_id !== 'string' || !UUID.test(b.ticket_id)) return Response.json({ error: 'ticket_not_found' }, { status: 404 });
    const db = createWriteClient();
    const r = must(await db.rpc('kitchen_ready', { p_workspace_id: ctx.workspace.id, p_ticket_id: b.ticket_id.toLowerCase(), p_user: ctx.user.id }));
    return Response.json({ ok: true, ...(r.status === 'already' ? { already: true } : {}) });
  } catch (e) { return fail(e, 'PATCH'); }
}
