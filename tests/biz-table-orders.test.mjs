// tests/biz-table-orders.test.mjs
// An order per restaurant table, readiness item 10 part 2 (10 Dec 2026).
// Runs the real routes against tests/mock-supabase.mjs.

import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test_secret';

const { mockDb } = await import('./mock-supabase.mjs');
const O = await import('../src/app/api/business/tables/orders/route.js');
const TB = await import('../src/app/api/business/tables/route.js');
const L = await import('../src/lib/table-orders.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const mk = (url, method, body) => new Request(`http://localhost${url}`, {
  method, headers: { Authorization: 'Bearer t', ...(body ? { 'Content-Type': 'application/json' } : {}) },
  ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
});
const call = async (method, body, query = '') => {
  const r = await O[method](mk(`/api/business/tables/orders${query}`, method, body));
  return { status: r.status, json: await r.json().catch(() => null) };
};
const U = (n) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T1 = U(1), T2 = U(2), TX = U(3), TOTHER = U(9);
const DOSA = U(101), TEA = U(102), NOPRICE = U(103), OLD = U(104), OTHERITEM = U(109);
let roles;
function fresh() {
  mockDb.reset();
  for (const k of ['business_tables', 'business_table_orders', 'business_table_order_items']) mockDb.tables[k] = [];
  mockDb.tables.business_workspaces.push({ id: 'ws1', owner_user_id: 'u1', business_type: 'restaurant' }, { id: 'ws2', owner_user_id: 'u9', business_type: 'restaurant' });
  mockDb.tables.business_members.push({ workspace_id: 'ws1', user_id: 'u2', status: 'active' });
  roles = { u2: { 'billing.create': true, 'billing.view': true } };
  mockDb.rpcHandlers.check_biz_permission = (a) => {
    const ws = mockDb.tables.business_workspaces.find((w) => w.id === a.p_workspace_id);
    if (ws && ws.owner_user_id === a.p_user_id) return { data: true, error: null };
    return { data: roles[a.p_user_id]?.[`${a.p_resource}.${a.p_action}`] === true, error: null };
  };
  mockDb.tables.business_tables.push(
    { id: T1, workspace_id: 'ws1', name: 'Table 1', is_active: true },
    { id: T2, workspace_id: 'ws1', name: 'Table 2', is_active: true },
    { id: TX, workspace_id: 'ws1', name: 'Gone', is_active: false },
    { id: TOTHER, workspace_id: 'ws2', name: 'Their table', is_active: true },
  );
  mockDb.tables.inventory_items.push(
    { id: DOSA, workspace_id: 'ws1', name: 'Masala Dosa', selling_price: 80, status: 'active' },
    { id: TEA, workspace_id: 'ws1', name: 'Tea', selling_price: '12.50', status: null },
    { id: NOPRICE, workspace_id: 'ws1', name: 'Special thali', selling_price: null, status: 'active' },
    { id: OLD, workspace_id: 'ws1', name: 'Old dish', selling_price: 10, status: 'inactive' },
    { id: OTHERITEM, workspace_id: 'ws2', name: 'Their biryani', selling_price: 200, status: 'active' },
  );
}
const waiter = () => { mockDb.mockUser = { id: 'u2', email: 'w@example.com' }; };
const owner = () => { mockDb.mockUser = { id: 'u1', email: 'owner@example.com' }; };
const lines = () => mockDb.tables.business_table_order_items;
const orders = () => mockDb.tables.business_table_orders;

