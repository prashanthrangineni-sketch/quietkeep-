// src/lib/biz-bill.js
// ─────────────────────────────────────────────────────────────────────────────
// The printed / shared bill and the WhatsApp message that goes with it, in the
// shop's CUSTOMER language (English, Telugu or Hindi).
//
// One builder for both places a bill is made: the print window on the Bills
// screen and the server route that stores the shareable bill link. Before
// 7 Dec 2026 those were two copies, English only, and the print-window copy
// did not escape customer text.
//
// Plain functions only, so the tests can run them directly.
// ─────────────────────────────────────────────────────────────────────────────

import { bizT, bizDate, inr, normalizeBizLang, BIZ_FONT_URL, BIZ_FONT_STACK } from './biz-lang.js';
import { stateName } from './gst-place-of-supply.js';
import { billUpiUri, qrSvg, billAmountDue } from './upi-qr.js';

export function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const money = (n) => inr(parseFloat(n) || 0, { decimals: 2 });

// "Scan to pay" block for a printed bill or receipt: the shop's own UPI QR
// with the exact amount. Empty when the shop has no UPI ID or nothing is due.
function payQrBlock(ws, amount, note, t) {
  const uri = billUpiUri(ws, amount, note);
  if (!uri) return '';
  return `<div class="payqr" style="clear:both;text-align:center;margin:14px auto 4px;page-break-inside:avoid">`
    + qrSvg(uri, { size: 150 })
    + `<div style="font-size:11px;font-weight:700;margin-top:4px">${escHtml(t('scanToPay', { amount: money(amount) }))}</div>`
    + `<div style="font-size:10px;color:#666">${escHtml(t('payTo', { upi: String(ws.upi_id).toLowerCase() }))}</div></div>`;
}

/**
 * The whole bill as one HTML page.
 * @param {object} inv   a business_invoices row
 * @param {object} ws    the shop (name, gstin, phone, email, address)
 * @param {string} lang  'en' | 'te' | 'hi' (the shop's bill language)
 */
