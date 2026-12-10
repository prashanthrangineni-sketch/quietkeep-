// src/lib/shop-details.js
// The shop details a shopkeeper may set, checked on the server (readiness
// item 7, 10 Dec 2026). Anything not listed here (plan, owner, closing
// figures, accuracy score, slug…) can only be set by the server itself.
import { validateUpiId } from '@/lib/upi';
import { normalizeCustomerLangs, normalizeBizLang } from '@/lib/biz-lang';

const TEXT = { name: 120, business_type: 40, address: 300, phone: 20, pan: 20, logo_url: 500, timezone: 64, timings: 200, category: 60 };
const GSTIN = /^[0-9]{2}[A-Z0-9]{13}$/;

/**
 * Check and clean the shop details sent by the phone.
 * @param {object} body
 * @param {{ creating?: boolean }} opts  creating: the shop name is required
 * @returns {{ fields: object } | { error: string }}
 */
export function cleanShopDetails(body, { creating = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'details required' };
  const f = {};
  for (const [key, max] of Object.entries(TEXT)) {
    if (!(key in body)) continue;
    const v = body[key];
    if (v !== null && v !== undefined && typeof v !== 'string') return { error: `${key} must be text` };
    if (v === null || (typeof v === 'string' && v.trim() === '')) {
      if (key === 'name') return { error: 'shop name required' };
      f[key] = null; continue;
    }
    if (typeof v !== 'string') return { error: `${key} must be text` };
    const s = v.replace(/\s+/g, ' ').trim();
    if (s.length > max) return { error: `${key} is too long` };
    f[key] = s;
  }
  if (creating && !f.name) return { error: 'shop name required' };
  if (f.pan) {
    f.pan = f.pan.toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(f.pan)) return { error: 'PAN must look like ABCDE1234F' };
  }
  if (f.logo_url && !/^https:\/\/[^\s"'<>]+$/i.test(f.logo_url)) return { error: 'logo must be an https link' };

  if ('gstin' in body) {
    if (body.gstin != null && typeof body.gstin !== 'string') return { error: 'GSTIN must be text' };
    const g = body.gstin == null ? '' : String(body.gstin).replace(/\s+/g, '').toUpperCase();
    if (g && !GSTIN.test(g)) return { error: 'GSTIN must be 15 letters and digits' };
    f.gstin = g || null;
  }
  if ('upi_id' in body) {
    if (body.upi_id != null && typeof body.upi_id !== 'string') return { error: 'UPI ID must be text' };
    const u = body.upi_id == null ? '' : String(body.upi_id).trim();
    if (u) {
      const v = validateUpiId(u);
      if (!v.valid) return { error: v.error };
      f.upi_id = v.upiId.toLowerCase();
    } else f.upi_id = null;
  }
  for (const [key, lim] of [['lat', 90], ['lng', 180]]) {
    if (!(key in body)) continue;
    const v = body[key];
    if (v === null || v === '') { f[key] = null; continue; }
    const n = typeof v === 'number' ? v : (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN);
    if (!Number.isFinite(n) || Math.abs(n) > lim) return { error: `${key} is not a valid location` };
    f[key] = n;
  }
  if ('lat' in body || 'lng' in body) {
    // A location is set or cleared as a pair: never half of one.
    if (!('lat' in body && 'lng' in body) || (f.lat == null) !== (f.lng == null)) return { error: 'location needs both lat and lng' };
    f.location_set_at = f.lat == null ? null : new Date().toISOString();
  }
  if ('show_on_cart2save' in body) {
    if (typeof body.show_on_cart2save !== 'boolean') return { error: 'show_on_cart2save must be true or false' };
    f.show_on_cart2save = body.show_on_cart2save;
  }
  if ('hours' in body) {
    const h = body.hours;
    if (h !== null && (typeof h !== 'object' || JSON.stringify(h).length > 4000)) return { error: 'hours are not valid' };
    f.hours = h;
  }
  if ('customer_languages' in body) {
    const v = body.customer_languages;
    if (!Array.isArray(v) || v.length === 0 || v.length > 10 || v.some((x) => typeof x !== 'string')) return { error: 'customer_languages must be a list of languages' };
    // Every code must be a language bills can be written in (en, te, hi):
    // an unknown one is refused, not quietly dropped or turned into English.
    if (v.some((x) => !normalizeBizLang(x))) return { error: 'customer_languages has a language that is not offered' };
    f.customer_languages = normalizeCustomerLangs(v);
  }
  return { fields: f };
}

/** An Indian mobile number as 10 digits (drops +91 / 91 / 0 in front), or null. */
export function tenDigitPhone(raw) {
  const d = String(raw || '').replace(/[^0-9]/g, '');
  if (d.length === 10) return d;
  if (d.length === 12 && d.startsWith('91')) return d.slice(2);
  if (d.length === 11 && d.startsWith('0')) return d.slice(1);
  return d || null;
}

/**
 * Make sure the shop's owner has their staff row (Team, Attendance, Payroll
 * need it). Shops made before 13 Aug 2026 had none. Safe to run again.
 * @returns {{ ok: boolean, created?: boolean, error?: string }}
 */
export async function ensureOwnerRow(db, ws, user, { name, phone } = {}) {
  const { data: mine, error: readErr } = await db.from('business_members')
    .select('id').eq('workspace_id', ws.id).eq('user_id', user.id).limit(1);
  if (readErr) return { ok: false, error: readErr.message };
  if (mine && mine.length) return { ok: true, created: false };
  const meta = user.user_metadata || {};
  const { error } = await db.from('business_members').insert({
    workspace_id: ws.id,
    user_id: user.id,
    name: String(name || meta.full_name || '').trim() || ws.name || 'Owner',
    phone: tenDigitPhone(phone || user.phone),
    email: user.email || null,
    role: 'owner',
    access_role: 'owner',
    status: 'active',
    date_of_joining: new Date().toISOString().slice(0, 10),
  });
  // Two calls at once (two tabs, the navbar and a repeat create): the
  // database's one-row-per-person-per-shop rule (business_members_workspace_user_key,
  // migration 20261210140000) refuses the second, which means the row is there.
  if (error && error.code === '23505') return { ok: true, created: false };
  if (error) return { ok: false, error: error.message };
  return { ok: true, created: true };
}
