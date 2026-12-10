// tests/biz-counter-basket.test.mjs
// Quick Counter basket and receipt (readiness item 4, 10 Dec 2026): several
// items charged as one sale, totals worked out by the server, a refused sale
// never shows as sold, and a printable / WhatsApp receipt.

import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test_secret';

const { mockDb } = await import('./mock-supabase.mjs');
const { checkSale } = await import('../src/lib/counter-sale.js');
const { POST } = await import('../src/app/api/business/counter/route.js');
const B = await import('../src/lib/biz-bill.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const req = (body) => new Request('http://localhost/api/business/counter', {
  method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const stockOf = (id) => mockDb.tables.inventory_items.find(i => i.id === id).current_stock;
function freshShop() {
  mockDb.reset();
  mockDb.tables.business_workspaces.push({ id: 'ws1', owner_user_id: 'u1', name: 'Sri Ram Stores' });
  mockDb.tables.inventory_items.push(
    { id: 'soap', workspace_id: 'ws1', name: 'Soap', current_stock: 50, selling_price: 40 },
    { id: 'tea', workspace_id: 'ws1', name: 'Tea 250g', current_stock: 10, selling_price: 120 },
  );
}
const basket = (extra = {}) => ({
  client_sale_id: 'c-basket-1', payment_mode: 'upi', total_amount: 1, source: 'counter',
  items: [{ item_id: 'soap', name: 'Soap', quantity: 3, unit_price: 40 }, { item_id: 'tea', name: 'Tea 250g', quantity: 1, unit_price: 120 }],
  ...extra,
});

// ── The sale check ──────────────────────────────────────────────────────────
{
  const ok = checkSale(basket());
  check('a basket total is worked out from its lines (3×40 + 120 = 240), not taken from the phone', ok.total === 240, JSON.stringify(ok));
  check('each line keeps its item, quantity and price', ok.items.length === 2 && ok.items[0].quantity === 3 && ok.items[0].total_price === 120);
  check('an empty sale is refused', !!checkSale({ items: [] }).error);
  check('a quantity of 0 or below is refused', !!checkSale({ items: [{ name: 'Soap', quantity: 0, unit_price: 40 }] }).error
    && !!checkSale({ items: [{ name: 'Soap', quantity: -2, unit_price: 40 }] }).error);
  check('a negative or non-number price is refused', !!checkSale({ items: [{ name: 'Soap', quantity: 1, unit_price: -1 }] }).error
    && !!checkSale({ items: [{ name: 'Soap', quantity: 1, unit_price: 'abc' }] }).error);
  check('more than 100 lines is refused', !!checkSale({ items: Array.from({ length: 101 }, () => ({ name: 'x', quantity: 1, unit_price: 1 })) }).error);
  check('a line with no name and no item is refused', !!checkSale({ items: [{ quantity: 1, unit_price: 1 }] }).error);
  check('lines without prices keep the total sent, if it is 0 or more', checkSale({ items: [{ name: 'Tea' }], total_amount: 30 }).total === 30
    && !!checkSale({ items: [{ name: 'Tea' }], total_amount: -5 }).error);
  check('decimal quantities work (0.5 kg)', checkSale({ items: [{ name: 'Rice', quantity: 0.5, unit_price: 60 }] }).total === 30);
}

// ── Through the server ──────────────────────────────────────────────────────
{
  freshShop();
  const res = await POST(req(basket()));
  const j = await res.json();
  const sale = mockDb.tables.business_sales[0];
  check('a basket is saved as ONE sale', res.status === 200 && mockDb.tables.business_sales.length === 1, `${res.status} ${JSON.stringify(j)}`);
  check('its total is 240 (the phone said 1)', sale?.total_amount === 240, String(sale?.total_amount));
  check('it is a UPI sale', sale?.payment_mode === 'upi');
  check('stock goes down for every item in the basket', stockOf('soap') === 47 && stockOf('tea') === 9, `${stockOf('soap')} ${stockOf('tea')}`);
  const again = await (await POST(req(basket()))).json();
  check('sending the same basket again (same phone sale id) is not counted twice',
    again.already_processed === true && mockDb.tables.business_sales.length === 1 && stockOf('soap') === 47);

  freshShop();
  const bad = await POST(req(basket({ items: [{ item_id: 'soap', name: 'Soap', quantity: -3, unit_price: 40 }] })));
  check('a bad sale is refused with 400 and nothing changes', bad.status === 400 && mockDb.tables.business_sales.length === 0 && stockOf('soap') === 50);

  freshShop();
  const b = await (await POST(req({ batch: [basket({ client_sale_id: 'a' }), { client_sale_id: 'bad', items: [] }, basket({ client_sale_id: 'c' })] }))).json();
  check('in an offline batch, one bad sale does not stop the others', b.results?.length === 3 && b.results[1].ok === false
    && mockDb.tables.business_sales.length === 2 && stockOf('soap') === 44, JSON.stringify(b.results?.map(r => r.ok)));

  freshShop();
  mockDb.rpcHandlers.check_biz_permission = () => ({ data: false, error: null });
  const no = await POST(req(basket()));
  check('someone without billing rights is refused (403) and nothing is sold', no.status === 403 && stockOf('soap') === 50);
}

// ── Receipt ─────────────────────────────────────────────────────────────────
{
  const sale = { client_sale_id: '8f2a-11c3-b0a1-4d2e9c', created_at: '2026-12-10T10:30:00Z', payment_mode: 'upi', total_amount: 240,
    items: [{ name: 'Soap <b>', quantity: 3, unit_price: 40 }, { name: 'Tea 250g', quantity: 1, unit_price: 120 }] };
  const ws = { name: 'Sri Ram Stores', phone: '9876543210', gstin: '36ABCDE1234F1Z5' };
  const html = B.buildCounterReceiptHTML(sale, ws, 'en');
  check('receipt shows the shop, RECEIPT and a short number', html.includes('Sri Ram Stores') && html.includes('RECEIPT') && html.includes('Receipt 4D2E9C'));
  check('receipt lists each line with its amount and the total', html.includes('Tea 250g') && html.includes('120.00') && html.includes('240.00'));
  check('receipt says how it was paid', html.includes('Paid by UPI'));
  check('item names cannot inject HTML', html.includes('Soap &lt;b&gt;') && !html.includes('Soap <b>'));
  check('receipt is in Telugu for a Telugu shop', B.buildCounterReceiptHTML(sale, ws, 'te').includes('రసీదు'));
  const txt = B.buildCounterReceiptText(sale, ws, 'en');
  check('WhatsApp receipt lists lines and the total', txt.includes('3 × Soap <b>') && txt.includes('240.00') && txt.includes('Paid by UPI'));
}

// ── The screen ──────────────────────────────────────────────────────────────
{
  const page = fs.readFileSync('src/app/b/counter/page.jsx', 'utf8');
  check('the counter has a One tap / Basket switch, remembered on the phone', page.includes("t('modeBasket')") && page.includes('BASKET_MODE_KEY'));
  check('in basket mode a tap adds to the basket', page.includes('if (basketMode) { addToBasket(item, 1); return; }'));
  check('Charge sends the basket as one sale and opens the receipt', page.includes("const sale = await submitSale(lines, 'counter');") && page.includes('if (sale) setReceipt(sale);'));
  check('a sale the server refuses is put back on screen and explained (not shown as sold)',
    page.includes('moveLocal(1);') && page.includes("t('saleNotAllowed')") && page.includes("t('saleFailed'"));
  check('a refused basket is given back', page.includes('else setBasket(lines);'));
  check('Undo puts back every item of a basket', page.includes('const line = lines.find((l) => l.item.id === it.id);'));
  check('a typed sale that is refused is no longer dropped quietly', (page.match(/t\('saleNotAllowed'\)/g) || []).length >= 2);
  check('the counter loads the whole shop row, so the receipt has the shop name and language',
    page.includes("resolveWorkspace(supabase, user.id, '*')"));
  check('the receipt can be printed and sent on WhatsApp', page.includes('buildCounterReceiptHTML(') && page.includes('buildCounterReceiptText('));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
