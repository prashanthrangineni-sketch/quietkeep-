// src/lib/restaurant-tables.js — a restaurant's tables (readiness item 10,
// part 1). Plain functions, so the checks are tested without a browser.

export const MAX_TABLES = 200;
export const NAME_MAX = 40;

/** Clean one table's details from the screen. */
export function cleanTable(body, { creating = false } = {}) {
  if (!body || typeof body !== 'object') return { error: 'invalid' };
  const f = {};
  if ('name' in body || creating) {
    if (typeof body.name !== 'string') return { error: 'name_required' };
    const name = body.name.replace(/\s+/g, ' ').trim();
    if (!name) return { error: 'name_required' };
    if (Array.from(name).length > NAME_MAX) return { error: 'name_too_long' };
    f.name = name;
  }
  if ('seats' in body) {
    const s = body.seats;
    if (s === null || s === '') f.seats = null;
    else {
      const n = typeof s === 'number' ? s : (typeof s === 'string' && /^\s*\d+\s*$/.test(s) ? Number(s) : NaN);
      if (!Number.isInteger(n) || n < 1 || n > 99) return { error: 'seats_invalid' };
      f.seats = n;
    }
  }
  if ('sort_order' in body) {
    const n = body.sort_order;
    if (!Number.isInteger(n) || n < 0 || n > 100000) return { error: 'sort_invalid' };
    f.sort_order = n;
  }
  return { fields: f };
}

/** The next free "Table N" name (T for the word, so it reads in any language). */
export function nextTableName(tables, word = 'Table') {
  const used = new Set((tables || []).map((t) => String(t.name || '').trim().toLowerCase()));
  for (let n = 1; n <= MAX_TABLES + 1; n++) {
    const name = `${word} ${n}`;
    if (!used.has(name.toLowerCase())) return name;
  }
  return `${word} ${Date.now() % 100000}`;
}

/** Tables in the order the shop set, then by number in the name ("Table 2" before "Table 10"). */
export function sortTables(tables) {
  const num = (s) => { const m = String(s || '').match(/(\d+)/); return m ? Number(m[1]) : Infinity; };
  return [...(tables || [])].sort((a, b) =>
    (a.sort_order ?? 0) - (b.sort_order ?? 0) || num(a.name) - num(b.name) || String(a.name).localeCompare(String(b.name)));
}

/** True for a restaurant (the shop type chosen at set-up). */
export function isRestaurant(businessType) {
  return String(businessType || '').toLowerCase() === 'restaurant';
}

/** The tables are not in the database yet (migration 20261210170000 not applied). */
export function tablesMissing(e) {
  if (!e) return false;
  if (e.code === '42P01' || e.code === 'PGRST205') return true;
  const m = String(e.message || '');
  return /business_tables/.test(m) && /does not exist|schema cache/.test(m);
}

/** Another table in use already has this name (the unique index). */
export function isDuplicate(e) {
  return !!e && (e.code === '23505' || /duplicate key/i.test(String(e.message || '')));
}
