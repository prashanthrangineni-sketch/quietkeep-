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
const stockOf = (id) => mockDb.tables.inventory_items.find(i => i.id === id).current_stock;
function fresh() {
  mockDb.reset();
  mockDb.tables.business_workspaces.push({ id: 'ws1', owner_user_id: 'u1' }, { id: 'ws2', owner_user_id: 'u9' });
  mockDb.tables.inventory_items.push(
    { id: 'rice', workspace_id: 'ws1', name: 'Rice 1kg', current_stock: 2, min_stock_alert: 5, purchase_price: 50, unit: 'bag', supplier_name: 'Ravi', supplier_phone: '98480 12345' },
    { id: 'soap', workspace_id: 'ws1', name: 'Soap', current_stock: 10, min_stock_alert: 5, purchase_price: 30 },
    { id: 'oil', workspace_id: 'ws1', name: 'Oil 1L', current_stock: 0, min_stock_alert: 3, supplier_phone: '+91 98480-12345' },
    { id: 'tea', workspace_id: 'ws1', name: 'Tea', current_stock: 0, min_stock_alert: 5, is_made_on_spot: true },
    { id: 'salt', workspace_id: 'ws1', name: 'Salt', current_stock: 1, min_stock_alert: 4 },
    { id: 'other', workspace_id: 'ws2', name: 'Other shop item', current_stock: 5 },
  );
}

// ── Purchase raises stock, writes the books, and counts once ────────────────
{
  fresh();
  const body = { client_purchase_id: 'p-1', supplier_name: 'Ravi', supplier_phone: '9848012345', paid_by: 'cash',
    lines: [{ item_id: 'rice', quantity: 10, unit_cost: 48 }, { item_id: 'soap', quantity: '5', unit_cost: '31.5' }] };
  const r = await buy(body);
  const j = await r.json();
  check('a purchase raises each item\'s stock', r.status === 200 && j.ok && stockOf('rice') === 12 && stockOf('soap') === 15, `${r.status} ${JSON.stringify(j)}`);
  const moves = mockDb.tables.stock_movements.filter(m => m.reason === 'purchase');
  check('...with a "purchase" stock record per item', moves.length === 2 && moves.every(m => m.reference_id === j.purchase_id));
  const led = mockDb.tables.business_ledger;
  check('...and one expense line in the books for the total', led.length === 1 && led[0].entry_type === 'debit'
    && led[0].category === 'purchase' && led[0].amount === 637.5 && led[0].payment_status === 'paid' && led[0].party_name === 'Ravi', JSON.stringify(led));
  check('the cost each is kept as the item\'s buying price', mockDb.tables.inventory_items.find(i => i.id === 'rice').purchase_price === 48);
  const again = await buy(body);
  const aj = await again.json();
  check('the same purchase sent again (a retry) changes nothing', again.status === 200 && aj.ok && stockOf('rice') === 12
    && stockOf('soap') === 15 && mockDb.tables.business_ledger.length === 1 && aj.already === 2, JSON.stringify(aj));
  const credit = await buy({ client_purchase_id: 'p-2', paid_by: 'credit', lines: [{ item_id: 'salt', quantity: 20, unit_cost: 10 }] });
  const cl = mockDb.tables.business_ledger.at(-1);
  check('"to pay later" is written as still owed to the supplier', credit.status === 200 && cl.payment_status === 'pending' && cl.amount_pending === 200);
  await buy({ client_purchase_id: 'p-3', lines: [{ item_id: 'oil', quantity: 4 }] });
  check('a purchase with no costs adds stock and writes no money line', stockOf('oil') === 4 && mockDb.tables.business_ledger.length === 2);
}

