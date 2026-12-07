// src/lib/shop-orders.js
// ─────────────────────────────────────────────────────────────────────────────
// Shop payments, option A: the owner taps "Received".
//
// HOW MONEY MOVES (founder decision, 24 Nov and 1 Dec 2026)
// A customer of a QuietKeep Business shop pays the shop's OWN UPI ID. The money
// never touches Pranix. So QuietKeep cannot see the payment arrive, and the
// shop has to be told some other way that the customer paid:
//   A. the owner taps "Received" on the order            <- this file
//   B. the app reads the owner's payment-app alerts      (later)
//   C. a payment-partner QR that settles to the shop     (later)
//
// WHAT WAS MISSING BEFORE THIS FILE (found 7 Dec 2026)
// The customer page (/s/[shop]) recorded the order as "paid - awaiting shop
// confirmation", and a confirm route existed, but no screen in QuietKeep
// Business ever listed those orders or called that route. An order placed by a
// customer was invisible to the shop, and its stock was never lowered.
// Two more gaps on the same path:
//   - the order total was worked out from prices sent by the customer's own
//     browser, so anyone could place an order priced at one rupee;
//   - two taps at the same moment (owner and a staff member) both lowered stock.
//
// Everything here is plain logic over a database client that is passed in, so
// the whole order life runs under node in tests/shop-orders.test.mjs.

import { calculateCartTotal } from './upi.js';

export const ORDER_WAITING = 'paid - awaiting shop confirmation';
export const ORDER_RECEIVED = 'completed';
export const ORDER_NOT_RECEIVED = 'cancelled';

export const MAX_ORDER_LINES = 50;
export const MAX_LINE_QTY = 999;

/** What the customer's screen may be told about an order. Nothing else leaves. */
export function publicOrderStatus(status) {
  if (status === ORDER_WAITING) return 'waiting';
  if (status === ORDER_RECEIVED || status === 'confirmed') return 'received';
  if (status === ORDER_NOT_RECEIVED) return 'not_received';
  return 'unknown';
}

function wholeQty(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(MAX_LINE_QTY, n);
}

function money(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : 0;
}

/**
 * Price an order from the SHOP's own price list, never from what the browser sent.
 *
 * @param {Array} requested      lines from the customer's browser: { item_id | id, quantity | qty }
 * @param {Array} publicItems    the shop's public items: { id, name, selling_price, unit }
 * @returns {{ ok: boolean, items: Array, total: number, unknown: Array<string>, reason?: string }}
 */
export function priceOrderLines(requested, publicItems) {
  if (!Array.isArray(requested) || requested.length === 0) {
    return { ok: false, items: [], total: 0, unknown: [], reason: 'empty' };
  }
  if (requested.length > MAX_ORDER_LINES) {
    return { ok: false, items: [], total: 0, unknown: [], reason: 'too_many_lines' };
  }

  const byId = new Map();
  for (const row of publicItems || []) {
    if (row && row.id != null) byId.set(String(row.id), row);
  }

  const merged = new Map();   // item id -> quantity
  const unknown = [];
  for (const line of requested) {
    const id = line?.item_id ?? line?.id ?? null;
    const row = id == null ? null : byId.get(String(id));
    const price = row ? Number(row.selling_price) : NaN;
    if (!row || !Number.isFinite(price) || price <= 0) {
      unknown.push(String(line?.name || id || 'item').slice(0, 80));
      continue;
    }
    const key = String(row.id);
    merged.set(key, Math.min(MAX_LINE_QTY, (merged.get(key) || 0) + wholeQty(line?.quantity ?? line?.qty)));
  }

  if (unknown.length > 0) {
    return { ok: false, items: [], total: 0, unknown, reason: 'unknown_items' };
  }

  const items = [];
  for (const [key, quantity] of merged) {
    const row = byId.get(key);
    const price = money(row.selling_price);
    items.push({
      item_id: row.id,
      name: String(row.name || 'Item').trim(),
      price,
      selling_price: price,
      quantity,
      unit: row.unit || 'pcs',
    });
  }

  const total = calculateCartTotal(items);
  if (total <= 0) return { ok: false, items: [], total: 0, unknown: [], reason: 'zero_total' };
  return { ok: true, items, total, unknown: [] };
}

