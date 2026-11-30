// src/app/api/aaria/change-last/route.js
// T32 part 2 (30 Nov 2026): move the reminder that was JUST set ("change it to 6").
// POST { reminder_id, text, lang } -> { ok, scheduled_for, line } | { ok:false, reason }
// The person's own reminder only (checked by user id); nothing else is touched.
export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { createBearerClient, createWriteClient, unauthorized } from '@/lib/supabase-bearer';
import { detectChange, applyChange, changedLine } from '@/lib/change-last';

export async function POST(req) {
  const { user } = await createBearerClient(req);
  if (!user) return unauthorized();
  const body = await req.json().catch(() => ({}));
  const change = detectChange(body.text);
  if (!body.reminder_id || !change) return NextResponse.json({ ok: false, reason: 'not_a_change' }, { status: 400 });

  const db = createWriteClient();
  const { data: rem } = await db.from('reminders')
    .select('id, user_id, keep_id, scheduled_for, is_active')
    .eq('id', body.reminder_id).eq('user_id', user.id).maybeSingle();
  if (!rem || !rem.is_active) return NextResponse.json({ ok: false, reason: 'not_found' }, { status: 404 });

  const at = applyChange(rem.scheduled_for, change);
  if (!at) return NextResponse.json({ ok: false, reason: 'unclear_time' }, { status: 422 });
  const iso = at.toISOString();
  const now = new Date().toISOString();

  const { error } = await db.from('reminders').update({ scheduled_for: iso, updated_at: now })
    .eq('id', rem.id).eq('user_id', user.id);
  if (error) return NextResponse.json({ ok: false, reason: 'save_failed' }, { status: 500 });
  if (rem.keep_id) {
    await db.from('keeps').update({ reminder_at: iso, updated_at: now }).eq('id', rem.keep_id).eq('user_id', user.id);
    // The in-app nudge for the old time moves too (only one not yet delivered).
    await db.from('nudge_queue').update({ scheduled_for: iso })
      .eq('keep_id', rem.keep_id).eq('user_id', user.id).eq('nudge_type', 'reminder').eq('delivered', false);
  }
  return NextResponse.json({ ok: true, scheduled_for: iso, line: changedLine(at, body.lang || 'en') });
}
