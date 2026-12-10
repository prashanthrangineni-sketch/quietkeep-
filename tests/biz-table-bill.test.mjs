// tests/biz-table-bill.test.mjs
// The bill from a restaurant table, readiness item 10 part 4 (10 Dec 2026).
// Runs the real route against tests/mock-supabase.mjs. table_order_bill and
// table_bill_record are stood in for below with the same rules as the SQL
// (migration 20261210200000), which was also run on a real Postgres (see the PR).

import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test_secret';

const { mockDb } = await import('./mock-supabase.mjs');
const B = await import('../src/app/api/business/tables/bill/route.js');
const L = await import('../src/lib/table-bill.js');
const { tableSaleId, planTableStock } = await import('../src/lib/table-sale.js');
const UNDO = await import('../src/app/api/business/counter/undo/route.js');
const C = await import('../src/app/api/business/counter/route.js');
const { receiptLines } = await import('../src/lib/biz-bill.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const U = (n) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const call = async (method, body, query = '') => {
  const r = await B[method](new Request(`http://localhost/api/business/tables/bill${query}`, {
    method, headers: { Authorization: 'Bearer t', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }));
  return { status: r.status, json: await r.json().catch(() => null) };
};
const T1 = U(1), T2 = U(2), O1 = U(11), O2 = U(12), OX = U(19), OEMPTY = U(14);
const ERR = (message, code = 'P0001') => ({ data: null, error: { code, message } });
let roles, missing, recordFails;
const T = () => mockDb.tables;
const stock = (id) => T().inventory_items.find((i) => i.id === id).current_stock;
const paise = (l) => Math.round(Math.round(Number(l.unit_price) * 100) * Math.round(Number(l.quantity) * 1000) / 1000);

function fresh() {
  mockDb.reset();
  missing = false; recordFails = false;
  for (const k of ['business_tables', 'business_table_orders', 'business_table_order_items', 'business_sales', 'business_ledger', 'inventory_items']) T()[k] = T()[k] || [];
  for (const k of ['business_tables', 'business_table_orders', 'business_table_order_items', 'business_sales', 'business_ledger', 'stock_movements', 'inventory_items']) T()[k] = [];
  T().inventory_items.push({ id: 'coffee', workspace_id: 'ws1', name: 'Coffee', current_stock: 10, status: 'active' }, { id: 'idli', workspace_id: 'ws1', name: 'Idli', current_stock: 50, status: 'active' });
  T().business_workspaces.push(
    { id: 'ws1', owner_user_id: 'u1', name: 'Sri Sai Tiffins', upi_id: 'srisai@upi', customer_languages: ['te'], phone: '9000000000', secret_note: 'not for receipts' },
    { id: 'ws2', owner_user_id: 'u9', name: 'Other' });
  T().business_members.push({ workspace_id: 'ws1', user_id: 'u2', status: 'active' });
  roles = { u2: { 'billing.create': true, 'billing.view': true } };
  mockDb.rpcHandlers.check_biz_permission = (a) => {
    const ws = T().business_workspaces.find((w) => w.id === a.p_workspace_id);
    if (ws && ws.owner_user_id === a.p_user_id) return { data: true, error: null };
    return { data: roles[a.p_user_id]?.[`${a.p_resource}.${a.p_action}`] === true, error: null };
  };
  T().business_tables.push({ id: T1, workspace_id: 'ws1', name: 'Table 1', is_active: true }, { id: T2, workspace_id: 'ws1', name: 'Table 2', is_active: true }, { id: U(9), workspace_id: 'ws2', name: 'Theirs', is_active: true });
  T().business_table_orders.push(
    { id: O1, workspace_id: 'ws1', table_id: T1, status: 'open' }, { id: O2, workspace_id: 'ws1', table_id: T2, status: 'open' },
    { id: OEMPTY, workspace_id: 'ws1', table_id: T2, status: 'open' }, { id: OX, workspace_id: 'ws2', table_id: U(9), status: 'open' });
  const line = (id, order, name, price, q, status = 'sent', item_id = null) => ({ id: U(id), order_id: order, workspace_id: order === OX ? 'ws2' : 'ws1', item_id, name, unit_price: price, quantity: q, status, created_at: new Date(Date.now() + id).toISOString() });
  T().business_table_order_items.push(
    line(101, O1, 'Idli', 30, 2), line(102, O1, 'Dosa', 1, 0.575), line(103, O1, 'Tea', 12, 1, 'cancelled'), line(104, O1, 'Vada', 25, 1, 'new'),
    line(105, O2, 'Coffee', 20, 2, 'sent', 'coffee'), line(106, OEMPTY, 'Gone', 10, 1, 'cancelled'), line(109, OX, 'Their dish', 99, 1));
  // Stand-in for table_order_bill (same rules as the SQL).
  mockDb.rpcHandlers.table_order_bill = (a) => {
    if (missing) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.table_order_bill' } };
    if (!['cash', 'upi'].includes(a.p_payment_mode)) return ERR('payment_mode_invalid');
    const o = T().business_table_orders.find((x) => x.id === a.p_order_id && x.workspace_id === a.p_workspace_id);
    if (!o) return ERR('order_not_found', 'P0002');
    if (o.status === 'billed') return { data: { status: 'already', order_id: o.id, table_id: o.table_id, total: o.bill_total, payment_mode: o.payment_mode, sale_id: o.sale_id ?? null }, error: null };
    if (o.status !== 'open') return ERR('order_closed');
    const live = T().business_table_order_items.filter((l) => l.order_id === o.id && l.status !== 'cancelled');
    if (!live.length) return ERR('nothing_to_bill');
    const total = live.reduce((s, l) => s + paise(l), 0) / 100;
    if (a.p_expected_total == null || !Array.isArray(a.p_expected_lines)) return ERR('expected_missing');
    if (Math.round(a.p_expected_total * 100) !== Math.round(total * 100)) return ERR('total_changed');
    const same = new Set(a.p_expected_lines.filter((e) => live.some((l) => l.id === e.id && Number(l.quantity) === e.quantity && Number(l.unit_price) === e.unit_price)).map((e) => e.id));
    if (a.p_expected_lines.length !== live.length || same.size !== live.length) return ERR('total_changed');
    Object.assign(o, { status: 'billed', closed_at: new Date().toISOString(), closed_by: a.p_user, bill_total: total, payment_mode: a.p_payment_mode, sale_id: null });
    return { data: { status: 'billed', order_id: o.id, table_id: o.table_id, total, payment_mode: a.p_payment_mode, sale_id: null, lines: live.length }, error: null };
  };
  // Stand-in for table_bill_record: all or nothing, like the SQL transaction.
  mockDb.rpcHandlers.table_bill_record = (a) => {
    if (missing) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.table_bill_record' } };
    if (recordFails) return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    const o = T().business_table_orders.find((x) => x.id === a.p_order_id && x.workspace_id === a.p_workspace_id);
    if (!o) return ERR('order_not_found', 'P0002');
    if (o.status !== 'billed') return ERR('order_not_billed');
    if (o.sale_id) return { data: { status: 'already', sale_id: o.sale_id }, error: null };
    const live = T().business_table_order_items.filter((l) => l.order_id === o.id && l.status !== 'cancelled');
    const total = live.reduce((s, l) => s + paise(l), 0) / 100;
    const sp = a.p_sale;
    if (Math.round(total * 100) !== Math.round(o.bill_total * 100) || Math.round(sp.total * 100) !== Math.round(o.bill_total * 100)
      || sp.payment_mode !== o.payment_mode || sp.items.length !== live.length || !Array.isArray(a.p_moves)) return ERR('bill_mismatch');
    if (T().business_sales.some((x) => x.id === sp.id || x.client_sale_id === sp.client_sale_id)) return ERR('bill_key_taken');
    T().business_sales.push({ id: sp.id, workspace_id: a.p_workspace_id, client_sale_id: sp.client_sale_id, items: sp.items, total_amount: o.bill_total,
      payment_mode: o.payment_mode, status: 'completed', source: 'table', created_by: sp.created_by, metadata: sp.metadata, created_at: new Date().toISOString() });
    for (const m of a.p_moves) {
      const it = T().inventory_items.find((i) => i.id === m.item_id && i.workspace_id === a.p_workspace_id);
      if (!it) continue;
      it.current_stock = Number(it.current_stock || 0) - m.qty;
      T().stock_movements.push({ id: `mv${T().stock_movements.length}`, workspace_id: a.p_workspace_id, item_id: it.id, change: -m.qty, balance_after: it.current_stock, reason: m.reason, reference_id: sp.id });
    }
    if (o.bill_total > 0) T().business_ledger.push({ id: `led${T().business_ledger.length}`, workspace_id: a.p_workspace_id, entry_type: 'credit', category: 'sales', amount: o.bill_total,
      payment_method: o.payment_mode, source: 'counter', invoice_number: `counter:${sp.id}`, party_name: sp.party_name });
    o.sale_id = sp.id;
    return { data: { status: 'recorded', sale_id: sp.id }, error: null };
  };
}
// What the waiter's screen sends: the dishes it shows and their total.
const seen = (orderId) => {
  const live = T().business_table_order_items.filter((l) => l.order_id === orderId && l.status !== 'cancelled');
  return { expected_total: live.reduce((s, l) => s + paise(l), 0) / 100, expected_lines: live.map((l) => ({ id: l.id, quantity: Number(l.quantity), unit_price: Number(l.unit_price) })) };
};
const billIt = (orderId, mode, extra = {}) => call('POST', { order_id: orderId, payment_mode: mode, ...seen(orderId), ...extra });

// ── The plain functions ────────────────────────────────────────────────────
{
  const r = L.billSaleItems([{ name: 'Dosa', unit_price: 1, quantity: 0.575, status: 'sent' }, { name: 'Tea', unit_price: 12, quantity: 1, status: 'cancelled' }, { item_id: 'i1', name: 'Idli', unit_price: 30, quantity: 2, status: 'new' }]);
  check('the bill leaves out cancelled dishes and rounds each dish to the paisa (₹1 × 0.575 is ₹0.58)', r.total === 60.58 && r.items.length === 2 && r.items[0].total_price === 0.58 && r.items[1].item_id === 'i1' && !('item_id' in r.items[0]));
  check('the receipt lines add up to the bill total', receiptLines({ items: r.items }).reduce((s, l) => s + Math.round(l.amount * 100), 0) === 6058);
  check('an old counter receipt (no stored line amount) still rounds exactly', receiptLines({ items: [{ name: 'X', quantity: 0.575, unit_price: 1 }] })[0].amount === 0.58);
  check('the sale key is the order, so a retry finds the same sale', L.billClientId(O1.toUpperCase()) === `table:${O1}` && tableSaleId(O1.toUpperCase()) === tableSaleId(O1) && /^[0-9a-f-]{36}$/.test(tableSaleId(O1)));
  const inv = [
    { id: 'tea', name: 'Tea', sku: 'T-1', recipe: [] },
    { id: 'milk', name: 'Milk', recipe: null },
    { id: 'dosa', name: 'Dosa', recipe: { ingredients: [{ item_id: 'batter', quantity: 0.2 }, { name: 'oil', qty: 0.01 }, { name: 'nothing', qty: 1 }] } },
    { id: 'batter', name: 'Batter' }, { id: 'oil', name: 'Oil' },
  ];
  const plan = planTableStock([
    { item_id: 'tea', name: 'x', quantity: 2 }, { name: 'MILK ', quantity: 1 }, { name: 'Dosa', quantity: 3 }, { name: 'Unknown', quantity: 1 }, { name: 'Tea', quantity: 0 },
  ], inv);
  check('the stock plan matches dishes as the counter does (by item, then name; a recipe takes its ingredients)',
    JSON.stringify(plan) === JSON.stringify([
      { item_id: 'tea', qty: 2, reason: 'counter_sale' }, { item_id: 'milk', qty: 1, reason: 'counter_sale' },
      { item_id: 'batter', qty: 0.6, reason: 'recipe_sale' }, { item_id: 'oil', qty: 0.03, reason: 'recipe_sale' },
    ]), JSON.stringify(plan));
  check('the bill step or columns missing are recognised', L.billMissing({ code: 'PGRST202', message: 'Could not find the function public.table_order_bill' }) && L.billMissing({ code: 'PGRST202', message: 'Could not find the function public.table_bill_record' }) && L.billMissing({ code: '42703', message: 'column business_table_orders.sale_id does not exist' }) && !L.billMissing({ code: '23505', message: 'dup' }));
}

// ── Billing a table ────────────────────────────────────────────────────────
{
  fresh(); mockDb.mockUser = { id: 'u2', email: 'w@example.com' };
  const r = await billIt(O1, 'upi');
  const o = T().business_table_orders.find((x) => x.id === O1);
  const sales = T().business_sales.filter((s) => s.client_sale_id === `table:${O1}`);
  check('a waiter bills a table: the order closes with its total, and one sale is recorded', r.status === 200 && r.json.ok === true && o.status === 'billed' && o.bill_total === 85.58 && sales.length === 1, JSON.stringify(r.json));
  check('...the sale has the dishes (not the cancelled one), the total and UPI', sales[0]?.total_amount === 85.58 && sales[0].payment_mode === 'upi' && sales[0].items.length === 3 && !sales[0].items.some((i) => i.name === 'Tea') && sales[0].source === 'table');
  check('...the order remembers its sale, and the receipt comes back with the shop details it needs', o.sale_id === sales[0]?.id && r.json.sale?.total_amount === 85.58 && r.json.shop?.upi_id === 'srisai@upi');
  check('...the day\'s sales book has the income, kept as a counter sale\'s (so the counter undo finds it)', T().business_ledger.filter((x) => x.amount === 85.58 && x.payment_method === 'upi' && x.invoice_number === `counter:${sales[0]?.id}`).length === 1);

  const again = await call('POST', { order_id: O1, payment_mode: 'cash' });
  check('billing again (a retry) gives the same bill and makes no second sale; the first payment mode stays',
    again.status === 200 && again.json.already === true && again.json.sale?.id === sales[0]?.id && T().business_sales.filter((s) => s.client_sale_id === `table:${O1}`).length === 1 && again.json.sale.payment_mode === 'upi');

  const stale = await billIt(O1, 'cash', { expected_total: 1 });
  check('a second phone billing the same table gets the real bill back, marked as already billed', stale.status === 200 && stale.json.already === true && stale.json.sale?.payment_mode === 'upi' && stale.json.sale?.total_amount === 85.58);
  const empty = await call('POST', { order_id: OEMPTY, payment_mode: 'cash' });
  check('an order with every dish cancelled is not billed', empty.status === 409 && empty.json.error === 'nothing_to_bill');
  const theirs = await call('POST', { order_id: OX, payment_mode: 'cash' });
  check('another shop\'s order is refused and stays open', theirs.status === 404 && T().business_table_orders.find((x) => x.id === OX).status === 'open');
  const card = await billIt(O2, 'card');
  const bad = await call('POST', { order_id: 'nope', payment_mode: 'cash' });
  check('an unknown payment type or order id is refused', card.status === 400 && card.json.error === 'payment_mode_invalid' && bad.status === 404 && T().business_table_orders.find((x) => x.id === O2).status === 'open');

  const g = await call('GET', undefined, `?table_id=${T1}`);
  check('the table shows its latest bill to print again, and nothing to finish', g.status === 200 && g.json.unfinished.length === 0 && g.json.last?.id === sales[0]?.id && g.json.shop?.name === 'Sri Sai Tiffins');
}

// ── The sale step fails: nothing is recorded, Finish records it once ─────
{
  fresh(); mockDb.mockUser = { id: 'u1', email: 'owner@example.com' };
  recordFails = true;
  const r = await billIt(O2, 'cash');
  const o = T().business_table_orders.find((x) => x.id === O2);
  check('if the sale cannot be recorded the bill is not called done (no made-up sale)', r.status === 500 && r.json.error === 'bill_not_saved' && o.status === 'billed' && o.sale_id == null && T().business_sales.length === 0, JSON.stringify(r.json));
  const g = await call('GET', undefined, `?table_id=${T2}`);
  const all = await call('GET');
  check('...and nothing was taken from stock or booked as income', stock('coffee') === 10 && T().business_ledger.length === 0 && T().stock_movements.length === 0);
  check('...the table and the Tables screen show "bill not finished"', g.json.unfinished.length === 1 && g.json.unfinished[0].order_id === O2 && g.json.unfinished[0].total === 40 && all.json.unfinished.some((u) => u.table_id === T2));
  recordFails = false;
  const fin = await call('POST', { order_id: O2, payment_mode: 'upi' });
  check('"Finish the bill" (no dishes sent) records the sale once, with the payment mode chosen at billing', fin.status === 200 && fin.json.sale?.payment_mode === 'cash' && T().business_sales.length === 1 && T().business_table_orders.find((x) => x.id === O2).sale_id === T().business_sales[0].id, JSON.stringify(fin.json));
  const g2 = await call('GET', undefined, `?table_id=${T2}`);
  check('...and then nothing is left to finish', g2.json.unfinished.length === 0);
  check('...stock taken once (10 → 8) and income booked once', stock('coffee') === 8 && T().stock_movements.length === 1 && T().business_ledger.filter((x) => x.amount === 40).length === 1);
  const fin2 = await call('POST', { order_id: O2, payment_mode: 'cash' });
  check('finishing again changes nothing', fin2.status === 200 && fin2.json.already === true && stock('coffee') === 8 && T().business_ledger.length === 1 && T().business_sales.length === 1);
}

// ── Shop items cannot be read: nothing recorded ───────────────────────────
{
  fresh(); mockDb.mockUser = { id: 'u1', email: 'owner@example.com' };
  const real = mockDb.rpcHandlers.table_bill_record;
  let called = false;
  mockDb.rpcHandlers.table_bill_record = (a) => { called = true; return real(a); };
  mockDb.failQueries.add('inventory_items');
  const r = await billIt(O2, 'cash');
  mockDb.failQueries.delete('inventory_items');
  check('if the shop\'s items cannot be read, no sale is recorded without its stock; the bill waits to be finished', r.status === 500 && r.json.error === 'bill_not_saved' && !called && T().business_sales.length === 0 && T().business_table_orders.find((x) => x.id === O2).sale_id == null, JSON.stringify(r.json));
}

// ── A shop with more than 1,000 items: every one is read ─────────────────
{
  fresh(); mockDb.mockUser = { id: 'u1', email: 'owner@example.com' };
  const many = [];
  for (let i = 0; i < 2500; i++) many.push({ id: `a${String(i).padStart(5, '0')}`, workspace_id: 'ws1', name: `Thing ${i}`, current_stock: 5 });
  // Coffee sorts after all of them, so it is on the third page.
  T().inventory_items.find((x) => x.id === 'coffee').id = 'zcoffee';
  T().business_table_order_items.find((l) => l.id === U(105)).item_id = 'zcoffee';
  T().inventory_items.push(...many);
  const r = await billIt(O2, 'cash');
  check('a dish whose item is past the first 1,000 still takes its stock', r.status === 200 && stock('zcoffee') === 8, JSON.stringify(r.json));
}
{
  fresh(); mockDb.mockUser = { id: 'u1', email: 'owner@example.com' };
  for (let i = 0; i < 1500; i++) T().inventory_items.push({ id: `a${String(i).padStart(5, '0')}`, workspace_id: 'ws1', name: `Thing ${i}`, current_stock: 5 });
  let calls = 0;
  const realFrom = mockDb.failQueries;
  const orig = Set.prototype.has;
  // The second page of items fails.
  mockDb.failQueries = new (class extends Set { has(t) { if (t === 'inventory_items' && ++calls === 2) return true; return orig.call(this, t); } })();
  const r = await billIt(O2, 'cash');
  mockDb.failQueries = realFrom;
  check('if any page of items cannot be read, nothing is recorded and the bill waits to be finished', r.status === 500 && T().business_sales.length === 0 && stock('coffee') === 10 && T().business_table_orders.find((x) => x.id === O2).sale_id == null, JSON.stringify(r.json));
}

// ── A sale taken back with the counter's undo ─────────────────────────────
{
  fresh(); mockDb.mockUser = { id: 'u2', email: 'w@example.com' };
  roles.u2['billing.edit'] = false;
  const r = await billIt(O2, 'upi');
  const saleId = r.json.sale?.id;
  const undo = (id) => UNDO.POST(new Request('http://localhost/api/business/counter/undo', { method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify({ sale_id: id }) }));
  const mine = await undo(saleId);
  check('a waiter cannot undo a table bill (even their own, at once): the owner decides', mine.status === 403 && T().business_sales[0].status !== 'cancelled');
  mockDb.mockUser = { id: 'u1', email: 'owner@example.com' };
  const own = await undo(saleId);
  check('the owner can take a table bill back: stock and income come back', own.status === 200 && T().business_sales[0].status === 'cancelled' && stock('coffee') === 10 && T().business_ledger.length === 0, JSON.stringify(await own.clone().json().catch(() => null)));
  const fin = await call('POST', { order_id: O2, payment_mode: 'upi' });
  check('...after that the bill cannot be "finished" again: nothing is taken or booked a second time', fin.status === 409 && fin.json.error === 'bill_cancelled' && stock('coffee') === 10 && T().business_ledger.length === 0 && T().business_sales.length === 1);
  const g = await call('GET', undefined, `?table_id=${T2}`);
  check('...and it is neither offered for printing nor listed as to finish', g.json.last === null && g.json.unfinished.length === 0);
}

// ── A sale that is not this bill's is never accepted ──────────────────────
{
  fresh(); mockDb.mockUser = { id: 'u2', email: 'w@example.com' };
  const planted = await C.POST(new Request('http://localhost/api/business/counter', { method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_sale_id: `table:${O2}`, items: [{ name: 'Coffee', quantity: 1, unit_price: 1 }] }) }));
  check('the counter refuses a sale key that belongs to a table bill', planted.status === 400 && T().business_sales.length === 0);
  T().business_sales.push({ id: tableSaleId(O2), workspace_id: 'ws1', client_sale_id: `table:${O2}`, items: [], total_amount: 1, payment_mode: 'cash', status: 'completed', source: 'table' });
  const r = await billIt(O2, 'cash');
  check('a sale already holding this bill\'s key is never taken as the bill; nothing is taken or booked', r.status === 409 && r.json.error === 'bill_key_taken' && T().business_table_orders.find((x) => x.id === O2).sale_id == null && stock('coffee') === 10 && T().business_ledger.length === 0);
}

