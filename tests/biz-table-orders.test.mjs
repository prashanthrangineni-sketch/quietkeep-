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
  installOrderFunctions();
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

// ── Stand-ins for the database functions (migration 20261210180000) ────────
// Same rules as the SQL, which was also run on a real Postgres (see the PR).
const ERR = (message, code = 'P0001') => ({ data: null, error: { code, message } });
let fnMissing = false;
function installOrderFunctions() {
  fnMissing = false;
  const T = mockDb.tables;
  const H = mockDb.rpcHandlers;
  const gone = () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.table_order_add_line' } });
  H.table_order_add_line = (a) => {
    if (fnMissing) return gone();
    const tb = T.business_tables.find((t) => t.id === a.p_table_id && t.workspace_id === a.p_workspace_id);
    if (!tb || tb.is_active === false) return ERR('table_not_found', 'P0002');
    const prev = T.business_table_order_items.find((l) => l.id === a.p_line_id);
    if (prev) {
      const po = T.business_table_orders.find((o) => o.id === prev.order_id);
      if (prev.workspace_id === a.p_workspace_id && po?.table_id === a.p_table_id && po?.status === 'open') return { data: { status: 'already', order_id: po.id }, error: null };
      if (prev.workspace_id === a.p_workspace_id && po?.table_id === a.p_table_id) return ERR('order_closed');
      return ERR('line_id_taken');
    }
    let name = a.p_name; let price = a.p_unit_price;
    if (a.p_item_id) {
      const it = T.inventory_items.find((i) => i.id === a.p_item_id && i.workspace_id === a.p_workspace_id);
      if (!it || (it.status != null && it.status !== 'active')) return ERR('item_not_found', 'P0002');
      if (it.selling_price == null) return ERR('price_missing');
      name = String(it.name).trim().replace(/\s+/g, ' ').slice(0, 80); price = Number(it.selling_price);
    }
    if (price == null) return ERR('price_invalid');
    let o = T.business_table_orders.find((x) => x.table_id === a.p_table_id && x.workspace_id === a.p_workspace_id && x.status === 'open');
    if (!o) { o = { id: `f0d00000-0000-4000-8000-${String(T.business_table_orders.length).padStart(12, '0')}`, workspace_id: a.p_workspace_id, table_id: a.p_table_id, status: 'open', opened_by: a.p_user, opened_at: new Date().toISOString(), closed_at: null }; T.business_table_orders.push(o); }
    if (T.business_table_order_items.filter((l) => l.order_id === o.id && l.status !== 'cancelled').length >= 300) return ERR('too_many_lines');
    T.business_table_order_items.push({ id: a.p_line_id, order_id: o.id, workspace_id: a.p_workspace_id, item_id: a.p_item_id, name, unit_price: price, quantity: a.p_quantity, note: a.p_note, status: 'new', added_by: a.p_user, created_at: new Date().toISOString() });
    return { data: { status: 'added', order_id: o.id }, error: null };
  };
  H.table_order_change_line = (a) => {
    if (fnMissing) return gone();
    const l = T.business_table_order_items.find((x) => x.id === a.p_line_id && x.workspace_id === a.p_workspace_id);
    if (!l) return ERR('line_not_found', 'P0002');
    const o = T.business_table_orders.find((x) => x.id === l.order_id);
    if (o.status !== 'open') return ERR('order_closed');
    if (l.status === 'cancelled') return a.p_cancel ? { data: { status: 'already', table_id: o.table_id }, error: null } : ERR('line_cancelled');
    if (l.status === 'sent' && !a.p_may_change_sent) return ERR('line_sent', '42501');
    if (a.p_cancel) l.status = 'cancelled';
    else { if (a.p_from == null || Number(l.quantity) !== Number(a.p_from)) return { data: { status: 'changed', table_id: o.table_id }, error: null }; l.quantity = a.p_quantity; }
    l.updated_at = new Date().toISOString();
    return { data: { status: 'done', table_id: o.table_id }, error: null };
  };
  H.table_order_cancel = (a) => {
    if (fnMissing) return gone();
    const o = T.business_table_orders.find((x) => x.id === a.p_order_id && x.workspace_id === a.p_workspace_id);
    if (!o) return ERR('order_not_found', 'P0002');
    if (o.status !== 'open') return ERR('order_closed');
    if (!a.p_may_change_sent && T.business_table_order_items.some((l) => l.order_id === o.id && l.status === 'sent')) return ERR('line_sent', '42501');
    Object.assign(o, { status: 'cancelled', closed_at: new Date().toISOString(), closed_by: a.p_user });
    return { data: { status: 'done', table_id: o.table_id }, error: null };
  };
  H.table_remove = (a) => {
    if (fnMissing) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.table_remove' } };
    const tb = T.business_tables.find((t) => t.id === a.p_table_id && t.workspace_id === a.p_workspace_id && t.is_active !== false);
    if (!tb) return ERR('not_found', 'P0002');
    if (T.business_table_orders.some((o) => o.table_id === tb.id && o.status === 'open')) return ERR('table_busy');
    tb.is_active = false;
    return { data: { status: 'done' }, error: null };
  };
  H.table_orders_summary = (a) => {
    if (fnMissing) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.table_orders_summary' } };
    return { data: T.business_table_orders.filter((o) => o.workspace_id === a.p_workspace_id && o.status === 'open').map((o) => {
      const ls = T.business_table_order_items.filter((l) => l.order_id === o.id && l.status !== 'cancelled');
      return { id: o.id, table_id: o.table_id, opened_at: o.opened_at, total: ls.reduce((s2, l) => s2 + Math.round(Number(l.unit_price) * Number(l.quantity) * 100) / 100, 0), lines: ls.length };
    }), error: null };
  };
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
  check('every quantity with up to 3 decimals is accepted (1.005, 1.001, 2.3 − 1)', L.cleanQty(1.005) === 1.005 && L.cleanQty(1.001) === 1.001 && L.cleanQty(2.3 - 1) === 1.3
    && Array.from({ length: 5000 }, (_, i) => (i + 1) / 1000).every((q) => L.cleanQty(q) === q));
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
  check('each dish is rounded to the paisa before adding (₹9.99 × ½ twice is ₹10.00, as on the bill)',
    L.orderTotal([{ unit_price: 9.99, quantity: 0.5 }, { unit_price: 9.99, quantity: 0.5 }]) === 10);
  // Same rounding as the database for every price ₹0.01–₹20 × quantities 0.001–3 (round half away from zero, exact).
  let mism = 0;
  for (let p = 1; p <= 2000; p += 7) for (let q = 1; q <= 3000; q += 13) {
    const exact = (BigInt(p) * BigInt(q) * 2n + 1000n) / 2000n;   // paise, half up, in whole numbers
    if (L.linePaise({ unit_price: p / 100, quantity: q / 1000 }) !== Number(exact)) mism++;
  }
  check('each dish rounds exactly as the database does (₹1.00 × 0.575 is ₹0.58)', mism === 0 && L.linePaise({ unit_price: 1, quantity: 0.575 }) === 58, String(mism));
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
  const np2 = await call('POST', { table_id: T1, line_id: U(205), item_id: NOPRICE, quantity: 1, unit_price: 0 });
  check('a list item with no price is refused, even with a price from the phone (set it under Stock)',
    np.status === 400 && np.json.error === 'price_missing' && np2.status === 400 && np2.json.error === 'price_missing' && lines().length === 3);
  const rpcArgs = mockDb.rpcCalls.filter((c) => c.fnName === 'table_order_add_line' && c.args.p_item_id);
  check('...a list dish never passes a name or price from the phone to the database', rpcArgs.length > 0 && rpcArgs.every((c) => c.args.p_unit_price === null && c.args.p_name === null));
  const old = await call('POST', { table_id: T1, line_id: U(206), item_id: OLD, quantity: 1 });
  const theirs = await call('POST', { table_id: T1, line_id: U(207), item_id: OTHERITEM, quantity: 1 });
  check('an inactive item, or another shop\'s item, cannot be added', old.status === 404 && theirs.status === 404 && lines().length === 3);
  const gone = await call('POST', { table_id: TX, line_id: U(208), item_id: DOSA, quantity: 1 });
  const other = await call('POST', { table_id: TOTHER, line_id: U(209), item_id: DOSA, quantity: 1 });
  check('a removed table, or another shop\'s table, takes no orders', gone.status === 404 && other.status === 404 && orders().length === 1);
  const bad = await call('POST', { table_id: T1, line_id: U(210), item_id: DOSA, quantity: 0 });
  const bj = await call('POST', '{oops');
  check('a bad quantity or bad request changes nothing', bad.status === 400 && bad.json.error === 'quantity_invalid' && bj.status === 400 && lines().length === 3);
  const t2 = await call('POST', { table_id: T2, line_id: U(211), item_id: TEA, quantity: 1 });
  check('another table gets its own order', t2.status === 200 && orders().length === 2);
  const sum = await call('GET');
  const s1 = sum.json.orders.find((o) => o.table_id === T1);
  check('the tables screen gets each busy table\'s total and dish count', sum.status === 200 && sum.json.orders.length === 2 && s1.total === 242.5 && s1.lines === 3, JSON.stringify(sum.json));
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
  const q = await call('PATCH', { line_id: U(301), from: 1, quantity: 3 });
  check('a waiter changes the quantity', q.status === 200 && lines()[0].quantity === 3 && q.json.total === 265);
  const x = await call('PATCH', { line_id: U(302), cancel: true });
  check('removing a dish marks it cancelled (kept) and drops it from the total', x.status === 200 && lines()[1].status === 'cancelled' && x.json.total === 240);
  const x2 = await call('PATCH', { line_id: U(302), cancel: true });
  const xq = await call('PATCH', { line_id: U(302), from: 2, quantity: 5 });
  check('removing it twice is fine; changing a removed dish is refused', x2.status === 200 && x2.json.already === true && xq.status === 409);
  const bq = await call('PATCH', { line_id: U(301), from: 3, quantity: 1000 });
  const nf = await call('PATCH', { line_id: U(999), from: 1, quantity: 1 });
  const nofrom = await call('PATCH', { line_id: U(301), quantity: 4 });
  check('a bad quantity, an unknown dish, or a change without the quantity seen is refused', bq.status === 400 && nf.status === 404 && nofrom.status === 400 && lines()[0].quantity === 3);
  const stale = await call('PATCH', { line_id: U(301), from: 2, quantity: 3 });
  check('two phones pressing "+" at once: the second is told the dish changed, nothing is lost silently',
    stale.status === 409 && stale.json.error === 'line_changed' && stale.json.lines?.length === 2 && lines()[0].quantity === 3, JSON.stringify(stale));
  // Part 3 will mark lines "sent to the kitchen"; those stay as they are for waiters.
  lines()[0].status = 'sent';
  const ws = await call('PATCH', { line_id: U(301), from: 3, quantity: 1 });
  const wc = await call('PATCH', { line_id: U(301), cancel: true });
  check('a waiter cannot change or remove what the kitchen already has', ws.status === 403 && ws.json.error === 'line_sent' && wc.status === 403 && lines()[0].quantity === 3 && lines()[0].status === 'sent');
  const wd = await call('DELETE', { order_id: orders()[0].id });
  check('...nor cancel an order the kitchen is working on', wd.status === 403 && orders()[0].status === 'open');
  owner();
  const oc = await call('PATCH', { line_id: U(301), cancel: true });
  check('the owner can', oc.status === 200 && lines()[0].status === 'cancelled');
  mockDb.mockUser = { id: 'u9', email: 'other@example.com' };
  const stranger = await call('PATCH', { line_id: U(301), from: 3, quantity: 2 });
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
  const p = await call('PATCH', { line_id: U(401), from: 1, quantity: 2 });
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
  mockDb.rpcHandlers.table_orders_summary = () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
  const g = await call('GET');
  check('a database failure is reported, not shown as "no orders"', g.status === 500 && g.json.error === 'orders_not_loaded');
  fresh();
  fnMissing = true;
  const g2 = await call('GET');
  const p2 = await call('POST', { table_id: T1, line_id: U(650), item_id: DOSA, quantity: 1 });
  check('before the database update: "needs a database update" (503) and nothing is added', g2.status === 503 && p2.status === 503 && lines().length === 0);
  const rm = await TB.DELETE(mk('/api/business/tables', 'DELETE', { id: T2 }));
  check('...and removing a table still works then (there are no orders yet)', rm.status === 200 && mockDb.tables.business_tables.find((t) => t.id === T2).is_active === false);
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
  check('row security on both tables, read by the owner and staff allowed to see or take bills', (sql.match(/enable row level security/g) || []).length === 2
    && (sql.match(/owner_user_id = auth\.uid\(\)/g) || []).length === 2
    && (sql.match(/check_biz_permission\(auth\.uid\(\), workspace_id, 'billing', 'view'\)/g) || []).length === 2);
  check('a shop\'s orders can only point at its own tables, and dishes at its own orders', /foreign key \(table_id, workspace_id\)\s+references public\.business_tables \(id, workspace_id\)/.test(sql)
    && /foreign key \(order_id, workspace_id\)\s+references public\.business_table_orders \(id, workspace_id\)/.test(sql));
  check('every change locks the table first, so two phones never cross', (sql.match(/from business_tables[^;]*for update/g) || []).length >= 4);
  check('the change functions are for the server key only', (sql.match(/from public, anon, authenticated;/g) || []).length === 5 && (sql.match(/to service_role;/g) || []).length === 5);
  check('phones cannot write orders directly', /revoke insert, update, delete, truncate on public\.business_table_orders from anon, authenticated/.test(sql)
    && /revoke insert, update, delete, truncate on public\.business_table_order_items from anon, authenticated/.test(sql));
  check('database limits match the screen (80-letter names, quantity up to 999, notes 120)', /between 1 and 80/.test(sql) && /quantity <= 999/.test(sql) && /length\(note\) <= 120/.test(sql));
  const page = fs.readFileSync(new URL('../src/app/b/tables/[id]/page.jsx', import.meta.url), 'utf8');
  const list = fs.readFileSync(new URL('../src/app/b/tables/page.jsx', import.meta.url), 'utf8');
  check('a dish that may not have arrived is sent again with the same id', /setRetry\(method === 'POST' \? payload : null\)/.test(page) && /send\('POST', retry\)/.test(page));
  check('after an unclear result the screen reloads what the server has', (page.match(/await load\(\);\s+\/\/ show what the server has now/g) || []).length === 1);
  check('a quantity change carries the quantity seen', /from: Number\(line\.quantity\)/.test(page));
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
