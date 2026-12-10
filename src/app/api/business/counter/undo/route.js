// src/app/api/business/counter/undo/route.js
// ─────────────────────────────────────────────────────────────────────────────
// Undo for Quick Counter sales. Puts back the stock the sale took.
//
// Who may undo: anyone who can bill (billing.create) may undo a sale they made
// themselves within UNDO_OWN_MINUTES, and may finish an undo of their own sale
// that is already cancelled but whose stock did not all come back. Undoing
// someone else's sale, or an older one, needs billing.edit. A table's bill
// (source 'table') always needs billing.edit: once it is billed the table is
// free again, so taking it back is the owner's call.
// ─────────────────────────────────────────────────────────────────────────────
export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import { undoCounterSale } from '@/lib/inventory-stock';

const UNDO_OWN_MINUTES = 10;

export async function POST(req) {
  try {
    const ctx = await requireBizPermission(req, 'billing', 'create');
    if (ctx.error) return ctx.error;

    let body;
    try { body = await req.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
    const saleId = body?.sale_id || body?.id;
    const clientSaleId = body?.client_sale_id;
    if (!saleId && !clientSaleId) {
      return Response.json({ error: 'sale_id is required' }, { status: 400 });
    }

    const db = createWriteClient();
    let q = db.from('business_sales').select('id,created_by,created_at,status,source').eq('workspace_id', ctx.workspace.id);
    q = saleId ? q.eq('id', saleId) : q.eq('client_sale_id', clientSaleId);
    const { data: sale, error: saleErr } = await q.maybeSingle();
    if (saleErr) return Response.json({ error: saleErr.message }, { status: 500 });
    if (!sale) return Response.json({ error: 'Sale not found' }, { status: 404 });

    const own = sale.created_by && sale.created_by === ctx.user.id;
    const ageMin = (Date.now() - new Date(sale.created_at).getTime()) / 60000;
    const ownAllowed = own && sale.source !== 'table' && (sale.status === 'cancelled' || ageMin <= UNDO_OWN_MINUTES);
    if (!ownAllowed) {
      const edit = await requireBizPermission(req, 'billing', 'edit');
      if (edit.error) return edit.error;
    }

    const result = await undoCounterSale(db, ctx.workspace.id, sale.id);
    if (!result.ok) {
      const status = (result.error === 'stock_not_returned' || result.error === 'ledger_not_reversed') ? 500 : 400;
      return Response.json({ ...result, error: result.error || 'Failed to undo sale' }, { status });
    }
    return Response.json(result);
  } catch (e) {
    console.error('[COUNTER UNDO POST]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