// ── The dishes the waiter saw ──────────────────────────────────────────────
{
  fresh(); mockDb.mockUser = { id: 'u2', email: 'w@example.com' };
  const none = await call('POST', { order_id: O1, payment_mode: 'cash' });
  check('an open order is not billed without the dishes the waiter saw', none.status === 400 && none.json.error === 'expected_missing' && T().business_table_orders.find((x) => x.id === O1).status === 'open');
  const r = await billIt(O1, 'cash', { expected_total: 60 });
  check('if the total changed since the waiter looked, nothing is billed', r.status === 409 && r.json.error === 'total_changed' && T().business_table_orders.find((x) => x.id === O1).status === 'open');
  // Same total, different dishes: Idli ×2 (₹60) became Idli ×1 + another ₹30 dish.
  const s0 = seen(O1);
  const lines = T().business_table_order_items;
  lines.find((l) => l.id === U(101)).quantity = 1;
  lines.push({ id: U(120), order_id: O1, workspace_id: 'ws1', name: 'Pongal', unit_price: 30, quantity: 1, status: 'new', created_at: new Date().toISOString() });
  const swapped = await call('POST', { order_id: O1, payment_mode: 'cash', ...s0 });
  check('if the dishes changed but the total is the same, nothing is billed', swapped.status === 409 && swapped.json.error === 'total_changed' && T().business_table_orders.find((x) => x.id === O1).status === 'open');
  const twice = await call('POST', { order_id: O1, payment_mode: 'cash', ...seen(O1), expected_lines: [...seen(O1).expected_lines.slice(0, 3), seen(O1).expected_lines[0]] });
  check('a dish counted twice in place of another is not accepted', twice.status === 409 && twice.json.error === 'total_changed');
  const junk = await call('POST', { order_id: O1, payment_mode: 'cash', expected_total: 1, expected_lines: [{ id: 'x', quantity: 'a' }] });
  check('a malformed list of dishes is refused', junk.status === 400);
  const ok = await billIt(O1, 'cash');
  check('...with the dishes as they are now it bills', ok.status === 200 && ok.json.sale.total_amount === 85.58);
}