export function buildInvoiceHTML(inv, ws, lang = 'en') {
  const l = normalizeBizLang(lang) || 'en';
  const t = bizT(l, 'bill');
  const esc = escHtml;
  const day = (d) => (d ? bizDate(d, l) || String(d) : '');
  // Units are stored in English (kg, pcs, litre…); shown in the bill's language.
  const unit = (u) => { if (!u) return ''; const k = `unit_${u}`; const v = t(k); return v === k ? u : v; };
  const statusKey = `st_${inv?.status || 'draft'}`;
  const statusText = t(statusKey) === statusKey ? (inv?.status || '') : t(statusKey);

  // GST invoice details (CGST Rules, rule 46): the document is a "Tax
  // Invoice" when the shop has a GSTIN, each line shows its HSN/SAC code when
  // one was given, and the place of supply is printed.
  const lines = inv?.line_items || [];
  const showHsn = lines.some((i) => String(i?.hsn || '').trim() !== '');
  const docTitle = ws?.gstin ? t('taxInvoice') : t('billTitle');
  const pos = inv?.place_of_supply ? String(inv.place_of_supply) : '';
  const posText = pos ? `${stateName(pos) || ''} (${pos})`.trim() : '';
  const rows = lines.map((i) =>
    '<tr>' +
    '<td>' + esc(i.name) + '</td>' +
    (showHsn ? '<td style="text-align:center">' + esc(i.hsn || '') + '</td>' : '') +
    '<td style="text-align:center">' + esc(i.qty) + ' ' + esc(unit(i.unit)) + '</td>' +
    '<td style="text-align:right">' + money(i.rate) + '</td>' +
    '<td style="text-align:center">' + esc(i.gst_rate) + '%</td>' +
    '<td style="text-align:right">' + money(i.total) + '</td>' +
    '</tr>'
  ).join('');

  const hasIgst = (parseFloat(inv?.igst) || 0) > 0;
  const fontLink = BIZ_FONT_URL[l] ? `<link rel="stylesheet" href="${BIZ_FONT_URL[l]}"/>` : '';

  return `<!DOCTYPE html>
<html lang="${l}"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${esc(inv?.invoice_number || '')}</title>
${fontLink}
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:${l === 'en' ? 'Arial,sans-serif' : BIZ_FONT_STACK.replace(/'/g, '')};font-size:12px;color:#1a1a1a;padding:24px;max-width:820px;margin:0 auto;line-height:1.45}
  .header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:20px;padding-bottom:14px;border-bottom:2px solid #10b981}
  .biz-name{font-size:22px;font-weight:800;color:#10b981;overflow-wrap:anywhere}
  .inv-num{font-size:18px;font-weight:700;text-align:right}
  .meta{font-size:11px;color:#666;margin-top:3px}
  .parties{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:18px}
  .party h3{font-size:10px;letter-spacing:.04em;color:#999;margin-bottom:4px}
  .party p{font-size:11px;color:#555;line-height:1.5}
  .party strong{font-size:13px;color:#1a1a1a;overflow-wrap:anywhere}
  table{width:100%;border-collapse:collapse;margin-bottom:14px}
  th{background:#f0fdf4;padding:7px 9px;font-size:10px;font-weight:700;text-align:left;border-bottom:1px solid #d1fae5}
  td{padding:7px 9px;border-bottom:1px solid #f3f4f6;font-size:11px;overflow-wrap:anywhere}
  .totals{float:right;width:230px;max-width:100%}
  .tot-row{display:flex;justify-content:space-between;gap:12px;padding:3px 0;font-size:12px;color:#555}
  .tot-final{font-size:15px;font-weight:800;color:#10b981;border-top:2px solid #10b981;padding-top:6px;margin-top:4px}
  .footer{clear:both;border-top:1px solid #e5e7eb;padding-top:12px;text-align:center;font-size:10px;color:#999;margin-top:16px}
  .badge{display:inline-block;padding:2px 9px;border-radius:999px;font-size:10px;font-weight:700;background:#d1fae5;color:#065f46}
  @media print{body{padding:0}@page{margin:15mm;size:A4}}
  @media (max-width:480px){body{padding:14px}.biz-name{font-size:18px}.inv-num{font-size:14px}.parties{gap:12px}th,td{padding:6px 4px}}
</style></head><body>
<div class="header">
  <div>
    <div class="biz-name">${esc(ws?.name || t('business'))}</div>
    ${ws?.gstin ? `<div class="meta">GSTIN: ${esc(ws.gstin)}</div>` : ''}
    ${ws?.phone ? `<div class="meta">☎ ${esc(ws.phone)}</div>` : ''}
    ${ws?.email ? `<div class="meta">${esc(ws.email)}</div>` : ''}
    ${ws?.address ? `<div class="meta">${esc(ws.address)}</div>` : ''}
  </div>
  <div>
    <div class="meta" style="text-align:right;font-weight:800;letter-spacing:.04em;color:#1a1a1a">${esc(docTitle)}</div>
    <div class="inv-num">${esc(inv?.invoice_number || '')}</div>
    <div class="meta" style="text-align:right">${esc(t('date', { date: day(inv?.invoice_date) }))}</div>
    ${inv?.due_date ? `<div class="meta" style="text-align:right">${esc(t('due', { date: day(inv.due_date) }))}</div>` : ''}
    <div style="text-align:right;margin-top:4px"><span class="badge">${esc(statusText)}</span></div>
  </div>
</div>
<div class="parties">
  <div class="party">
    <h3>${esc(t('from'))}</h3>
    <strong>${esc(ws?.name || '')}</strong>
    ${ws?.gstin ? `<p>GSTIN: ${esc(ws.gstin)}</p>` : ''}
    ${ws?.address ? `<p>${esc(ws.address)}</p>` : ''}
  </div>
  <div class="party">
    <h3>${esc(t('billTo'))}</h3>
    <strong>${esc(inv?.customer_name || '')}</strong>
    ${inv?.customer_phone ? `<p>☎ ${esc(inv.customer_phone)}</p>` : ''}
    ${inv?.customer_gstin ? `<p>GSTIN: ${esc(inv.customer_gstin)}</p>` : ''}
    ${inv?.customer_address ? `<p>${esc(inv.customer_address)}</p>` : ''}
    ${posText ? `<p>${esc(t('placeOfSupply'))}: ${esc(posText)}</p>` : ''}
  </div>
</div>
<table>
  <thead><tr>
    <th>${esc(t('description'))}</th>
    ${showHsn ? `<th style="text-align:center">${esc(t('hsn'))}</th>` : ''}
    <th style="text-align:center">${esc(t('qty'))}</th>
    <th style="text-align:right">${esc(t('rate'))}</th>
    <th style="text-align:center">${esc(t('gst'))}</th>
    <th style="text-align:right">${esc(t('amount'))}</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>
<div class="totals">
  <div class="tot-row"><span>${esc(t('subtotal'))}</span><span>${money(inv?.subtotal)}</span></div>
  ${hasIgst
    ? `<div class="tot-row"><span>IGST</span><span>${money(inv.igst)}</span></div>`
    : `${inv?.cgst ? `<div class="tot-row"><span>CGST</span><span>${money(inv.cgst)}</span></div>` : ''}
  ${inv?.sgst ? `<div class="tot-row"><span>SGST</span><span>${money(inv.sgst)}</span></div>` : ''}`}
  <div class="tot-row tot-final"><span>${esc(t('total'))}</span><span>${money(inv?.total_amount)}</span></div>
</div>
${inv?.notes ? `<div style="clear:both;padding:10px;background:#f9fafb;border-radius:6px;font-size:11px;color:#555;margin-bottom:12px"><strong>${esc(t('notes'))}</strong> ${esc(inv.notes)}</div>` : ''}
${payQrBlock(ws, billAmountDue(inv), inv?.invoice_number || 'Bill', t)}
<div class="footer">${esc(t('footer'))} &middot; ${esc(ws?.name || '')} &middot; Pranix AI Labs</div>
</body></html>`;
}

