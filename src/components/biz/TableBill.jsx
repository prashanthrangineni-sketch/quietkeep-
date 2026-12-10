'use client';
// src/components/biz/TableBill.jsx — the bill from a restaurant table
// (readiness item 10, part 4). Cash or UPI, then one tap bills the table's
// order: the order closes (the table is free again) and the receipt opens,
// with the shop's UPI QR for a UPI bill, Print and WhatsApp. A bill whose
// sale did not finish shows "Finish the bill" until it has; the table's
// latest bill can be printed again. Everything goes through
// /api/business/tables/bill.
import { useCallback, useEffect, useState } from 'react';
import PayQr from '@/components/biz/PayQr';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { inr, billLang } from '@/lib/biz-lang';
import { buildCounterReceiptHTML, buildCounterReceiptText, receiptNumber, receiptLines } from '@/lib/biz-bill';

const API = '/api/business/tables/bill';

export default function TableBill({ tableId, tableName, order, lines, total, canBill, accessToken, onChanged, refreshKey }) {
  const { t } = useBizLang('tableBill');
  const [info, setInfo] = useState(null);        // { unfinished, last, shop }
  const [state, setState] = useState('loading'); // loading | ready | not_ready | error
  const [mode, setMode] = useState('cash');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [receipt, setReceipt] = useState(null);  // the sale just billed (or opened again)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API}?table_id=${encodeURIComponent(tableId)}`, { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.status === 503) { setState('not_ready'); return; }
      if (!res.ok || !Array.isArray(json?.unfinished)) { setState('error'); return; }
      setInfo(json); setState('ready');
    } catch { setState('error'); }
  }, [tableId, accessToken]);
  useEffect(() => { load(); }, [load, refreshKey]);

  async function bill(orderId, payMode, ask) {
    if (busy) return;
    if (ask && !window.confirm(t('confirm', { table: tableName || '', amount: inr(total, { decimals: 2 }), mode: payMode === 'upi' ? t('upi') : t('cash') }))) return;
    setBusy(true); setMsg('');
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        // A new bill carries the dishes and total the waiter confirmed, so a
        // change made meanwhile on another phone is never billed unseen.
        // "Finish" does not: that bill is already closed.
        body: JSON.stringify({
          order_id: orderId, payment_mode: payMode,
          ...(ask ? {
            expected_total: Number(total),
            expected_lines: (lines || []).map((l) => ({ id: l.id, quantity: Number(l.quantity), unit_price: Number(l.unit_price) })),
          } : {}),
        }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok && json.sale) {
        // Already billed before this tap (from another phone, or an earlier tap
        // whose answer was lost): the receipt itself says so, with what was
        // really billed, so the right amount is collected.
        setReceipt({ sale: json.sale, shop: json.shop, already: !!(json.already && ask) });
      } else if (res.status === 401) {
        setMsg(t('signedOut'));
      } else if (res.status === 403) {
        setMsg(t('notAllowed'));
      } else if (res.status === 503) {
        setMsg(t('notReady'));
      } else if (res.status < 500 && typeof json?.error === 'string') {
        setMsg(json.error === 'nothing_to_bill' ? t('nothingToBill')
          : json.error === 'total_changed' ? t('totalChanged')
          : json.error === 'bill_key_taken' ? t('keyTaken')
          : json.error === 'bill_cancelled' ? t('billCancelled')
          : json.error === 'order_closed' || json.error === 'order_not_found' ? t('orderClosed')
          : t('notBilled'));
      } else {
        // The bill may or may not be made: the table and its "to finish" list,
        // reloaded below, say which. Nothing is billed twice either way.
        setMsg(t('notSure'));
      }
    } catch {
      setMsg(t('notSure'));
    } finally {
      setBusy(false);
      await load();
      if (onChanged) await onChanged();
    }
  }

  const shop = receipt?.shop || info?.shop || null;
  const lang = billLang(shop?.customer_languages);
  const printReceipt = (sale) => {
    const w = window.open('', '_blank', 'width=420,height=720');
    if (!w) { setMsg(t('allowPopups')); return; }
    w.document.write(buildCounterReceiptHTML(sale, shop, lang));
    w.document.close();
    w.onload = () => { w.focus(); w.print(); };
  };
  const shareReceipt = (sale) => {
    window.open('https://wa.me/?text=' + encodeURIComponent(buildCounterReceiptText(sale, shop, lang)), '_blank');
  };

  const btn = { padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 15, fontWeight: 700 };
  const sheetBtn = { ...btn, flex: 1 };
  const unfinished = info?.unfinished || [];

  return (
    <section data-testid="table-bill" style={{ margin: '0 0 18px' }}>
      {state === 'not_ready' && order && <p role="status" data-testid="bill-not-ready" style={{ fontSize: 13, color: 'var(--text-muted)' }}>{t('notReady')}</p>}
      {state === 'error' && <p role="alert" style={{ fontSize: 13 }}>{t('loadFailed')} <button type="button" onClick={load}>{t('retry')}</button></p>}

      {unfinished.map((u) => (
        <div key={u.order_id} role="alert" data-testid="bill-unfinished" style={{ padding: 12, borderRadius: 12, border: '2px solid #b45309', marginBottom: 10 }}>
          <div style={{ fontWeight: 700 }}>{t('unfinished', { amount: inr(u.total, { decimals: 2 }), mode: u.payment_mode === 'upi' ? t('upi') : t('cash') })}</div>
          {canBill && <button type="button" onClick={() => bill(u.order_id, u.payment_mode, false)} disabled={busy} data-testid="bill-finish"
            style={{ ...btn, marginTop: 8, width: '100%', background: '#b45309', color: '#fff', border: 'none' }}>
            {busy ? t('saving') : t('finish')}
          </button>}
        </div>
      ))}

      {state === 'ready' && order && canBill && (
        <>
          <div role="radiogroup" aria-label={t('payBy')} style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
            {['cash', 'upi'].map((m) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} data-testid={`bill-mode-${m}`}
                style={{ ...btn, flex: 1, background: mode === m ? '#0f172a' : 'var(--surface)', color: mode === m ? '#fff' : 'var(--text)' }}>
                {m === 'upi' ? t('upi') : t('cash')}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => bill(order.id, mode, true)} disabled={busy || !(Number(total) > 0)} data-testid="bill-table"
            style={{ ...btn, width: '100%', padding: 14, background: '#10b981', color: '#fff', border: 'none', fontSize: 16, fontWeight: 800 }}>
            {busy ? t('saving') : t('billButton', { amount: inr(total, { decimals: 2 }), mode: mode === 'upi' ? t('upi') : t('cash') })}
          </button>
        </>
      )}
      {msg && <p role="alert" data-testid="bill-msg" style={{ margin: '8px 0 0', fontSize: 14, color: '#b91c1c' }}>{msg}</p>}

      {state === 'ready' && info?.last && !receipt && (
        <p data-testid="bill-last" style={{ fontSize: 13, color: 'var(--text-muted)', margin: '10px 0 0' }}>
          {t('lastBill', { n: receiptNumber(info.last), amount: inr(info.last.total_amount, { decimals: 2 }) })}{' '}
          <button type="button" onClick={() => setReceipt({ sale: info.last, shop: info.shop })} style={{ background: 'none', border: 'none', color: '#10b981', fontWeight: 700, padding: 0 }}>{t('open')}</button>
        </p>
      )}

      {receipt && (
        <div role="dialog" aria-modal="true" data-testid="bill-receipt" onClick={() => setReceipt(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', zIndex: 1100, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
          <div onClick={(e) => e.stopPropagation()}
            style={{ background: 'var(--surface)', color: 'var(--text)', width: '100%', maxWidth: 500, borderRadius: '16px 16px 0 0', padding: 18, maxHeight: '85vh', overflowY: 'auto' }}>
            <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 2 }}>{t('receiptTitle', { n: receiptNumber(receipt.sale), table: tableName || '' })}</div>
            <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginBottom: 10 }}>{receipt.sale.payment_mode === 'upi' ? t('upi') : t('cash')}</div>
            {receipt.already && (
              <p role="alert" data-testid="bill-already" style={{ margin: '0 0 10px', padding: 10, borderRadius: 8, background: '#fef3c7', color: '#92400e', fontSize: 14, fontWeight: 700 }}>
                {t('alreadyBilled', { amount: inr(receipt.sale.total_amount, { decimals: 2 }), mode: receipt.sale.payment_mode === 'upi' ? t('upi') : t('cash') })}
              </p>
            )}
            {receipt.sale.payment_mode === 'upi' && shop && (
              <PayQr ws={shop} amount={receipt.sale.total_amount} note={t('receiptTitle', { n: receiptNumber(receipt.sale), table: tableName || '' })} />
            )}
            {receiptLines(receipt.sale).map((l, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, padding: '4px 0', borderBottom: '1px dotted var(--border)' }}>
                <span style={{ overflowWrap: 'anywhere' }}>{l.qty} × {l.name}</span><span>{inr(l.amount, { decimals: 2 })}</span>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 17, fontWeight: 800, marginTop: 8 }}>
              <span>{t('total')}</span><span data-testid="bill-receipt-total">{inr(receipt.sale.total_amount, { decimals: 2 })}</span>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button type="button" onClick={() => printReceipt(receipt.sale)} style={sheetBtn}>{t('print')}</button>
              <button type="button" onClick={() => shareReceipt(receipt.sale)} style={{ ...sheetBtn, background: '#25D366', color: '#fff', border: 'none' }}>{t('whatsapp')}</button>
              <button type="button" onClick={() => setReceipt(null)} style={sheetBtn}>{t('close')}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