// ── The plain checks ────────────────────────────────────────────────────────
{
  const ok = L.cleanLine({ table_id: T1, line_id: U(500).toUpperCase(), item_id: DOSA, quantity: '2' });
  check('a line from the item list is accepted (id kept in small letters)', ok.fields?.quantity === 2 && ok.fields.id === U(500) && ok.fields.item_id === DOSA);
  check('half a portion is fine, a fourth decimal is not', L.cleanQty('0.5') === 0.5 && L.cleanQty(1.2345) === null);
  check('quantity 0, below 0, over 999, words and "1e3" are refused',
    [0, -1, 1000, 'two', '1e3', NaN, Infinity, null, true].every((q) => L.cleanQty(q) === null));
  check('prices: 99.50 is fine; 3 decimals, below 0 and words are refused',
    L.cleanPrice('99.50') === 99.5 && L.cleanPrice(0) === 0 && [1.234, -1, 'x', '1e2', 2000000].every((p) => L.cleanPrice(p) === null));
  check('a typed dish needs a name and a price', L.cleanLine({ table_id: T1, line_id: U(1), quantity: 1, unit_price: 50 }).error === 'name_required'
    && L.cleanLine({ table_id: T1, line_id: U(1), quantity: 1, name: 'Lassi' }).error === 'price_invalid'
    && L.cleanLine({ table_id: T1, line_id: U(1), quantity: 1, name: 'x'.repeat(81), unit_price: 1 }).error === 'name_too_long');
  check('a bad table, line id or note is refused', L.cleanLine({ table_id: 'x', line_id: U(1), quantity: 1 }).error === 'table_not_found'
    && L.cleanLine({ table_id: T1, line_id: 'abc', quantity: 1 }).error === 'line_id_invalid'
    && L.cleanLine({ table_id: T1, line_id: U(1), item_id: DOSA, quantity: 1, note: 'x'.repeat(121) }).error === 'note_too_long');
  check('the total is counted in paise and leaves out cancelled lines',
    L.orderTotal([{ unit_price: 0.1, quantity: 3 }, { unit_price: 0.2, quantity: 1 }, { unit_price: 99, quantity: 1, status: 'cancelled' }]) === 0.5);
  check('the item list shows active items, sorted, with their price', JSON.stringify(L.menuItems([{ id: 'b', name: 'Tea', selling_price: '12.50' }, { id: 'a', name: 'Dosa', selling_price: null, status: 'active' }, { id: 'c', name: 'Gone', status: 'inactive' }]))
    === JSON.stringify([{ id: 'a', name: 'Dosa', price: null, unit: null }, { id: 'b', name: 'Tea', price: 12.5, unit: null }]));
  const ids = new Set(Array.from({ length: 50 }, () => L.newLineId({ getRandomValues: (b) => { for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256); } })));
  check('line ids made on the phone are real ids, also without randomUUID', ids.size === 50 && [...ids].every((i) => L.UUID.test(i)));
  check('missing order tables are recognised', L.ordersMissing({ code: '42P01' }) && L.ordersMissing({ message: "Could not find the table 'public.business_table_order_items' in the schema cache" }) && !L.ordersMissing({ code: '23505' }));
}

// ── Taking an order ─────────────────────────────────────────────────────────
{
  fresh(); waiter();
  const first = await call('GET', undefined, `?table_id=${T1}`);
  check('a free table has no order yet, and the shop\'s active items to pick from',
    first.status === 200 && first.json.order === null && first.json.total === 0
    && first.json.menu.map((m) => m.name).join(',') === 'Masala Dosa,Special thali,Tea', JSON.stringify(first.json));
  const a = await call('POST', { table_id: T1, line_id: U(201), item_id: DOSA, quantity: 2, unit_price: 1 });
  check('a waiter adds 2 dosas: the order opens, the shop\'s price is used (not the phone\'s)',
    a.status === 200 && a.json.order && a.json.lines.length === 1 && a.json.lines[0].unit_price === 80 && a.json.total === 160, JSON.stringify(a.json));
  check('...one order for the table, opened by the waiter', orders().length === 1 && orders()[0].table_id === T1 && orders()[0].opened_by === 'u2' && orders()[0].status === 'open');
  const again = await call('POST', { table_id: T1, line_id: U(201), item_id: DOSA, quantity: 2 });
  check('the same tap sent again (a retry) adds nothing', again.status === 200 && again.json.already === true && lines().length === 1);
  const b = await call('POST', { table_id: T1, line_id: U(202), item_id: TEA, quantity: 3, note: 'less sugar' });
  check('a second dish joins the same order', b.status === 200 && orders().length === 1 && b.json.lines.length === 2 && b.json.total === 197.5, JSON.stringify(b.json.total));
  const c = await call('POST', { table_id: T1, line_id: U(203), name: '  Sweet   lassi ', unit_price: '45', quantity: 1 });
  check('a dish typed by hand, with its price', c.status === 200 && lines().at(-1).name === 'Sweet lassi' && lines().at(-1).item_id === null && c.json.total === 242.5);
  const np = await call('POST', { table_id: T1, line_id: U(204), item_id: NOPRICE, quantity: 1 });
  const np2 = await call('POST', { table_id: T1, line_id: U(205), item_id: NOPRICE, quantity: 1, unit_price: 150 });
  check('an item with no price needs one from the screen', np.status === 400 && np.json.error === 'price_missing' && np2.status === 200 && lines().at(-1).unit_price === 150);
  const old = await call('POST', { table_id: T1, line_id: U(206), item_id: OLD, quantity: 1 });
  const theirs = await call('POST', { table_id: T1, line_id: U(207), item_id: OTHERITEM, quantity: 1 });
  check('an inactive item, or another shop\'s item, cannot be added', old.status === 404 && theirs.status === 404 && lines().length === 4);
  const gone = await call('POST', { table_id: TX, line_id: U(208), item_id: DOSA, quantity: 1 });
  const other = await call('POST', { table_id: TOTHER, line_id: U(209), item_id: DOSA, quantity: 1 });
  check('a removed table, or another shop\'s table, takes no orders', gone.status === 404 && other.status === 404 && orders().length === 1);
  const bad = await call('POST', { table_id: T1, line_id: U(210), item_id: DOSA, quantity: 0 });
  const bj = await call('POST', '{oops');
  check('a bad quantity or bad request changes nothing', bad.status === 400 && bad.json.error === 'quantity_invalid' && bj.status === 400 && lines().length === 4);
  const t2 = await call('POST', { table_id: T2, line_id: U(211), item_id: TEA, quantity: 1 });
  check('another table gets its own order', t2.status === 200 && orders().length === 2);
  const sum = await call('GET');
  const s1 = sum.json.orders.find((o) => o.table_id === T1);
  check('the tables screen gets each busy table\'s total and dish count', sum.status === 200 && sum.json.orders.length === 2 && s1.total === 392.5 && s1.lines === 4, JSON.stringify(sum.json));
}

