'use client';
// src/components/biz/PayQr.jsx
// The shop's own UPI QR for an exact amount (readiness item 5). The customer
// scans it with any UPI app; the money goes straight to the shop's UPI ID.
// Without a UPI ID on the shop it says where to add one instead.
import { billUpiUri, qrDataUrl } from '@/lib/upi-qr';
import { inr } from '@/lib/biz-lang';
import { useBizLang } from '@/lib/hooks/useBizLang';

export default function PayQr({ ws, amount, note, size = 220 }) {
  const { t } = useBizLang('invoices');
  const uri = billUpiUri(ws, amount, note);
  if (!uri) {
    if (!(Number(amount) > 0)) return null;
    return (
      <div style={{ margin: '8px 0 12px', padding: 12, borderRadius: 10, background: 'rgba(59,130,246,0.08)', fontSize: 12, lineHeight: 1.5 }}>
        {t('qrNoUpi')}{' '}
        <a href="/b/onboarding" style={{ color: '#2563eb', fontWeight: 700 }}>{t('qrAddUpi')}</a>
      </div>
    );
  }
  return (
    <div style={{ textAlign: 'center', margin: '6px 0 14px' }}>
      <img src={qrDataUrl(uri, { size })} alt={t('qrScan', { amount: inr(amount, { decimals: 2 }) })} width={size} height={size}
        style={{ background: '#fff', borderRadius: 12, padding: 6, maxWidth: '80vw', height: 'auto' }} />
      <div style={{ fontSize: 14, fontWeight: 800, marginTop: 6 }}>{t('qrScan', { amount: inr(amount, { decimals: 2 }) })}</div>
      <div style={{ fontSize: 11, color: 'var(--text-subtle)' }}>{t('qrPayTo', { upi: String(ws.upi_id).toLowerCase() })}</div>
    </div>
  );
}
