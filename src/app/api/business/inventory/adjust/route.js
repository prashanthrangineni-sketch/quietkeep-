// src/app/api/business/inventory/adjust/route.js
// The − / + buttons on the stock list (readiness item 9, 10 Dec 2026).
// POST { item_id, delta } with delta a whole or decimal number, not 0.
// Before, the screen wrote the new stock as an absolute number with no
// record (two phones at once lost a change). Now each tap is one recorded
// stock change; stock never goes below 0.
export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import { moveStock } from '@/lib/inventory-stock';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req) {
  try {
    const ctx = await requireBizPermission(req, 'inventory', 'edit');
    if (ctx.error) return ctx.error;
    let body;
    try { body = await req.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
    const delta = typeof body?.delta === 'number' ? body.delta : NaN;
    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 1000000) return Response.json({ error: 'delta must be a number, not 0' }, { status: 400 });
    if (!body.item_id) return Response.json({ error: 'item_id required' }, { status: 400 });
    if (!UUID.test(String(body.item_id))) return Response.json({ error: 'Not found' }, { status: 404 });
    const db = createWriteClient();
    const { data: item, error: readErr } = await db.from('inventory_items')
      .select('id,current_stock').eq('id', String(body.item_id)).eq('workspace_id', ctx.workspace.id).maybeSingle();
    if (readErr) return Response.json({ error: readErr.message }, { status: 500 });
    if (!item) return Response.json({ error: 'Not found' }, { status: 404 });
    // Never below 0: take away at most what is there, checked again at the
    // moment of writing (another phone may have taken some meanwhile).
    let stock = Math.max(0, Number(item.current_stock) || 0);
    for (let attempt = 0; attempt < 4; attempt++) {
      const change = delta < 0 ? -Math.min(-delta, stock) : delta;
      if (change === 0) return Response.json({ ok: true, balance: stock, unchanged: true });
      const res = await moveStock(db, ctx.workspace.id, item.id, change, { reason: 'manual_adjust', noNegative: true });
      if (res.ok) return Response.json({ ok: true, balance: res.balance });
      if (res.error !== 'below_zero') return Response.json({ error: res.error || 'not_updated' }, { status: 500 });
      stock = Math.max(0, Number(res.stock) || 0);
    }
    return Response.json({ error: 'stock kept changing; not updated' }, { status: 500 });
  } catch (e) {
    console.error('[ADJUST POST]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