// ── A line id used by another shop is not "already added" here ─────────────
{
  fresh();
  mockDb.tables.business_table_orders.push({ id: U(800), workspace_id: 'ws2', table_id: TOTHER, status: 'open' });
  mockDb.tables.business_table_order_items.push({ id: U(801), order_id: U(800), workspace_id: 'ws2', name: 'Theirs', unit_price: 1, quantity: 1, status: 'new' });
  const r = await call('POST', { table_id: T1, line_id: U(801), item_id: DOSA, quantity: 1 });
  check('a line id taken in another shop is refused, and shows nothing of theirs', r.status === 409 && r.json.error === 'line_id_taken' && !JSON.stringify(r.json).includes('Theirs'));
}

// ── Changing lines ──────────────────────────────────────────────────────────
{
  fresh(); waiter();
  await call('POST', { table_id: T1, line_id: U(301), item_id: DOSA, quantity: 1 });
  await call('POST', { table_id: T1, line_id: U(302), item_id: TEA, quantity: 2 });
  const q = await call('PATCH', { line_id: U(301), quantity: 3 });
  check('a waiter changes the quantity', q.status === 200 && lines()[0].quantity === 3 && q.json.total === 265);
  const x = await call('PATCH', { line_id: U(302), cancel: true });
  check('removing a dish marks it cancelled (kept) and drops it from the total', x.status === 200 && lines()[1].status === 'cancelled' && x.json.total === 240);
  const x2 = await call('PATCH', { line_id: U(302), cancel: true });
  const xq = await call('PATCH', { line_id: U(302), quantity: 5 });
  check('removing it twice is fine; changing a removed dish is refused', x2.status === 200 && x2.json.already === true && xq.status === 409);
  const bq = await call('PATCH', { line_id: U(301), quantity: 1000 });
  const nf = await call('PATCH', { line_id: U(999), quantity: 1 });
  check('a bad quantity or unknown dish is refused', bq.status === 400 && nf.status === 404 && lines()[0].quantity === 3);
  // Part 3 will mark lines "sent to the kitchen"; those stay as they are for waiters.
  lines()[0].status = 'sent';
  const ws = await call('PATCH', { line_id: U(301), quantity: 1 });
  const wc = await call('PATCH', { line_id: U(301), cancel: true });
  check('a waiter cannot change or remove what the kitchen already has', ws.status === 403 && ws.json.error === 'line_sent' && wc.status === 403 && lines()[0].quantity === 3 && lines()[0].status === 'sent');
  const wd = await call('DELETE', { order_id: orders()[0].id });
  check('...nor cancel an order the kitchen is working on', wd.status === 403 && orders()[0].status === 'open');
  owner();
  const oc = await call('PATCH', { line_id: U(301), cancel: true });
  check('the owner can', oc.status === 200 && lines()[0].status === 'cancelled');
  mockDb.mockUser = { id: 'u9', email: 'other@example.com' };
  const stranger = await call('PATCH', { line_id: U(301), quantity: 2 });
  check('another shop\'s owner cannot touch this order', stranger.status === 404);
}

// ── Cancelling an order, and closed orders ─────────────────────────────────
{
  fresh(); waiter();
  await call('POST', { table_id: T1, line_id: U(401), item_id: DOSA, quantity: 1 });
  const id = orders()[0].id;
  const d = await call('DELETE', { order_id: id });
  check('a waiter cancels an order nothing of which reached the kitchen', d.status === 200 && orders()[0].status === 'cancelled' && !!orders()[0].closed_at && orders()[0].closed_by === 'u2');
  const d2 = await call('DELETE', { order_id: id });
  const p = await call('PATCH', { line_id: U(401), quantity: 2 });
  check('a closed order cannot be cancelled again or changed', d2.status === 409 && p.status === 409 && p.json.error === 'order_closed');
  const st = await call('GET', undefined, `?table_id=${T1}`);
  check('the table is free again', st.json.order === null && st.json.total === 0);
  const n = await call('POST', { table_id: T1, line_id: U(402), item_id: TEA, quantity: 1 });
  check('...and the next guests get a new order', n.status === 200 && orders().length === 2 && n.json.order.id !== id);
  const nf = await call('DELETE', { order_id: 'nope' });
  check('a bad order id is refused', nf.status === 404);
}

