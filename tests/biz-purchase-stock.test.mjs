// tests/biz-purchase-stock.test.mjs
// Low-stock alert and purchase entry, readiness item 9 (10 Dec 2026).
// Runs the real routes against tests/mock-supabase.mjs.

import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test_secret';

const { mockDb } = await import('./mock-supabase.mjs');
const P = await import('../src/app/api/business/inventory/purchase/route.js');
const A = await import('../src/app/api/business/inventory/adjust/route.js');
const L = await import('../src/lib/low-stock.js');
const { checkPurchase } = await import('../src/lib/purchase-entry.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const req = (url, body) => new Request(`http://localhost${url}`, {
  method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const buy = (body) => P.POST(req('/api/business/inventory/purchase', body));
const adjust = (body) => A.POST(req('/api/business/inventory/adjust', body));
const ID = {"rice": "a0000000-0000-4000-8000-000000000001", "soap": "a0000000-0000-4000-8000-000000000002", "oil": "a0000000-0000-4000-8000-000000000003", "tea": "a0000000-0000-4000-8000-000000000004", "salt": "a0000000-0000-4000-8000-000000000005", "other": "a0000000-0000-4000-8000-000000000006"};
const stockOf = (id) => mockDb.tables.inventory_items.find(i => i.id === id).current_stock;
function fresh() {
  mockDb.reset();
  mockDb.tables.business_workspaces.push({ id: 'ws1', owner_user_id: 'u1' }, { id: 'ws2', owner_user_id: 'u9' });
  mockDb.tables.inventory_items.push(
    { id: ID.rice, workspace_id: 'ws1', name: 'Rice 1kg', current_stock: 2, min_stock_alert: 5, purchase_price: 50, unit: 'bag', supplier_name: 'Ravi', supplier_phone: '98480 12345' },
    { id: ID.soap, workspace_id: 'ws1', name: 'Soap', current_stock: 10, min_stock_alert: 5, purchase_price: 30 },
    { id: ID.oil, workspace_id: 'ws1', name: 'Oil 1L', current_stock: 0, min_stock_alert: 3, supplier_phone: '+91 98480-12345' },
    { id: ID.tea, workspace_id: 'ws1', name: 'Tea', current_stock: 0, min_stock_alert: 5, is_made_on_spot: true },
    { id: ID.salt, workspace_id: 'ws1', name: 'Salt', current_stock: 1, min_stock_alert: 4 },
    { id: ID.other, workspace_id: 'ws2', name: 'Other shop item', current_stock: 5 },
  );
}

// ── Purchase raises stock, writes the books, and counts once ────────────────
{
  fresh();
  const body = { client_purchase_id: 'p-1', supplier_name: 'Ravi', supplier_phone: '9848012345', paid_by: 'cash',
    lines: [{ item_id: ID.rice, quantity: 10, unit_cost: 48 }, { item_id: ID.soap, quantity: '5', unit_cost: '31.5' }] };
  const r = await buy(body);
  const j = await r.json();
  check('a purchase raises each item\'s stock', r.status === 200 && j.ok && stockOf(ID.rice) === 12 && stockOf(ID.soap) === 15, `${r.status} ${JSON.stringify(j)}`);
  const moves = mockDb.tables.stock_movements.filter(m => m.reason === 'purchase');
  check('...with a "purchase" stock record per item', moves.length === 2 && moves.every(m => m.reference_id === j.purchase_id));
  const led = mockDb.tables.business_ledger;
  check('...and one expense line in the books for the total', led.length === 1 && led[0].entry_type === 'debit'
    && led[0].category === 'purchase' && led[0].amount === 637.5 && led[0].payment_status === 'paid' && led[0].party_name === 'Ravi', JSON.stringify(led));
  check('the cost each is kept as the item\'s buying price', mockDb.tables.inventory_items.find(i => i.id === ID.rice).purchase_price === 48);
  const again = await buy(body);
  const aj = await again.json();
  check('the same purchase sent again (a retry) changes nothing', again.status === 200 && aj.ok && stockOf(ID.rice) === 12
    && stockOf(ID.soap) === 15 && mockDb.tables.business_ledger.length === 1 && aj.already === 2, JSON.stringify(aj));
  const credit = await buy({ client_purchase_id: 'p-2', paid_by: 'credit', lines: [{ item_id: ID.salt, quantity: 20, unit_cost: 10 }] });
  const cl = mockDb.tables.business_ledger.at(-1);
  check('"to pay later" is written as still owed to the supplier', credit.status === 200 && cl.payment_status === 'pending' && cl.amount_pending === 200);
  await buy({ client_purchase_id: 'p-3', lines: [{ item_id: ID.oil, quantity: 4 }] });
  check('a purchase with no costs adds stock and writes no money line', stockOf(ID.oil) === 4 && mockDb.tables.business_ledger.length === 2);
}

// ── Bad purchases are refused and change nothing ───────────────────────────
{
  fresh();
  const bad = [
    [{ lines: [{ item_id: ID.rice, quantity: 1 }] }, 'no purchase id'],
    [{ client_purchase_id: 'x', lines: [] }, 'no items'],
    [{ client_purchase_id: 'x', lines: [{ item_id: ID.rice, quantity: 0 }] }, 'a quantity of 0'],
    [{ client_purchase_id: 'x', lines: [{ item_id: ID.rice, quantity: '1e3' }] }, 'a quantity written "1e3"'],
    [{ client_purchase_id: 'x', lines: [{ item_id: ID.rice, quantity: 1, unit_cost: -2 }] }, 'a negative cost'],
    [{ client_purchase_id: 'x', lines: [{ item_id: ID.rice, quantity: 1 }, { item_id: ID.rice, quantity: 2 }] }, 'the same item twice'],
    [{ client_purchase_id: 'x', paid_by: 'cheque', lines: [{ item_id: ID.rice, quantity: 1 }] }, 'an unknown way of paying'],
    [{ client_purchase_id: 'x', date: '2026-02-30', lines: [{ item_id: ID.rice, quantity: 1 }] }, 'a date that does not exist'],
  ];
  for (const [b, label] of bad) {
    const r = await buy(b);
    check(`${label} is refused (400)`, r.status === 400, `${r.status}`);
  }
  check('...and none of them changed stock or the books', stockOf(ID.rice) === 2 && mockDb.tables.business_ledger.length === 0
    && mockDb.tables.stock_movements.length === 0);
  const other = await buy({ client_purchase_id: 'y', lines: [{ item_id: ID.rice, quantity: 1 }, { item_id: ID.other, quantity: 1 }] });
  check('another shop\'s item refuses the whole purchase (404), nothing added', other.status === 404 && stockOf(ID.rice) === 2
    && stockOf(ID.other) === 5, `${other.status}`);
  mockDb.rpcHandlers.check_biz_permission = (a) => ({ data: !(a.p_resource === 'inventory' && a.p_action === 'edit'), error: null });
  const denied = await buy({ client_purchase_id: 'z', lines: [{ item_id: ID.rice, quantity: 1 }] });
  check('without inventory "edit" permission it is refused', denied.status === 403 && stockOf(ID.rice) === 2, `${denied.status}`);
  mockDb.rpcHandlers = {};
  mockDb.failInserts.add('business_ledger');
  const half = await buy({ client_purchase_id: 'h', lines: [{ item_id: ID.rice, quantity: 3, unit_cost: 50 }] });
  mockDb.failInserts.clear();
  check('if the books cannot be written it says so (500), not "saved"', half.status === 500 && stockOf(ID.rice) === 5, `${half.status}`);
  const retry = await buy({ client_purchase_id: 'h', lines: [{ item_id: ID.rice, quantity: 3, unit_cost: 50 }] });
  check('...and Save again finishes it without adding the stock twice', retry.status === 200 && stockOf(ID.rice) === 5
    && mockDb.tables.business_ledger.length === 1, `${retry.status} ${stockOf(ID.rice)}`);
}

// ── − / + buttons go through the server with a record ──────────────────────
{
  fresh();
  const r = await adjust({ item_id: ID.soap, delta: -1 });
  const j = await r.json();
  check('− takes one off and says the new stock', r.status === 200 && j.balance === 9 && stockOf(ID.soap) === 9);
  check('...with a stock record', mockDb.tables.stock_movements.some(m => m.item_id === ID.soap && m.reason === 'manual_adjust' && m.change === -1));
  const z = await adjust({ item_id: ID.oil, delta: -1 });
  const zj = await z.json();
  check('stock never goes below 0', z.status === 200 && zj.balance === 0 && stockOf(ID.oil) === 0);
  const o = await adjust({ item_id: ID.other, delta: 1 });
  check('another shop\'s item cannot be changed (404)', o.status === 404 && stockOf(ID.other) === 5);
  const b = await adjust({ item_id: ID.soap, delta: '5' });
  const b0 = await adjust({ item_id: ID.soap, delta: 0 });
  check('a delta that is not a number, or 0, is refused', b.status === 400 && b0.status === 400);
  mockDb.failQueries.add('stock_movements');
  const f = await adjust({ item_id: ID.soap, delta: 1 });
  mockDb.failQueries.clear();
  check('if the record cannot be written, stock does not change and it says so', f.status === 500 && stockOf(ID.soap) === 9, `${f.status}`);
}

// ── Low-stock alert ─────────────────────────────────────────────────────────
{
  fresh();
  const low = L.lowStockItems(mockDb.tables.inventory_items.filter(i => i.workspace_id === 'ws1'));
  check('low stock: at or below the alert level, never made-on-the-spot items', low.map(i => i.id).sort().join() === [ID.oil, ID.rice, ID.salt].sort().join());
  const groups = L.reorderGroups(mockDb.tables.inventory_items.filter(i => i.workspace_id === 'ws1'));
  check('one reorder list per supplier phone (written two ways, same phone)', groups[0].phone === '919848012345'
    && groups[0].items.map(i => i.id).join() === [ID.rice, ID.oil].join() && groups[0].supplier === 'Ravi', JSON.stringify(groups.map(g => [g.phone, g.items.map(i => i.id)])));
  check('items with no supplier phone come last, in a list to share', groups[1].phone === null && groups[1].items[0].id === ID.salt);
  const t = (k, v) => ({ reorderListHead: `Order for ${v?.shop}:`, reorderListFoot: 'Thanks' }[k] || k);
  const text = L.reorderText(groups[0], 'Sri Ram Stores', t);
  check('the reorder message lists each item with a quantity back up to twice the alert level',
    text === 'Order for Sri Ram Stores:\n• Rice 1kg: 8 bag\n• Oil 1L: 6\nThanks', JSON.stringify(text));
}

// ── The screen ──────────────────────────────────────────────────────────────
{
  const page = fs.readFileSync('src/app/b/inventory/page.jsx', 'utf8');
  check('− / + no longer write the stock number from the phone', !/JSON\.stringify\(\{ id, current_stock: newStock \}\)/.test(page)
    && page.includes("fetch('/api/business/inventory/adjust'"));
  check('the stock screen shows the low-stock alert with reorder lists and a purchase button',
    page.includes('data-testid="low-stock-alert"') && page.includes('reorderText(g, workspace?.name, t, unitName)') && page.includes('<PurchaseSheet'));
  const sheet = fs.readFileSync('src/components/biz/PurchaseSheet.jsx', 'utf8');
  check('the purchase form keeps one id for the same purchase, so Save again is not counted twice',
    sheet.includes('if (!pendingRef.current || pendingRef.current.key !== key) pendingRef.current = { key, id: newId() };'));
  check('the purchase form says when it was not saved', sheet.includes("t('purchaseFailed')") && sheet.includes("t('purchaseNotAllowed')"));
  check('(checkPurchase cleans supplier details)', checkPurchase({ client_purchase_id: 'a', supplier_name: '  Ravi   K ', lines: [{ item_id: ID.rice, quantity: 1 }] }).purchase.supplierName === 'Ravi K');
}


// ── Second round: fixes from the independent check ─────────────────────────
{
  const { purchaseId } = await import('../src/lib/purchase-entry.js');
  // Each line's record and stock change happen together in the database
  // (purchase_add_stock), so a cut-off can no longer leave a record without
  // its stock, and Save again can never add the stock twice.
  fresh();
  const pid = purchaseId('ws1', 'again-1');
  const first = await buy({ client_purchase_id: 'again-1', lines: [{ item_id: ID.rice, quantity: 7 }, { item_id: ID.soap, quantity: 1 }] });
  const again = await buy({ client_purchase_id: 'again-1', lines: [{ item_id: ID.rice, quantity: 7 }, { item_id: ID.soap, quantity: 1 }] });
  const aj = await again.json();
  check('Save again on a saved purchase adds nothing', first.status === 200 && again.status === 200 && aj.added === 0 && aj.already === 2
    && stockOf(ID.rice) === 9 && mockDb.tables.stock_movements.filter(m => m.reference_id === pid).length === 2, `${again.status} ${JSON.stringify(aj)} ${stockOf(ID.rice)}`);
  // One line fails (e.g. a lost connection): the reply says "not finished";
  // Save again adds only the missing line.
  fresh();
  mockDb.purchaseFailItems.add(ID.soap);
  const part = await buy({ client_purchase_id: 'part-1', lines: [{ item_id: ID.rice, quantity: 7, unit_cost: 40 }, { item_id: ID.soap, quantity: 1, unit_cost: 10 }] });
  const ledgerAfterPart = mockDb.tables.business_ledger.length;
  mockDb.purchaseFailItems.clear();
  check('a purchase with a failed line writes no books line yet', part.status === 500 && ledgerAfterPart === 0, `${ledgerAfterPart}`);
  const dalBefore = stockOf(ID.soap);
  const fin = await buy({ client_purchase_id: 'part-1', lines: [{ item_id: ID.rice, quantity: 7, unit_cost: 40 }, { item_id: ID.soap, quantity: 1, unit_cost: 10 }] });
  const fj = await fin.json();
  check('a line that failed is reported (500), and Save again adds only that line', part.status === 500 && fin.status === 200
    && fj.added === 1 && fj.already === 1 && stockOf(ID.rice) === 9 && stockOf(ID.soap) === dalBefore + 1
    && mockDb.tables.business_ledger.length === 1, `${part.status} ${fin.status} ${JSON.stringify(fj)}`);
  // Before the Consoles thread adds the database function: 503, nothing changed.
  fresh();
  mockDb.purchaseFunctionMissing = true;
  const nr = await buy({ client_purchase_id: 'nr-1', supplier_name: 'Ravi', lines: [{ item_id: ID.rice, quantity: 7, unit_cost: 40 }] });
  check('without the database update a purchase answers 503 and changes nothing', nr.status === 503 && (await nr.json()).error === 'purchase_not_ready'
    && stockOf(ID.rice) === 2 && mockDb.tables.business_ledger.length === 0 && mockDb.tables.stock_movements.length === 0);
  const mig = fs.readFileSync('supabase/migrations/20261210150000_business_purchase_stock.sql', 'utf8');
  check('the database function refuses a NaN quantity', mig.includes("p_quantity = 'NaN'::numeric"));
  check('the database function does the record and the stock in one step, server only',
    /on conflict \(id\) do nothing/.test(mig) && /set current_stock = coalesce\(current_stock, 0\) \+ p_quantity/.test(mig)
    && /revoke all on function public\.purchase_add_stock\([^)]*\) from public, anon, authenticated;/.test(mig)
    && /grant execute on function public\.purchase_add_stock\([^)]*\) to service_role;/.test(mig));
  const src = fs.readFileSync('src/lib/purchase-entry.js', 'utf8');
  check('purchases no longer write the record and the stock separately', !/moveStock\(/.test(src) && src.includes("db.rpc('purchase_add_stock'"));

  // Two phones tapping − at once on the last one: never below 0.
  fresh();
  mockDb.tables.inventory_items.find(i => i.id === ID.salt).current_stock = 1;
  const res = await Promise.all([adjust({ item_id: ID.salt, delta: -1 }), adjust({ item_id: ID.salt, delta: -1 })]);
  const bodies = await Promise.all(res.map(x => x.json()));
  check('two − taps at once on the last one: stock ends at 0, never −1', stockOf(ID.salt) === 0
    && res.every(x => x.status === 200) && mockDb.tables.stock_movements.reduce((s, m) => s + m.change, 0) === -1, `${stockOf(ID.salt)} ${JSON.stringify(bodies)}`);
  const bad = await adjust({ item_id: 'abc', delta: 1 });
  const badBuy = await buy({ client_purchase_id: 'q', lines: [{ item_id: 'abc', quantity: 1 }] });
  check('an item id that is not an id gives 404 / 400, never a server error', bad.status === 404 && badBuy.status === 400, `${bad.status} ${badBuy.status}`);

  // Phones with a leading 0, and the supplier name from any item.
  const g = L.reorderGroups([
    { id: 'x1', name: 'A', current_stock: 0, min_stock_alert: 2, supplier_phone: '098480 12345' },
    { id: 'x2', name: 'B', current_stock: 0, min_stock_alert: 2, supplier_phone: '0091 98480 12345', supplier_name: 'Ravi' },
    { id: 'x3', name: 'C', current_stock: 0, min_stock_alert: 2, supplier_phone: '9848012345' },
  ]);
  check('phones written with 0 or 0091 in front join the same supplier list', g.length === 1 && g[0].phone === '919848012345' && g[0].items.length === 3, JSON.stringify(g.map(x => x.phone)));
  check('the supplier name comes from whichever item has it', g[0].supplier === 'Ravi');
  const g2 = L.reorderGroups([
    { id: 'y1', name: 'A', current_stock: 0, min_stock_alert: 2, supplier_phone: '+91 098480 12345' },
    { id: 'y2', name: 'B', current_stock: 0, min_stock_alert: 2, supplier_phone: '9848012345' },
  ]);
  check('"+91 0…" joins the same list too', g2.length === 1 && g2[0].phone === '919848012345', JSON.stringify(g2.map(x => x.phone)));

  // "To pay later" supplier bills are not customer reminders or dues.
  const dun = fs.readFileSync('src/app/api/business/dunning/route.js', 'utf8');
  const dash = fs.readFileSync('src/app/b/dashboard/page.jsx', 'utf8');
  check('payment reminders only look at money owed to the shop', /\.eq\('entry_type', 'credit'\)[\s\S]{0,120}\.eq\('payment_status', 'pending'\)/.test(dun));
  check('the dashboard\'s pending dues count only money owed to the shop', dash.includes("l.payment_status === 'pending' && l.entry_type === 'credit'"));
  const sheet = fs.readFileSync('src/components/biz/PurchaseSheet.jsx', 'utf8');
  check('"Stock came" fills in the suggested quantity and the supplier from any item', sheet.includes('quantity: String(suggestedQty(it))')
    && sheet.includes('startWith.find((it) => it.supplier_name)'));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
