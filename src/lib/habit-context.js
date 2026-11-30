// src/lib/habit-context.js
// T33 (30 Nov 2026): Aaria uses what she learned about the person in the turn itself.
//
// First use, and the safest one: when a spoken name matches several contacts ("call
// Ravi" and there are three Ravis), the one the person usually calls at this time of
// day is put first and named - "Usually it's Ravi Kumar." She STILL asks: a learned
// habit orders the question, it never dials on its own. Money, location sharing and
// unknown numbers keep their fingerprint rules; nothing here touches them.
//
// What counts as "usual": a call habit the person approved, or one Aaria is fairly sure
// of (same bar as offering help, OFFER_AT). A "no" or "forget" is never used again.
// Pure functions, no model, no network, no new spend.

const TZ_OFFSET_MIN = 330; // India
const SURE_ENOUGH = 0.6;   // tau-profile OFFER_AT

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function usable(h) {
  if (!h || h.kind !== 'call' || !h.name) return false;
  if (h.status === 'declined' || h.status === 'forgotten') return false;
  return h.status === 'confirmed' || (h.confidence || 0) >= SURE_ENOUGH;
}

/** Hours between two clock hours, across midnight (23 and 1 are 2 apart). */
const hourGap = (a, b) => { const d = Math.abs(a - b) % 24; return Math.min(d, 24 - d); };

/**
 * The candidate the person usually calls, or null.
 * candidates: [{ id, name, phone }]; habits: the profile's habit list.
 */
export function usualContact(habits, candidates, now = new Date()) {
  const list = (candidates || []).filter((c) => c && c.name);
  if (list.length < 2) return null;
  const hour = new Date(now.getTime() + TZ_OFFSET_MIN * 60000).getUTCHours();
  let best = null;
  for (const h of (habits || []).filter(usable)) {
    const matches = list.filter((c) => norm(c.name) === norm(h.name));
    if (matches.length !== 1) continue; // two contacts with that exact name: the habit can't tell them apart
    const near = Number.isInteger(h.hour) ? hourGap(h.hour, hour) <= 2 : false;
    const score = (h.status === 'confirmed' ? 1 : 0) + (near ? 1 : 0) + (h.confidence || 0);
    if (!best || score > best.score) best = { contact: matches[0], score };
  }
  return best ? best.contact : null;
}

/** The same list with the usual contact first (order of the rest unchanged). */
export function usualFirst(candidates, usual) {
  if (!usual) return candidates;
  return [usual, ...(candidates || []).filter((c) => c !== usual)];
}

/** One short line in the language spoken. */
export function usualLine(name, lang = 'en') {
  const L = String(lang || 'en').toLowerCase().split(/[-_]/)[0];
  if (L === 'te') return `సాధారణంగా ${name}కి చేస్తారు.`;
  if (L === 'hi') return `आप अक्सर ${name} को कॉल करते हैं।`;
  return `Usually it's ${name}.`;
}
