// src/app/api/business/inventory/purchase/route.js
// Record stock bought from a supplier (readiness item 9, 10 Dec 2026).
// POST { client_purchase_id, supplier_name?, supplier_phone?, bill_no?,
//        paid_by: 'cash'|'upi'|'credit', date?, lines: [{ item_id, quantity, unit_cost? }] }
// Needs inventory "edit". Raises each item's stock with a record and writes
// one expense line in the books. Sending the same purchase again is safe.
export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import { checkPurchase, recordPurchase } from '@/lib/purchase-entry';

export async function POST(req) {
  try {
    const ctx = await requireBizPermission(req, 'inventory', 'edit');
    if (ctx.error) return ctx.error;
    let body;
    try { body = await req.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
    const checked = checkPurchase(body);
    if (checked.error) return Response.json({ error: checked.error }, { status: 400 });
    const db = createWriteClient();
    const res = await recordPurchase(db, ctx.workspace.id, ctx.user.id, checked.purchase);
    if (res.error === 'unknown_item') return Response.json({ error: 'unknown_item', unknown: res.unknown }, { status: 404 });
    if (res.error === 'purchase_not_ready') {
      return Response.json({ ...res, message: 'Purchases need a database update first.' }, { status: 503 });
    }
    if (!res.ok) return Response.json(res, { status: 500 });
    return Response.json(res);
  } catch (e) {
    console.error('[PURCHASE POST]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