/**
 * The WhatsApp message sent with a bill.
 * With `url` it points at the stored bill; without, it lists the items.
 */
export function buildInvoiceWhatsApp(inv, ws, lang = 'en', { url } = {}) {
  const l = normalizeBizLang(lang) || 'en';
  const t = bizT(l, 'bill');
  const lines = [
    t('waTitle', { number: inv?.invoice_number || '' }),
    t('waDear', { name: inv?.customer_name || t('waCustomer') }),
    '',
  ];
  if (url) {
    lines.push(t('waReady', { amount: money(inv?.total_amount) }), '', t('waView', { url }), '');
  } else {
    for (const i of inv?.line_items || []) lines.push(`  • ${i.name} ×${i.qty} = ${money(i.total)}`);
    lines.push(
      '',
      t('waSubtotal', { amount: money(inv?.subtotal) }),
      t('waGst', { amount: money(inv?.total_gst) }),
      t('waTotal', { amount: money(inv?.total_amount) }),
      '',
    );
  }
  lines.push(t('waFrom', { shop: ws?.name || '' }));
  if (ws?.gstin) lines.push('GSTIN: ' + ws.gstin);
  lines.push(t('waDue', { date: inv?.due_date ? bizDate(inv.due_date, l) : t('waOnReceipt') }));
  return lines.join('\n');
}

/**
 * The counter receipt: one sale from the Quick Counter (basket or one tap),
 * narrow enough for a phone screen or a small receipt printer. Counter prices
 * already include GST, so it shows items and the total paid, not a tax split.
 *
 * @param {object} sale  { id, client_sale_id, items:[{name,quantity,unit_price}], total_amount, payment_mode, created_at }
 * @param {object} ws    the shop
 */
export function receiptNumber(sale) {
  const id = String(sale?.client_sale_id || sale?.id || '').replace(/[^0-9a-z]/gi, '');
  return id.slice(-6).toUpperCase();
}

export function receiptLines(sale) {
  return (Array.isArray(sale?.items) ? sale.items : []).map((i) => {
    const qty = Number(i?.quantity ?? i?.qty ?? 1) || 0;
    const rate = Number(i?.unit_price ?? i?.price ?? 0) || 0;
    // A stored line amount wins (it is what the total was made of); otherwise
    // whole paise × whole thousandths, so a half-plate never ends a paisa off.
    const stored = Number(i?.total_price);
    const amount = Number.isFinite(stored) && i?.total_price !== null && i?.total_price !== undefined && i?.total_price !== ''
      ? stored : Math.round(Math.round(rate * 100) * Math.round(qty * 1000) / 1000) / 100;
    return { name: String(i?.name || ''), qty, rate, amount };
  });
}

