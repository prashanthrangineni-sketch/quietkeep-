// src/lib/shop-details.js
// The shop details a shopkeeper may set, checked on the server (readiness
// item 7, 10 Dec 2026). Anything not listed here (plan, owner, closing
// figures, accuracy score, slug…) can only be set by the server itself.
import { validateUpiId } from '@/lib/upi';
import { normalizeCustomerLangs } from '@/lib/biz-lang';

const TEXT = { name: 120, business_type: 40, address: 300, phone: 20, pan: 10, logo_url: 500, timezone: 64, timings: 200, category: 60 };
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

  if ('gstin' in body) {
    const g = body.gstin == null ? '' : String(body.gstin).replace(/\s+/g, '').toUpperCase();
    if (g && !GSTIN.test(g)) return { error: 'GSTIN must be 15 letters and digits' };
    f.gstin = g || null;
  }
  if ('upi_id' in body) {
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
  if ('lat' in f || 'lng' in f) {
    if ((f.lat == null) !== (f.lng == null)) return { error: 'location needs both lat and lng' };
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
  if ('customer_languages' in body) f.customer_languages = normalizeCustomerLangs(body.customer_languages);
  return { fields: f };
}
