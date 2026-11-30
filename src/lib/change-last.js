// src/lib/change-last.js
// T32 part 2 (30 Nov 2026): "change it to 6" right after a reminder changes THAT reminder.
//
// Before this, "make it 6 pm" a moment after "remind me to call Amma at 5" made a second
// reminder (or a stray note). Now, within five minutes of a reminder being set, a sentence
// that only changes its time or day moves that same reminder.
// Pure functions, no model, no network, no new spend.

export const CHANGE_TTL_MS = 5 * 60 * 1000;
const TZ_OFFSET_MIN = 330; // India

const CUE = /\b(change|make|move|shift|set|push|reschedule|postpone)\s+(it|that|this|the reminder|the time)\b|\binstead\b|మార్చు|మార్చండి|మార్చేయ్|మార్చెయ్|\bmaarchu\b|\bmarchu\b|कर दो|कर दीजिए|कर दें|बदल दो|बदलो|\b(kar do|kardo|badal do)\b/i;

const NEW_THING = /\b(remind|reminder|call|ring|alarm|note|message|meeting|buy|pay)\b|గుర్తు|కాల్|అలారం|నోట్|మీటింగ్|याद|कॉल|अलार्म|नोट|मीटिंग/i;

const EN_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const TE_NUM = { 'ఒకటి': 1, 'ఒంటి': 1, 'రెండు': 2, 'మూడు': 3, 'నాలుగు': 4, 'ఐదు': 5, 'అయిదు': 5, 'ఆరు': 6, 'ఏడు': 7, 'ఎనిమిది': 8, 'తొమ్మిది': 9, 'పది': 10, 'పదకొండు': 11, 'పన్నెండు': 12 };

function dayOffsetOf(t) {
  if (/\bday after tomorrow\b|ఎల్లుండి|परसों|\bellundi\b|\bparson\b/i.test(t)) return 2;
  if (/\btomorrow\b|రేపు|రేపటికి|\brepu\b|कल(?=\s|$)|\bkal\b/i.test(t)) return 1;
  if (/\btoday\b|ఈరోజు|ఈ రోజు|आज|\baaj\b|\beeroju\b/i.test(t)) return 0;
  return null;
}

function meridiemOf(t) {
  if (/\b(am|a\.m\.|morning)\b|ఉదయం|పొద్దున|सुबह|\bsubah\b|\budayam\b/i.test(t)) return 'am';
  if (/\b(pm|p\.m\.|evening|night|afternoon)\b|సాయంత్రం|రాత్రి|మధ్యాహ్నం|शाम|रात|दोपहर|\b(shaam|raat|sayantram|ratri)\b/i.test(t)) return 'pm';
  return null;
}

function clockOf(t) {
  let m = t.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(?:am|pm|a\.m\.|p\.m\.|o'?clock|గంటలకి|గంటలకు|గంటకి|बजे|baje|gantalaku)?\b/i);
  if (m) {
    const hh = +m[1], mm = m[2] ? +m[2] : 0;
    if (hh >= 0 && hh <= 23 && mm < 60) return { hh, mm };
  }
  for (const [w, n] of Object.entries(TE_NUM)) if (t.includes(w)) return { hh: n, mm: 0 };
  m = t.toLowerCase().match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/);
  if (m) return { hh: EN_NUM[m[1]], mm: 0 };
  return null;
}

/** { clock:{hh,mm}|null, day:0|1|2|null, meridiem } when the sentence only changes time/day; else null. */
export function detectChange(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t || t.split(' ').length > 9) return null;
  if (!CUE.test(t)) return null;
  if (NEW_THING.test(t)) return null; // a new reminder, call or alarm - not a change of the last one
  const clock = clockOf(t);
  const day = dayOffsetOf(t);
  if (!clock && day === null) return null;
  return { clock, day, meridiem: meridiemOf(t) };
}

const istParts = (d) => {
  const x = new Date(d.getTime() + TZ_OFFSET_MIN * 60000);
  return { y: x.getUTCFullYear(), mo: x.getUTCMonth(), d: x.getUTCDate(), hh: x.getUTCHours(), mm: x.getUTCMinutes() };
};
const fromIst = (y, mo, d, hh, mm) => new Date(Date.UTC(y, mo, d, hh, mm) - TZ_OFFSET_MIN * 60000);

/** The new time for the reminder, or null when it cannot be worked out safely. */
export function applyChange(originalISO, change, now = new Date()) {
  const orig = new Date(originalISO);
  if (!change || isNaN(orig.getTime())) return null;
  const o = istParts(orig);
  let { y, mo, d } = o;
  if (change.day !== null && change.day !== undefined) {
    const n = istParts(now);
    const base = fromIst(n.y, n.mo, n.d, 12, 0);
    const target = istParts(new Date(base.getTime() + change.day * 864e5));
    ({ y, mo, d } = target);
  }
  let hh = o.hh, mm = o.mm;
  if (change.clock) {
    ({ hh, mm } = change.clock);
    if (hh <= 12) {
      if (change.meridiem === 'am') hh = hh === 12 ? 0 : hh;
      else if (change.meridiem === 'pm') hh = hh === 12 ? 12 : hh + 12;
      else if (hh < 12) {
        // No am/pm said: the reading closer to the reminder's own time ("change it to 6" for 5 pm = 6 pm).
        hh = Math.abs(hh + 12 - o.hh) < Math.abs(hh - o.hh) ? hh + 12 : hh;
      }
    }
  }
  let at = fromIst(y, mo, d, hh, mm);
  if (at.getTime() <= now.getTime()) {
    if (change.day === null || change.day === undefined) at = new Date(at.getTime() + 864e5);
    else return null; // "today at 6" when 6 has passed: ask instead of guessing
  }
  return at;
}

/** What Aaria says after moving it. */
export function changedLine(at, lang = 'en') {
  const p = istParts(at);
  const h12 = p.hh % 12 === 0 ? 12 : p.hh % 12;
  const mm = p.mm ? `:${String(p.mm).padStart(2, '0')}` : '';
  const L = String(lang || 'en').toLowerCase().split(/[-_]/)[0];
  const today = istParts(new Date());
  const dayDiff = Math.round((Date.UTC(p.y, p.mo, p.d) - Date.UTC(today.y, today.mo, today.d)) / 864e5);
  if (L === 'te') {
    const part = p.hh < 12 ? 'ఉదయం' : p.hh < 16 ? 'మధ్యాహ్నం' : p.hh < 20 ? 'సాయంత్రం' : 'రాత్రి';
    const day = dayDiff === 0 ? 'ఈరోజు' : dayDiff === 1 ? 'రేపు' : dayDiff === 2 ? 'ఎల్లుండి' : `${p.d}వ తేదీ`;
    return `సరే, ${day} ${part} ${h12}${mm} గంటలకి మార్చాను.`;
  }
  if (L === 'hi') {
    const part = p.hh < 12 ? 'सुबह' : p.hh < 16 ? 'दोपहर' : p.hh < 20 ? 'शाम' : 'रात';
    const day = dayDiff === 0 ? 'आज' : dayDiff === 1 ? 'कल' : dayDiff === 2 ? 'परसों' : `${p.d} तारीख`;
    return `ठीक है, ${day} ${part} ${h12}${mm} बजे कर दिया।`;
  }
  const day = dayDiff === 0 ? 'today' : dayDiff === 1 ? 'tomorrow' : dayDiff === 2 ? 'the day after tomorrow' : `on the ${p.d}th`;
  return `Done, moved to ${day} at ${h12}${mm} ${p.hh < 12 ? 'am' : 'pm'}.`;
}
