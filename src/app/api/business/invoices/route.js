// src/app/api/business/invoices/route.js
// Bills (GST invoices) for QuietKeep Business.
//
// BUG FOUND 10 Dec 2026 (readiness item 2): the Bills screen wrote
// business_invoices straight from the phone. It skipped this route, so
//   - no bill ever lowered stock (only this route does that, and it skipped
//     drafts, which is all the screen ever made);
//   - "Mark sent", "Mark paid" and cancel were unchecked table updates that
//     said nothing when they failed;
//   - staff could not save bills at all (only the owner may write the table).
// Now every bill change comes here, is permission-checked, and:
//   - stock goes down ONCE, when a sales bill first leaves draft (sent or paid);
//   - cancelling a bill that took stock puts back exactly what it took.
//
// Permissions (src/lib/biz-roles.js): make, send or mark paid = billing.create
// (what a cashier does); edit a draft's contents = billing.edit; cancel =
// billing.delete; list = billing.view.

export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';

// Fields a client may set on a bill. Anything else (workspace_id, pdf_url,
// status, sent_whatsapp, ...) is ignored here.
const FIELDS = [
  'invoice_number', 'invoice_type', 'customer_name', 'customer_phone', 'customer_email',
  'customer_gstin', 'customer_address', 'line_items', 'subtotal', 'cgst', 'sgst', 'igst',
  'total_gst', 'total_amount', 'amount_paid', 'amount_due', 'payment_terms', 'due_date',
  'notes', 'invoice_date',
];
const MONEY = ['subtotal', 'cgst', 'sgst', 'igst', 'total_gst', 'total_amount', 'amount_paid', 'amount_due'];

function pick(body) {
  const out = {};
  for (const k of FIELDS) if (body[k] !== undefined) out[k] = body[k];
  return out;
}

function badMoney(row) {
  return MONEY.find(k => row[k] !== undefined && row[k] !== null
    && !(Number.isFinite(Number(row[k])) && Number(row[k]) >= 0));
}

const isSale = (inv) => String(inv?.invoice_type || 'sales').toLowerCase() === 'sales';

// Stock for one bill. Called only by the status change that moved the bill
// out of draft, and that change is conditional on the bill still being a
// draft, so two taps cannot both take stock.
async function takeStock(db, wsId, inv) {
  if (!isSale(inv)) return { updated: 0, missed: 0 };
  try {
    const { decrementStockForInvoice } = await import('@/lib/inventory-stock');
    const res = await decrementStockForInvoice(db, wsId, inv.line_items, inv.id);
    if (res.error) console.error('[INVOICES] stock only partly lowered for', inv.id, res.error);
    return res.error ? { ...res, error: 'stock_not_updated' } : res;
  } catch (e) {
    // The bill itself is saved; say so in the log and to the caller.
    console.error('[INVOICES] stock not lowered for', inv.id, e.message);
    return { error: 'stock_not_updated' };
  }
}

// Puts back exactly what this bill took (its own stock movements), once per
// item. The "returned" record is written FIRST and removed again if the stock
// change fails, so the records always match the stock: a cancel that failed
// half-way can simply be tapped again and finishes the rest.
async function returnStock(db, wsId, invId) {
  const { data: moves, error } = await db.from('stock_movements')
    .select('id,item_id,change,reason')
    .eq('workspace_id', wsId).eq('reference_id', invId);
  if (error) return { error: 'stock_not_returned' };
  const list = moves || [];
  const owed = new Map();
  for (const m of list) {
    if (m.reason === 'invoice_sale' || m.reason === 'recipe_sale') owed.set(m.item_id, (owed.get(m.item_id) || 0) - Number(m.change));
    if (m.reason === 'invoice_cancel') owed.set(m.item_id, (owed.get(m.item_id) || 0) - Number(m.change));
  }
  const { changeStock } = await import('@/lib/inventory-stock');
  let returned = 0, failed = 0;
  for (const [itemId, back] of owed) {
    if (!(back > 0)) continue;
    const { data: rec, error: recErr } = await db.from('stock_movements').insert({
      workspace_id: wsId, item_id: itemId, change: back, balance_after: null,
      reason: 'invoice_cancel', reference_id: invId, created_at: new Date().toISOString(),
    }).select('id').single();
    if (recErr || !rec) { failed++; continue; }
    const res = await changeStock(db, wsId, itemId, back);
    if (!res.ok) {
      await db.from('stock_movements').delete().eq('id', rec.id);
      failed++;
      continue;
    }
    await db.from('stock_movements').update({ balance_after: res.balance }).eq('id', rec.id);
    returned++;
  }
  return failed ? { returned, error: 'stock_not_returned' } : { returned };
}

