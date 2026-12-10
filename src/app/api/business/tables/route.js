// src/app/api/business/tables/route.js — a restaurant's tables
// (readiness item 10, part 1).
//   GET                       the tables in use      (billing view or create: waiters too)
//   POST   { name, seats? }   add a table             (settings edit: the owner)
//   PATCH  { id, name?, seats?, sort_order? }         (settings edit)
//   DELETE { id }             remove: hidden, never deleted (settings edit)
// Writes go through the server key; the phone cannot write the table itself.
export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import { cleanTable, sortTables, MAX_TABLES, isRestaurant, tablesMissing as missing, isDuplicate as dup } from '@/lib/restaurant-tables';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_READY = Response.json.bind(null, { error: 'tables_not_ready', message: 'Tables need a database update first.' }, { status: 503 });

async function body(req) { try { return await req.json(); } catch { return null; } }

export async function GET(req) {
  try {
    let ctx = await requireBizPermission(req, 'billing', 'create');
    if (ctx.error && ctx.user) ctx = await requireBizPermission(req, 'billing', 'view');
    if (ctx.error) return ctx.error;
    const db = createWriteClient();
    const { data, error } = await db.from('business_tables')
      .select('id,name,seats,sort_order').eq('workspace_id', ctx.workspace.id).eq('is_active', true)
      .order('sort_order', { ascending: true }).limit(MAX_TABLES * 5);   // never cut short: two adds at once can pass 200
    if (missing(error)) return NOT_READY();
    if (error) return Response.json({ error: 'tables_not_loaded' }, { status: 500 });
    return Response.json({ tables: sortTables(data || []) });
  } catch (e) {
    console.error('[TABLES GET]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const ctx = await requireBizPermission(req, 'settings', 'edit');
    if (ctx.error) return ctx.error;
    const b = await body(req);
    if (!b) return Response.json({ error: 'Invalid JSON' }, { status: 400 });
    const c = cleanTable(b, { creating: true });
    if (c.error) return Response.json({ error: c.error }, { status: 400 });
    const db = createWriteClient();
    // Tables are for restaurants: new tables only when the shop type is restaurant.
    const { data: shop, error: shopErr } = await db.from('business_workspaces')
      .select('business_type').eq('id', ctx.workspace.id).maybeSingle();
    if (shopErr || !shop) return Response.json({ error: 'tables_not_loaded' }, { status: 500 });
    if (!isRestaurant(shop.business_type)) return Response.json({ error: 'not_restaurant' }, { status: 400 });
    const { count, error: cntErr } = await db.from('business_tables')
      .select('id', { count: 'exact', head: true }).eq('workspace_id', ctx.workspace.id).eq('is_active', true);
    if (missing(cntErr)) return NOT_READY();
    if (cntErr) return Response.json({ error: 'tables_not_loaded' }, { status: 500 });
    if ((count || 0) >= MAX_TABLES) return Response.json({ error: 'too_many_tables' }, { status: 400 });
    const { data, error } = await db.from('business_tables')
      .insert({ workspace_id: ctx.workspace.id, ...c.fields, is_active: true, sort_order: c.fields.sort_order ?? 0 })   // 0: listed by the number in the name
      .select('id,name,seats,sort_order').single();
    if (missing(error)) return NOT_READY();
    if (dup(error)) return Response.json({ error: 'name_taken' }, { status: 409 });
    if (error || !data) return Response.json({ error: 'table_not_saved' }, { status: 500 });
    return Response.json({ table: data });
  } catch (e) {
    console.error('[TABLES POST]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}

export async function PATCH(req) {
  try {
    const ctx = await requireBizPermission(req, 'settings', 'edit');
    if (ctx.error) return ctx.error;
    const b = await body(req);
    if (!b) return Response.json({ error: 'Invalid JSON' }, { status: 400 });
    if (typeof b.id !== 'string' || !UUID.test(b.id)) return Response.json({ error: 'not_found' }, { status: 404 });
    const c = cleanTable(b);
    if (c.error) return Response.json({ error: c.error }, { status: 400 });
    if (!Object.keys(c.fields).length) return Response.json({ error: 'nothing_to_change' }, { status: 400 });
    const db = createWriteClient();
    const { data, error } = await db.from('business_tables')
      .update({ ...c.fields, updated_at: new Date().toISOString() })
      .eq('id', b.id).eq('workspace_id', ctx.workspace.id).eq('is_active', true)
      .select('id,name,seats,sort_order').maybeSingle();
    if (missing(error)) return NOT_READY();
    if (dup(error)) return Response.json({ error: 'name_taken' }, { status: 409 });
    if (error) return Response.json({ error: 'table_not_saved' }, { status: 500 });
    if (!data) return Response.json({ error: 'not_found' }, { status: 404 });
    return Response.json({ table: data });
  } catch (e) {
    console.error('[TABLES PATCH]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}

export async function DELETE(req) {
  try {
    const ctx = await requireBizPermission(req, 'settings', 'edit');
    if (ctx.error) return ctx.error;
    const b = await body(req);
    if (!b || typeof b.id !== 'string' || !UUID.test(b.id)) return Response.json({ error: 'not_found' }, { status: 404 });
    const db = createWriteClient();
    // A table with an open order is not removed: its order would be lost
    // from the screen. The database function locks the table, so an order
    // opening at the same moment and the removal never cross.
    const rm = await db.rpc('table_remove', { p_workspace_id: ctx.workspace.id, p_table_id: b.id });
    if (!rm.error) return Response.json({ ok: true, id: b.id });
    const why = String(rm.error.message || '').trim();
    if (why === 'table_busy') return Response.json({ error: 'table_busy' }, { status: 409 });
    if (why === 'not_found') return Response.json({ error: 'not_found' }, { status: 404 });
    const noFunction = rm.error.code === 'PGRST202' || rm.error.code === '42883';
    if (!noFunction) return Response.json({ error: 'table_not_saved' }, { status: 500 });
    // Before the orders update is applied there are no orders: hide it directly.
    // Hidden, not deleted: orders that point at it keep their table.
    const { data, error } = await db.from('business_tables')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('id', b.id).eq('workspace_id', ctx.workspace.id).eq('is_active', true)
      .select('id').maybeSingle();
    if (missing(error)) return NOT_READY();
    if (error) return Response.json({ error: 'table_not_saved' }, { status: 500 });
    if (!data) return Response.json({ error: 'not_found' }, { status: 404 });
    return Response.json({ ok: true, id: data.id });
  } catch (e) {
    console.error('[TABLES DELETE]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
