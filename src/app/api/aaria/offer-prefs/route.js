// src/app/api/aaria/offer-prefs/route.js
// T34 (3 Dec 2026): "When Aaria offers help" on the "What Aaria learned" page.
//
// GET  -> { quiet: { on, start, end }, types: [{ type, label, yes, no, ignored, rate, state, until }] }
// POST { quiet: { on?, start?, end? } }   change quiet hours (India time, whole hours)
// POST { type, on: true | false }         switch one kind of offer on (fresh start) or off
//
// Identity from the person's own session; the write touches only their own
// user_settings row and only the aaria_offers key inside it.

export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { createBearerClient, createWriteClient, unauthorized } from '@/lib/supabase-bearer';
import { offerState, offerView, setQuiet, setTypeOn, toStored, OFFER_TYPES } from '@/lib/offer-learning';

async function load(db, userId) {
  try {
    const { data } = await db.from('user_settings').select('settings').eq('user_id', userId).maybeSingle();
    return data?.settings && typeof data.settings === 'object' ? data.settings : {};
  } catch { return {}; }
}

export async function GET(req) {
  const { user } = await createBearerClient(req);
  if (!user) return unauthorized();
  const settings = await load(createWriteClient(), user.id);
  return NextResponse.json(offerView(offerState(settings)));
}

export async function POST(req) {
  const { user } = await createBearerClient(req);
  if (!user) return unauthorized();
  const body = await req.json().catch(() => ({}));
  const db = createWriteClient();
  const settings = await load(db, user.id);
  let state = offerState(settings);

  if (body.quiet !== undefined) {
    const next = setQuiet(state, body.quiet);
    if (!next) return NextResponse.json({ error: 'Quiet hours must be whole hours from 0 to 23' }, { status: 400 });
    state = next;
  } else if (body.type !== undefined) {
    if (!OFFER_TYPES[body.type] || typeof body.on !== 'boolean') return NextResponse.json({ error: 'Unknown setting' }, { status: 400 });
    state = setTypeOn(state, body.type, body.on);
  } else {
    return NextResponse.json({ error: 'Nothing to change' }, { status: 400 });
  }

  const { error } = await db.from('user_settings')
    .upsert({ user_id: user.id, settings: { ...settings, aaria_offers: toStored(state) } }, { onConflict: 'user_id' });
  if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  return NextResponse.json(offerView(state));
}