// ── Who may bill ───────────────────────────────────────────────────────────
{
  fresh(); mockDb.mockUser = { id: 'u2', email: 'w@example.com' };
  roles.u2 = { 'billing.view': true };
  const p = await billIt(O1, 'cash');
  const g = await call('GET', undefined, `?table_id=${T1}`);
  check('view-only staff can see the bills but not bill a table', p.status === 403 && g.status === 200 && T().business_table_orders.find((x) => x.id === O1).status === 'open');
  roles.u2 = {};
  check('staff with no billing access are refused', (await call('GET', undefined, `?table_id=${T1}`)).status === 403);
  mockDb.mockUser = null;
  check('no sign-in is refused', (await call('POST', { order_id: O1, payment_mode: 'cash' })).status === 401);
}

// ── Before the database update ─────────────────────────────────────────────
{
  fresh(); mockDb.mockUser = { id: 'u1', email: 'owner@example.com' };
  missing = true;
  const r = await billIt(O1, 'cash');
  check('before the database update a bill says so (503) and nothing is billed', r.status === 503 && r.json.error === 'bill_not_ready' && T().business_table_orders.find((x) => x.id === O1).status === 'open' && T().business_sales.length === 0);
}

// ── The SQL and the screens ────────────────────────────────────────────────
{
  const sql = fs.readFileSync(new URL('../supabase/migrations/20261210200000_restaurant_table_bill.sql', import.meta.url), 'utf8');
  check('billing locks the table first, so no dish is added or changed while it bills', /perform 1 from business_tables where id = v_order\.table_id for update/.test(sql));
  check('the database adds up each dish rounded to the paisa, without cancelled ones', /sum\(round\(unit_price \* quantity, 2\)\)/.test(sql) && /status <> 'cancelled'/.test(sql));
  check('only the server can bill or record (phones cannot call the steps)',
    /revoke all on function public\.table_order_bill\(uuid, uuid, text, uuid, numeric, jsonb\) from public, anon, authenticated/.test(sql) && /grant execute on function public\.table_order_bill\(uuid, uuid, text, uuid, numeric, jsonb\) to service_role/.test(sql)
    && /revoke all on function public\.table_bill_record\(uuid, uuid, jsonb, jsonb\) from public, anon, authenticated/.test(sql) && /grant execute on function public\.table_bill_record\(uuid, uuid, jsonb, jsonb\) to service_role/.test(sql));
  check('the older bill steps are dropped (no unchecked way to bill left)', /drop function if exists public\.table_order_bill\(uuid, uuid, text, uuid\);/.test(sql) && /drop function if exists public\.table_order_bill\(uuid, uuid, text, uuid, numeric\);/.test(sql));
  check('the sale, its stock and its income are one database step, and it locks the order', /insert into business_sales/.test(sql) && /insert into stock_movements/.test(sql) && /insert into business_ledger/.test(sql) && /from business_table_orders where id = p_order_id for update/.test(sql));
  check('the income goes on the shop\'s day (Indian time), not the UTC day', /\(now\(\) at time zone 'Asia\/Kolkata'\)::date/.test(sql));
  check('a table with a bill to finish is not removed', /status = 'billed' and sale_id is null\)\)\) then\s+raise exception 'table_busy'/.test(sql));
  check('a billed order always has its total and payment mode', /check \(status <> 'billed' or \(bill_total is not null and payment_mode is not null\)\)/.test(sql));
  const comp = fs.readFileSync(new URL('../src/components/biz/TableBill.jsx', import.meta.url), 'utf8');
  check('the bill asks before closing the table and shows the UPI QR on a UPI bill', /window\.confirm\(t\('confirm'/.test(comp) && /<PayQr /.test(comp));
  check('an unclear answer never says "billed"; the to-finish list decides', /setMsg\(t\('notSure'\)\)/.test(comp) && /data-testid="bill-finish"/.test(comp));
  check('a waiter whose screen was out of date is told, on the receipt itself, what was really billed', /already: !!\(json\.already && ask\)/.test(comp) && /receipt\.already && \(/.test(comp) && /data-testid="bill-already"/.test(comp));
  check('a new bill sends the dishes the waiter saw and their total', /expected_lines: \(lines \|\| \[\]\)\.map/.test(comp) && /expected_total: Number\(total\)/.test(comp));
  const page = fs.readFileSync(new URL('../src/app/b/tables/[id]/page.jsx', import.meta.url), 'utf8');
  check('the table screen shows the bill, and only to staff who may take orders', /<TableBill /.test(page) && /lines=\{live\}/.test(page) && /canBill=\{st\.can_take !== false\}/.test(page));
  const list = fs.readFileSync(new URL('../src/app/b/tables/page.jsx', import.meta.url), 'utf8');
  check('the Tables screen flags a table whose bill is not finished', /data-testid="table-bill-unfinished"/.test(list));
  const keys = new Set([...comp.matchAll(/\bt\('(\w+)'/g)].map((m) => m[1]));
  for (const lang of ['en', 'te', 'hi']) {
    const w = (await import(`../src/lib/biz-words/${lang}.js`)).default;
    const miss = [...keys].filter((k) => !w.tableBill?.[k]).concat(w.tables?.billToFinish ? [] : ['tables.billToFinish']);
    check(`every bill word is there in ${lang}`, keys.size > 15 && miss.length === 0, miss.join(','));
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
