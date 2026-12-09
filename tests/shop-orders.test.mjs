// tests/shop-orders.test.mjs
// ─────────────────────────────────────────────────────────────────────────────
// Shop payments, option A: the owner taps "Received" (D10-A, 7 Dec 2026).
//
// 1. An order is priced from the SHOP's price list, never from the browser
// 2. Text from a stranger is cleaned before it is stored
// 3. The owner's tap: Received lowers stock once; Not received never does
// 4. Two taps at the same moment cannot lower stock twice
// 5. What each screen is shown, in English, Hindi and Telugu
// 6. The screens and routes are really wired to this logic
// ─────────────────────────────────────────────────────────────────────────────

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ORDER_WAITING,
  ORDER_RECEIVED,
  ORDER_NOT_RECEIVED,
  MAX_ORDER_LINES,
  MAX_LINE_QTY,
  priceOrderLines,
  publicOrderStatus,
  cleanShortText,
  cleanPhone,
  orderCard,
  settleShopOrder,
  claimWaitingOrder,
  SHOP_ORDER_WORDS,
  shopOrderWords,
  minutesSince,
} from '../src/lib/shop-orders.js';
import { decrementStockForSale } from '../src/lib/inventory-stock.js';
import { BIZ_WORDS } from '../src/lib/biz-lang.js';
import { mockDb, createClient } from './mock-supabase.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(resolve(root, p), 'utf8');

const WS = 'ws-1';
const SHOP_ITEMS = [
  { id: 'tea', name: 'Tea', selling_price: 12, unit: 'cup' },
  { id: 'bun', name: 'Bun', selling_price: 10.5, unit: 'pcs' },
  { id: 'free', name: 'Unpriced thing', selling_price: 0, unit: 'pcs' },
];

function seedShop() {
  mockDb.tables.inventory_items.push(
    { id: 'tea', workspace_id: WS, name: 'Tea', sku: null, barcode: null, current_stock: 50, is_made_on_spot: false, recipe: null },
    { id: 'bun', workspace_id: WS, name: 'Bun', sku: null, barcode: null, current_stock: 20, is_made_on_spot: false, recipe: null },
  );
}

function seedOrder(over = {}) {
  const sale = {
    id: 'sale-1',
    workspace_id: WS,
    client_sale_id: 'ORD-AB12-CD34',
    items: [
      { item_id: 'tea', name: 'Tea', selling_price: 12, price: 12, quantity: 2, unit: 'cup' },
      { item_id: 'bun', name: 'Bun', selling_price: 10.5, price: 10.5, quantity: 1, unit: 'pcs' },
    ],
    total_amount: 34.5,
    payment_mode: 'upi',
    status: ORDER_WAITING,
    source: 'public_shop',
    created_at: '2026-12-07T10:00:00.000Z',
    metadata: { order_ref: 'ORD-AB12-CD34', customer_name: 'Lakshmi', customer_phone: '+919000000001' },
    ...over,
  };
  mockDb.tables.business_sales.push(sale);
  return sale;
}

const stockOf = (id) => mockDb.tables.inventory_items.find((r) => r.id === id).current_stock;
const stored = (id = 'sale-1') => mockDb.tables.business_sales.find((r) => r.id === id);

