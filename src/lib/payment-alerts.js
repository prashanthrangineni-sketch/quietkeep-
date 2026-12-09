// src/lib/payment-alerts.js
// ─────────────────────────────────────────────────────────────────────────────
// Shop payments, option B (D10-B, 10 Dec 2026): "money seen on this phone".
//
// Option A shows the shop a UPI order waiting for "Received". The owner still
// has to open their payment app to check the money came. With option B the
// phone keeps the payment apps' own alerts (PaymentNotificationListener.java)
// and the waiting-orders card lists the money that came in during the last
// few hours: "₹450 · Ramesh Kumar · PhonePe, 4:02 pm". The owner looks at
// the list and the order, and taps Received.
//
// What it does NOT do: say which order a payment was for, or mark anything
// paid. Without a reference the customer types, an alert cannot be tied to an
// order safely (three independent checks found shared surnames, family members
// paying, late bank SMS and counter payments all giving wrong guesses). So the
// card shows facts only. The alerts never leave the phone.
//
// Plain functions only, so the tests can run them directly.
// ─────────────────────────────────────────────────────────────────────────────

import { parseUpiSms } from './upi-sms.js';

export const KEEP_MS = 48 * 3600 * 1000;
const APP_NAMES = {
  'com.phonepe.app': 'PhonePe',
  'net.one97.paytm': 'Paytm',
  'com.google.android.apps.nfc.phone': 'Google Pay',
  'com.google.android.apps.nbu.paisa.user': 'Google Pay',
  'in.org.npci.upiapp': 'BHIM',
  'com.dreamplug.androidapp': 'CRED',
  'in.amazon.mShop.android.shopping': 'Amazon Pay',
  'com.mobikwik_new': 'MobiKwik',
  'com.freecharge.android': 'Freecharge',
};

// Alerts that mention money coming but are NOT a customer's payment. A
// collect request ("Ramesh sent you a request for ₹450") is the classic UPI
// scam: it must never look like a payment. Found by the independent check,
// 10 Dec 2026.
const NOT_A_PAYMENT = /\b(?:request(?:ed|s)?|collect|failed|failure|declined|unsuccessful|revers(?:ed|al)|credited\s+back|will\s+not\s+be\s+credited|not\s+credited|pending|cash\s*back|refund(?:ed)?|reward|won|win|scratch|offer|instantly|bill\s+(?:of|payment|due|amount|generated|is)|(?:your|card|electricity|mobile|postpaid)\s+bill|due|statement|loan|credit\s+line|pre-?approved|instant\s+credit|credit\s+card|emi|credit\s+limit|mistake|interest|self\s+transfer|own\s+account|top-?up|add(?:ed)?\s+money|money\s+added|wallet|remind(?:er)?|last\s+(?:month|week|year)|ago|from\s+you|by\s+you|send\s+.{0,20}\bback|yesterday|tomorrow|summary|this\s+(?:month|week)|passbook|will\s+be|awaiting|processing|on\s+hold|gift\s*card|gold|debit(?:ed)?)\b/i;

// WHO PAID. A customer's payment names the payer: "Received ₹450 from Ramesh",
// "Ramesh Kumar paid you ₹450", "from VPA ramesh@ybl". Money that names no one
// (interest, a reversal, a top-up from "your HDFC account", "credited by
// mistake") is not shown against any order. A bank alert with no payer name
// is missed too - the owner checks the app, as before - because a miss is
// safe and a wrong "seen" is not.
const NOT_A_PAYER = /^(?:you|your|ur|my|self|own|the|a\/?c\b|acct|account|wallet|bank|upi|imps|neft|rtgs|vpa|rs|inr|mistake|cash|atm|cdm|interest)\b|\b(?:a\/c|account|wallet|bank\b)/i;

function cleanPayer(raw) {
  const p = String(raw || '')
    .replace(/\s+(?:on|via|ref|dated|through|using|in|into|to|for|has|is|at|upi|towards)\b.*$/i, '')
    .replace(/[.,;:!|]+.*$/, '')
    .trim();
  if (p.length < 2 || NOT_A_PAYER.test(p)) return '';
  return p;
}

