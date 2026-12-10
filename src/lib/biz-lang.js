// src/lib/biz-lang.js
// ─────────────────────────────────────────────────────────────────────────────
// QuietKeep Business in English, Telugu and Hindi (7 Dec 2026).
//
// Founder decision: "Telugu and Hindi are needed on the Business screens,
// depending on the customers the shop serves locally."
//
// TWO SEPARATE CHOICES
//   1. The language of the APP, picked by the person using it (owner or staff)
//      in shop set-up and in More > Language. Remembered on the phone and on
//      their account, so it follows them to a new phone.
//   2. The language(s) the shop's CUSTOMERS see: on the public shop page and on
//      bills and messages sent to them. Picked by the shop, one or more of the
//      three, because it depends on who the shop serves locally. The first one
//      in the saved list is the shop's MAIN customer language: bills and
//      messages are written in it, and the shop page opens in it unless the
//      customer's phone is set to Telugu or Hindi and the shop offers that.
//      (Most phones in India are left in English whatever their owner reads,
//      so an English phone is not treated as a wish for English.)
//
// This file is plain logic with no screen code in it, so the tests can run it
// directly. The words themselves live in src/lib/biz-words/{en,te,hi}.js, the
// same "one object per language" pattern src/lib/shop-orders.js uses.
// ─────────────────────────────────────────────────────────────────────────────

import en from './biz-words/en.js';
import te from './biz-words/te.js';
import hi from './biz-words/hi.js';

export const BIZ_LANGS = ['en', 'te', 'hi'];
export const BIZ_LANG_NAMES = { en: 'English', te: 'తెలుగు', hi: 'हिन्दी' };
export const BIZ_WORDS = { en, te, hi };

/** Phone storage: the app language picked on this phone. */
export const BIZ_LANG_KEY = 'qk_biz_lang';
/** Phone storage: 'pending' while a choice has not reached the account yet. */
export const BIZ_LANG_SYNC_KEY = 'qk_biz_lang_sync';
/** Phone storage: the language a customer picked on a shop page. */
export const SHOP_LANG_KEY = 'qk_shop_lang';
/** Field inside user_settings.settings that remembers the choice per user. */
export const BIZ_LANG_SETTINGS_FIELD = 'biz_lang';
/** Column on business_workspaces (see the migration in this pull request). */
export const CUSTOMER_LANGS_COLUMN = 'customer_languages';

const LOCALE_TAG = { en: 'en-IN', te: 'te-IN', hi: 'hi-IN' };

/** 'te-IN', 'TE', 'hi_IN' → 'te' / 'hi' / 'en'; anything else → null. */
export function normalizeBizLang(code) {
  if (typeof code !== 'string') return null;
  const short = code.trim().toLowerCase().split(/[-_]/)[0];
  return BIZ_LANGS.includes(short) ? short : null;
}

/**
 * The phone's own language, but only when it is Telugu or Hindi.
 * `deviceLang` is navigator.language (the first language of the phone).
 */
export function deviceBizLang(deviceLang) {
  const l = normalizeBizLang(deviceLang);
  return l === 'te' || l === 'hi' ? l : null;
}

/**
 * Which language the app shows.
 *   account  what this user saved earlier (wins, it is theirs)
 *   stored   what was last picked on this phone
 *   voice    the Aaria voice language, if Telugu or Hindi
 *   device   the phone's language, if Telugu or Hindi
 * otherwise English.
 */
export function pickBizLang({ account, stored, voice, device } = {}) {
  return (
    normalizeBizLang(account) ||
    normalizeBizLang(stored) ||
    deviceBizLang(voice) ||
    deviceBizLang(device) ||
    'en'
  );
}

function safeGet(storage, key) {
  try { return storage?.getItem?.(key) ?? null; } catch { return null; }
}
function safeSet(storage, key, value) {
  try { storage?.setItem?.(key, value); return true; } catch { return false; }
}

/** The language picked on this phone, or null. */
export function readStoredBizLang(storage) {
  return normalizeBizLang(safeGet(storage, BIZ_LANG_KEY));
}

/** Remember a choice on this phone. Returns the language stored, or null. */
export function storeBizLang(storage, lang, { pending = true } = {}) {
  const l = normalizeBizLang(lang);
  if (!l) return null;
  safeSet(storage, BIZ_LANG_KEY, l);
  safeSet(storage, BIZ_LANG_SYNC_KEY, pending ? 'pending' : 'saved');
  return l;
}

export function hasPendingBizLang(storage) {
  return safeGet(storage, BIZ_LANG_SYNC_KEY) === 'pending';
}

/**
 * Save the choice on the user's account (user_settings.settings.biz_lang),
 * keeping every other setting that is already there.
 */
