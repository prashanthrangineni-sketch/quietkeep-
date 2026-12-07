// src/app/api/shop/order/route.js
// ─────────────────────────────────────────────────────────────────────────────
// Public customer order route for /s/[shop].
//
// POST  The customer tapped "I have paid": the order is recorded in
//       business_sales as 'paid - awaiting shop confirmation'.
// GET   The customer's screen asks whether the shop has answered yet. It is
//       told one word only: waiting, received or not_received.
//
// Stock is NOT lowered here. It is lowered once, when the shopkeeper taps
// "Received" (src/app/api/business/orders/confirm/route.js).
//
// PRICES COME FROM THE SHOP, NOT FROM THE BROWSER. (7 Dec 2026)
// This route used to add up prices sent in the request. Anyone could post an
// order with every price set to one rupee. The total is now worked out from
// the shop's own public price list; an item that is not on that list is
// refused. What the customer's screen showed is kept beside it when the two
// differ (the shop changed a price while the customer was paying), so the
// owner sees both figures before tapping "Received".
// ─────────────────────────────────────────────────────────────────────────────

export const dynamic = 'force-dynamic';
import { createWriteClient } from '@/lib/supabase-bearer';
import {
  ORDER_WAITING,
  priceOrderLines,
  publicOrderStatus,
  cleanShortText,
  cleanPhone,
} from '@/lib/shop-orders';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDER_REF = /^[A-Za-z0-9_-]{6,64}$/;

function newOrderRef() {
  return `ORD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
}

export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const { workspace_id, client_sale_id, items } = body;

    if (!workspace_id || !UUID.test(String(workspace_id))) {
      return Response.json({ error: 'Missing workspace_id' }, { status: 400 });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return Response.json({ error: 'Cart cannot be empty' }, { status: 400 });
    }

    const db = createWriteClient();

    const { data: ws, error: wsErr } = await db
      .from('business_workspaces')
      .select('id, name, upi_id')
      .eq('id', workspace_id)
      .maybeSingle();

    if (wsErr || !ws) {
      return Response.json({ error: 'Shop not found' }, { status: 404 });
    }
    if (!ws.upi_id) {
      return Response.json({ error: 'Shop has not configured a UPI ID' }, { status: 400 });
    }

    // The shop's own public price list is the only source of prices.
    const { data: publicItems, error: itemsErr } = await db
      .from('inventory_items')
      .select('id, name, selling_price, unit')
      .eq('workspace_id', ws.id)
      .eq('is_public', true);
    if (itemsErr) {
      console.error('[API /api/shop/order] Price list failed:', itemsErr.message);
      return Response.json({ error: 'Could not read the shop price list. Please try again.' }, { status: 500 });
    }

    const priced = priceOrderLines(items, publicItems || []);
    if (!priced.ok) {
      const message = priced.reason === 'unknown_items'
        ? 'Some items are no longer on this shop\'s list. Please refresh the page and try again.'
        : priced.reason === 'too_many_lines'
          ? 'Too many different items in one order.'
          : 'Invalid order total';
      return Response.json({ error: message, reason: priced.reason, unknown: priced.unknown }, { status: 400 });
    }

    const orderRef = ORDER_REF.test(String(client_sale_id || '')) ? String(client_sale_id) : newOrderRef();
    const customerTotal = Number(body.total_amount);
    const nowIso = new Date().toISOString();
    const salePayload = {
      workspace_id: ws.id,
      client_sale_id: orderRef,
      items: priced.items,
      total_amount: priced.total,
      payment_mode: 'upi',
      status: ORDER_WAITING,
      source: 'public_shop',
      metadata: {
        order_ref: orderRef,
        shop_upi_id: ws.upi_id,
        customer_name: cleanShortText(body.customer_name, 60) || null,
        customer_phone: cleanPhone(body.customer_phone) || null,
        upi_ref: cleanShortText(body.upi_ref, 40) || null,
        submitted_at: nowIso,
        // Kept only when the customer's screen showed a different figure.
        ...(Number.isFinite(customerTotal) && Math.abs(customerTotal - priced.total) > 0.005
          ? { customer_total: Math.round(customerTotal * 100) / 100 }
          : {}),
      },
    };

    let { data: sale, error: insertErr } = await db
      .from('business_sales')
      .insert(salePayload)
      .select()
      .single();

    // The same order sent twice (a second tap, or a retry on a weak network)
    // is the same order: hand back the one already recorded, do not fail.
    if (insertErr && (insertErr.code === '23505' || /duplicate key/i.test(insertErr.message || ''))) {
      const { data: existing } = await db
        .from('business_sales')
        .select('*')
        .eq('workspace_id', ws.id)
        .eq('client_sale_id', orderRef)
        .maybeSingle();
      if (existing && existing.source === 'public_shop') {
        sale = existing;
        insertErr = null;
      }
    }

    if (insertErr || !sale) {
      console.error('[API /api/shop/order] Insert failed:', insertErr?.message);
      return Response.json({ error: 'Could not record the order. Please show your payment to the shopkeeper.' }, { status: 500 });
    }

    return Response.json({
      ok: true,
      sale_id: sale.id,
      client_sale_id: sale.client_sale_id || orderRef,
      status: sale.status,
      order_status: publicOrderStatus(sale.status),
      total_amount: Number(sale.total_amount),
      shop_name: ws.name,
      shop_upi_id: ws.upi_id,
    });
  } catch (err) {
    console.error('[API /api/shop/order] Error:', err.message);
    return Response.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// Has the shop answered? One word, nothing about the order itself.
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const workspaceId = searchParams.get('workspace_id') || '';
    const ref = searchParams.get('ref') || '';
    if (!UUID.test(workspaceId) || !ORDER_REF.test(ref)) {
      return Response.json({ error: 'Missing order reference' }, { status: 400 });
    }

    const db = createWriteClient();
    const { data: sale, error } = await db
      .from('business_sales')
      .select('status, source')
      .eq('workspace_id', workspaceId)
      .eq('client_sale_id', ref)
      .maybeSingle();

    if (error) return Response.json({ error: 'Could not check the order' }, { status: 500 });
    if (!sale || sale.source !== 'public_shop') {
      return Response.json({ error: 'Order not found' }, { status: 404 });
    }
    return Response.json(
      { ok: true, order_status: publicOrderStatus(sale.status) },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[API /api/shop/order GET] Error:', err.message);
    return Response.json({ error: 'Internal server error' }, { status: 500 });
  }
}
