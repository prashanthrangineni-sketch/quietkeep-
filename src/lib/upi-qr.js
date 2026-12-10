// src/lib/upi-qr.js
// ─────────────────────────────────────────────────────────────────────────────
// The UPI QR for a bill total (readiness item 5, 10 Dec 2026).
//
// The customer scans it with any UPI app and the exact amount is filled in;
// the money goes straight to the shop's own UPI ID (Pranix never holds shop
// money). The QR is drawn here, on the phone or server, as an SVG: before,
// the Scan & Pay screen fetched it from a public QR website, which needed the
// internet and sent the shop's UPI ID and the amount to that site.
// ─────────────────────────────────────────────────────────────────────────────

import qrcode from './vendor/qrcode-generator.mjs';
import { normalizeUpiId } from './upi.js';

/**
 * The upi://pay link for a shop and an amount, or null when the shop has no
 * valid UPI ID or there is nothing to pay.
 * @param {{ upi_id?: string, name?: string }} ws
 * @param {number} amount   rupees
 * @param {string} note     shown in the customer's UPI app (bill / receipt number)
 */
// Cut to at most n letters without splitting an emoji or other two-part
// character (a half character makes encodeURIComponent throw).
function cut(text, n) { return Array.from(text).slice(0, n).join(''); }

export function billUpiUri(ws, amount, note) {
  const pa = normalizeUpiId(ws?.upi_id);
  const am = Math.round((Number(amount) || 0) * 100) / 100;
  if (!pa || !(am > 0) || !Number.isFinite(am)) return null;
  const pn = cut(String(ws?.name || 'Shop').replace(/\s+/g, ' ').trim(), 50) || 'Shop';
  const tn = cut(String(note || 'Bill').replace(/\s+/g, ' ').trim(), 50) || 'Bill';
  // Written out here (not with URLSearchParams): the UPI ID stays as it is
  // ("@" not "%40") and spaces are %20, not "+", which some UPI apps misread.
  return `upi://pay?pa=${pa}&pn=${encodeURIComponent(pn)}&am=${am.toFixed(2)}&tn=${encodeURIComponent(tn)}&cu=INR`;
}

/** The QR for any text, as an SVG string (black on white, quiet zone included). */
export function qrSvg(text, { size = 240 } = {}) {
  const qr = qrcode(0, 'M');
  qr.addData(String(text));
  qr.make();
  const n = qr.getModuleCount() + 8; // 4-module quiet zone each side
  let path = '';
  for (let r = 0; r < qr.getModuleCount(); r++) {
    for (let c = 0; c < qr.getModuleCount(); c++) {
      if (qr.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges">`
    + `<rect width="${n}" height="${n}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

/** The same SVG as an image address for <img src>. */
export function qrDataUrl(text, opts) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qrSvg(text, opts));
}

/** The amount still to pay on a bill, or 0 when it is paid, cancelled or a draft-free purchase. */
export function billAmountDue(inv) {
  const st = String(inv?.status || 'draft').toLowerCase();
  if (st === 'paid' || st === 'cancelled') return 0;
  if (String(inv?.invoice_type || 'sales').toLowerCase() !== 'sales') return 0;
  const due = Number(inv?.amount_due);
  if (Number.isFinite(due) && due > 0) return Math.round(due * 100) / 100;
  const paid = Number(inv?.amount_paid) || 0;
  return Math.max(0, Math.round(((Number(inv?.total_amount) || 0) - paid) * 100) / 100);
}