// ── Bad purchases are refused and change nothing ───────────────────────────
{
  fresh();
  const bad = [
    [{ lines: [{ item_id: 'rice', quantity: 1 }] }, 'no purchase id'],
    [{ client_purchase_id: 'x', lines: [] }, 'no items'],
    [{ client_purchase_id: 'x', lines: [{ item_id: 'rice', quantity: 0 }] }, 'a quantity of 0'],
    [{ client_purchase_id: 'x', lines: [{ item_id: 'rice', quantity: '1e3' }] }, 'a quantity written "1e3"'],
    [{ client_purchase_id: 'x', lines: [{ item_id: 'rice', quantity: 1, unit_cost: -2 }] }, 'a negative cost'],
    [{ client_purchase_id: 'x', lines: [{ item_id: 'rice', quantity: 1 }, { item_id: 'rice', quantity: 2 }] }, 'the same item twice'],
    [{ client_purchase_id: 'x', paid_by: 'cheque', lines: [{ item_id: 'rice', quantity: 1 }] }, 'an unknown way of paying'],
    [{ client_purchase_id: 'x', date: '2026-02-30', lines: [{ item_id: 'rice', quantity: 1 }] }, 'a date that does not exist'],
  ];
  for (const [b, label] of bad) {
    const r = await buy(b);
    check(`${label} is refused (400)`, r.status === 400, `${r.status}`);
  }
  check('...and none of them changed stock or the books', stockOf('rice') === 2 && mockDb.tables.business_ledger.length === 0
    && mockDb.tables.stock_movements.length === 0);
  const other = await buy({ client_purchase_id: 'y', lines: [{ item_id: 'rice', quantity: 1 }, { item_id: 'other', quantity: 1 }] });
  check('another shop\'s item refuses the whole purchase (404), nothing added', other.status === 404 && stockOf('rice') === 2
    && stockOf('other') === 5, `${other.status}`);
  mockDb.rpcHandlers.check_biz_permission = (a) => ({ data: !(a.p_resource === 'inventory' && a.p_action === 'edit'), error: null });
  const denied = await buy({ client_purchase_id: 'z', lines: [{ item_id: 'rice', quantity: 1 }] });
  check('without inventory "edit" permission it is refused', denied.status === 403 && stockOf('rice') === 2, `${denied.status}`);
  mockDb.rpcHandlers = {};
  mockDb.failInserts.add('business_ledger');
  const half = await buy({ client_purchase_id: 'h', lines: [{ item_id: 'rice', quantity: 3, unit_cost: 50 }] });
  mockDb.failInserts.clear();
  check('if the books cannot be written it says so (500), not "saved"', half.status === 500 && stockOf('rice') === 5, `${half.status}`);
  const retry = await buy({ client_purchase_id: 'h', lines: [{ item_id: 'rice', quantity: 3, unit_cost: 50 }] });
  check('...and Save again finishes it without adding the stock twice', retry.status === 200 && stockOf('rice') === 5
    && mockDb.tables.business_ledger.length === 1, `${retry.status} ${stockOf('rice')}`);
}

// ── − / + buttons go through the server with a record ──────────────────────
{
  fresh();
  const r = await adjust({ item_id: 'soap', delta: -1 });
  const j = await r.json();
  check('− takes one off and says the new stock', r.status === 200 && j.balance === 9 && stockOf('soap') === 9);
  check('...with a stock record', mockDb.tables.stock_movements.some(m => m.item_id === 'soap' && m.reason === 'manual_adjust' && m.change === -1));
  const z = await adjust({ item_id: 'oil', delta: -1 });
  const zj = await z.json();
  check('stock never goes below 0', z.status === 200 && zj.balance === 0 && stockOf('oil') === 0);
  const o = await adjust({ item_id: 'other', delta: 1 });
  check('another shop\'s item cannot be changed (404)', o.status === 404 && stockOf('other') === 5);
  const b = await adjust({ item_id: 'soap', delta: '5' });
  const b0 = await adjust({ item_id: 'soap', delta: 0 });
  check('a delta that is not a number, or 0, is refused', b.status === 400 && b0.status === 400);
  mockDb.failQueries.add('stock_movements');
  const f = await adjust({ item_id: 'soap', delta: 1 });
  mockDb.failQueries.clear();
  check('if the record cannot be written, stock does not change and it says so', f.status === 500 && stockOf('soap') === 9, `${f.status}`);
}

// ── Low-stock alert ─────────────────────────────────────────────────────────
{
  fresh();
  const low = L.lowStockItems(mockDb.tables.inventory_items.filter(i => i.workspace_id === 'ws1'));
  check('low stock: at or below the alert level, never made-on-the-spot items', low.map(i => i.id).sort().join() === 'oil,rice,salt');
  const groups = L.reorderGroups(mockDb.tables.inventory_items.filter(i => i.workspace_id === 'ws1'));
  check('one reorder list per supplier phone (written two ways, same phone)', groups[0].phone === '919848012345'
    && groups[0].items.map(i => i.id).join() === 'rice,oil' && groups[0].supplier === 'Ravi', JSON.stringify(groups.map(g => [g.phone, g.items.map(i => i.id)])));
  check('items with no supplier phone come last, in a list to share', groups[1].phone === null && groups[1].items[0].id === 'salt');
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
  check('(checkPurchase cleans supplier details)', checkPurchase({ client_purchase_id: 'a', supplier_name: '  Ravi   K ', lines: [{ item_id: 'x', quantity: 1 }] }).purchase.supplierName === 'Ravi K');
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
