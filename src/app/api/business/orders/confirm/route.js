// src/app/api/business/orders/confirm/route.js
// ─────────────────────────────────────────────────────────────────────────────
// Shop payments, option A: the shopkeeper's tap on an order.
//
// A customer pays the shop's own UPI ID at /s/[shop] and taps "I have paid".
// The order waits as 'paid - awaiting shop confirmation' until someone in the
// shop looks at their payment app and taps one of two buttons:
//
//   action 'received'      (default) the money arrived: order completed,
//                          stock lowered once.
//   action 'not_received'  the money did not arrive: order closed, stock
//                          untouched.
//
// Two taps at the same moment cannot lower stock twice: the order is taken out
// of "waiting" first, in one database step, and only the tap that took it goes
// on to lower stock (src/lib/shop-orders.js).
// ─────────────────────────────────────────────────────────────────────────────

export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import { decrementStockForSale } from '@/lib/inventory-stock';
import { settleShopOrder } from '@/lib/shop-orders';

export async function POST(req) {
  try {
    const ctx = await requireBizPermission(req, 'billing', 'edit');
    if (ctx.error) return ctx.error;

    const body = await req.json().catch(() => ({}));
    const { sale_id, client_sale_id } = body;
    const action = body.action === 'not_received' ? 'not_received' : 'received';

    if (!sale_id && !client_sale_id) {
      return Response.json({ error: 'Missing sale_id or client_sale_id' }, { status: 400 });
    }

    const db = createWriteClient();

    let query = db
      .from('business_sales')
      .select('*')
      .eq('workspace_id', ctx.workspace.id);
    query = sale_id ? query.eq('id', sale_id) : query.eq('client_sale_id', client_sale_id);

    const { data: sale, error: findErr } = await query.maybeSingle();

    if (findErr) {
      console.error('[ORDERS CONFIRM] Query error:', findErr.message);
      return Response.json({ error: 'Failed to find order' }, { status: 500 });
    }
    if (!sale) {
      return Response.json({ error: 'Order not found in this workspace' }, { status: 404 });
    }

    const result = await settleShopOrder(db, {
      workspaceId: ctx.workspace.id,
      sale,
      action,
      userId: ctx.user.id,
      lowerStock: decrementStockForSale,
    });

    if (!result.ok) {
      return Response.json({ error: 'Could not update the order' }, { status: 400 });
    }

    if (result.already) {
      return Response.json({
        ok: true,
        already_confirmed: true,
        status: result.status,
        outcome: result.outcome,
        sale_id: sale.id,
      });
    }

    return Response.json({
      ok: true,
      status: result.status,
      outcome: result.outcome,
      stock_lowered: Boolean(result.stock_lowered),
      updated_items: result.updated_items || 0,
      missed_items: result.missed_items || 0,
      sale: result.sale,
    });
  } catch (err) {
    console.error('[ORDERS CONFIRM] Error:', err.message);
    return Response.json({ error: 'Internal server error' }, { status: 500 });
  }
}
