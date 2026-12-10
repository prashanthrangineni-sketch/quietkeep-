// tests/biz-gst-bill.test.mjs
// Proper GST bills (readiness item 3, 10 Dec 2026): running numbers per
// financial year, HSN/SAC codes, place of supply, "Tax Invoice" title.

import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test_secret';

const { mockDb } = await import('./mock-supabase.mjs');
const N = await import('../src/lib/gst-invoice-number.js');
const { buildInvoiceHTML } = await import('../src/lib/biz-bill.js');
const { POST } = await import('../src/app/api/business/invoices/route.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const req = (body) => new Request('http://localhost/api/business/invoices', {
  method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const bill = (extra = {}) => ({
  customer_name: 'Lakshmi', invoice_type: 'sales', invoice_date: '2026-12-10',
  line_items: [{ name: 'Soap', hsn: '3401', qty: 1, rate: 40, gst_rate: 18 }],
  subtotal: 40, total_gst: 7.2, cgst: 3.6, sgst: 3.6, igst: 0, total_amount: 47.2, ...extra,
});
// Stands in for the database counter next_invoice_number (after the migration):
// one number at a time, continuing from the highest already used that year.
function counter() {
  const last = new Map();
  return ({ p_workspace_id: w, p_fy: fy }) => {
    const floor = mockDb.tables.business_invoices.filter(r => r.workspace_id === w)
      .reduce((m, r) => Math.max(m, N.seqOf(r.invoice_number, 'INV', fy)), 0);
    const n = Math.max(last.get(w + fy) || 0, floor) + 1;
    last.set(w + fy, n);
    return { data: n, error: null };
  };
}
const NO_COUNTER = () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.next_invoice_number' } });
function freshShop(ws = {}) {
  mockDb.reset();
  mockDb.tables.business_workspaces.push({ id: 'ws1', owner_user_id: 'u1', gstin: '36ABCDE1234F1Z5', ...ws });
  mockDb.rpcHandlers.next_invoice_number = counter();
}

// ── Numbers ─────────────────────────────────────────────────────────────────
check('financial year: 10 Dec 2026 is 26-27', N.financialYear('2026-12-10') === '26-27');
check('financial year: 31 Mar 2027 is still 26-27', N.financialYear('2027-03-31') === '26-27');
check('financial year: 1 Apr 2027 starts 27-28', N.financialYear('2027-04-01') === '27-28');
check('financial year: 1999-2000 wraps to 99-00', N.financialYear('1999-06-01') === '99-00');
check('number format: INV/26-27/0001', N.formatInvoiceNumber('INV', '26-27', 1) === 'INV/26-27/0001');
check('the longest number fits the 16-character GST limit',
  N.formatInvoiceNumber('ABCDEFGHIJ', '26-27', 9999).length <= N.MAX_NUMBER_LENGTH, N.formatInvoiceNumber('ABCDEFGHIJ', '26-27', 9999));
check('prefix is cleaned to letters/digits, upper case, max 5', N.cleanPrefix('sri-ram traders') === 'SRIRA' && N.cleanPrefix('') === 'INV');
check('running number read back from a bill number', N.seqOf('INV/26-27/0042', 'INV', '26-27') === 42
  && N.seqOf('INV-XYZ', 'INV', '26-27') === 0 && N.seqOf('INV/25-26/0042', 'INV', '26-27') === 0);
check('HSN: empty, 4, 6 or 8 digits are fine', ['', '3401', '340111', '34011110'].every(N.isValidHsn));
check('HSN: anything else is refused', !['34', '34011', 'ABCD', '3401-1'].some(N.isValidHsn));

// ── The server gives the numbers ────────────────────────────────────────────
{
  freshShop();
  mockDb.tables.business_invoices.push({ id: 'old', workspace_id: 'ws1', invoice_number: 'INV-OLDRANDOM', status: 'paid' });
  const n1 = (await (await POST(req(bill({ invoice_number: 'HACK-1' })))).json()).data?.invoice_number;
  mockDb.tables.business_invoices.at(-1).id = 'b1';
  const n2 = (await (await POST(req(bill()))).json()).data?.invoice_number;
  check('first bill of the year is INV/26-27/0001 (a number sent by the phone is ignored)', n1 === 'INV/26-27/0001', n1);
  check('the next bill is INV/26-27/0002', n2 === 'INV/26-27/0002', n2);
  mockDb.tables.business_invoices.at(-1).id = 'b2';
  const n3 = (await (await POST(req(bill({ invoice_date: '2027-04-02' })))).json()).data?.invoice_number;
  check('a new financial year starts again at 0001', n3 === 'INV/27-28/0001', n3);
}
{
  freshShop({ invoice_prefix: 'SRT' });
  const n = (await (await POST(req(bill()))).json()).data?.invoice_number;
  check('the shop\'s own prefix is used', n === 'SRT/26-27/0001', n);
}
{
  freshShop();
  mockDb.rpcHandlers.next_invoice_number = (a) => ({ data: a.p_fy === '26-27' ? 17 : null, error: null });
  const n = (await (await POST(req(bill()))).json()).data?.invoice_number;
  check('when the database counter exists, its number is used', n === 'INV/26-27/0017', n);
}

// ── HSN and place of supply ─────────────────────────────────────────────────
{
  freshShop();
  let res = await POST(req(bill({ line_items: [{ name: 'Soap', hsn: '34A1', qty: 1 }] })));
  check('a bad HSN code is refused', res.status === 400);
  res = await POST(req(bill({ line_items: [{ name: 'Soap', hsn: ' 3401 ', qty: 1 }] })));
  const row = (await res.json()).data;
  check('an HSN code is saved cleaned', res.status === 200 && row?.line_items?.[0]?.hsn === '3401');
  res = await POST(req(bill({ place_of_supply: '99' })));
  check('an unknown state code is refused', res.status === 400);
  res = await POST(req(bill({ place_of_supply: '37' })));
  check('place of supply is saved', (await res.json()).data?.place_of_supply === '37');
}

// ── The printed bill ────────────────────────────────────────────────────────
{
  const inv = { invoice_number: 'INV/26-27/0001', place_of_supply: '36', status: 'paid',
    line_items: [{ name: 'Soap', hsn: '3401', qty: 1, rate: 40, gst_rate: 18, total: 47.2 }], subtotal: 40, cgst: 3.6, sgst: 3.6, total_amount: 47.2 };
  const html = buildInvoiceHTML(inv, { name: 'Sri Ram Stores', gstin: '36ABCDE1234F1Z5' }, 'en');
  check('a shop with a GSTIN prints TAX INVOICE', html.includes('TAX INVOICE'));
  check('the HSN column is printed', html.includes('HSN/SAC') && html.includes('>3401<'));
  check('the place of supply is printed with its state', html.includes('Place of supply: Telangana (36)'));
  const plain = buildInvoiceHTML({ ...inv, place_of_supply: null, line_items: [{ name: 'Soap', qty: 1, total: 40 }] }, { name: 'X' }, 'en');
  check('a shop without a GSTIN prints BILL, not TAX INVOICE, and no empty HSN column',
    plain.includes('>BILL<') && !plain.includes('TAX INVOICE') && !plain.includes('HSN/SAC'));
  const te = buildInvoiceHTML(inv, { name: 'S', gstin: '36ABCDE1234F1Z5' }, 'te');
  check('Telugu bill has the Telugu title', te.includes('పన్ను ఇన్‌వాయిస్'));
}

// ── Independent check fixes (10 Dec 2026) ───────────────────────────────────
{
  const { POST: CREATE } = await import('../src/app/api/business/invoices/route.js');
  const realNow = Date.now; let tick = 0; Date.now = () => realNow() + (tick++); // distinct mock ids
  // Before the migration: no counter. Ten bills at the same moment get
  // ten different one-off numbers in the old style, never a running number.
  freshShop();
  mockDb.rpcHandlers.next_invoice_number = NO_COUNTER;
  const all = await Promise.all(Array.from({ length: 10 }, () => CREATE(req(bill()))));
  const nums = mockDb.tables.business_invoices.map(r => r.invoice_number);
  check('before the database step, ten bills made together get ten different one-off numbers',
    all.every(r => r.status === 200) && new Set(nums).size === 10 && nums.every(n => /^INV-[0-9A-Z]+$/.test(n) && n.length <= 16), JSON.stringify(nums));

  // Any other counter failure: the bill is not saved with a made-up number.
  freshShop();
  mockDb.rpcHandlers.next_invoice_number = () => ({ data: null, error: { code: '57014', message: 'timeout' } });
  const t = await CREATE(req(bill()));
  check('if the counter fails for another reason, the bill is refused (try again), not numbered at random',
    t.status === 503 && mockDb.tables.business_invoices.length === 0, String(t.status));

  // With the counter, a shop with many bills continues from the highest.
  freshShop();
  for (let i = 1; i <= 1200; i++) mockDb.tables.business_invoices.push({ id: 'h' + i, workspace_id: 'ws1',
    invoice_number: N.formatInvoiceNumber('INV', '26-27', i) });
  const big = (await (await CREATE(req(bill()))).json()).data?.invoice_number;
  check('a shop with 1200 bills this year gets 1201 next', big === 'INV/26-27/1201', big);

  // Editing a draft, and moving its date to another year.
  freshShop();
  const d = (await (await CREATE(req(bill()))).json()).data;
  const e1 = await CREATE(req({ ...bill({ place_of_supply: '36' }), id: d.id }));
  check('editing a draft works', e1.status === 200, String(e1.status));
  const e2 = await CREATE(req({ ...bill({ invoice_date: '2027-05-01' }), id: d.id }));
  check('a draft cannot move into another financial year (its number carries the year)', e2.status === 400, String(e2.status));
  Date.now = realNow;
}

// ── The migration ───────────────────────────────────────────────────────────
{
  const sql = fs.readFileSync('supabase/migrations/20261210120000_business_gst_bill.sql', 'utf8');
  check('migration: the counter is usable by the server only',
    sql.includes('revoke all on function public.next_invoice_number(uuid, text) from public, anon, authenticated;')
    && sql.includes('revoke all on public.business_invoice_series from anon, authenticated;'));
  check('migration: one number per shop is enforced', sql.includes('business_invoices_ws_number_key'));
  check('migration: prefix rule matches the app (max 5 letters/digits)', sql.includes("'^[A-Z0-9]{1,5}$'"));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
