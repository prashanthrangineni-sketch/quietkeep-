// tests/biz-upi-qr.test.mjs
// UPI QR for the bill total (readiness item 5, 10 Dec 2026): the shop's own
// UPI ID and the exact amount, drawn locally (no outside QR website).

import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

const Q = await import('../src/lib/upi-qr.js');
const B = await import('../src/lib/biz-bill.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const ws = { name: 'Sri Ram Stores', upi_id: 'SriRam.Stores@okaxis', gstin: '36ABCDE1234F1Z5' };

// ── The pay link ────────────────────────────────────────────────────────────
{
  const uri = Q.billUpiUri(ws, 240, 'Receipt 4D2E9C');
  check('pay link has the shop UPI ID, name, exact amount, note and INR',
    uri === 'upi://pay?pa=sriram.stores@okaxis&pn=Sri%20Ram%20Stores&am=240.00&tn=Receipt%204D2E9C&cu=INR', uri);
  check('amounts are rounded to paise', Q.billUpiUri(ws, 99.999, 'x').includes('am=100.00') && Q.billUpiUri(ws, 12.345, 'x').includes('am=12.35'));
  check('no link without a valid UPI ID', Q.billUpiUri({ name: 'X' }, 10, 'x') === null && Q.billUpiUri({ upi_id: 'not a upi' }, 10, 'x') === null);
  check('no link for 0 or a negative amount', Q.billUpiUri(ws, 0, 'x') === null && Q.billUpiUri(ws, -5, 'x') === null);
  check('a shop name with & or # cannot break the link', !Q.billUpiUri({ ...ws, name: 'A&B #1' }, 5, 'n').includes('&B') && Q.billUpiUri({ ...ws, name: 'A&B #1' }, 5, 'n').includes('pn=A%26B%20%231'));
  const te = Q.billUpiUri({ ...ws, name: 'శ్రీ రామ్ స్టోర్స్' }, 5, 'n');
  check('a Telugu shop name is encoded, so the QR stays plain text', /^[\x20-\x7e]+$/.test(te));
}

// ── The QR itself ───────────────────────────────────────────────────────────
{
  const svg = Q.qrSvg('upi://pay?pa=a@b&am=1.00&cu=INR');
  check('the QR is an SVG with a white quiet zone', svg.startsWith('<svg') && svg.includes('fill="#fff"') && svg.includes('fill="#000"'));
  check('the QR image address works inside <img src>', Q.qrDataUrl('x').startsWith('data:image/svg+xml'));
  const src = fs.readFileSync('src/components/biz/ScanPay.jsx', 'utf8');
  check('Scan & Pay no longer sends the UPI ID and amount to an outside QR website', !src.includes('qrserver.com') && src.includes('qrDataUrl('));
  const lib = fs.readFileSync('src/lib/upi-qr.js', 'utf8');
  check('the QR library file calls no website', !lib.includes('qrserver') && !/https:\/\//.test(lib) && !lib.includes('fetch('));
}

// ── Amount due on a bill ────────────────────────────────────────────────────
{
  check('due = amount_due when set', Q.billAmountDue({ status: 'sent', total_amount: 500, amount_due: 300 }) === 300);
  check('due = total − paid when amount_due is not set', Q.billAmountDue({ status: 'sent', total_amount: 500, amount_paid: 120 }) === 380);
  check('nothing is due on a paid or cancelled bill', Q.billAmountDue({ status: 'paid', total_amount: 500, amount_due: 500 }) === 0
    && Q.billAmountDue({ status: 'cancelled', total_amount: 500 }) === 0);
  check('nothing is due on a purchase bill', Q.billAmountDue({ status: 'sent', invoice_type: 'purchase', total_amount: 500 }) === 0);
}

// ── Printed bill and receipt ────────────────────────────────────────────────
{
  const inv = { invoice_number: 'INV/26-27/0007', status: 'sent', total_amount: 472, amount_due: 472, line_items: [{ name: 'Soap', qty: 1, rate: 400, gst_rate: 18, total: 472 }] };
  const html = B.buildInvoiceHTML(inv, ws, 'en');
  check('an unpaid bill prints the shop QR for the amount due', html.includes('class="payqr"') && html.includes('Scan with any UPI app to pay') && html.includes('472.00'));
  check('a paid bill prints no QR', !B.buildInvoiceHTML({ ...inv, status: 'paid' }, ws, 'en').includes('class="payqr"'));
  check('a shop without a UPI ID prints no QR', !B.buildInvoiceHTML(inv, { name: 'X' }, 'en').includes('class="payqr"'));
  check('the QR words are in Telugu on a Telugu bill', B.buildInvoiceHTML(inv, ws, 'te').includes('స్కాన్'));
  const sale = { client_sale_id: 'abc123', payment_mode: 'upi', total_amount: 240, items: [{ name: 'Soap', quantity: 6, unit_price: 40 }] };
  check('a UPI counter receipt prints the QR for its total', B.buildCounterReceiptHTML(sale, ws, 'en').includes('class="payqr"'));
  check('a cash counter receipt prints no QR', !B.buildCounterReceiptHTML({ ...sale, payment_mode: 'cash' }, ws, 'en').includes('class="payqr"'));
  const pdf = fs.readFileSync('src/app/api/business/invoices/pdf/route.js', 'utf8');
  check('the stored bill link loads the shop row with its UPI ID', /from\('business_workspaces'\)\s*\.select\('\*'\)/.test(pdf));
}

// ── Screens ─────────────────────────────────────────────────────────────────
{
  const counter = fs.readFileSync('src/app/b/counter/page.jsx', 'utf8');
  check('the counter receipt shows the QR for a UPI sale', counter.includes("receipt.payment_mode === 'upi' && (") && counter.includes('<PayQr'));
  check('the counter banner offers "QR & receipt" for a UPI sale', counter.includes("t('qrReceipt')"));
  const inv = fs.readFileSync('src/app/b/invoices/page.jsx', 'utf8');
  check('a bill with money due offers "Show UPI QR"', inv.includes("t('qrShow'") && inv.includes('billAmountDue(selectedInv) > 0'));
  const pq = fs.readFileSync('src/components/biz/PayQr.jsx', 'utf8');
  check('without a UPI ID the screen says where to add one', pq.includes("t('qrNoUpi')") && pq.includes('/b/onboarding'));
}

// Second independent check: a long name cut through an emoji crashed the pay link.
{
  const ws = { upi_id: 'shop@okaxis', name: 'x'.repeat(49) + '😀 Store' };
  let uri = null, err = '';
  try { uri = Q.billUpiUri(ws, 10, 'y'.repeat(49) + '😀 note'); } catch (e) { err = e.message; }
  check('a long shop name with an emoji at the cut still makes a pay link (no crash)', !!uri && !err && uri.includes('%F0%9F%98%80'), err || uri);
  check('an endless amount gives no pay link', Q.billUpiUri({ upi_id: 'shop@okaxis', name: 'S' }, Infinity) === null);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
