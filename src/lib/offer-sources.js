// src/lib/offer-sources.js
// T34 (3 Dec 2026): the kinds of help Aaria can offer, beyond habits (T31).
//
// Each source turns the person's own data into candidates:
//   { id, key, type, confidence, question(lang), plan }
// and src/lib/offer-learning.js decides whether one is worth saying now.
//
//   bill_due   - a bill or subscription the person tracks in Finance, due in
//                the next 3 days. Yes = a one-off reminder at 9 am on the due
//                day (or in an hour, if that time has passed).
//   doc_expiry - a document (licence, insurance, passport ...) expiring in
//                the next 30 days. Yes = a one-off reminder a week before
//                (or tomorrow, if that is sooner).
//   habit_*    - T31 habits, unchanged (src/lib/habit-offers.js).
//
// A "yes" only ever creates a REMINDER - nothing is paid, sent or shared.
// QuietKeep's own plan payments (Razorpay rows in the same table) are never
// offered: only rows the person added themselves.

import { habitOfferCandidates, offerQuestion as habitQuestion } from './habit-offers.js';
import { TZ_OFFSET_MIN } from './offer-learning.js';

const DAY = 864e5;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const L2 = (lang) => (['te', 'hi'].includes(String(lang || '').slice(0, 2)) ? String(lang).slice(0, 2) : 'en');

/** India-time calendar date of `now` as YYYY-MM-DD. */
export function todayIST(now = new Date()) {
  return new Date(now.getTime() + TZ_OFFSET_MIN * 60000).toISOString().slice(0, 10);
}

/** Whole days from today (India) to a YYYY-MM-DD date. NaN when unreadable. */
export function daysUntil(dateStr, now = new Date()) {
  const d = Date.parse(`${String(dateStr || '').slice(0, 10)}T00:00:00Z`);
  const t = Date.parse(`${todayIST(now)}T00:00:00Z`);
  return Number.isNaN(d) ? NaN : Math.round((d - t) / DAY);
}

/** 9:00 India time on a YYYY-MM-DD date; if that is less than 15 minutes away (or past), one hour from now. */
export function remindAt(dateStr, now = new Date()) {
  const nine = Date.parse(`${String(dateStr).slice(0, 10)}T09:00:00Z`) - TZ_OFFSET_MIN * 60000;
  if (!Number.isNaN(nine) && nine > now.getTime() + 15 * 60000) return new Date(nine);
  return new Date(Math.ceil((now.getTime() + 60 * 60000) / (5 * 60000)) * 5 * 60000);
}

