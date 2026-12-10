// src/app/api/business/khata/route.js
// ─────────────────────────────────────────────────────────────────────────────
// Khata (udhaar) for one customer (readiness item 6, 10 Dec 2026).
//   GET  ?customer_id=…   the customer's balance and their entries, newest first
//   POST { customer_id, kind: 'credit'|'payment', amount, note?, entry_date?, client_entry_id? }
//        credit  = gave goods/money on credit (balance goes up)
//        payment = customer paid back (balance goes down)
// The entry and the new balance are written together by khata_add_entry()
// (migration 20261210130000), so a balance never drifts from its entries.
// ─────────────────────────────────────────────────────────────────────────────
export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';

const NOT_READY = { error: 'khata_not_ready', message: 'The khata needs a database update first.' };
const missing = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883' || e.code === '42P01' || e.code === 'PGRST205'
  || /khata/i.test(String(e.message || '')) && /not find|does not exist/i.test(String(e.message || '')));

export async function GET(req) {
  try {
    const ctx = await requireBizPermission(req, 'ledger', 'view');
    if (ctx.error) return ctx.error;
    const customerId = new URL(req.url).searchParams.get('customer_id');
    if (!customerId) return Response.json({ error: 'customer_id required' }, { status: 400 });
    const db = createWriteClient();
    const { data: customer, error: cErr } = await db.from('business_customers')
      .select('id,name,phone,outstanding_balance,total_business,last_transaction_date')
      .eq('id', customerId).eq('workspace_id', ctx.workspace.id).maybeSingle();
    if (cErr) return Response.json({ error: cErr.message }, { status: 500 });
    if (!customer) return Response.json({ error: 'Not found' }, { status: 404 });
    const { data: entries, error } = await db.from('business_khata_entries')
      .select('id,kind,amount,note,entry_date,balance_after,created_at')
      .eq('workspace_id', ctx.workspace.id).eq('customer_id', customerId)
      .order('created_at', { ascending: false }).limit(200);
    if (missing(error)) return Response.json({ customer, entries: [], ready: false });
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ customer, entries: entries || [], ready: true });
  } catch (e) {
    console.error('[KHATA GET]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const ctx = await requireBizPermission(req, 'ledger', 'create');
    if (ctx.error) return ctx.error;
    let body;
    try { body = await req.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
    const kind = body?.kind;
    if (kind !== 'credit' && kind !== 'payment') return Response.json({ error: "kind must be 'credit' or 'payment'" }, { status: 400 });
    const amount = typeof body.amount === 'number' || (typeof body.amount === 'string' && body.amount.trim() !== '') ? Number(body.amount) : NaN;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000) return Response.json({ error: 'amount must be above 0' }, { status: 400 });
    if (!body.customer_id) return Response.json({ error: 'customer_id required' }, { status: 400 });
    const note = body.note == null ? null : String(body.note).slice(0, 300);
    let entryDate = null;
    if (body.entry_date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.entry_date)) || Number.isNaN(Date.parse(body.entry_date))) {
        return Response.json({ error: 'entry_date must be YYYY-MM-DD' }, { status: 400 });
      }
      entryDate = String(body.entry_date);
    }
    const clientId = body.client_entry_id ? String(body.client_entry_id).slice(0, 80) : null;

    const db = createWriteClient();
    const { data, error } = await db.rpc('khata_add_entry', {
      p_workspace_id: ctx.workspace.id, p_customer_id: String(body.customer_id), p_kind: kind,
      p_amount: Math.round(amount * 100) / 100, p_note: note, p_entry_date: entryDate,
      p_client_entry_id: clientId, p_created_by: ctx.user.id,
    });
    if (missing(error)) return Response.json(NOT_READY, { status: 503 });
    if (error) return Response.json({ error: error.message }, { status: 500 });
    if (!data || data.ok !== true) {
      const reason = data?.reason || 'not_saved';
      return Response.json({ error: reason }, { status: reason === 'unknown_customer' ? 404 : 400 });
    }
    return Response.json({ ok: true, entry_id: data.entry_id, balance: Number(data.balance), duplicate: !!data.duplicate });
  } catch (e) {
    console.error('[KHATA POST]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
