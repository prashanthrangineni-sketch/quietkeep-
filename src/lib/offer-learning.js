// src/lib/offer-learning.js
// T34 (3 Dec 2026): Aaria offers help whenever she is sure, and learns from
// the person's yes / no.
//
// T31 (#267) taught her to offer ONE kind of help: a habit she noticed. T34
// adds more kinds (bills due, documents about to expire - src/lib/offer-sources.js)
// and makes every kind learn:
//
//   * Per person, per KIND of offer, she counts yes, no and "ignored" (they
//     talked about something else). The acceptance rate (with a gentle prior,
//     so one answer never swings it) raises or lowers how sure she must be.
//   * Repeated no = she backs off: two no's in a row rest that kind for a
//     week, then 2 weeks, 4 weeks ... ; five in a row switch it off until the
//     person turns it back on in "What Aaria learned".
//   * Three ignores in a row rest that kind for 3 days.
//   * Quiet hours (default 10 pm - 7 am, India time; the person can change or
//     switch them off): she never starts an offer then.
//   * At most one offer every 45 minutes, so "whenever she is sure" never
//     becomes nagging. There is still no fixed daily limit (founder, 22 Nov).
//
// Everything here is pure: state in, state out. The route stores the state in
// user_settings.settings.aaria_offers (no new table, no migration).
//
// Safety never changes here: offers only ever create REMINDERS.

export const TZ_OFFSET_MIN = 330;               // India
export const MIN_GAP_MS = 45 * 60 * 1000;       // between two offers
export const OFFER_FLOOR = 0.6;                 // the same "sure enough" bar as T29 (OFFER_AT)
export const REST_AFTER_NO = 2;                 // no's in a row before a kind rests
export const OFF_AFTER_NO = 5;                  // no's in a row before a kind is switched off
export const REST_BASE_DAYS = 7;
export const REST_MAX_DAYS = 60;
export const IGNORE_REST_AFTER = 3;
export const IGNORE_REST_DAYS = 3;
export const ASKED_KEEP = 100;                  // remembered offer keys (oldest dropped)
export const DEFAULT_QUIET = Object.freeze({ on: true, start: 22, end: 7 });

/** The kinds of help Aaria can offer, with the plain name shown on the page. */
export const OFFER_TYPES = Object.freeze({
  habit_call: 'Reminding you to call people you usually call',
  habit_action: 'Reminders for your daily routines',
  bill_due: 'Bills and subscriptions that are due',
  doc_expiry: 'Documents that are about to expire',
});
export const OFFER_TYPE_IDS = Object.keys(OFFER_TYPES);

const DAY = 864e5;
const hourOk = (h) => Number.isInteger(h) && h >= 0 && h <= 23;
const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0);
const iso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);

function cleanStats(s) {
  const o = s && typeof s === 'object' ? s : {};
  return {
    shown: num(o.shown), yes: num(o.yes), no: num(o.no), ignored: num(o.ignored),
    no_streak: num(o.no_streak), ignore_streak: num(o.ignore_streak),
    rest_until: iso(o.rest_until), off: o.off === true, off_reason: typeof o.off_reason === 'string' ? o.off_reason : null,
    last_answer: ['yes', 'no', 'ignored'].includes(o.last_answer) ? o.last_answer : null,
    last_answer_at: iso(o.last_answer_at),
  };
}

/** Normalised state from whatever is stored (missing, partial or old). */
export function offerState(settings) {
  const raw = settings?.aaria_offers && typeof settings.aaria_offers === 'object' ? settings.aaria_offers : {};
  const q = raw.quiet && typeof raw.quiet === 'object' ? raw.quiet : {};
  const types = {};
  for (const t of OFFER_TYPE_IDS) types[t] = cleanStats(raw.types?.[t]);
  const asked = {};
  if (raw.asked && typeof raw.asked === 'object') {
    for (const [k, v] of Object.entries(raw.asked)) if (typeof k === 'string' && k.length <= 120 && iso(v)) asked[k] = v;
  }
  return {
    quiet: {
      on: q.on === undefined ? DEFAULT_QUIET.on : q.on === true,
      start: hourOk(q.start) ? q.start : DEFAULT_QUIET.start,
      end: hourOk(q.end) ? q.end : DEFAULT_QUIET.end,
    },
    types,
    asked,
    last_offer_at: iso(raw.last_offer_at),
  };
}

/** Yes-rate with a prior of one yes and one no: 0.5 before any answer. Ignores count half. */
export function acceptanceRate(stats) {
  const s = cleanStats(stats);
  return (s.yes + 1) / (s.yes + s.no + 0.5 * s.ignored + 2);
}

/** 'on', 'resting' (until a date) or 'off' (switched off after repeated no, or by the person). */
export function typeStatus(stats, now = new Date()) {
  const s = cleanStats(stats);
  if (s.off) return { state: 'off', until: null, reason: s.off_reason };
  if (s.rest_until && Date.parse(s.rest_until) > now.getTime()) return { state: 'resting', until: s.rest_until, reason: null };
  return { state: 'on', until: null, reason: null };
}

/** India-time hour of `now`. */
export function localHour(now = new Date()) {
  return new Date(now.getTime() + TZ_OFFSET_MIN * 60000).getUTCHours();
}

/** True inside quiet hours (start inclusive, end exclusive; may cross midnight). */
export function inQuietHours(quiet, now = new Date()) {
  const q = quiet || DEFAULT_QUIET;
  if (!q.on || q.start === q.end) return false;
  const h = localHour(now);
  return q.start < q.end ? (h >= q.start && h < q.end) : (h >= q.start || h < q.end);
}

