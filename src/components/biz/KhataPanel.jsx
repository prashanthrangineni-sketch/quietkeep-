'use client';
// src/components/biz/KhataPanel.jsx
// One customer's khata (udhaar book), readiness item 6. Shows what they owe
// (or their advance), every entry with the balance after it, and two buttons:
// "Gave on credit" and "Got payment". Each entry goes through
// /api/business/khata, which writes the entry and the new balance together.
import { useState, useEffect, useCallback, useRef } from 'react';
import { inr, bizDate } from '@/lib/biz-lang';
import { useBizLang } from '@/lib/hooks/useBizLang';

function newEntryId() {
  try { return crypto.randomUUID(); } catch { return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
}

export default function KhataPanel({ customerId, accessToken, onBalance }) {
  const { t, lang } = useBizLang('khata');
  const [state, setState] = useState({ loading: true, entries: [], ready: true, error: '' });
  const [kind, setKind] = useState(null);           // 'credit' | 'payment' | null
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const entryIdRef = useRef(null);                  // kept until the entry is saved, so a retry is never counted twice

  const load = useCallback(async () => {
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const res = await fetch(`/api/business/khata?customer_id=${encodeURIComponent(customerId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setState({ loading: false, entries: [], ready: true, error: res.status === 403 ? t('notAllowed') : t('loadFailed') }); return; }
      setState({ loading: false, entries: json.entries || [], ready: json.ready !== false, error: '' });
      if (json.customer && onBalance) onBalance(Number(json.customer.outstanding_balance) || 0);
    } catch {
      setState({ loading: false, entries: [], ready: true, error: t('loadFailed') });
    }
  }, [customerId, accessToken, t, onBalance]);

  useEffect(() => { if (customerId && accessToken) load(); }, [customerId, accessToken, load]);

  function open(k) { setKind(k); setAmount(''); setNote(''); setMsg(''); entryIdRef.current = newEntryId(); }

  async function save() {
    const value = Number(amount);
    if (!(value > 0)) { setMsg(t('amountNeeded')); return; }
    setSaving(true); setMsg('');
    try {
      const res = await fetch('/api/business/khata', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ customer_id: customerId, kind, amount: value, note: note.trim() || null, client_entry_id: entryIdRef.current }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.ok) {
        setKind(null); entryIdRef.current = null;
        if (onBalance) onBalance(Number(json.balance) || 0);
        await load();
      } else if (res.status === 503) {
        setMsg(t('notReady'));
      } else if (res.status === 403) {
        setMsg(t('notAllowed'));
      } else {
        setMsg(t('saveFailed'));
      }
    } catch {
      setMsg(t('saveFailed'));
    }
    setSaving(false);
  }

  const btn = (k, label, color) => (
    <button onClick={() => open(k)} className="qk-btn qk-btn-sm" data-testid={`khata-${k}`}
      style={{ flex: 1, justifyContent: 'center', background: color + '18', border: `1px solid ${color}55`, color, fontWeight: 700 }}>
      {label}
    </button>
  );

  return (
    <div style={{ margin: '4px 0 10px' }} data-testid="khata-panel">
      <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text)', margin: '6px 0' }}>📒 {t('title')}</div>

      {!state.ready && (
        <div style={{ fontSize: 12, padding: '8px 10px', borderRadius: 8, background: 'rgba(245,158,11,0.1)', color: '#b45309', marginBottom: 8 }}>{t('notReady')}</div>
      )}

      {state.ready && !kind && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          {btn('credit', t('gaveCredit'), '#f59e0b')}
          {btn('payment', t('gotPayment'), '#16a34a')}
        </div>
      )}

      {kind && (
        <div style={{ padding: 10, borderRadius: 10, background: 'var(--surface-hover)', marginBottom: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>{kind === 'credit' ? t('gaveCredit') : t('gotPayment')}</div>
          <input className="qk-input" type="number" inputMode="decimal" min="0" step="0.01" placeholder={t('amountPh')}
            value={amount} onChange={e => setAmount(e.target.value)} data-testid="khata-amount" style={{ marginBottom: 6 }} />
          <input className="qk-input" maxLength={300} placeholder={t('notePh')} value={note} onChange={e => setNote(e.target.value)} style={{ marginBottom: 6 }} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={save} disabled={saving} className="qk-btn qk-btn-primary qk-btn-sm" data-testid="khata-save" style={{ flex: 1, justifyContent: 'center' }}>
              {saving ? t('saving') : t('save')}
            </button>
            <button onClick={() => { setKind(null); setMsg(''); }} disabled={saving} className="qk-btn qk-btn-ghost qk-btn-sm" style={{ flex: 1, justifyContent: 'center' }}>
              {t('cancel')}
            </button>
          </div>
        </div>
      )}

      {msg && <div role="alert" style={{ fontSize: 12, color: 'var(--red)', marginBottom: 8 }}>{msg}</div>}
      {state.error && <div role="alert" style={{ fontSize: 12, color: 'var(--red)', marginBottom: 8 }}>{state.error}</div>}

      {state.loading ? (
        <div style={{ fontSize: 12, color: 'var(--text-subtle)' }}>{t('loading')}</div>
      ) : state.ready && !state.error && (
        state.entries.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-subtle)' }}>{t('noEntries')}</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 260, overflowY: 'auto' }}>
            {state.entries.map(e => {
              const credit = e.kind === 'credit';
              const after = Number(e.balance_after) || 0;
              return (
                <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '6px 8px', borderRadius: 6, background: 'var(--surface-hover)' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, color: 'var(--text)' }}>{credit ? t('entryCredit') : t('entryPayment')}{e.note ? ' · ' + e.note : ''}</div>
                    <div style={{ fontSize: 10, color: 'var(--text-subtle)' }}>
                      {bizDate(e.entry_date || e.created_at, lang)} · {after > 0 ? t('balanceOwes', { amount: inr(after) }) : after < 0 ? t('balanceAdvance', { amount: inr(-after) }) : t('balanceClear')}
                    </div>
                  </div>
                  <div style={{ fontWeight: 800, color: credit ? '#f59e0b' : '#16a34a', flexShrink: 0 }}>{credit ? '+' : '−'}{inr(Number(e.amount) || 0)}</div>
                </div>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}
