// src/app/api/aaria/offer/route.js
// T31 (23 Nov 2026): the one habit Aaria offers right now, asked ONCE (hybrid).
// T34 (3 Dec 2026): any help she is sure about (habits, bills due, documents
// about to expire), and she learns from the answer - per kind of offer, per
// person (src/lib/offer-learning.js). Quiet hours are respected.
//
// GET  ?lang=te-IN  -> { offer: { id, type, question } } or { offer: null, reason }
//                      Marks the offer as made (habits: not again for a week;
//                      bills / documents: never again for that due date).
// POST { id, answer: 'yes' | 'no' | 'ignored', lang } -> { ok, line }
//                      yes = a reminder; no = never this one again, and repeated
//                      no's rest or switch off that kind; ignored = counted only.
//
// Habits, bills, documents and reminders are read and written with the
// person's own session (row-level rules). The learning state lives in their
// own user_settings row; it is written with the server key after the session
// has proved who they are (the same pattern as /api/settings). Only reminders
// are ever created here - nothing that needs a fingerprint.

export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { normaliseMode, answerHabit } from '@/lib/tau-profile';
import { answerLine, createHabitReminder, stopHabitReminder } from '@/lib/habit-offers';
import {
  offerState, chooseOffer, markShown, recordAnswer, toStored, typeStatus,
} from '@/lib/offer-learning';
import {
  habitCandidates, billCandidates, docCandidates, typeOfOfferId, createOneOffReminder, answerLineFor,
} from '@/lib/offer-sources';

function clientFor(req) {
  const a = (req.headers.get('Authorization') || '').trim();
  const t = a.startsWith('Bearer ') ? a.slice(7).trim() : '';
  if (!t) return null;
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    { global: { headers: { Authorization: `Bearer ${t}` } } });
}

function writeClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
}

async function who(req) {
  const sb = clientFor(req);
  if (!sb) return {};
  const { data: { user } = {} } = await sb.auth.getUser();
  return { sb, user };
}

// A source that fails (table missing, network) gives nothing; it never breaks the others.
async function rows(promise) {
  try { const { data, error } = await promise; return error ? [] : (data || []); } catch { return []; }
}

async function loadSettings(db, userId) {
  try {
    const { data } = await db.from('user_settings').select('settings').eq('user_id', userId).maybeSingle();
    return data?.settings && typeof data.settings === 'object' ? data.settings : {};
  } catch { return {}; }
}

/** Merge only our key into the person's settings, never wiping the others. */
async function saveOfferState(db, userId, state) {
  const current = await loadSettings(db, userId);
  try {
    await db.from('user_settings').upsert(
      { user_id: userId, settings: { ...current, aaria_offers: toStored(state) } },
      { onConflict: 'user_id' },
    );
  } catch { /* learning must never break the conversation */ }
}

async function billRows(sb, userId) {
  return rows(sb.from('subscriptions')
    .select('id,name,amount,next_due,is_active,plan_id,razorpay_subscription_id,razorpay_order_id')
    .eq('user_id', userId).eq('is_active', true).limit(50));
}
async function docRows(sb, userId) {
  return rows(sb.from('documents').select('id,title,doc_name,name,doc_type,expiry_date')
    .eq('user_id', userId).limit(100));
}

