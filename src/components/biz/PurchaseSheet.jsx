'use client';
// src/components/biz/PurchaseSheet.jsx
// "Record purchase" (readiness item 9): stock bought from a supplier.
// Pick items, quantity and cost; the server raises the stock and writes the
// expense in the books. A retry after a lost reply sends the same purchase id,
// so it is never counted twice.
import { useState, useRef } from 'react';
import { inr } from '@/lib/biz-lang';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { suggestedQty } from '@/lib/low-stock';

function newId() {
  try { return crypto.randomUUID(); } catch { return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
}
const emptyLine = () => ({ item_id: '', quantity: '', unit_cost: '' });

export default function PurchaseSheet({ items, accessToken, onSaved, onClose, startWith = [] }) {
  const { t } = useBizLang('inventory');
  const [supplierName, setSupplierName] = useState(startWith.find((it) => it.supplier_name)?.supplier_name || '');
  const [supplierPhone, setSupplierPhone] = useState(startWith.find((it) => it.supplier_phone)?.supplier_phone || '');
  const [billNo, setBillNo] = useState('');
  const [paidBy, setPaidBy] = useState('cash');
  const [lines, setLines] = useState(startWith.length
    ? startWith.map((it) => ({ item_id: it.id, quantity: String(suggestedQty(it)), unit_cost: it.purchase_price != null ? String(it.purchase_price) : '' }))
    : [emptyLine()]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  // The purchase waiting to be saved: same contents keep the same id.
  const pendingRef = useRef(null);

  const setLine = (i, patch) => setLines((prev) => prev.map((l, j) => {
    if (j !== i) return l;
    const next = { ...l, ...patch };
    if (patch.item_id && !l.unit_cost) {
      const it = items.find((x) => x.id === patch.item_id);
      if (it?.purchase_price != null) next.unit_cost = String(it.purchase_price);
    }
    return next;
  }));
  const filled = lines.filter((l) => l.item_id);
  const total = filled.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unit_cost) || 0), 0);

  async function save() {
    if (filled.length === 0) { setMsg(t('purchaseNeedItem')); return; }
    if (filled.some((l) => !(Number(l.quantity) > 0))) { setMsg(t('purchaseNeedQty')); return; }
    if (new Set(filled.map((l) => l.item_id)).size !== filled.length) { setMsg(t('purchaseOnce')); return; }
    const body = {
      supplier_name: supplierName.trim() || null, supplier_phone: supplierPhone.trim() || null,
      bill_no: billNo.trim() || null, paid_by: paidBy,
      lines: filled.map((l) => ({ item_id: l.item_id, quantity: Number(l.quantity), ...(l.unit_cost !== '' ? { unit_cost: Number(l.unit_cost) } : {}) })),
    };
    const key = JSON.stringify(body);
    if (!pendingRef.current || pendingRef.current.key !== key) pendingRef.current = { key, id: newId() };
    setSaving(true); setMsg('');
    try {
      const res = await fetch('/api/business/inventory/purchase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ ...body, client_purchase_id: pendingRef.current.id }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        pendingRef.current = null;
        onSaved?.();
        return;
      }
      setMsg(res.status === 403 ? t('purchaseNotAllowed')
        : res.status === 503 && json?.error === 'purchase_not_ready' ? t('purchaseNotReady')
        : res.status === 400 && json?.error ? t('purchaseFailedWhy', { why: json.error })
        : t('purchaseFailed'));
    } catch {
      setMsg(t('purchaseFailed'));
    } finally {
      setSaving(false);
    }
  }

  const inp = { width: '100%', padding: '9px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, fontFamily: 'inherit' };
  return (
    <div className="qk-card" style={{ padding: 16, marginBottom: 14 }} data-testid="purchase-sheet">
      <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 10 }}>🧾 {t('purchaseTitle')}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
        <input style={inp} placeholder={t('purchaseSupplier')} value={supplierName} onChange={(e) => setSupplierName(e.target.value)} maxLength={120} />
        <input style={inp} placeholder={t('purchaseSupplierPhone')} value={supplierPhone} onChange={(e) => setSupplierPhone(e.target.value)} inputMode="tel" maxLength={20} />
        <input style={inp} placeholder={t('purchaseBillNo')} value={billNo} onChange={(e) => setBillNo(e.target.value)} maxLength={40} />
        <select style={inp} value={paidBy} onChange={(e) => setPaidBy(e.target.value)} data-testid="purchase-paid-by">
          <option value="cash">{t('paidCash')}</option>
          <option value="upi">{t('paidUpi')}</option>
          <option value="credit">{t('paidLater')}</option>
        </select>
      </div>
      {lines.map((l, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr auto', gap: 6, marginBottom: 6 }}>
          <select style={inp} value={l.item_id} onChange={(e) => setLine(i, { item_id: e.target.value })} data-testid={`purchase-item-${i}`}>
            <option value="">{t('purchasePickItem')}</option>
            {items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
          </select>
          <input style={inp} type="number" inputMode="decimal" min="0" placeholder={t('purchaseQty')} value={l.quantity}
            onChange={(e) => setLine(i, { quantity: e.target.value })} data-testid={`purchase-qty-${i}`} />
          <input style={inp} type="number" inputMode="decimal" min="0" placeholder={t('purchaseCost')} value={l.unit_cost}
            onChange={(e) => setLine(i, { unit_cost: e.target.value })} />
          <button type="button" onClick={() => setLines((prev) => prev.length > 1 ? prev.filter((_, j) => j !== i) : [emptyLine()])}
            className="qk-btn qk-btn-ghost qk-btn-sm" aria-label={t('purchaseRemove')}>✕</button>
        </div>
      ))}
      <button type="button" onClick={() => setLines((prev) => [...prev, emptyLine()])} className="qk-btn qk-btn-ghost qk-btn-sm" style={{ marginBottom: 10 }}>
        {t('purchaseAddLine')}
      </button>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>{t('purchaseTotal', { amount: inr(total) })}</div>
      {msg && <div role="alert" style={{ fontSize: 12, color: 'var(--red)', marginBottom: 8 }}>{msg}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button onClick={save} disabled={saving} className="qk-btn qk-btn-primary" style={{ flex: 1, justifyContent: 'center' }} data-testid="purchase-save">
          {saving ? t('saving') : t('purchaseSave')}
        </button>
        <button onClick={onClose} disabled={saving} className="qk-btn qk-btn-ghost">{t('cancel')}</button>
      </div>
    </div>
  );
}