describe('D10-A: shop payments, the owner taps Received', () => {
  beforeEach(() => mockDb.reset());

  describe('1. The order is priced from the shop price list', () => {
    test('1.1 a price sent by the browser is ignored', () => {
      const r = priceOrderLines(
        [{ item_id: 'tea', name: 'Tea', selling_price: 1, price: 1, quantity: 2 }],
        SHOP_ITEMS,
      );
      assert.equal(r.ok, true);
      assert.equal(r.total, 24);
      assert.equal(r.items[0].selling_price, 12);
      assert.equal(r.items[0].price, 12);
    });

    test('1.2 the name and unit come from the shop too', () => {
      const r = priceOrderLines([{ item_id: 'bun', name: '<b>Gold bar</b>', unit: 'kg', quantity: 1 }], SHOP_ITEMS);
      assert.equal(r.items[0].name, 'Bun');
      assert.equal(r.items[0].unit, 'pcs');
    });

    test('1.3 an item that is not on the public list refuses the whole order', () => {
      const r = priceOrderLines(
        [{ item_id: 'tea', quantity: 1 }, { item_id: 'secret-stock', name: 'Hidden', quantity: 1 }],
        SHOP_ITEMS,
      );
      assert.equal(r.ok, false);
      assert.equal(r.reason, 'unknown_items');
      assert.deepEqual(r.unknown, ['Hidden']);
      assert.equal(r.total, 0);
    });

    test('1.4 an item with no price cannot be ordered', () => {
      const r = priceOrderLines([{ item_id: 'free', quantity: 3 }], SHOP_ITEMS);
      assert.equal(r.ok, false);
      assert.equal(r.reason, 'unknown_items');
    });

    test('1.5 the same item twice becomes one line', () => {
      const r = priceOrderLines([{ item_id: 'tea', quantity: 1 }, { id: 'tea', qty: 2 }], SHOP_ITEMS);
      assert.equal(r.items.length, 1);
      assert.equal(r.items[0].quantity, 3);
      assert.equal(r.total, 36);
    });

    test('1.6 odd quantities become whole numbers between 1 and the cap', () => {
      const q = (v) => priceOrderLines([{ item_id: 'tea', quantity: v }], SHOP_ITEMS).items[0].quantity;
      assert.equal(q(-5), 1);
      assert.equal(q('abc'), 1);
      assert.equal(q(2.6), 3);
      assert.equal(q(1e9), MAX_LINE_QTY);
    });

    test('1.7 paise add up without rounding drift', () => {
      const r = priceOrderLines([{ item_id: 'bun', quantity: 3 }, { item_id: 'tea', quantity: 1 }], SHOP_ITEMS);
      assert.equal(r.total, 43.5);
    });

    test('1.8 an empty or oversized order is refused', () => {
      assert.equal(priceOrderLines([], SHOP_ITEMS).reason, 'empty');
      assert.equal(priceOrderLines(null, SHOP_ITEMS).reason, 'empty');
      const many = Array.from({ length: MAX_ORDER_LINES + 1 }, () => ({ item_id: 'tea', quantity: 1 }));
      assert.equal(priceOrderLines(many, SHOP_ITEMS).reason, 'too_many_lines');
    });

    test('1.9 a shop with no public items takes no orders', () => {
      assert.equal(priceOrderLines([{ item_id: 'tea', quantity: 1 }], []).ok, false);
    });
  });

  describe('2. Text from a stranger is cleaned', () => {
    test('2.1 names are one short line', () => {
      assert.equal(cleanShortText('  Ravi \n Kumar\t '), 'Ravi Kumar');
      assert.equal(cleanShortText('x'.repeat(200), 60).length, 60);
      assert.equal(cleanShortText(null), '');
    });

    test('2.2 phone numbers keep digits and a leading plus only', () => {
      assert.equal(cleanPhone('+91 90000-00001'), '+919000000001');
      assert.equal(cleanPhone('9000000001'), '9000000001');
      assert.equal(cleanPhone('call me'), '');
      assert.equal(cleanPhone('123'), '');
      assert.equal(cleanPhone('9'.repeat(40)).length, 15);
    });
  });

  describe('3. The owner taps', () => {
    test('3.1 Received: order completed, stock lowered once', async () => {
      seedShop();
      const sale = seedOrder();
      const db = createClient();
      const r = await settleShopOrder(db, {
        workspaceId: WS, sale: { ...sale }, action: 'received', userId: 'owner-1', lowerStock: decrementStockForSale,
      });
      assert.equal(r.ok, true);
      assert.equal(r.outcome, 'received');
      assert.equal(r.stock_lowered, true);
      assert.equal(stored().status, ORDER_RECEIVED);
      assert.equal(stored().metadata.confirmed_by, 'owner-1');
      assert.equal(stored().metadata.confirmed_via, 'owner_tap');
      assert.equal(stored().metadata.customer_name, 'Lakshmi', 'earlier details are kept');
      assert.equal(stockOf('tea'), 48);
      assert.equal(stockOf('bun'), 19);
    });

    test('3.2 Not received: order closed, stock untouched', async () => {
      seedShop();
      const sale = seedOrder();
      let stockCalls = 0;
      const r = await settleShopOrder(createClient(), {
        workspaceId: WS, sale: { ...sale }, action: 'not_received', userId: 'owner-1',
        lowerStock: async () => { stockCalls++; return { updated: 0, missed: 0 }; },
        now: () => new Date('2026-12-07T10:05:00.000Z'),
      });
      assert.equal(r.outcome, 'not_received');
      assert.equal(r.stock_lowered, false);
      assert.equal(stockCalls, 0);
      assert.equal(stored().status, ORDER_NOT_RECEIVED);
      assert.equal(stored().cancelled_at, '2026-12-07T10:05:00.000Z');
      assert.equal(stored().metadata.decline_reason, 'payment_not_received');
      assert.equal(stockOf('tea'), 50);
    });

    test('3.3 an order already handled is left alone', async () => {
      seedShop();
      const sale = seedOrder({ status: ORDER_RECEIVED });
      const r = await settleShopOrder(createClient(), {
        workspaceId: WS, sale: { ...sale }, action: 'received', userId: 'owner-1', lowerStock: decrementStockForSale,
      });
      assert.equal(r.already, true);
      assert.equal(r.outcome, 'received');
      assert.equal(stockOf('tea'), 50);
    });

    test('3.4 Received cannot reopen an order closed as not received', async () => {
      seedShop();
      const sale = seedOrder();
      const db = createClient();
      await settleShopOrder(db, { workspaceId: WS, sale: { ...sale }, action: 'not_received', userId: 'o' });
      const r = await settleShopOrder(db, {
        workspaceId: WS, sale: { ...stored() }, action: 'received', userId: 'o', lowerStock: decrementStockForSale,
      });
      assert.equal(r.already, true);
      assert.equal(stored().status, ORDER_NOT_RECEIVED);
      assert.equal(stockOf('tea'), 50);
    });

    test('3.5 a stock failure does not undo a received payment', async () => {
      seedShop();
      const sale = seedOrder();
      const r = await settleShopOrder(createClient(), {
        workspaceId: WS, sale: { ...sale }, action: 'received', userId: 'o',
        lowerStock: async () => { throw new Error('stock table offline'); },
      });
      assert.equal(r.ok, true);
      assert.equal(r.outcome, 'received');
      assert.equal(r.stock_lowered, false);
      assert.equal(stored().status, ORDER_RECEIVED);
      assert.equal(stored().metadata.stock_lowered, false);
      assert.match(stored().metadata.stock_error, /stock table offline/);
    });

    test('3.6 an unknown action or a missing order changes nothing', async () => {
      const sale = seedOrder();
      const a = await settleShopOrder(createClient(), { workspaceId: WS, sale: { ...sale }, action: 'refund' });
      assert.equal(a.ok, false);
      const b = await settleShopOrder(createClient(), { workspaceId: WS, sale: null });
      assert.equal(b.ok, false);
      assert.equal(stored().status, ORDER_WAITING);
    });

    test('3.7 another shop cannot settle this order', async () => {
      seedShop();
      const sale = seedOrder();
      const r = await settleShopOrder(createClient(), {
        workspaceId: 'ws-other', sale: { ...sale }, action: 'received', userId: 'x', lowerStock: decrementStockForSale,
      });
      assert.equal(r.already, true, 'nothing was claimed');
      assert.equal(stored().status, ORDER_WAITING);
      assert.equal(stockOf('tea'), 50);
    });
  });

  describe('4. Two taps at the same moment', () => {
    test('4.1 owner and staff both tap Received: stock is lowered once', async () => {
      seedShop();
      const sale = seedOrder();
      const db = createClient();
      // Both phones read the order while it was still waiting.
      const ownerCopy = { ...sale };
      const staffCopy = { ...sale };
      const [a, b] = await Promise.all([
        settleShopOrder(db, { workspaceId: WS, sale: ownerCopy, action: 'received', userId: 'owner', lowerStock: decrementStockForSale }),
        settleShopOrder(db, { workspaceId: WS, sale: staffCopy, action: 'received', userId: 'staff', lowerStock: decrementStockForSale }),
      ]);
      assert.equal([a, b].filter((r) => r.already).length, 1, 'exactly one tap finds it already handled');
      assert.equal([a, b].filter((r) => r.outcome === 'received').length, 1);
      assert.equal(stockOf('tea'), 48, 'two teas left the shelf once, not twice');
      assert.equal(stockOf('bun'), 19);
    });

    test('4.2 Received and Not received together: only one wins, stock matches the winner', async () => {
      seedShop();
      const sale = seedOrder();
      const db = createClient();
      const [a, b] = await Promise.all([
        settleShopOrder(db, { workspaceId: WS, sale: { ...sale }, action: 'not_received', userId: 'owner' }),
        settleShopOrder(db, { workspaceId: WS, sale: { ...sale }, action: 'received', userId: 'staff', lowerStock: decrementStockForSale }),
      ]);
      assert.equal([a, b].filter((r) => r.already).length, 1);
      const final = stored().status;
      assert.ok(final === ORDER_RECEIVED || final === ORDER_NOT_RECEIVED);
      assert.equal(stockOf('tea'), final === ORDER_RECEIVED ? 48 : 50);
    });

    test('4.3 claimWaitingOrder gives the order to one caller only', async () => {
      seedOrder();
      const db = createClient();
      const first = await claimWaitingOrder(db, WS, 'sale-1', { status: ORDER_RECEIVED });
      const second = await claimWaitingOrder(db, WS, 'sale-1', { status: ORDER_RECEIVED });
      assert.equal(first.id, 'sale-1');
      assert.equal(second, null);
    });
  });

  describe('5. What each screen is shown', () => {
    test('5.1 the customer is told one word only', () => {
      assert.equal(publicOrderStatus(ORDER_WAITING), 'waiting');
      assert.equal(publicOrderStatus(ORDER_RECEIVED), 'received');
      assert.equal(publicOrderStatus('confirmed'), 'received');
      assert.equal(publicOrderStatus(ORDER_NOT_RECEIVED), 'not_received');
      assert.equal(publicOrderStatus('anything else'), 'unknown');
    });

    test('5.2 the shop card carries what the owner needs to match the payment', () => {
      const card = orderCard(seedOrder({ metadata: { order_ref: 'ORD-AB12-CD34', customer_name: 'Lakshmi', customer_total: 30 } }));
      assert.equal(card.ref, 'ORD-AB12-CD34');
      assert.equal(card.total, 34.5);
      assert.equal(card.customerTotal, 30);
      assert.equal(card.customerName, 'Lakshmi');
      assert.equal(card.lines.length, 2);
      assert.deepEqual(card.lines[0], { name: 'Tea', quantity: 2, unit: 'cup', price: 12 });
    });

    test('5.3 a damaged order still draws a card', () => {
      const card = orderCard({ id: 'x', items: null, metadata: null, total_amount: 'abc' });
      assert.equal(card.total, 0);
      assert.deepEqual(card.lines, []);
      assert.equal(card.customerTotal, null);
    });

    test('5.4 English, Hindi and Telugu carry the same lines', () => {
      const keys = Object.keys(SHOP_ORDER_WORDS.en).sort();
      for (const lang of ['hi', 'te']) {
        assert.deepEqual(Object.keys(SHOP_ORDER_WORDS[lang]).sort(), keys, `${lang} has every line`);
        for (const k of keys) {
          const v = SHOP_ORDER_WORDS[lang][k];
          const text = typeof v === 'function' ? v(5) : v;
          assert.ok(text && text.length > 0, `${lang}.${k} is not empty`);
          if (k !== 'ref') {
            const en = typeof SHOP_ORDER_WORDS.en[k] === 'function' ? SHOP_ORDER_WORDS.en[k](5) : SHOP_ORDER_WORDS.en[k];
            assert.notEqual(text, en, `${lang}.${k} is translated, not left in English`);
          }
        }
      }
      assert.match(SHOP_ORDER_WORDS.te.received, /[ఀ-౿]/);
      assert.match(SHOP_ORDER_WORDS.hi.received, /[ऀ-ॿ]/);
    });

    test('5.5 an unknown language falls back to English', () => {
      assert.equal(shopOrderWords('ta').received, 'Received');
      assert.equal(shopOrderWords(undefined).received, 'Received');
      assert.equal(shopOrderWords('te').received, 'వచ్చింది');
    });

    test('5.6 minutes since an order never go negative or NaN', () => {
      const now = Date.parse('2026-12-07T10:10:00.000Z');
      assert.equal(minutesSince('2026-12-07T10:00:00.000Z', now), 10);
      assert.equal(minutesSince('2026-12-07T10:30:00.000Z', now), 0);
      assert.equal(minutesSince('not a date', now), 0);
      assert.equal(SHOP_ORDER_WORDS.en.minutesAgo(0), 'just now');
    });
  });

  describe('6. The screens and routes are wired to this logic', () => {
    test('6.1 the customer order route prices from the shop list, not the request', () => {
      const route = src('src/app/api/shop/order/route.js');
      assert.match(route, /priceOrderLines\(items, publicItems/);
      assert.match(route, /\.eq\('is_public', true\)/);
      assert.doesNotMatch(route, /it\.selling_price \?\? it\.price/, 'the old browser-priced path is gone');
      assert.match(route, /23505/, 'a repeated order is handed back, not failed');
      assert.match(route, /export async function GET/);
      assert.match(route, /order_status: publicOrderStatus\(sale\.status\)/);
    });

    test('6.2 the status check gives the customer nothing but the one word', () => {
      const route = src('src/app/api/shop/order/route.js');
      const get = route.slice(route.indexOf('export async function GET'));
      assert.match(get, /\.select\('status, source'\)/);
      assert.doesNotMatch(get, /customer_phone|customer_name|items/);
    });

    test('6.3 the owner route settles through the shared logic', () => {
      const route = src('src/app/api/business/orders/confirm/route.js');
      assert.match(route, /settleShopOrder\(db, \{/);
      assert.match(route, /requireBizPermission\(req, 'billing', 'edit'\)/);
      assert.match(route, /lowerStock: decrementStockForSale/);
      assert.match(route, /body\.action === 'not_received'/);
    });

    test('6.4 the panel reads waiting orders and sends the tap', () => {
      const panel = src('src/components/biz/PendingUpiOrders.jsx');
      assert.match(panel, /\/api\/business\/orders\?status=pending/);
      assert.match(panel, /\/api\/business\/orders\/confirm/);
      assert.match(panel, /settle\(card, 'received'\)/);
      assert.match(panel, /settle\(card, 'not_received'\)/);
      assert.match(panel, /if \(orders\.length === 0 && !note\) return null/, 'draws nothing when no order waits');
      // 7 Dec 2026: the panel follows the Business app language (useBizLang),
      // not the Aaria voice language it followed when it first shipped.
      assert.match(panel, /useBizLang\(/);
      assert.match(panel, /shopOrderWords\(lang\)/);
    });

    test('6.5 the panel is on the Counter and the Dashboard', () => {
      for (const page of ['src/app/b/counter/page.jsx', 'src/app/b/dashboard/page.jsx']) {
        const text = src(page);
        assert.match(text, /import PendingUpiOrders from '@\/components\/biz\/PendingUpiOrders'/, page);
        assert.match(text, /<PendingUpiOrders\s/, page);
      }
    });

    test('6.6 the orders list route still answers status=pending with waiting orders', () => {
      const route = src('src/app/api/business/orders/route.js');
      assert.match(route, /status === 'pending'/);
      assert.ok(route.includes(`'${ORDER_WAITING}'`));
    });

    test('6.7 the customer page asks for the shop answer and shows it', () => {
      const page = src('src/app/s/[shop]/page.jsx');
      assert.match(page, /\/api\/shop\/order\?workspace_id=/);
      // 7 Dec 2026: the customer page is in English, Telugu and Hindi, so the
      // two answers are looked up in src/lib/biz-words instead of typed here.
      assert.match(page, /t\('receivedBadge'\)/);
      assert.match(page, /t\('notReceivedBadge'\)/);
      for (const lang of ['en', 'te', 'hi']) {
        assert.ok(BIZ_WORDS[lang].shop.receivedBadge, `${lang}: the "payment confirmed" answer has words`);
        assert.ok(BIZ_WORDS[lang].shop.notReceivedBadge, `${lang}: the "payment not found" answer has words`);
      }
      assert.equal(BIZ_WORDS.en.shop.receivedBadge, 'The shop has confirmed your payment');
      assert.match(page, /clearInterval\(timer\)/, 'the checking stops');
    });

    test('6.8 the Counter no longer spins forever for an account with no shop', () => {
      const page = src('src/app/b/counter/page.jsx');
      const start = page.indexOf('const ws = await resolveWorkspace(supabase, user.id');
      const block = page.slice(start, start + 900);
      assert.match(block, /else \{[\s\S]*router\.replace\('\/b\/onboarding'\)/);
    });
  });
});