export async function saveBizLangToAccount(client, userId, lang) {
  const l = normalizeBizLang(lang);
  if (!client || !userId || !l) return { ok: false };
  try {
    const { data: row } = await client
      .from('user_settings').select('settings').eq('user_id', userId).maybeSingle();
    const merged = { ...(row?.settings || {}), [BIZ_LANG_SETTINGS_FIELD]: l };
    const { error } = await client.from('user_settings').upsert(
      { user_id: userId, settings: merged, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
    return { ok: !error };
  } catch {
    return { ok: false };
  }
}

/** The choice saved on the user's account, or null. */
export async function readBizLangFromAccount(client, userId) {
  if (!client || !userId) return null;
  try {
    const { data: row } = await client
      .from('user_settings').select('settings').eq('user_id', userId).maybeSingle();
    return normalizeBizLang(row?.settings?.[BIZ_LANG_SETTINGS_FIELD]);
  } catch {
    return null;
  }
}

/**
 * Bring the phone and the account into line after sign-in.
 *   - a choice made on this phone that has not reached the account yet is sent up
 *   - otherwise the account's choice is adopted on this phone
 * Returns the language to show, or null when nothing was saved anywhere.
 */
export async function syncBizLang({ storage, client, userId }) {
  const stored = readStoredBizLang(storage);
  if (stored && hasPendingBizLang(storage)) {
    const res = await saveBizLangToAccount(client, userId, stored);
    if (res.ok) safeSet(storage, BIZ_LANG_SYNC_KEY, 'saved');
    return stored;
  }
  const account = await readBizLangFromAccount(client, userId);
  if (account) {
    storeBizLang(storage, account, { pending: false });
    return account;
  }
  return stored;
}

// ── customer languages ───────────────────────────────────────────────────────

/**
 * Clean whatever is stored for a shop into a list of the three languages.
 * The order is kept (the first one is the language of bills and messages).
 * Nothing usable → English only, which is how every shop behaves until the
 * database step for this feature has been applied.
 */
export function normalizeCustomerLangs(value) {
  let list = value;
  if (typeof list === 'string') list = list.replace(/[{}"\s]/g, '').split(',');
  if (!Array.isArray(list)) return ['en'];
  const out = [];
  for (const v of list) {
    const l = normalizeBizLang(v);
    if (l && !out.includes(l)) out.push(l);
  }
  return out.length ? out : ['en'];
}

/** The language bills and customer messages are written in. */
export function billLang(customerLangs) {
  return normalizeCustomerLangs(customerLangs)[0];
}

/**
 * Which language a customer sees on the shop page: their own earlier pick if
 * the shop still offers it, else their phone's language if offered, else the
 * shop's first language.
 */
export function pickCustomerLang({ enabled, stored, device } = {}) {
  const list = normalizeCustomerLangs(enabled);
  const s = normalizeBizLang(stored);
  if (s && list.includes(s)) return s;
  const d = normalizeBizLang(device);
  if (d && d !== 'en' && list.includes(d)) return d;
  return list[0];
}

/**
 * Turn a tap on a language chip into the next saved list.
 * At least one language always stays on.
 */
export function toggleCustomerLang(current, lang) {
  const list = normalizeCustomerLangs(current);
  const l = normalizeBizLang(lang);
  if (!l) return list;
  if (list.includes(l)) return list.length > 1 ? list.filter((x) => x !== l) : list;
  return [...list, l];
}

/** Put `lang` first (bills and messages are written in the first language). */
export function setBillLang(current, lang) {
  const list = normalizeCustomerLangs(current);
  const l = normalizeBizLang(lang);
  if (!l) return list;
  return [l, ...list.filter((x) => x !== l)];
}

/** True when the database said the customer_languages column is not there yet. */
export function isMissingCustomerLangsColumn(error) {
  const msg = `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`.toLowerCase();
  const code = String(error?.code || '');
  return (
    msg.includes(CUSTOMER_LANGS_COLUMN) &&
    (code === '42703' || code === 'PGRST204' || msg.includes('does not exist') || msg.includes('could not find'))
  );
}

// ── words ────────────────────────────────────────────────────────────────────

function fill(text, vars) {
  if (!vars || typeof text !== 'string') return text;
  return text.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])));
}

/**
 * The words for one screen in one language.
 *   const t = bizT('te', 'counter');  t('charge', { amount: '₹120' })
 * A word missing in Telugu or Hindi falls back to English, never to a blank.
 */
export function bizT(lang, ns) {
  const l = normalizeBizLang(lang) || 'en';
  const own = BIZ_WORDS[l]?.[ns] || {};
  const base = BIZ_WORDS.en?.[ns] || {};
  const common = BIZ_WORDS[l]?.common || {};
  const commonBase = BIZ_WORDS.en?.common || {};
  return (key, vars) => {
    const text = own[key] ?? base[key] ?? common[key] ?? commonBase[key] ?? key;
    return fill(text, vars);
  };
}