// ── Who may use it ─────────────────────────────────────────────────────────
{
  fresh();
  mockDb.mockUser = { id: 'u2', email: 'w@example.com' };
  roles.u2 = { 'billing.view': true };
  const v = await call('GET', undefined, `?table_id=${T1}`);
  const a = await call('POST', { table_id: T1, line_id: U(601), item_id: DOSA, quantity: 1 });
  check('staff who may only view bills can see an order but not add to it', v.status === 200 && a.status === 403 && lines().length === 0);
  roles.u2 = {};
  const none = await call('GET');
  check('staff with no billing access are refused', none.status === 403);
  const anon = await O.GET(new Request('http://localhost/api/business/tables/orders'));
  check('no sign-in is refused', anon.status === 401);
}

// ── Before the database update, and database failures ──────────────────────
{
  fresh();
  const realFrom = null; void realFrom;
  mockDb.failQueries.add('business_table_orders');
  const g = await call('GET');
  check('a database failure is reported, not shown as "no orders"', g.status === 500 && g.json.error === 'orders_not_loaded');
  check('a missing order table gives "needs a database update" (503) through the shared helper', L.ordersMissing({ code: 'PGRST205' }));
}

// ── Removing a table with an open order ─────────────────────────────────────
{
  fresh();
  await call('POST', { table_id: T1, line_id: U(701), item_id: DOSA, quantity: 1 });
  const r = await TB.DELETE(mk('/api/business/tables', 'DELETE', { id: T1 }));
  const j = await r.json();
  check('a table with an open order cannot be removed', r.status === 409 && j.error === 'table_busy' && mockDb.tables.business_tables.find((t) => t.id === T1).is_active === true);
  const r2 = await TB.DELETE(mk('/api/business/tables', 'DELETE', { id: T2 }));
  check('a free table still can', r2.status === 200 && mockDb.tables.business_tables.find((t) => t.id === T2).is_active === false);
}

// ── The migration, the screens and the words ────────────────────────────────
{
  const sql = fs.readFileSync(new URL('../supabase/migrations/20261210180000_restaurant_table_orders.sql', import.meta.url), 'utf8');
  check('one open order per table, kept by the database', /unique index if not exists business_table_orders_one_open\s+on public\.business_table_orders \(table_id\) where status = 'open'/.test(sql));
  check('row security on both tables, read by owner and active members only', (sql.match(/enable row level security/g) || []).length === 2
    && (sql.match(/owner_user_id = auth\.uid\(\)/g) || []).length === 2 && (sql.match(/m\.status = 'active'/g) || []).length === 2);
  check('phones cannot write orders directly', /revoke insert, update, delete, truncate on public\.business_table_orders from anon, authenticated/.test(sql)
    && /revoke insert, update, delete, truncate on public\.business_table_order_items from anon, authenticated/.test(sql));
  check('database limits match the screen (80-letter names, quantity up to 999, notes 120)', /between 1 and 80/.test(sql) && /quantity <= 999/.test(sql) && /length\(note\) <= 120/.test(sql));
  const page = fs.readFileSync(new URL('../src/app/b/tables/[id]/page.jsx', import.meta.url), 'utf8');
  const list = fs.readFileSync(new URL('../src/app/b/tables/page.jsx', import.meta.url), 'utf8');
  check('a dish that may not have arrived is sent again with the same id', /if \(method === 'POST'\) setRetry\(payload\)/.test(page) && /send\('POST', retry\)/.test(page));
  check('busy or free shows only when the orders are known', /\{open && \(open\[tb\.id\]/.test(list));
  const keys = new Set([...page.matchAll(/\bt\('(\w+)'/g)].map((m) => m[1]));
  const listKeys = ['busy', 'free', 'tableBusy'];
  for (const lang of ['en', 'te', 'hi']) {
    const w = (await import(`../src/lib/biz-words/${lang}.js`)).default;
    const miss = [...keys].filter((k) => !w.tableOrder?.[k]).concat(listKeys.filter((k) => !w.tables?.[k]));
    check(`every order word is there in ${lang}`, keys.size > 25 && miss.length === 0, miss.join(','));
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