/** How sure she is about this offer for this person: base confidence x what they told her before. */
export function scoreOffer(candidate, stats) {
  const base = Math.max(0, Math.min(1, Number(candidate?.confidence) || 0));
  return Math.round(base * (0.6 + 0.8 * acceptanceRate(stats)) * 1000) / 1000;
}

/**
 * The one offer worth making now, or null with the reason.
 * candidates: [{ id, type, key, confidence, ... }] from offer-sources.js.
 */
export function chooseOffer(candidates, state, now = new Date()) {
  const st = state || offerState({});
  if (inQuietHours(st.quiet, now)) return { pick: null, reason: 'quiet_hours' };
  if (st.last_offer_at && now.getTime() - Date.parse(st.last_offer_at) < MIN_GAP_MS) return { pick: null, reason: 'too_soon' };
  const scored = (candidates || [])
    .filter((c) => c && OFFER_TYPES[c.type] && c.id && c.key)
    .filter((c) => typeStatus(st.types[c.type], now).state === 'on')
    .filter((c) => c.once === false || !st.asked[c.key])   // habits keep their own one-week rule (T31)
    .map((c) => ({ ...c, score: scoreOffer(c, st.types[c.type]) }))
    .filter((c) => c.score >= OFFER_FLOOR)
    .sort((a, b) => b.score - a.score);
  return scored.length ? { pick: scored[0], reason: null } : { pick: null, reason: 'nothing_sure' };
}

function pruneAsked(asked) {
  const entries = Object.entries(asked).sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]));
  return Object.fromEntries(entries.slice(0, ASKED_KEEP));
}

/** She made this offer: count it, remember its key (never asked twice), start the gap. */
export function markShown(state, candidate, now = new Date()) {
  const st = state || offerState({});
  const at = now.toISOString();
  const s = cleanStats(st.types[candidate.type]);
  return {
    ...st,
    types: { ...st.types, [candidate.type]: { ...s, shown: s.shown + 1 } },
    asked: candidate.once === false ? st.asked : pruneAsked({ ...st.asked, [candidate.key]: at }),
    last_offer_at: at,
  };
}

/** Learn from the answer: 'yes', 'no' or 'ignored'. */
export function recordAnswer(state, type, answer, now = new Date()) {
  const st = state || offerState({});
  if (!OFFER_TYPES[type] || !['yes', 'no', 'ignored'].includes(answer)) return st;
  const s = cleanStats(st.types[type]);
  const at = now.toISOString();
  let next;
  if (answer === 'yes') {
    next = { ...s, yes: s.yes + 1, no_streak: 0, ignore_streak: 0, rest_until: null };
  } else if (answer === 'no') {
    const streak = s.no_streak + 1;
    next = { ...s, no: s.no + 1, no_streak: streak, ignore_streak: 0 };
    if (streak >= OFF_AFTER_NO) {
      next.off = true; next.off_reason = 'said_no'; next.rest_until = null;
    } else if (streak >= REST_AFTER_NO) {
      const days = Math.min(REST_MAX_DAYS, REST_BASE_DAYS * 2 ** (streak - REST_AFTER_NO));
      next.rest_until = new Date(now.getTime() + days * DAY).toISOString();
    }
  } else {
    const streak = s.ignore_streak + 1;
    next = { ...s, ignored: s.ignored + 1, ignore_streak: streak };
    if (streak >= IGNORE_REST_AFTER) {
      next.rest_until = new Date(now.getTime() + IGNORE_REST_DAYS * DAY).toISOString();
      next.ignore_streak = 0;
    }
  }
  next.last_answer = answer;
  next.last_answer_at = at;
  return { ...st, types: { ...st.types, [type]: next } };
}

/** The person switches a kind of offer on or off on the page. On = a fresh start for that kind. */
export function setTypeOn(state, type, on) {
  const st = state || offerState({});
  if (!OFFER_TYPES[type]) return st;
  const s = cleanStats(st.types[type]);
  const next = on
    ? { ...s, off: false, off_reason: null, rest_until: null, no_streak: 0, ignore_streak: 0 }
    : { ...s, off: true, off_reason: 'person' };
  return { ...st, types: { ...st.types, [type]: next } };
}

/** The person changes quiet hours. Invalid values are refused (null). */
export function setQuiet(state, quiet) {
  const st = state || offerState({});
  if (!quiet || typeof quiet !== 'object') return null;
  const q = { ...st.quiet };
  if (quiet.on !== undefined) { if (typeof quiet.on !== 'boolean') return null; q.on = quiet.on; }
  if (quiet.start !== undefined) { if (!hourOk(quiet.start)) return null; q.start = quiet.start; }
  if (quiet.end !== undefined) { if (!hourOk(quiet.end)) return null; q.end = quiet.end; }
  return { ...st, quiet: q };
}

/** Stored form (what goes into user_settings.settings.aaria_offers). */
export function toStored(state) {
  const st = state || offerState({});
  return { quiet: st.quiet, types: st.types, asked: st.asked, last_offer_at: st.last_offer_at };
}

/** What the "What Aaria learned" page shows. */
export function offerView(state, now = new Date()) {
  const st = state || offerState({});
  return {
    quiet: st.quiet,
    types: OFFER_TYPE_IDS.map((t) => {
      const s = st.types[t];
      const status = typeStatus(s, now);
      return {
        type: t, label: OFFER_TYPES[t],
        yes: s.yes, no: s.no, ignored: s.ignored, shown: s.shown,
        rate: s.yes + s.no + s.ignored ? Math.round((s.yes / (s.yes + s.no + s.ignored)) * 100) : null,
        state: status.state, until: status.until, reason: status.reason,
      };
    }),
  };
}