function shortDate(dateStr) {
  const [, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[(m || 1) - 1]}`;
}

function whenWords(days, dateStr, lang) {
  const L = L2(lang);
  if (days === 0) return L === 'te' ? 'ఈరోజు' : L === 'hi' ? 'आज' : 'today';
  if (days === 1) return L === 'te' ? 'రేపు' : L === 'hi' ? 'कल' : 'tomorrow';
  return L === 'te' ? `${shortDate(dateStr)}న` : L === 'hi' ? `${shortDate(dateStr)} को` : `on ${shortDate(dateStr)}`;
}

const money = (amount) => (Number(amount) > 0 ? `₹${Math.round(Number(amount)).toLocaleString('en-IN')}` : '');
const clip = (s, n = 40) => String(s || '').trim().slice(0, n);

/** Rows the person added (not QuietKeep's own plan payments). */
export function isPersonalBill(row) {
  return !!row && row.is_active !== false && !row.razorpay_subscription_id && !row.razorpay_order_id && !row.plan_id && !!row.next_due && !!clip(row.name);
}

/** Bills/subscriptions due today .. in 3 days, that have no reminder yet. */
export function billCandidates(rows, existingReminderTexts = [], now = new Date()) {
  const have = (existingReminderTexts || []).map((t) => String(t || '').toLowerCase());
  const out = [];
  for (const r of rows || []) {
    if (!isPersonalBill(r)) continue;
    const days = daysUntil(r.next_due, now);
    if (!(days >= 0 && days <= 3)) continue;
    const name = clip(r.name);
    if (have.some((t) => t.includes(name.toLowerCase()))) continue;   // already has a reminder
    const due = String(r.next_due).slice(0, 10);
    const amt = money(r.amount);
    out.push({
      id: `bill:${r.id}:${due}`, key: `bill:${r.id}:${due}`, type: 'bill_due',
      confidence: days <= 1 ? 0.9 : 0.75,
      plan: { text: `Pay ${name}${amt ? ` (${amt})` : ''}`, at: remindAt(due, now).toISOString() },
      question: (lang) => {
        const L = L2(lang); const w = whenWords(days, due, L);
        const at9 = days === 0 && remindAt(due, now).getTime() - now.getTime() <= 65 * 60000;
        if (L === 'te') return `${name}${amt ? ` ${amt}` : ''} చెల్లింపు ${w} ఉంది. ${at9 ? 'ఒక గంటలో' : `${w} ఉదయం 9 గంటలకు`} గుర్తు చేయనా?`;
        if (L === 'hi') return `${name}${amt ? ` ${amt}` : ''} का भुगतान ${w} है। ${at9 ? 'एक घंटे में' : `${w} सुबह 9 बजे`} याद दिलाऊँ?`;
        return `Your ${name}${amt ? ` payment of ${amt}` : ' payment'} is due ${w}. Shall I remind you ${at9 ? 'in an hour' : `${w === 'today' ? 'at 9 am' : `${w} at 9 am`}`}?`;
      },
    });
  }
  return out;
}

/** Documents expiring today .. in 30 days. */
export function docCandidates(rows, now = new Date()) {
  const out = [];
  for (const r of rows || []) {
    if (!r?.id || !r.expiry_date) continue;
    const days = daysUntil(r.expiry_date, now);
    if (!(days >= 0 && days <= 30)) continue;
    const name = clip(r.title || r.doc_name || r.name || r.doc_type || 'document');
    const exp = String(r.expiry_date).slice(0, 10);
    const remindDay = days > 8 ? new Date(Date.parse(`${exp}T00:00:00Z`) - 7 * DAY).toISOString().slice(0, 10)
      : new Date(Date.parse(`${todayIST(now)}T00:00:00Z`) + (days >= 1 ? DAY : 0)).toISOString().slice(0, 10);
    const rd = daysUntil(remindDay, now);
    out.push({
      id: `doc:${r.id}:${exp}`, key: `doc:${r.id}:${exp}`, type: 'doc_expiry',
      confidence: days <= 7 ? 0.85 : 0.7,
      plan: { text: `Renew ${name} (expires ${shortDate(exp)})`, at: remindAt(remindDay, now).toISOString() },
      question: (lang) => {
        const L = L2(lang); const w = whenWords(days, exp, L); const rw = whenWords(rd, remindDay, L);
        if (L === 'te') return `మీ ${name} ${w} గడువు ముగుస్తుంది. రిన్యూ చేయడానికి ${rw} గుర్తు చేయనా?`;
        if (L === 'hi') return `आपका ${name} ${w} समाप्त हो रहा है। रिन्यू करने के लिए ${rw} याद दिलाऊँ?`;
        return `Your ${name} expires ${w}. Shall I remind you ${rw} to renew it?`;
      },
    });
  }
  return out;
}

/** T31 habits as candidates of the T34 kinds habit_call / habit_action. */
export function habitCandidates(habits, mode, now = new Date()) {
  return habitOfferCandidates(habits, mode, now).map((h) => ({
    id: h.id, key: `habit:${h.id}`, type: h.kind === 'call' ? 'habit_call' : 'habit_action',
    confidence: Number(h.confidence) || 0, habit: h, once: false,
    question: (lang) => habitQuestion(h, lang),
  }));
}

/** What kind an offer id belongs to (the answer only carries the id). */
export function typeOfOfferId(id, habits = []) {
  const s = String(id || '');
  if (s.startsWith('bill:')) return 'bill_due';
  if (s.startsWith('doc:')) return 'doc_expiry';
  const h = (habits || []).find((x) => x?.id === s);
  if (h) return h.kind === 'call' ? 'habit_call' : 'habit_action';
  return null;
}

/** Create a one-off reminder for a bill/doc "yes". Returns its id or null. */
export async function createOneOffReminder(db, userId, plan) {
  if (!db || !userId || !plan?.text || !plan?.at) return null;
  try {
    const id = globalThis.crypto?.randomUUID?.();
    const { data, error } = await db.from('reminders').insert({
      ...(id ? { id } : {}),
      user_id: userId,
      reminder_text: plan.text,
      title: plan.text,
      scheduled_for: plan.at,
      recurrence: 'none',
      is_active: true,
      space_type: 'personal',
    }).select('id').maybeSingle();
    if (error) return null;
    return data?.id || id || null;
  } catch {
    return null;
  }
}

/** The line after an answer. After repeated no's she says she will ask less. */
export function answerLineFor(answer, lang, { resting = false, off = false } = {}) {
  const L = L2(lang);
  if (answer === 'yes') return L === 'te' ? 'సరే, అలాగే గుర్తు చేస్తాను.' : L === 'hi' ? 'ठीक है, याद दिलाया जाएगा।' : 'Done — I\'ll remind you.';
  if (off) return L === 'te' ? 'సరే, ఇలాంటివి ఇక అడగను.' : L === 'hi' ? 'ठीक है, ऐसी बातें अब नहीं पूछूँगी।' : 'Okay, I\'ll stop offering this kind of help.';
  if (resting) return L === 'te' ? 'సరే, ఇలాంటివి కొంత కాలం అడగను.' : L === 'hi' ? 'ठीक है, कुछ समय तक ऐसा नहीं पूछूँगी।' : 'Okay, I\'ll ask about this less often.';
  return L === 'te' ? 'సరే, మళ్ళీ అడగను.' : L === 'hi' ? 'ठीक है, फिर नहीं पूछूँगी।' : 'Okay, I won\'t ask again.';
}
