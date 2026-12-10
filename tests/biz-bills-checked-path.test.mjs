// tests/biz-bills-checked-path.test.mjs
// Bills go through the permission-checked server path (readiness item 2).
//
// Before 10 Dec 2026 the Bills screen wrote business_invoices straight from
// the phone: bills never lowered stock, status changes were unchecked, and a
// failed save said nothing. Runs the real route against tests/mock-supabase.mjs.

import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test_secret';

const { mockDb } = await import('./mock-supabase.mjs');
const { POST, PATCH, GET } = await import('../src/app/api/business/invoices/route.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const req = (method, body) => new Request('http://localhost/api/business/invoices', {
  method, headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
const stockOf = (id) => mockDb.tables.inventory_items.find(i => i.id === id).current_stock;

function freshShop() {
  mockDb.reset();
  mockDb.tables.business_workspaces.push({ id: 'ws1', owner_user_id: 'u1' }, { id: 'ws2', owner_user_id: 'u9' });
  mockDb.tables.inventory_items.push(
    { id: 'soap', workspace_id: 'ws1', name: 'Soap', current_stock: 50 },
    { id: 'rice', workspace_id: 'ws1', name: 'Rice 1kg', current_stock: 20 },
  );
  // The bill-number counter (next_invoice_number, readiness item 3).
  let last = 0;
  mockDb.rpcHandlers.next_invoice_number = () => ({ data: ++last, error: null });
}
const bill = {
  customer_name: 'Lakshmi', invoice_type: 'sales',
  line_items: [{ name: 'Soap', qty: 3, rate: 40, gst_rate: 18 }, { name: 'rice 1KG', qty: 2, rate: 60, gst_rate: 5 }],
  subtotal: 240, total_gst: 27.6, cgst: 13.8, sgst: 13.8, igst: 0, total_amount: 267.6, amount_paid: 0, amount_due: 267.6,
};

// ── The screen uses the server, not the table ───────────────────────────────
{
  const src = fs.readFileSync('src/app/b/invoices/page.jsx', 'utf8');
  check('the Bills screen no longer writes the bills table directly',
    !/from\('business_invoices'\)\.(insert|update|upsert|delete)/.test(src));
  check('saving a bill goes to /api/business/invoices', src.includes("safeFetch('/api/business/invoices', { method: 'POST'"));
  check('sent / paid / cancel go to the server', /method: 'PATCH'/.test(src) && src.includes("setBillStatus(selectedInv, 'paid')")
    && src.includes("setBillStatus(selectedInv, 'sent')") && src.includes("setBillStatus(selectedInv, 'cancelled')"));
}

// ── Create → draft, no stock taken yet ──────────────────────────────────────
let invId;
{
  freshShop();
  const res = await POST(req('POST', { ...bill, workspace_id: 'ws2', status: 'paid', pdf_url: 'https://evil' }));
  const j = await res.json();
  invId = j.data?.id;
  const row = mockDb.tables.business_invoices[0];
  check('a new bill is saved', res.status === 200 && !!invId);
  check('it belongs to the caller\'s shop, whatever the body says', row?.workspace_id === 'ws1');
  check('a new bill is always a draft (status from the phone is ignored)', row?.status === 'draft');
  check('fields the phone may not set are dropped', row && row.pdf_url === undefined);
  check('a draft does not touch stock', stockOf('soap') === 50 && stockOf('rice') === 20);
}

// ── Mark paid → stock goes down once ────────────────────────────────────────
{
  let res = await PATCH(req('PATCH', { id: invId, status: 'paid' }));
  let j = await res.json();
  check('mark paid works', res.status === 200 && j.data?.status === 'paid' && Number(j.data?.amount_due) === 0);
  check('marking a bill paid lowers stock (names matched ignoring case)', stockOf('soap') === 47 && stockOf('rice') === 18,
    `${stockOf('soap')} ${stockOf('rice')}`);
  check('each change is recorded in stock movements',
    mockDb.tables.stock_movements.filter(m => m.reference_id === invId && m.reason === 'invoice_sale').length === 2);

  res = await PATCH(req('PATCH', { id: invId, status: 'paid' }));
  check('tapping "paid" again does nothing more', res.status === 200 && stockOf('soap') === 47);

  res = await PATCH(req('PATCH', { id: invId, status: 'sent' }));
  check('a paid bill cannot go back to sent', res.status === 409 && stockOf('soap') === 47);

  res = await POST(req('POST', { id: invId, total_amount: 1 }));
  check('a paid bill\'s contents cannot be changed', res.status === 409);

  // ── Cancel → exactly what was taken comes back, once ──────────────────────
  res = await PATCH(req('PATCH', { id: invId, status: 'cancelled' }));
  check('cancelling a paid bill puts its stock back', res.status === 200 && stockOf('soap') === 50 && stockOf('rice') === 20,
    `${stockOf('soap')} ${stockOf('rice')}`);
  res = await PATCH(req('PATCH', { id: invId, status: 'cancelled' }));
  check('cancelling twice does not add stock twice', stockOf('soap') === 50);
  res = await PATCH(req('PATCH', { id: invId, status: 'paid' }));
  check('a cancelled bill cannot be marked paid', res.status === 409 && stockOf('soap') === 50);
}

// ── Draft → sent takes stock; draft → cancelled takes nothing ───────────────
{
  freshShop();
  const a = (await (await POST(req('POST', bill))).json()).data.id;
  await PATCH(req('PATCH', { id: a, status: 'sent' }));
  check('marking a bill sent lowers stock', stockOf('soap') === 47);
  await PATCH(req('PATCH', { id: a, status: 'paid' }));
  check('sent then paid does not lower stock a second time', stockOf('soap') === 47);

  const b = (await (await POST(req('POST', bill))).json()).data.id;
  await PATCH(req('PATCH', { id: b, status: 'cancelled' }));
  check('cancelling a draft leaves stock alone', stockOf('soap') === 47);

  const pur = (await (await POST(req('POST', { ...bill, invoice_type: 'purchase' }))).json()).data.id;
  await PATCH(req('PATCH', { id: pur, status: 'paid' }));
  check('a purchase bill does not lower stock', stockOf('soap') === 47);
}

// ── Refusals and bad input ──────────────────────────────────────────────────
{
  freshShop();
  mockDb.tables.business_invoices.push({ id: 'other', workspace_id: 'ws2', status: 'draft', line_items: bill.line_items });
  let res = await PATCH(req('PATCH', { id: 'other', status: 'paid' }));
  check('another shop\'s bill is not found', res.status === 404);
  res = await POST(req('POST', { ...bill, total_amount: -5 }));
  check('a negative total is refused', res.status === 400);
  res = await POST(req('POST', { ...bill, line_items: [] }));
  check('a bill with no items is refused', res.status === 400);
  res = await POST(req('POST', { ...bill, customer_name: ' ' }));
  check('a bill with no customer is refused', res.status === 400);
  res = await PATCH(req('PATCH', { id: 'x', status: 'refunded' }));
  check('an unknown status is refused', res.status === 400);

  const asked = [];
  mockDb.rpcHandlers.check_biz_permission = (a) => { asked.push(`${a.p_resource}.${a.p_action}`); return { data: false, error: null }; };
  res = await POST(req('POST', bill));
  check('without billing rights a bill cannot be made', res.status === 403 && mockDb.tables.business_invoices.length === 1);
  res = await PATCH(req('PATCH', { id: 'other', status: 'cancelled' }));
  res = await GET(req('GET'));
  check('the right permissions are asked: create, cancel = delete, list = view',
    JSON.stringify(asked) === JSON.stringify(['billing.create', 'billing.delete', 'billing.view']), JSON.stringify(asked));
}

// ── A failed status save is reported, not hidden ────────────────────────────
{
  freshShop();
  const a = (await (await POST(req('POST', bill))).json()).data.id;
  mockDb.failQueries.add('business_invoices');
  const res = await PATCH(req('PATCH', { id: a, status: 'paid' }));
  check('when the database refuses, the caller is told', res.status >= 400);
  mockDb.failQueries.clear();
  check('and stock is untouched', stockOf('soap') === 50);
}

// ── Found by the independent check (10 Dec 2026) ───────────────────────────
{
  freshShop();
  await POST(req('POST', { ...bill, line_items: [{ name: 'Soap', qty: 3 }] }));
  mockDb.tables.business_invoices[0].id = 'billA'; // the mock can give two rows made in the same ms one id
  await POST(req('POST', { ...bill, line_items: [{ name: 'Soap', qty: 2 }] }));
  mockDb.tables.business_invoices[1].id = 'billB';
  const a = 'billA', b = 'billB';
  await Promise.all([PATCH(req('PATCH', { id: a, status: 'paid' })), PATCH(req('PATCH', { id: b, status: 'sent' }))]);
  check('two different bills for the same item at the same moment both count (50 - 3 - 2 = 45)', stockOf('soap') === 45, String(stockOf('soap')));

  freshShop();
  const c = (await (await POST(req('POST', bill))).json()).data.id;
  mockDb.failQueries.add('inventory_items');
  const r = await (await PATCH(req('PATCH', { id: c, status: 'paid' }))).json();
  mockDb.failQueries.clear();
  check('if stock cannot be read, the reply says stock was not updated (no quiet miss)',
    r.data?.status === 'paid' && r.stock?.error === 'stock_not_updated', JSON.stringify(r.stock));

  freshShop();
  const d = (await (await POST(req('POST', bill))).json()).data.id;
  await PATCH(req('PATCH', { id: d, status: 'paid' }));
  check('(stock taken)', stockOf('soap') === 47);
  mockDb.failInserts.add('stock_movements');
  const r1 = await (await PATCH(req('PATCH', { id: d, status: 'cancelled' }))).json();
  mockDb.failInserts.delete('stock_movements');
  check('a cancel that cannot record the return says so and changes no stock',
    r1.stock?.error === 'stock_not_returned' && stockOf('soap') === 47, JSON.stringify(r1.stock));
  const r2 = await (await PATCH(req('PATCH', { id: d, status: 'cancelled' }))).json();
  check('tapping cancel again finishes putting the stock back', stockOf('soap') === 50 && stockOf('rice') === 20 && !r2.stock?.error,
    `${stockOf('soap')} ${JSON.stringify(r2.stock)}`);
  await PATCH(req('PATCH', { id: d, status: 'cancelled' }));
  check('and a third tap adds nothing more', stockOf('soap') === 50);

  freshShop();
  mockDb.tables.business_invoices.push(
    { id: 'old1', workspace_id: 'ws1', status: 'Draft', invoice_type: 'sales', line_items: [{ name: 'Soap', qty: 1 }], total_amount: 40 },
    { id: 'old2', workspace_id: 'ws1', status: null, invoice_type: 'sales', line_items: [{ name: 'Soap', qty: 1 }], total_amount: 40 },
  );
  let res = await PATCH(req('PATCH', { id: 'old1', status: 'paid' }));
  check('an older bill saved as "Draft" takes stock when paid', res.status === 200 && stockOf('soap') === 49);
  res = await PATCH(req('PATCH', { id: 'old2', status: 'paid' }));
  check('an older bill with no status can be marked paid', res.status === 200 && stockOf('soap') === 48);
}
{
  const src = fs.readFileSync('src/app/b/invoices/page.jsx', 'utf8');
  check('a failed list load is shown, not "No bills yet"', src.includes("t('loadFailed')") && src.includes('setLoadFailed(!!error)'));
  check('a bill save is never sent twice automatically', /safeFetch\('\/api\/business\/invoices', \{ method: 'POST', retries: 0/.test(src));
}

// ── Second independent check (10 Dec 2026) ─────────────────────────────────
{
  freshShop();
  const e = (await (await POST(req('POST', bill))).json()).data.id;
  await PATCH(req('PATCH', { id: e, status: 'paid' }));
  const p1 = PATCH(req('PATCH', { id: e, status: 'cancelled' }));
  await new Promise(r => setImmediate(r));
  const p2 = PATCH(req('PATCH', { id: e, status: 'cancelled' }));
  const p3 = PATCH(req('PATCH', { id: e, status: 'cancelled' }));
  await Promise.all([p1, p2, p3]);
  check('three cancels arriving together put the stock back once (not 54 or 58)', stockOf('soap') === 50 && stockOf('rice') === 20,
    `${stockOf('soap')} ${stockOf('rice')}`);

  freshShop();
  const f = (await (await POST(req('POST', bill))).json()).data.id;
  mockDb.failInserts.add('stock_movements');
  const r = await (await PATCH(req('PATCH', { id: f, status: 'paid' }))).json();
  mockDb.failInserts.delete('stock_movements');
  check('if the stock record cannot be written, stock is not changed either (and the reply says so)',
    stockOf('soap') === 50 && r.stock?.error === 'stock_not_updated', `${stockOf('soap')} ${JSON.stringify(r.stock)}`);
}
{
  const { recordCounterSale, undoCounterSale } = await import('../src/lib/inventory-stock.js');
  const { createClient } = await import('./mock-supabase.mjs');
  freshShop();
  const db = createClient('x', 'y');
  const sale = await recordCounterSale(db, 'ws1', { clientSaleId: 'c1', items: [{ name: 'Soap', qty: 2 }], totalAmount: 80 });
  check('(counter sale took stock)', stockOf('soap') === 48);
  const [u1, u2] = await Promise.all([undoCounterSale(db, 'ws1', sale.sale.id), undoCounterSale(db, 'ws1', sale.sale.id)]);
  check('two undos of one counter sale at once put the stock back once', stockOf('soap') === 50 && [u1, u2].filter(u => u.undone).length === 1,
    `${stockOf('soap')} ${JSON.stringify([u1, u2])}`);
}
// ── Third independent check (10 Dec 2026) ──────────────────────────────────
{
  const { recordCounterSale, undoCounterSale } = await import('../src/lib/inventory-stock.js');
  const { createClient } = await import('./mock-supabase.mjs');
  freshShop();
  const db = createClient('x', 'y');
  const sale = await recordCounterSale(db, 'ws1', { clientSaleId: 'c2', items: [{ name: 'Soap', qty: 2 }], totalAmount: 80 });
  mockDb.failQueries.add('inventory_items');
  const u = await undoCounterSale(db, 'ws1', sale.sale.id);
  mockDb.failQueries.delete('inventory_items');
  check('an undo that cannot put the stock back says so (not "undone")', u.ok === false && u.error === 'stock_not_returned' && stockOf('soap') === 48,
    `${stockOf('soap')} ${JSON.stringify(u)}`);
  const again = await undoCounterSale(db, 'ws1', sale.sale.id);
  check('tapping undo again finishes it', again.ok && stockOf('soap') === 50, `${stockOf('soap')} ${JSON.stringify(again)}`);
  const third = await undoCounterSale(db, 'ws1', sale.sale.id);
  check('a further undo changes nothing', third.ok && third.returned === 0 && stockOf('soap') === 50, `${stockOf('soap')}`);

  // A cancel recorded by older code (record with a random id) is not repeated.
  freshShop();
  const o = (await (await POST(req('POST', bill))).json()).data.id;
  await PATCH(req('PATCH', { id: o, status: 'paid' }));
  await PATCH(req('PATCH', { id: o, status: 'cancelled' }));
  for (const m of mockDb.tables.stock_movements) if (m.reason === 'invoice_cancel') m.id = 'older-random-' + m.item_id;
  const r = await (await PATCH(req('PATCH', { id: o, status: 'cancelled' }))).json();
  check('cancelling again after an older-style return gives nothing back twice', stockOf('soap') === 50 && stockOf('rice') === 20,
    `${stockOf('soap')} ${stockOf('rice')} ${JSON.stringify(r.stock)}`);

  const src = fs.readFileSync('src/app/b/counter/page.jsx', 'utf8');
  check('the counter screen tells the shopkeeper when undo failed', src.includes("t('undoFailed')"));
  const inv = fs.readFileSync('src/app/b/invoices/page.jsx', 'utf8');
  check('the stock check is offered on any cancelled sales bill, not only right after cancelling',
    !inv.includes("{stockRetry && selectedInv.status === 'cancelled'") && inv.includes("t('checkStockBack')"));
  const lib = fs.readFileSync('src/lib/inventory-stock.js', 'utf8');
  check('stock code never writes into rows the database handed back', !/\.current_stock = res\.balance/.test(lib));
}
// ── Fourth independent check: who may undo, and undo by the phone's id ──────
{
  const { recordCounterSale } = await import('../src/lib/inventory-stock.js');
  const { createClient } = await import('./mock-supabase.mjs');
  const { POST: UNDO } = await import('../src/app/api/business/counter/undo/route.js');
  const undoReq = (body) => new Request('http://localhost/api/business/counter/undo', {
    method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const db = createClient('x', 'y');
  const staffOnly = () => { mockDb.rpcHandlers.check_biz_permission = (a) => ({ data: a.p_action !== 'edit', error: null }); };

  freshShop(); staffOnly();
  const own = await recordCounterSale(db, 'ws1', { clientSaleId: 'c3', items: [{ name: 'Soap', qty: 2 }], createdBy: 'u1' });
  const r1 = await UNDO(undoReq({ client_sale_id: 'c3' }));
  check('a seller can undo their own sale just made, found by the phone\'s sale id', r1.status === 200 && stockOf('soap') === 50, `${r1.status} ${stockOf('soap')}`);

  freshShop(); staffOnly();
  const other = await recordCounterSale(db, 'ws1', { clientSaleId: 'c4', items: [{ name: 'Soap', qty: 2 }], createdBy: 'someone-else' });
  const r2 = await UNDO(undoReq({ sale_id: other.sale.id }));
  check('a seller without "edit" cannot undo someone else\'s sale', r2.status === 403 && stockOf('soap') === 48, `${r2.status} ${stockOf('soap')}`);

  freshShop(); staffOnly();
  const old = await recordCounterSale(db, 'ws1', { clientSaleId: 'c5', items: [{ name: 'Soap', qty: 1 }], createdBy: 'u1' });
  mockDb.tables.business_sales.find(x => x.id === old.sale.id).created_at = new Date(Date.now() - 3600e3).toISOString();
  const r3 = await UNDO(undoReq({ sale_id: old.sale.id }));
  check('an hour-old sale needs "edit" to undo', r3.status === 403 && stockOf('soap') === 49, `${r3.status}`);

  freshShop(); mockDb.rpcHandlers = {};
  const r4 = await UNDO(undoReq({ client_sale_id: 'never-arrived' }));
  check('undo of a sale that never reached the server says "not found"', r4.status === 404);

  const page = fs.readFileSync('src/app/b/counter/page.jsx', 'utf8');
  check('undo tapped early waits for the sale to reach the server', page.includes('pendingSalesRef.current.get(clientSaleId)'));
  check('an unfinished undo stays on screen with a Finish button', page.includes("t('finishUndo')") && page.includes('UNDO_RETRY_KEY'));
  check('a refused undo says "not allowed", not "try again"', page.includes("t('undoNotAllowed')"));
  check('a sale that looked unsent is still undone on the server (by the phone\'s sale id)',
    page.includes("serverSaleId ? { sale_id: serverSaleId } : { client_sale_id: clientSaleId }") && !page.includes('if (inQueue && !serverSaleId) return;'));
  check('unfinished undos are finished automatically when back online', page.includes('finishUnfinishedUndos(true)'));
  check('undo waits for offline sales being sent, so it never arrives before its sale',
    page.includes('if (syncRef.current) await syncRef.current;'));
  check('sending offline sales clears only what was sent', page.includes('!sent.has(q.client_sale_id)'));
  {
    // The sync marker must be cleared even when the queue is empty (seventh check).
    const body = page.slice(page.indexOf('const run = (async () => {'), page.indexOf('syncRef.current = run;'));
    check('an empty offline sync does not block every later sync',
      body.indexOf('await Promise.resolve();') > -1 && body.indexOf('await Promise.resolve();') < body.indexOf('return;'));
  }
}
{
  const src = fs.readFileSync('src/app/b/invoices/page.jsx', 'utf8');
  check('a half-done cancel can be finished from the bill', src.includes("t('returnStockAgain')"));
  check('a failed permission check is explained, with a retry', src.includes("t('permsFailed')"));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
