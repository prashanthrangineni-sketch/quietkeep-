// src/lib/payment-alerts.js
// ─────────────────────────────────────────────────────────────────────────────
// Shop payments, option B (D10-B, 10 Dec 2026): "seen in PhonePe".
//
// Option A shows the shop a UPI order waiting for "Received". The owner still
// has to open their payment app to check the money came. With option B the
// phone keeps the payment apps' own alerts (PaymentNotificationListener.java),
// and when one says money came in for the same amount as a waiting order, the
// order shows "₹450 seen in PhonePe, 4:02 pm".
//
// What it does NOT do: mark anything paid. An alert can be faked, mistyped by
// the bank, or be someone else's ₹450; the owner still taps Received. And the
// alerts never leave the phone: they are matched here, in the app.
//
// Plain functions only, so the tests can run them directly.
// ─────────────────────────────────────────────────────────────────────────────

import { parseUpiSms } from './upi-sms.js';

export const KEEP_MS = 48 * 3600 * 1000;
// The customer pays, then taps "I have paid", so the alert usually comes a
// minute or two before the order. An alert counts if it came up to 5 minutes
// before the order, or up to 6 hours after it (the owner looks later). A
// walk-in who paid longer before is not tied to the order.
const BEFORE_ORDER_MS = 5 * 60 * 1000;
const AFTER_ORDER_MS = 6 * 3600 * 1000;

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
const NOT_A_PAYMENT = /\b(?:request(?:ed|s)?|collect|failed|failure|declined|unsuccessful|revers(?:ed|al)|credited\s+back|will\s+not\s+be\s+credited|not\s+credited|pending|cash\s*back|refund(?:ed)?|reward|won|win|scratch|offer|instantly|bill\s+(?:of|payment|due|amount|generated|is)|(?:your|card|electricity|mobile|postpaid)\s+bill|due|statement|loan|credit\s+line|pre-?approved|instant\s+credit|credit\s+card|emi|credit\s+limit|mistake|interest|self\s+transfer|own\s+account|top-?up|add(?:ed)?\s+money|money\s+added|wallet|remind(?:er)?|last\s+(?:month|week|year)|ago|from\s+you|by\s+you|send\s+.{0,20}\bback)\b/i;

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

const words = (s) => String(s || '').toLowerCase().match(/[a-z]{3,}/g) || [];

/**
 * True only when the customer typed a name and the payer's name (or the name
 * part of their UPI ID) shares a word with it: "Ramesh" ordered, "RAMESH
 * KUMAR" paid. No name typed, a payer known only by a phone-number UPI ID, or
 * a different name: false. Without this, any counter payment of the same
 * amount near a waiting order would look like that order's payment.
 */
export function namesAgree(customerName, payer) {
  const c = words(customerName);
  if (!c.length || !payer) return false;
  const local = payer.includes('@') ? payer.split('@')[0] : payer;
  const p = words(local.replace(/[._\-\d]/g, ' '));
  if (!p.length) return false;
  const same = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));
  // In a UPI ID the words run together ("rameshkumar@ybl"): a typed word of 4+
  // letters at the start of it counts.
  const joined = payer.includes('@') ? local.toLowerCase().replace(/[^a-z]/g, '') : '';
  return c.some((w) => p.some((x) => same(w, x)) || (joined && w.length >= 4 && joined.startsWith(w)));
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

/** Alerts for the same amount within 15 minutes are one payment (the first kept). */
export function onePerPayment(credits) {
  const out = [];
  for (const c of [...(credits || [])].sort((a, b) => a.at - b.at)) {
    const twin = out.find((k) => sameMoney(k.amount, c.amount) && c.at - k.at < SAME_PAYMENT_MS);
    if (!twin) out.push(c);
  }
  return out;
}

const sameMoney = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

/**
 * Which waiting order each credit belongs to.
 * A credit is shown against an order only when it is the ONLY order it could
 * be: same amount, close in time, no other waiting order with that amount in
 * the same window, and the payer's name agrees with the name the customer
 * typed. Repeat alerts of one payment count once. Two ₹450 orders and one ₹450
 * alert show nothing, because a guess here would tell the owner the wrong
 * customer had paid.
 *
 * @param {Array<{id:string,total:number,createdAt:string,customerName?:string}>} orders
 * @param {Array} credits from creditsFromAlerts / mergeCredits
 * @param {Set<string>} used credit keys already used up (useUpPaymentFor)
 * @param {Array} done orders already marked Received (same shape as orders)
 * @returns {Map<string, object>} order id -> credit
 */