/** Short free text from a stranger: trimmed, one line, capped. */
export function cleanShortText(v, max = 80) {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** A phone number from a stranger: digits and one leading plus, at most 15 digits. */
export function cleanPhone(v) {
  const s = String(v ?? '').trim();
  const digits = s.replace(/\D/g, '').slice(0, 15);
  if (digits.length < 6) return '';
  return (s.startsWith('+') ? '+' : '') + digits;
}

/**
 * The order as the shop's screen shows it. Only what the owner needs to match
 * it against the payment alert on their own phone.
 */
export function orderCard(sale) {
  const meta = sale?.metadata && typeof sale.metadata === 'object' ? sale.metadata : {};
  const lines = Array.isArray(sale?.items) ? sale.items : [];
  return {
    id: sale?.id,
    ref: meta.order_ref || sale?.client_sale_id || '',
    total: money(sale?.total_amount),
    customerTotal: meta.customer_total != null ? money(meta.customer_total) : null,
    customerName: meta.customer_name || '',
    customerPhone: meta.customer_phone || '',
    createdAt: sale?.created_at || meta.submitted_at || null,
    lines: lines.map((li) => ({
      name: String(li?.name || 'Item'),
      quantity: Number(li?.quantity ?? li?.qty ?? 1) || 1,
      unit: li?.unit || '',
      price: money(li?.selling_price ?? li?.price),
    })),
  };
}

/**
 * Take the order out of "waiting" - but only if it is still waiting.
 * The database does the check and the change in one step, so of two people
 * tapping at the same moment exactly one gets the order back.
 *
 * @returns the changed row, or null when someone else already handled it.
 */
export async function claimWaitingOrder(db, workspaceId, saleId, patch) {
  const { data, error } = await db
    .from('business_sales')
    .update(patch)
    .eq('id', saleId)
    .eq('workspace_id', workspaceId)
    .eq('status', ORDER_WAITING)
    .select();
  if (error) throw new Error(error.message || 'could not update the order');
  const rows = Array.isArray(data) ? data : (data ? [data] : []);
  return rows[0] || null;
}

/**
 * The owner's tap.
 *   action 'received'      money arrived: the order is completed and stock is lowered, once.
 *   action 'not_received'  money did not arrive: the order is closed and stock is untouched.
 *
 * @param db              service-role database client
 * @param opts.workspaceId
 * @param opts.sale       the order row as read just now
 * @param opts.action     'received' | 'not_received'
 * @param opts.userId     who tapped
 * @param opts.lowerStock async (db, workspaceId, lineItems, options) => { updated, missed }
 * @param opts.now        () => Date, for tests
 */
export async function settleShopOrder(db, { workspaceId, sale, action = 'received', userId = null, lowerStock, now } = {}) {
  if (!sale || !sale.id) return { ok: false, error: 'order_not_found' };
  if (action !== 'received' && action !== 'not_received') return { ok: false, error: 'unknown_action' };

  if (sale.status !== ORDER_WAITING) {
    return { ok: true, already: true, status: sale.status, outcome: publicOrderStatus(sale.status), sale };
  }

  const nowIso = (now ? now() : new Date()).toISOString();
  const meta = sale.metadata && typeof sale.metadata === 'object' ? sale.metadata : {};

  if (action === 'not_received') {
    const claimed = await claimWaitingOrder(db, workspaceId, sale.id, {
      status: ORDER_NOT_RECEIVED,
      cancelled_at: nowIso,
      metadata: {
        ...meta,
        declined_at: nowIso,
        declined_by: userId,
        decline_reason: 'payment_not_received',
        stock_lowered: false,
      },
    });
    if (!claimed) return { ok: true, already: true, status: null, outcome: 'unknown', sale };
    return { ok: true, status: ORDER_NOT_RECEIVED, outcome: 'not_received', stock_lowered: false, sale: claimed };
  }

  // Received. Claim first, lower stock second: a second tap finds nothing to
  // claim and stops here, so stock can never be lowered twice for one order.
  const confirmedMeta = { ...meta, confirmed_at: nowIso, confirmed_by: userId, confirmed_via: 'owner_tap' };
  const claimed = await claimWaitingOrder(db, workspaceId, sale.id, {
    status: ORDER_RECEIVED,
    metadata: confirmedMeta,
  });
  if (!claimed) return { ok: true, already: true, status: null, outcome: 'unknown', sale };

  let stock = { updated: 0, missed: 0 };
  let stockError = null;
  try {
    const lines = Array.isArray(sale.items) ? sale.items : [];
    if (typeof lowerStock === 'function') {
      stock = (await lowerStock(db, workspaceId, lines, {
        referenceId: sale.id,
        reason: 'shop_upi_sale',
        paymentMode: 'upi',
      })) || stock;
    }
  } catch (e) {
    // The money is in and the order is closed; a stock miss must not undo that.
    // It is written on the order so the closing check can show it.
    stockError = String(e?.message || e).slice(0, 200);
  }

  const finalMeta = {
    ...confirmedMeta,
    stock_lowered: !stockError,
    stock_updated_count: stock.updated || 0,
    stock_missed_count: stock.missed || 0,
    ...(stockError ? { stock_error: stockError } : {}),
  };
  let finalSale = { ...claimed, metadata: finalMeta };
  try {
    const { data } = await db
      .from('business_sales')
      .update({ metadata: finalMeta })
      .eq('id', sale.id)
      .eq('workspace_id', workspaceId)
      .select();
    const rows = Array.isArray(data) ? data : (data ? [data] : []);
    if (rows[0]) finalSale = rows[0];
  } catch { /* the order itself is already saved as received */ }

  return {
    ok: true,
    status: ORDER_RECEIVED,
    outcome: 'received',
    stock_lowered: !stockError,
    updated_items: stock.updated || 0,
    missed_items: stock.missed || 0,
    sale: finalSale,
  };
}

// ── words on the two screens ─────────────────────────────────────────────────
// English, Hindi and Telugu. Shown by src/components/biz/PendingUpiOrders.jsx
// (the shop) and src/app/s/[shop]/page.jsx (the customer).

export const SHOP_ORDER_WORDS = {
  en: {
    heading: 'UPI orders waiting',
    hint: 'Check your payment app. Tap Received only when the money has arrived.',
    received: 'Received',
    notReceived: 'Not received',
    confirmNotReceived: 'Close this order as NOT paid?',
    saving: 'Saving…',
    customer: 'Customer',
    customerSaw: "Customer's screen showed",
    ref: 'Order',
    doneReceived: 'Marked received. Stock updated.',
    doneNotReceived: 'Order closed. Stock not changed.',
    alreadyDone: 'This order was already handled.',
    failed: 'Could not save. Check the internet and try again.',
    minutesAgo: (m) => (m < 1 ? 'just now' : `${m} min ago`),
  },
  hi: {
    heading: 'UPI ऑर्डर इंतज़ार में',
    hint: 'अपना पेमेंट ऐप देखें। पैसे आने पर ही "मिल गया" दबाएँ।',
    received: 'मिल गया',
    notReceived: 'नहीं मिला',
    confirmNotReceived: 'क्या यह ऑर्डर बिना भुगतान के बंद करें?',
    saving: 'सेव हो रहा है…',
    customer: 'ग्राहक',
    customerSaw: 'ग्राहक की स्क्रीन पर दिखा',
    ref: 'ऑर्डर',
    doneReceived: 'भुगतान दर्ज हुआ। स्टॉक अपडेट हुआ।',
    doneNotReceived: 'ऑर्डर बंद हुआ। स्टॉक नहीं बदला।',
    alreadyDone: 'यह ऑर्डर पहले ही निपट चुका है।',
    failed: 'सेव नहीं हुआ। इंटरनेट देखकर फिर कोशिश करें।',
    minutesAgo: (m) => (m < 1 ? 'अभी' : `${m} मिनट पहले`),
  },
  te: {
    heading: 'UPI ఆర్డర్లు వేచి ఉన్నాయి',
    hint: 'మీ పేమెంట్ యాప్ చూడండి. డబ్బు వచ్చిన తర్వాతే "వచ్చింది" నొక్కండి.',
    received: 'వచ్చింది',
    notReceived: 'రాలేదు',
    confirmNotReceived: 'ఈ ఆర్డర్‌ను డబ్బు రాలేదని మూసివేయాలా?',
    saving: 'సేవ్ అవుతోంది…',
    customer: 'కస్టమర్',
    customerSaw: 'కస్టమర్ స్క్రీన్‌లో చూపించింది',
    ref: 'ఆర్డర్',
    doneReceived: 'డబ్బు వచ్చినట్టు నమోదైంది. స్టాక్ మారింది.',
    doneNotReceived: 'ఆర్డర్ మూసివేశాం. స్టాక్ మారలేదు.',
    alreadyDone: 'ఈ ఆర్డర్ ఇప్పటికే పూర్తయింది.',
    failed: 'సేవ్ కాలేదు. ఇంటర్నెట్ చూసి మళ్ళీ ప్రయత్నించండి.',
    minutesAgo: (m) => (m < 1 ? 'ఇప్పుడే' : `${m} నిమిషాల క్రితం`),
  },
};

export function shopOrderWords(locale) {
  return SHOP_ORDER_WORDS[locale] || SHOP_ORDER_WORDS.en;
}

/** Whole minutes since an ISO time, never negative. */
export function minutesSince(iso, nowMs = Date.now()) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.floor((nowMs - t) / 60000));
}