export function buildCounterReceiptHTML(sale, ws, lang = 'en') {
  const l = normalizeBizLang(lang) || 'en';
  const t = bizT(l, 'bill');
  const esc = escHtml;
  const lines = receiptLines(sale);
  const when = sale?.created_at ? new Date(sale.created_at) : new Date();
  // The phone's own date and time (toISOString would give the UTC date, a
  // day early for sales between midnight and 5:30 am in India).
  const ymd = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`;
  const time = `${bizDate(ymd, l) || ''} ${when.toTimeString().slice(0, 5)}`;
  const mode = String(sale?.payment_mode || '').toLowerCase() === 'upi' ? t('paidUpi') : t('paidCash');
  const fontLink = BIZ_FONT_URL[l] ? `<link rel="stylesheet" href="${BIZ_FONT_URL[l]}"/>` : '';
  const rows = lines.map((i) =>
    `<tr><td>${esc(i.name)}</td><td style="text-align:center">${esc(i.qty)}</td>` +
    `<td style="text-align:right">${money(i.rate)}</td><td style="text-align:right">${money(i.amount)}</td></tr>`).join('');
  return `<!DOCTYPE html>
<html lang="${l}"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${esc(t('receiptNo', { n: receiptNumber(sale) }))}</title>
${fontLink}
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:${l === 'en' ? 'Arial,sans-serif' : BIZ_FONT_STACK.replace(/'/g, '')};font-size:12px;color:#1a1a1a;padding:14px;max-width:340px;margin:0 auto;line-height:1.45}
  h1{font-size:16px;font-weight:800;text-align:center;overflow-wrap:anywhere}
  .c{text-align:center;font-size:11px;color:#555}
  .title{margin:10px 0 6px;text-align:center;font-weight:800;letter-spacing:.06em}
  table{width:100%;border-collapse:collapse;margin:8px 0}
  th{font-size:10px;text-align:left;border-bottom:1px dashed #999;padding:4px 2px}
  td{font-size:11px;padding:4px 2px;border-bottom:1px dotted #ddd;overflow-wrap:anywhere}
  .tot{display:flex;justify-content:space-between;font-size:15px;font-weight:800;border-top:2px solid #1a1a1a;padding-top:6px}
  @media print{body{padding:0}@page{margin:4mm;size:80mm auto}}
</style></head><body>
<h1>${esc(ws?.name || t('business'))}</h1>
${ws?.address ? `<div class="c">${esc(ws.address)}</div>` : ''}
${ws?.phone ? `<div class="c">☎ ${esc(ws.phone)}</div>` : ''}
${ws?.gstin ? `<div class="c">GSTIN: ${esc(ws.gstin)}</div>` : ''}
<div class="title">${esc(t('receipt'))}</div>
<div class="c">${esc(t('receiptNo', { n: receiptNumber(sale) }))} · ${esc(time)}</div>
<table>
  <thead><tr><th>${esc(t('description'))}</th><th style="text-align:center">${esc(t('qty'))}</th>
  <th style="text-align:right">${esc(t('rate'))}</th><th style="text-align:right">${esc(t('amount'))}</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
<div class="tot"><span>${esc(t('total'))}</span><span>${money(sale?.total_amount)}</span></div>
<div class="c" style="margin-top:6px">${esc(mode)}</div>
${String(sale?.payment_mode || '').toLowerCase() === 'upi' ? payQrBlock(ws, sale?.total_amount, t('receiptNo', { n: receiptNumber(sale) }), t) : ''}
<div class="c" style="margin-top:10px">${esc(t('thanks'))}</div>
</body></html>`;
}

/** The same receipt as a WhatsApp message. */
export function buildCounterReceiptText(sale, ws, lang = 'en') {
  const l = normalizeBizLang(lang) || 'en';
  const t = bizT(l, 'bill');
  const out = [`*${ws?.name || t('business')}*`, t('receiptNo', { n: receiptNumber(sale) }), ''];
  for (const i of receiptLines(sale)) out.push(`${i.qty} × ${i.name} = ${money(i.amount)}`);
  out.push('', t('waTotal', { amount: money(sale?.total_amount) }));
  out.push(String(sale?.payment_mode || '').toLowerCase() === 'upi' ? t('paidUpi') : t('paidCash'));
  out.push(t('thanks'));
  return out.join('\n');
}
