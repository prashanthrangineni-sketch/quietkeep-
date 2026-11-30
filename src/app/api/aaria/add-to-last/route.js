// src/app/api/aaria/add-to-last/route.js
// T32 part 3 (30 Nov 2026): add one more thing to the keep that was JUST saved.
// POST { keep_id, text, lang } -> { ok, content, line } | { ok:false, reason }
// The person's own keep only (checked by user id), and only lists, notes, tasks, reminders.
export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { createBearerClient, createWriteClient, unauthorized } from '@/lib/supabase-bearer';
import { detectAddition, appendItem, addedLine, ADDABLE_TYPES } from '@/lib/add-to-last';

export async function POST(req) {
  const { user } = await createBearerClient(req);
  if (!user) return unauthorized();
  const body = await req.json().catch(() => ({}));
  const item = detectAddition(body.text);
  if (!body.keep_id || !item) return NextResponse.json({ ok: false, reason: 'not_an_addition' }, { status: 400 });

  const db = createWriteClient();
  const { data: keep } = await db.from('keeps')
    .select('id, user_id, content, intent_type, status')
    .eq('id', body.keep_id).eq('user_id', user.id).maybeSingle();
  if (!keep) return NextResponse.json({ ok: false, reason: 'not_found' }, { status: 404 });
  if (!ADDABLE_TYPES.has(String(keep.intent_type || '').toLowerCase())) {
    return NextResponse.json({ ok: false, reason: 'not_a_list' }, { status: 422 });
  }

  const content = appendItem(keep.content, item);
  const now = new Date().toISOString();
  const { error } = await db.from('keeps').update({ content, updated_at: now }).eq('id', keep.id).eq('user_id', user.id);
  if (error) return NextResponse.json({ ok: false, reason: 'save_failed' }, { status: 500 });
  // A reminder on that keep reads the new text too.
  await db.from('reminders').update({ reminder_text: content, updated_at: now })
    .eq('keep_id', keep.id).eq('user_id', user.id).eq('is_active', true);
  return NextResponse.json({ ok: true, content, line: addedLine(item, body.lang || 'en') });
}