export function matchCredits(orders, credits, used = new Set(), done = []) {
  const matched = new Map();
  const usedCredits = new Set();
  // Orders already marked Received: an alert that fits one of them (it can
  // come in late, after the tap) belongs to it and to no other order.
  const paid = (done || [])
    .map((o) => ({ ...o, t: Date.parse(o?.createdAt || '') }))
    .filter((o) => Number.isFinite(o.t));
  const fitsOrder = (o, c) => sameMoney(o.total, c.amount)
    && c.at >= o.t - BEFORE_ORDER_MS && c.at <= o.t + AFTER_ORDER_MS;
  const list = (orders || [])
    .map((o) => ({ ...o, t: Date.parse(o?.createdAt || '') }))
    .filter((o) => o.id && Number.isFinite(o.t));

  for (const c of onePerPayment((credits || []).filter((x) => !used.has(x.key)))) {
    if (usedCredits.has(c.key)) continue;
    if (paid.some((o) => fitsOrder(o, c) && namesAgree(o.customerName, c.party))) continue;
    // Every waiting order this alert could belong to, matched or not: an order
    // that already has an alert is still a ₹450 order, so a second ₹450 alert
    // that fits it and another order is ambiguous and shows nothing.
    const fits = list.filter((o) => fitsOrder(o, c));
    if (fits.length !== 1 || matched.has(fits[0].id)) continue;
    if (!namesAgree(fits[0].customerName, c.party)) continue;
    matched.set(fits[0].id, c);
    usedCredits.add(c.key);
  }
  return matched;
}

// Alerts of one payment can straggle in: the bank SMS 40 minutes after PhonePe.
const STRAGGLER_MS = 60 * 60 * 1000;

/**
 * The owner tapped Received on `order`: the payment that paid it is used up,
 * with every alert of it, so it can never be shown against the next order of
 * the same amount. Returns the keys to remember (with the ones already used).
 */
export function useUpPaymentFor(order, credits, used = new Set()) {
  const out = new Set(used);
  const t = Date.parse(order?.createdAt || '');
  if (!Number.isFinite(t)) return out;
  const fit = [...(credits || [])]
    .filter((c) => !out.has(c.key) && sameMoney(c.amount, order.total)
      && c.at >= t - BEFORE_ORDER_MS && c.at <= t + AFTER_ORDER_MS)
    .sort((a, b) => a.at - b.at)[0];
  if (!fit) return out;
  for (const c of credits) {
    if (sameMoney(c.amount, fit.amount) && c.at >= fit.at - SAME_PAYMENT_MS && c.at <= fit.at + STRAGGLER_MS) out.add(c.key);
  }
  return out;
}

function clock(at, lang) {
  try {
    const loc = lang === 'hi' ? 'hi-IN' : lang === 'te' ? 'te-IN' : 'en-IN';
    return new Date(at).toLocaleTimeString(loc, { hour: 'numeric', minute: '2-digit' });
  } catch { return ''; }
}

export const PAYMENT_ALERT_WORDS = {
  en: {
    seen: (app, at, lang) => `Money seen in ${app}, ${clock(at, lang)}`,
    turnOnText: 'QuietKeep can check your payment app alerts for these orders. The alerts stay on this phone.',
    turnOn: 'Turn on',
  },
  hi: {
    seen: (app, at, lang) => `${app} में पैसे आए दिखे, ${clock(at, lang)}`,
    turnOnText: 'QuietKeep इन ऑर्डर के लिए आपके पेमेंट ऐप के अलर्ट देख सकता है। अलर्ट इसी फ़ोन में रहते हैं।',
    turnOn: 'चालू करें',
  },
  te: {
    seen: (app, at, lang) => `${app}లో డబ్బు వచ్చినట్టు కనిపించింది, ${clock(at, lang)}`,
    turnOnText: 'ఈ ఆర్డర్ల కోసం QuietKeep మీ పేమెంట్ యాప్ అలర్ట్‌లు చూడగలదు. అలర్ట్‌లు ఈ ఫోన్‌లోనే ఉంటాయి.',
    turnOn: 'ఆన్ చేయండి',
  },
};

export function paymentAlertWords(lang) {
  return PAYMENT_ALERT_WORDS[lang] || PAYMENT_ALERT_WORDS.en;
}