// ── numbers, rupees and dates, the Indian way ────────────────────────────────

/** 123456.5 → "1,23,456.5" (lakh grouping, ordinary digits in every language). */
export function inNumber(n, { decimals } = {}) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  const opts = decimals === undefined
    ? { maximumFractionDigits: 2 }
    : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  return v.toLocaleString('en-IN', opts);
}

/** 123456 → "₹1,23,456". */
export function inr(n, opts) {
  const v = Number(n);
  if (Number.isFinite(v) && v < 0) return `-₹${inNumber(-v, opts)}`;
  return `₹${inNumber(n, opts)}`;
}

/** Day-month-year with the month named in the chosen language: "7 డిసెం 2026". */
export function bizDate(value, lang, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const tag = LOCALE_TAG[normalizeBizLang(lang) || 'en'];
  try {
    return d.toLocaleDateString(tag, { ...opts, numberingSystem: 'latn' });
  } catch {
    return d.toLocaleDateString('en-IN', opts);
  }
}

/** Time of day, 12-hour, in the chosen language. */
export function bizTime(value, lang) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const tag = LOCALE_TAG[normalizeBizLang(lang) || 'en'];
  try {
    return d.toLocaleTimeString(tag, { hour: 'numeric', minute: '2-digit', hour12: true, numberingSystem: 'latn' });
  } catch {
    return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
  }
}

/** The locale tag for a language ('te' → 'te-IN'), for the odd direct call. */
export function bizLocaleTag(lang) {
  return LOCALE_TAG[normalizeBizLang(lang) || 'en'];
}

/** Font list that draws Latin, Telugu and Devanagari. */
export const BIZ_FONT_STACK =
  "'Inter', 'Noto Sans Telugu', 'Noto Sans Devanagari', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

/** Google Fonts sheets (Noto Sans, SIL Open Font Licence), same ones the personal app loads. */
export const BIZ_FONT_URL = {
  te: 'https://fonts.googleapis.com/css2?family=Noto+Sans+Telugu:wght@400;500;600;700&display=swap',
  hi: 'https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;500;600;700&display=swap',
};

// ── reading and saving the shop's customer languages ─────────────────────────

/**
 * Read the shop's customer languages.
 * `available` is false while the database step for this feature has not been
 * applied; the shop then simply behaves as English only.
 */
export async function readCustomerLangs(client, workspaceId) {
  if (!client || !workspaceId) return { langs: ['en'], available: false };
  try {
    const { data, error } = await client
      .from('business_workspaces').select(CUSTOMER_LANGS_COLUMN).eq('id', workspaceId).maybeSingle();
    if (error) return { langs: ['en'], available: false };
    return { langs: normalizeCustomerLangs(data?.[CUSTOMER_LANGS_COLUMN]), available: true };
  } catch {
    return { langs: ['en'], available: false };
  }
}

/** Save the shop's customer languages. Never throws. */
export async function saveCustomerLangs(client, workspaceId, langs) {
  if (!client || !workspaceId) return { ok: false, missingColumn: false };
  const list = normalizeCustomerLangs(langs);
  try {
    const { error } = await client
      .from('business_workspaces')
      .update({ [CUSTOMER_LANGS_COLUMN]: list })
      .eq('id', workspaceId);
    if (error) return { ok: false, missingColumn: isMissingCustomerLangsColumn(error) };
    return { ok: true, missingColumn: false, langs: list };
  } catch {
    return { ok: false, missingColumn: false };
  }
}

/**
 * Save the shop's customer languages through the server (readiness item 7:
 * the phone no longer writes shop details itself). Never throws.
 */
export async function saveCustomerLangsViaServer(accessToken, langs) {
  const list = normalizeCustomerLangs(langs);
  if (!accessToken) return { ok: false, missingColumn: false };
  try {
    const res = await fetch('/api/business/workspace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ customer_languages: list }),
    });
    if (res.ok) return { ok: true, missingColumn: false, langs: list };
    const json = await res.json().catch(() => null);
    return { ok: false, missingColumn: isMissingCustomerLangsColumn({ message: json?.error || '' }) };
  } catch {
    return { ok: false, missingColumn: false };
  }
}

/** Has the database step for customer languages been applied? (asks for zero rows) */
export async function customerLangsColumnExists(client) {
  if (!client) return false;
  try {
    const { error } = await client.from('business_workspaces').select(CUSTOMER_LANGS_COLUMN).limit(1);
    return !error;
  } catch {
    return false;
  }
}
