// tests/biz-restaurant-tables.test.mjs
// Restaurant tables, readiness item 10 part 1 (10 Dec 2026).
// Runs the real route against tests/mock-supabase.mjs.

import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test_secret';

const { mockDb } = await import('./mock-supabase.mjs');
const R = await import('../src/app/api/business/tables/route.js');
const L = await import('../src/lib/restaurant-tables.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const req = (method, body, auth = true) => new Request('http://localhost/api/business/tables', {
  method,
  headers: { ...(auth ? { Authorization: 'Bearer t' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
  ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
});
const call = async (method, body, auth) => {
  const r = await R[method](req(method, body, auth));
  return { status: r.status, json: await r.json().catch(() => null) };
};
const T1 = 'b0000000-0000-4000-8000-000000000001';
const T2 = 'b0000000-0000-4000-8000-000000000002';
const T9 = 'b0000000-0000-4000-8000-000000000009';
// The owner may do everything; a waiter may take orders (billing) but not change settings.
const WAITER = { 'billing.create': true, 'billing.view': true };
function fresh() {
  mockDb.reset();
  mockDb.tables.business_tables = [];
  mockDb.tables.business_workspaces.push({ id: 'ws1', owner_user_id: 'u1', business_type: 'restaurant' },
    { id: 'ws2', owner_user_id: 'u9' });
  mockDb.tables.business_members.push({ workspace_id: 'ws1', user_id: 'u2', status: 'active' });
  mockDb.rpcHandlers.check_biz_permission = (a) => {
    const ws = mockDb.tables.business_workspaces.find((w) => w.id === a.p_workspace_id);
    if (ws && ws.owner_user_id === a.p_user_id) return { data: true, error: null };
    return { data: WAITER[`${a.p_resource}.${a.p_action}`] === true, error: null };
  };
  // Stand-in for the table_remove function (part 2's migration; SQL run on a real Postgres).
  mockDb.rpcHandlers.table_remove = (a) => {
    const tb = mockDb.tables.business_tables.find((t) => t.id === a.p_table_id && t.workspace_id === a.p_workspace_id && t.is_active !== false);
    if (!tb) return { data: null, error: { code: 'P0002', message: 'not_found' } };
    tb.is_active = false;
    return { data: { status: 'done' }, error: null };
  };
  mockDb.tables.business_tables.push(
    { id: T1, workspace_id: 'ws1', name: 'Table 10', seats: 4, sort_order: 0, is_active: true },
    { id: T2, workspace_id: 'ws1', name: 'Table 2', seats: null, sort_order: 0, is_active: true },
    { id: 'b0000000-0000-4000-8000-000000000003', workspace_id: 'ws1', name: 'Old table', sort_order: 0, is_active: false },
    { id: T9, workspace_id: 'ws2', name: 'Other shop table', sort_order: 0, is_active: true },
  );
}
const waiter = () => { mockDb.mockUser = { id: 'u2', email: 'waiter@example.com' }; };

// ── The plain checks ────────────────────────────────────────────────────────
{
  check('a name is cleaned of extra spaces', L.cleanTable({ name: '  Family   corner ' }, { creating: true }).fields?.name === 'Family corner');
  check('a new table needs a name', L.cleanTable({}, { creating: true }).error === 'name_required'
    && L.cleanTable({ name: '   ' }, { creating: true }).error === 'name_required'
    && L.cleanTable({ name: 5 }, { creating: true }).error === 'name_required');
  check('a name over 40 letters is refused, 40 Telugu letters are fine',
    L.cleanTable({ name: 'a'.repeat(41) }, { creating: true }).error === 'name_too_long'
    && L.cleanTable({ name: 'టే'.repeat(20) }, { creating: true }).fields?.name.length === 40);
  check('seats must be a whole number from 1 to 99', ['0', 100, 2.5, 'two', '1e1', -1, true].every((s) => L.cleanTable({ seats: s }).error === 'seats_invalid')
    && L.cleanTable({ seats: '6' }).fields.seats === 6 && L.cleanTable({ seats: 99 }).fields.seats === 99,
    JSON.stringify(['0', 100, 2.5].map((s) => L.cleanTable({ seats: s }))));
  check('seats can be cleared', L.cleanTable({ seats: '' }).fields.seats === null && L.cleanTable({ seats: null }).fields.seats === null);
  check('a bad order number is refused', L.cleanTable({ sort_order: -1 }).error === 'sort_invalid' && L.cleanTable({ sort_order: 'x' }).error === 'sort_invalid');
  check('a change with nothing in it is not an error here (the route refuses it)', JSON.stringify(L.cleanTable({}).fields) === '{}');
  check('not an object is refused', L.cleanTable(null).error === 'invalid' && L.cleanTable('x').error === 'invalid');
  check('the next free name skips names in use, in any letter case',
    L.nextTableName([{ name: 'Table 1' }, { name: 'table 2' }]) === 'Table 3' && L.nextTableName([], 'టేబుల్') === 'టేబుల్ 1');
  const sorted = L.sortTables([{ name: 'Table 10', sort_order: 0 }, { name: 'Table 2', sort_order: 0 }, { name: 'Bar', sort_order: 0 }, { name: 'Table 1', sort_order: 1 }]);
  check('tables sort by the shop\'s order, then "Table 2" before "Table 10"', sorted.map((t) => t.name).join(',') === 'Table 2,Table 10,Bar,Table 1', sorted.map((t) => t.name).join(','));
  check('only a restaurant gets the Tables screen link', L.isRestaurant('restaurant') && L.isRestaurant('Restaurant') && !L.isRestaurant('retail') && !L.isRestaurant(null));
  check('a missing database table is recognised (not shown as a plain failure)',
    L.tablesMissing({ code: '42P01' }) && L.tablesMissing({ code: 'PGRST205' })
    && L.tablesMissing({ message: "Could not find the table 'public.business_tables' in the schema cache" })
    && !L.tablesMissing({ code: '23505' }) && !L.tablesMissing(null));
  check('a duplicate name from the database is recognised', L.isDuplicate({ code: '23505' }) && !L.isDuplicate({ code: '23514' }) && !L.isDuplicate(null));
}

// ── Reading the tables ──────────────────────────────────────────────────────
{
  fresh();
  const r = await call('GET');
  check('the owner sees the shop\'s tables in use, in order, without hidden or other shops\' tables',
    r.status === 200 && r.json.tables.map((t) => t.name).join(',') === 'Table 2,Table 10', JSON.stringify(r));
  waiter();
  const w = await call('GET');
  check('a waiter sees the same tables', w.status === 200 && w.json.tables.length === 2, JSON.stringify(w));
  mockDb.mockUser = { id: 'u7', email: 'nobody@example.com' };
  const n = await call('GET');
  check('someone with no shop is refused', n.status === 404, JSON.stringify(n));
  const a = await call('GET', undefined, false);
  check('no sign-in is refused', a.status === 401);
  fresh();
  mockDb.rpcHandlers.check_biz_permission = () => ({ data: false, error: null });
  mockDb.mockUser = { id: 'u2', email: 'waiter@example.com' };
  const d = await call('GET');
  check('staff with no billing access are refused', d.status === 403, JSON.stringify(d));
  fresh();
  mockDb.failQueries.add('business_tables');
  const e = await call('GET');
  check('a database failure says so (no empty list pretending all is well)', e.status === 500 && e.json.error === 'tables_not_loaded');
}

// ── Adding a table ──────────────────────────────────────────────────────────
{
  fresh();
  const r = await call('POST', { name: ' Family  corner ', seats: '6' });
  const row = mockDb.tables.business_tables.find((t) => t.name === 'Family corner');
  check('the owner adds a table', r.status === 200 && r.json.table.name === 'Family corner' && row
    && row.workspace_id === 'ws1' && row.seats === 6, JSON.stringify(r));
  check('...listed by the number in its name (Table 2 before Table 10), whatever order they were added in', row.sort_order === 0, String(row?.sort_order));
  await call('POST', { name: 'Table 1' });
  const order = (await call('GET')).json.tables.map((t) => t.name).join(',');
  check('...so "Table 1" added last still comes first', order.startsWith('Table 1,Table 2,Table 10'), order);
  const bad = await call('POST', { name: '' });
  const bs = await call('POST', { name: 'X', seats: 500 });
  const bj = await call('POST', '{not json');
  check('a bad table is refused and nothing is saved', bad.status === 400 && bad.json.error === 'name_required'
    && bs.status === 400 && bs.json.error === 'seats_invalid' && bj.status === 400
    && mockDb.tables.business_tables.length === 6);
  const ws = await call('POST', { name: 'Sneaky', workspace_id: 'ws2' });
  check('a table cannot be put in another shop', ws.status === 200 && mockDb.tables.business_tables.find((t) => t.name === 'Sneaky').workspace_id === 'ws1');
  waiter();
  const w = await call('POST', { name: 'Waiter table' });
  check('a waiter cannot add tables', w.status === 403 && !mockDb.tables.business_tables.some((t) => t.name === 'Waiter table'));
  fresh();
  for (let i = 0; i < 198; i++) mockDb.tables.business_tables.push({ id: `x${i}`, workspace_id: 'ws1', name: `T${i}`, is_active: true });
  const full = await call('POST', { name: 'One too many' });
  const all = await call('GET');
  check('the list is never cut short, even past 200', all.json.tables.length === 200, String(all.json.tables.length));
  check('a shop stops at 200 tables', full.status === 400 && full.json.error === 'too_many_tables', JSON.stringify(full));
}

// ── Only restaurants add tables ────────────────────────────────────────────
{
  fresh();
  mockDb.tables.business_workspaces[0].business_type = 'retail';
  const r = await call('POST', { name: 'Table 5' });
  check('a shop that is not a restaurant cannot add tables', r.status === 400 && r.json.error === 'not_restaurant'
    && !mockDb.tables.business_tables.some((t) => t.name === 'Table 5'), JSON.stringify(r));
  const g = await call('GET');
  check('...but tables it already has still show (nothing is hidden by a type change)', g.status === 200 && g.json.tables.length === 2);
}

// ── Changing and removing ───────────────────────────────────────────────────
{
  fresh();
  const r = await call('PATCH', { id: T2, name: 'Window', seats: 2 });
  const row = mockDb.tables.business_tables.find((t) => t.id === T2);
  check('the owner renames a table and sets its seats', r.status === 200 && row.name === 'Window' && row.seats === 2 && !!row.updated_at, JSON.stringify(r));
  const o = await call('PATCH', { id: T9, name: 'Mine now' });
  check('another shop\'s table cannot be changed', o.status === 404 && mockDb.tables.business_tables.find((t) => t.id === T9).name === 'Other shop table');
  const h = await call('PATCH', { id: 'b0000000-0000-4000-8000-000000000003', name: 'Back' });
  check('a removed table cannot be changed', h.status === 404);
  const bad = await call('PATCH', { id: 'not-an-id', name: 'X' });
  const empty = await call('PATCH', { id: T2 });
  check('a bad id or an empty change is refused', bad.status === 404 && empty.status === 400 && empty.json.error === 'nothing_to_change');
  waiter();
  const w = await call('PATCH', { id: T1, name: 'Waiter' });
  check('a waiter cannot rename tables', w.status === 403 && mockDb.tables.business_tables.find((t) => t.id === T1).name === 'Table 10');
  const wd = await call('DELETE', { id: T1 });
  check('a waiter cannot remove tables', wd.status === 403 && mockDb.tables.business_tables.find((t) => t.id === T1).is_active === true);
  mockDb.mockUser = { id: 'u1', email: 'owner@example.com' };
  const del = await call('DELETE', { id: T1 });
  const kept = mockDb.tables.business_tables.find((t) => t.id === T1);
  check('removing hides the table and keeps the row', del.status === 200 && kept && kept.is_active === false);
  const again = await call('DELETE', { id: T1 });
  const other = await call('DELETE', { id: T9 });
  check('removing twice, or another shop\'s table, finds nothing', again.status === 404 && other.status === 404
    && mockDb.tables.business_tables.find((t) => t.id === T9).is_active === true);
  const list = await call('GET');
  check('a removed table leaves the list', list.json.tables.map((t) => t.name).join(',') === 'Window', JSON.stringify(list.json));
}

// ── The migration, the screen and the words ─────────────────────────────────
{
  const sql = fs.readFileSync(new URL('../supabase/migrations/20261210170000_restaurant_tables.sql', import.meta.url), 'utf8');
  check('the migration turns on row security', /enable row level security/.test(sql));
  check('...lets only the owner and active members read', /owner_user_id = auth\.uid\(\)/.test(sql) && /m\.status = 'active'/.test(sql));
  check('...stops phones writing the table directly', /revoke insert, update, delete, truncate on public\.business_tables from anon, authenticated/.test(sql));
  check('...keeps names unique among tables in use only', /unique index[\s\S]*lower\(btrim\(name\)\)\)[\s\S]*where is_active/.test(sql));
  check('...matches the screen\'s limits (40 letters, 1 to 99 seats)', /between 1 and 40/.test(sql) && /between 1 and 99/.test(sql));
  const page = fs.readFileSync(new URL('../src/app/b/tables/page.jsx', import.meta.url), 'utf8');
  const keys = [...new Set([...page.matchAll(/\bt\('(\w+)'/g)].map((m) => m[1]))];
  const more = fs.readFileSync(new URL('../src/app/b/more/page.jsx', import.meta.url), 'utf8');
  for (const m of more.matchAll(/\btt\('(\w+)'/g)) keys.push(m[1]);
  for (const lang of ['en', 'te', 'hi']) {
    const words = (await import(`../src/lib/biz-words/${lang}.js`)).default;
    const missingKeys = keys.filter((k) => typeof words.tables?.[k] !== 'string' || !words.tables[k].trim());
    check(`every Tables word is there in ${lang}`, keys.length > 20 && missingKeys.length === 0, missingKeys.join(','));
  }
  check('the screen says when it is not a restaurant, and has no retry when access is refused',
    /isRestaurant\(ws\.business_type\)\) \{ setState\('not_restaurant'\)/.test(page) && /res\.status === 403\) \{ setState\('no_access'\)/.test(page));
  check('a removed-elsewhere table, an expired sign-in and a server error each get their own message (not "check the internet")',
    /status === 404 && k === 'not_found'\) return t\('gone'\)/.test(page) && /status === 401\) return t\('signedOut'\)/.test(page) && /return t\('serverError'\);/.test(page));
  check('the owner always gets the change buttons, even with no owner permission list', /d\?\.is_owner === true \|\| d\?\.permissions\?\.settings\?\.edit === true/.test(page));
  check('the More menu shows Tables only for a restaurant', /isRestaurant\(workspace\?\.business_type\)[\s\S]{0,80}'\/b\/tables'/.test(more));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