export async function GET(req) {
  const { sb, user } = await who(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const lang = new URL(req.url).searchParams.get('lang') || 'en';
  const now = new Date();
  const db = writeClient();

  const state = offerState(await loadSettings(db, user.id));
  // Cheap checks first: nothing is read when it is quiet hours or too soon.
  const gate = chooseOffer([], state, now);
  if (gate.reason === 'quiet_hours' || gate.reason === 'too_soon') return NextResponse.json({ offer: null, reason: gate.reason });

  const soon = new Date(now.getTime() + 5 * 864e5).toISOString();
  const [profileRows, bills, docs, reminders] = await Promise.all([
    rows(sb.from('tau_behaviour_profile').select('habits,learning_mode').eq('user_id', user.id).limit(1)),
    billRows(sb, user.id),
    docRows(sb, user.id),
    rows(sb.from('reminders').select('reminder_text').eq('user_id', user.id).eq('is_active', true)
      .gte('scheduled_for', now.toISOString()).lte('scheduled_for', soon).limit(200)),
  ]);
  const profile = profileRows[0] || null;
  const habits = profile?.habits || [];
  const candidates = [
    ...habitCandidates(habits, normaliseMode(profile?.learning_mode), now),
    ...billCandidates(bills, reminders.map((r) => r.reminder_text), now),
    ...docCandidates(docs, now),
  ];
  const { pick, reason } = chooseOffer(candidates, state, now);
  if (!pick) return NextResponse.json({ offer: null, reason });
  const question = pick.question(lang);
  if (!question) return NextResponse.json({ offer: null, reason: 'no_words' });

  if (pick.habit) {
    const askedAt = now.toISOString();
    await sb.from('tau_behaviour_profile')
      .upsert({ user_id: user.id, habits: habits.map((h) => (h.id === pick.id ? { ...h, asked_at: askedAt } : h)) }, { onConflict: 'user_id' });
  }
  await saveOfferState(db, user.id, markShown(state, pick, now));
  return NextResponse.json({ offer: { id: pick.id, type: pick.type, question } });
}

export async function POST(req) {
  const { sb, user } = await who(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  if (!['yes', 'no', 'ignored'].includes(body.answer)) return NextResponse.json({ error: 'Say yes or no' }, { status: 400 });
  const id = typeof body.id === 'string' ? body.id.slice(0, 120) : '';
  const lang = body.lang || 'en';
  const now = new Date();
  const db = writeClient();

  const { data: profile } = await sb.from('tau_behaviour_profile').select('habits').eq('user_id', user.id).maybeSingle();
  let habits = profile?.habits || [];
  const type = typeOfOfferId(id, habits);
  if (!type) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (type === 'habit_call' || type === 'habit_action') {
    const target = habits.find((h) => h.id === id);
    if (body.answer !== 'ignored') {
      habits = answerHabit(habits, target.id, body.answer === 'yes' ? 'confirm' : 'decline');
      if (body.answer === 'yes' && !target.reminder_id) {
        const reminderId = await createHabitReminder(sb, user.id, target);
        if (!reminderId) return NextResponse.json({ error: 'Could not set the reminder' }, { status: 500 });
        habits = habits.map((h) => (h.id === target.id ? { ...h, reminder_id: reminderId } : h));
      } else if (body.answer === 'no' && target.reminder_id) {
        await stopHabitReminder(sb, target);
        habits = habits.map((h) => (h.id === target.id ? { ...h, reminder_id: null } : h));
      }
      const { error } = await sb.from('tau_behaviour_profile').upsert({ user_id: user.id, habits }, { onConflict: 'user_id' });
      if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 });
    }
  } else if (body.answer === 'yes') {
    // Rebuild the offer from the person's own row, so the reminder says exactly what was offered.
    const list = type === 'bill_due'
      ? billCandidates(await billRows(sb, user.id), [], now)
      : docCandidates(await docRows(sb, user.id), now);
    const cand = list.find((c) => c.id === id);
    if (!cand) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const reminderId = await createOneOffReminder(sb, user.id, cand.plan);
    if (!reminderId) return NextResponse.json({ error: 'Could not set the reminder' }, { status: 500 });
  }

  const before = offerState(await loadSettings(db, user.id));
  const after = recordAnswer(before, type, body.answer, now);
  await saveOfferState(db, user.id, after);
  if (body.answer === 'ignored') return NextResponse.json({ ok: true, line: null });

  const status = typeStatus(after.types[type], now);
  const line = type.startsWith('habit_') && status.state === 'on'
    ? answerLine(body.answer, lang)                       // T31 wording, unchanged
    : answerLineFor(body.answer, lang, { resting: status.state === 'resting', off: status.state === 'off' });
  return NextResponse.json({ ok: true, line, type });
}
