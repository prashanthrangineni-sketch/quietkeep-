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
// An alert counts for an order placed up to 10 minutes after it (clocks and
// slow pages) and up to 6 hours before it (the owner looks later).
const BEFORE_ORDER_MS = 10 * 60 * 1000;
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
const NOT_A_PAYMENT = /\b(?:request(?:ed|s)?|collect|failed|failure|declined|unsuccessful|reversed|will\s+not\s+be\s+credited|not\s+credited|pending|cash\s*back|refund(?:ed)?|reward|won|offer|bill|due|statement|loan|credit\s+line|pre-?approved|instant\s+credit|credit\s+card|emi|limit)\b/i;

// "Avl bal INR 12,345.00" is a balance, not the payment. Taken out before the
// amount is read, wherever it sits in the text.
const BALANCE = /(?:\b(?:avl|avail|available|a\/c|acct|total|closing|clear)\.?\s*)?\bbal(?:ance)?\.?\s*(?:is\s*)?[:\-]?\s*(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d{1,2})?/gi;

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
    const p = parseUpiSms(text.replace(BALANCE, ' '));
    if (!p.isPayment || p.direction !== 'credit' || !(p.amount > 0)) continue;
    out.push({
      key: `${a.app || ''}|${at}|${p.amount}`,
      amount: p.amount,
      party: p.party || '',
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
 * be: same amount, close in time, and no other waiting order with that amount
 * in the same window. Repeat alerts of one payment count once. Two ₹450 orders and one ₹450 alert show nothing, because
 * a guess here would tell the owner the wrong customer had paid.
 *
 * @param {Array<{id:string,total:number,createdAt:string}>} orders
 * @param {Array} credits from creditsFromAlerts / mergeCredits
 * @returns {Map<string, object>} order id -> credit
 */
export function matchCredits(orders, credits) {
  const matched = new Map();
  const usedCredits = new Set();
  const list = (orders || [])
    .map((o) => ({ ...o, t: Date.parse(o?.createdAt || '') }))
    .filter((o) => o.id && Number.isFinite(o.t));

  for (const c of onePerPayment(credits)) {
    if (usedCredits.has(c.key)) continue;
    // Every waiting order this alert could belong to, matched or not: an order
    // that already has an alert is still a ₹450 order, so a second ₹450 alert
    // that fits it and another order is ambiguous and shows nothing.
    const fits = list.filter((o) => sameMoney(o.total, c.amount)
      && c.at >= o.t - BEFORE_ORDER_MS
      && c.at <= o.t + AFTER_ORDER_MS);
    if (fits.length !== 1 || matched.has(fits[0].id)) continue;
    matched.set(fits[0].id, c);
    usedCredits.add(c.key);
  }
  return matched;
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
