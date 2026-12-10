// src/app/api/business/payroll/route.js
// RBAC-hardened: requireBizPermission gates access (owner or permitted member,
// fail-closed). Cross-tenant guard: a client-supplied id must belong to the
// caller's workspace; workspace_id is always forced from the resolved context,
// never trusted from the body.

export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';

export async function GET(req) {
  try {
    const ctx = await requireBizPermission(req, 'payroll', 'view');
    if (ctx.error) return ctx.error;

    const db = createWriteClient();
    const { data } = await db
      .from('payroll_records').select('*')
      .eq('workspace_id', ctx.workspace.id)
      .order('created_at', { ascending: false }).limit(200);

    return Response.json({ data: data || [] });
  } catch (e) {
    console.error('[PAYROLL GET]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const ctx = await requireBizPermission(req, 'payroll', 'edit');
    if (ctx.error) return ctx.error;

    const db = createWriteClient();
    const body = await req.json();

    // Cross-tenant guard: an id, if supplied, must belong to this workspace.
    if (body.id) {
      const { data: existing } = await db
        .from('payroll_records').select('workspace_id,payment_status').eq('id', body.id).maybeSingle();
      if (existing && existing.workspace_id !== ctx.workspace.id) {
        return Response.json({ error: 'Forbidden' }, { status: 403 });
      }
      // A paid month is final, however it is addressed.
      if (existing && existing.payment_status === 'paid') {
        return Response.json({ error: 'This month is already paid' }, { status: 409 });
      }
    }

    if (body.member_id) {
      const { data: member } = await db
        .from('business_members').select('workspace_id').eq('id', body.member_id).maybeSingle();
      if (!member || member.workspace_id !== ctx.workspace.id) {
        return Response.json({ error: 'Forbidden' }, { status: 403 });
      }
    }

    // Never trust a body-supplied workspace_id.
    const { workspace_id: _ignore, action, ...safe } = body;

    // The payroll screen works per person per month. It used to save with an
    // "update if that month exists" rule the table did not have, so every save
    // failed unseen (0 payroll rows live on 10 Dec 2026). Find the month's row
    // here instead, which works with or without that rule.
    if (!body.id && body.member_id && body.pay_period_start) {
      const { data: existing, error: findErr } = await db
        .from('payroll_records').select('id,payment_status')
        .eq('workspace_id', ctx.workspace.id)
        .eq('member_id', body.member_id)
        .eq('pay_period_start', body.pay_period_start)
        .maybeSingle();
      if (findErr) return Response.json({ error: findErr.message }, { status: 500 });

      if (action === 'mark_paid') {
        if (!existing) return Response.json({ error: 'No payroll for that month yet' }, { status: 404 });
        const { data, error } = await db.from('payroll_records')
          .update({ payment_status: 'paid', payment_date: safe.payment_date || new Date().toISOString().split('T')[0] })
          .eq('id', existing.id).eq('workspace_id', ctx.workspace.id)
          .select().single();
        if (error) return Response.json({ error: error.message }, { status: 500 });
        return Response.json({ data });
      }

      // A paid month is final: making the payslip again used to reset it to
      // pending without a word.
      if (existing && existing.payment_status === 'paid') {
        return Response.json({ error: 'This month is already paid' }, { status: 409 });
      }
      const row = { ...safe, workspace_id: ctx.workspace.id };
      const q = existing
        ? db.from('payroll_records').update(row).eq('id', existing.id).eq('workspace_id', ctx.workspace.id)
        : db.from('payroll_records').insert(row);
      const { data, error } = await q.select().single();
      if (error) return Response.json({ error: error.message }, { status: 500 });
      return Response.json({ data });
    }
    if (action) return Response.json({ error: 'member_id and pay_period_start required' }, { status: 400 });

    const payload = { ...safe, workspace_id: ctx.workspace.id };
    const { data, error } = await db.from('payroll_records').upsert(payload).select().single();
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ data });
  } catch (e) {
    console.error('[PAYROLL POST]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