/** The payer's UPI ID or name, or '' when the alert names no one. */
export function payerOf(text) {
  const t = String(text || '');
  const vpa = t.match(/\b([a-z0-9][a-z0-9._-]{1,}@[a-z]{2,})\b/i);
  if (vpa) return vpa[1];
  const tries = [
    /^\s*(?:[^:|]{0,30}[:|]\s*)?([A-Za-z][A-Za-z .'-]{1,40}?)\s+(?:has\s+)?(?:paid|sent|transferred)\s+(?:to\s+)?you\b/i,
    /\b(?:sent|paid)\s+to\s+you\s+by\s+([A-Za-z][A-Za-z .'-]{1,40})/i,
    /\breceived\s+from\s+([A-Za-z][A-Za-z .'-]{1,40})/i,
    /\bfrom\s+([A-Za-z][A-Za-z .'-]{1,40})/i,
    /\bUPI\/P2[AM]\/\d+\/([A-Za-z][A-Za-z .'-]{1,40}?)(?:\s*[-/]|$)/i,          // bank: UPI/P2M/ref/NAME
  ];
  for (const re of tries) {
    const m = t.match(re);
    const who = m && cleanPayer(m[1]);
    if (who) return who;
  }
  return '';
}

// "Avl bal INR 12,345.00" is a balance, not the payment. Taken out before the
// amount is read, wherever it sits in the text.
const BALANCE = /(?:(?:\b(?:avl|avail|available|a\/c|acct|total|closing|clear)\.?\s*)?\bbal(?:ance)?|\blimit\s*(?:left|remaining|available)?)\.?\s*(?:is\s*)?[:\-]?\s*(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d{1,2})?/gi;

// One payment often raises two or three alerts (PhonePe, then the bank app,
// then the same alert again). Same amount within this time = one payment.
const SAME_PAYMENT_MS = 15 * 60 * 1000;

export function appName(pkg) {
  return APP_NAMES[pkg] || 'bank app';
}

/**
 * Money that came IN, from the raw alerts the phone kept.
 * @param {Array<{app:string,text:string,at:number}>} alerts
 */
export function creditsFromAlerts(alerts) {
  const out = [];
  for (const a of Array.isArray(alerts) ? alerts : []) {
    const at = Number(a?.at);
    const text = String(a?.text || '');
    if (!text || !Number.isFinite(at)) continue;
    if (NOT_A_PAYMENT.test(text)) continue;
    const clean = text.replace(BALANCE, ' ');
    // "Total collection today ₹450. Received ₹50 from Ramesh": two figures,
    // and no safe way to know which one was paid. Left out.
    const figures = new Set((clean.match(/(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?/gi) || [])
      .map((f) => Number(f.replace(/[^\d.]/g, '').replace(/^\./, ''))));
    if (figures.size > 1) continue;
    const p = parseUpiSms(clean);
    if (!p.isPayment || p.direction !== 'credit' || !(p.amount > 0)) continue;
    const payer = payerOf(text);
    if (!payer) continue;
    out.push({
      key: `${a.app || ''}|${at}|${p.amount}`,
      amount: p.amount,
      party: payer,
      app: a.app || '',
      appName: appName(a.app),
      at,
    });
  }
  return out;
}

/** Old and new credits together: no repeats, nothing older than two days. */
export function mergeCredits(old, fresh, nowMs = Date.now()) {
  const byKey = new Map();
  for (const c of [...(old || []), ...(fresh || [])]) {
    if (!c?.key || !(nowMs - c.at < KEEP_MS)) continue;
    byKey.set(c.key, c);
  }
  const sorted = [...byKey.values()].sort((a, b) => a.at - b.at);
  return onePerPayment(sorted);
}

const sameMoney = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
const samePayer = (a, b) => String(a || '').toLowerCase().replace(/[^a-z0-9@]/g, '') === String(b || '').toLowerCase().replace(/[^a-z0-9@]/g, '');

/**
 * One payment often raises two or three alerts: PhonePe, then the bank app,
 * or the same alert twice. Same amount within 15 minutes, from another app or
 * from the same payer, is the same payment (the first alert kept). Two
 * different people paying ₹450 in the same app are both kept.
 */
export function onePerPayment(credits) {
  const out = [];
  for (const c of [...(credits || [])].sort((a, b) => a.at - b.at)) {
    const twin = out.find((k) => sameMoney(k.amount, c.amount) && c.at - k.at < SAME_PAYMENT_MS
      && (k.app !== c.app || samePayer(k.party, c.party)));
    if (!twin) out.push(c);
  }
  return out;
}

export const RECENT_MS = 6 * 3600 * 1000;

/** The money that came in during the last six hours, newest first. */
export function recentMoney(credits, nowMs = Date.now(), max = 8) {
  return onePerPayment((credits || []).filter((c) => c && nowMs - c.at < RECENT_MS && c.at <= nowMs + 60000))
    .sort((a, b) => b.at - a.at)
    .slice(0, max);
}

function clock(at, lang) {
  try {
    const loc = lang === 'hi' ? 'hi-IN' : lang === 'te' ? 'te-IN' : 'en-IN';
    return new Date(at).toLocaleTimeString(loc, { hour: 'numeric', minute: '2-digit' });
  } catch { return ''; }
}

export const PAYMENT_ALERT_WORDS = {
  en: {
    heading: 'Money that came in on this phone (last 6 hours)',
    line: (app, at, lang) => `${app}, ${clock(at, lang)}`,
    note: 'Check it is this customer\'s money before you tap Received.',
    none: 'No money seen in the last 6 hours.',
    turnOnText: 'QuietKeep can show the money your payment apps say came in, next to these orders. The alerts stay on this phone.',
    turnOn: 'Turn on',
  },
  hi: {
    heading: 'इस फ़ोन पर आए पैसे (पिछले 6 घंटे)',
    line: (app, at, lang) => `${app}, ${clock(at, lang)}`,
    note: 'Received दबाने से पहले देख लें कि यह इसी ग्राहक का पैसा है।',
    none: 'पिछले 6 घंटों में कोई पैसा आया नहीं दिखा।',
    turnOnText: 'आपके पेमेंट ऐप जो पैसे आने के अलर्ट देते हैं, QuietKeep उन्हें इन ऑर्डर के पास दिखा सकता है। अलर्ट इसी फ़ोन में रहते हैं।',
    turnOn: 'चालू करें',
  },
  te: {
    heading: 'ఈ ఫోన్‌కు వచ్చిన డబ్బు (గత 6 గంటలు)',
    line: (app, at, lang) => `${app}, ${clock(at, lang)}`,
    note: 'Received నొక్కే ముందు ఇది ఈ కస్టమర్ డబ్బేనా అని చూసుకోండి.',
    none: 'గత 6 గంటల్లో డబ్బు వచ్చినట్టు కనిపించలేదు.',
    turnOnText: 'మీ పేమెంట్ యాప్‌లు చెప్పే వచ్చిన డబ్బును QuietKeep ఈ ఆర్డర్ల పక్కన చూపగలదు. అలర్ట్‌లు ఈ ఫోన్‌లోనే ఉంటాయి.',
    turnOn: 'ఆన్ చేయండి',
  },
};

export function paymentAlertWords(lang) {
  return PAYMENT_ALERT_WORDS[lang] || PAYMENT_ALERT_WORDS.en;
}