export async function GET(req) {
  try {
    const ctx = await requireBizPermission(req, 'billing', 'view');
    if (ctx.error) return ctx.error;
    const db = createWriteClient();
    const { data, error } = await db
      .from('business_invoices').select('*')
      .eq('workspace_id', ctx.workspace.id)
      .order('created_at', { ascending: false }).limit(200);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ data: data || [] });
  } catch (e) {
    console.error('[INVOICES GET]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}

// Create a bill, or change a draft bill's contents (body.id).
export async function POST(req) {
  try {
    let body;
    try { body = await req.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
    if (!body || typeof body !== 'object') return Response.json({ error: 'Invalid JSON' }, { status: 400 });
    const editing = !!body.id;
    const ctx = await requireBizPermission(req, 'billing', editing ? 'edit' : 'create');
    if (ctx.error) return ctx.error;
    const wsId = ctx.workspace.id;
    const db = createWriteClient();

    const row = pick(body);
    const bad = badMoney(row);
    if (bad) return Response.json({ error: `${bad} must be a number of 0 or more` }, { status: 400 });

    if (editing) {
      const { data: existing } = await db.from('business_invoices')
        .select('id,workspace_id,status').eq('id', body.id).maybeSingle();
      if (!existing || existing.workspace_id !== wsId) return Response.json({ error: 'Not found' }, { status: 404 });
      // Once a bill has gone out its contents are fixed; cancel it instead.
      if (String(existing.status || 'draft').toLowerCase() !== 'draft') {
        return Response.json({ error: 'Only a draft bill can be changed' }, { status: 409 });
      }
      const { data, error } = await db.from('business_invoices')
        .update(row).eq('id', body.id).eq('workspace_id', wsId)
        [existing.status == null ? 'is' : 'eq']('status', existing.status ?? null)
        .select().maybeSingle();
      if (error) return Response.json({ error: error.message }, { status: 500 });
      if (!data) return Response.json({ error: 'The bill was changed by someone else; reload it' }, { status: 409 });
      return Response.json({ data });
    }

    if (!String(row.customer_name || '').trim()) {
      return Response.json({ error: 'customer_name required' }, { status: 400 });
    }
    if (!Array.isArray(row.line_items) || row.line_items.length === 0) {
      return Response.json({ error: 'at least one line item required' }, { status: 400 });
    }
    // A new bill is always a draft; sending or marking it paid is a separate
    // step (PATCH), which is where stock is taken.
    const { data, error } = await db.from('business_invoices').insert({
      ...row,
      invoice_number: row.invoice_number || `INV-${Date.now().toString(36).toUpperCase()}`,
      status: 'draft',
      workspace_id: wsId,
    }).select().single();
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ data });
  } catch (e) {
    console.error('[INVOICES POST]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}

// Change a bill's status: { id, status: 'sent' | 'paid' | 'cancelled' }.
export async function PATCH(req) {
  try {
    let body;
    try { body = await req.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
    const to = body?.status;
    if (!body?.id || !['sent', 'paid', 'cancelled'].includes(to)) {
      return Response.json({ error: 'id and status (sent, paid or cancelled) required' }, { status: 400 });
    }
    const ctx = await requireBizPermission(req, 'billing', to === 'cancelled' ? 'delete' : 'create');
    if (ctx.error) return ctx.error;
    const wsId = ctx.workspace.id;
    const db = createWriteClient();

    const { data: inv } = await db.from('business_invoices')
      .select('*').eq('id', body.id).maybeSingle();
    if (!inv || inv.workspace_id !== wsId) return Response.json({ error: 'Not found' }, { status: 404 });

    const from = String(inv.status || 'draft').toLowerCase();
    if (from === to) {
      // A cancel that could not put all stock back can be tapped again to finish.
      if (to === 'cancelled') {
        const stock = await returnStock(db, wsId, inv.id);
        return Response.json({ data: inv, unchanged: true, stock });
      }
      return Response.json({ data: inv, unchanged: true });
    }
    if (from === 'cancelled') return Response.json({ error: 'This bill is cancelled' }, { status: 409 });
    if (to === 'sent' && from !== 'draft') return Response.json({ error: 'Only a draft can be marked sent' }, { status: 409 });

    const patch = { status: to };
    if (to === 'paid') { patch.amount_paid = inv.total_amount ?? 0; patch.amount_due = 0; }

    // Only one change wins: the update requires the status we just read.
    // (Older bills may say 'Draft' or have no status: match what is stored.)
    let q = db.from('business_invoices').update(patch).eq('id', inv.id).eq('workspace_id', wsId);
    q = inv.status === null || inv.status === undefined ? q.is('status', null) : q.eq('status', inv.status);
    const { data: updated, error } = await q.select().maybeSingle();
    if (error) return Response.json({ error: error.message }, { status: 500 });
    if (!updated) return Response.json({ error: 'The bill was changed by someone else; reload it' }, { status: 409 });

    let stock = null;
    if (from === 'draft' && (to === 'sent' || to === 'paid')) stock = await takeStock(db, wsId, updated);
    if (to === 'cancelled' && from !== 'draft') stock = await returnStock(db, wsId, inv.id);
    return Response.json({ data: updated, stock });
  } catch (e) {
    console.error('[INVOICES PATCH]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
