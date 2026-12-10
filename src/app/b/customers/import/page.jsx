'use client';
// src/app/b/customers/import/page.jsx
// Bring customers or items over from Khatabook / Vyapar (RV-QK-3).
// The file is read on this phone (src/lib/khata-import.js); the owner sees the
// rows first, then "Add N" sends only the checked rows to /api/business/import.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/context/auth';
import BizNavbar from '@/components/biz/BizNavbar';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { inr } from '@/lib/biz-lang';
import { readSheetFile, understand } from '@/lib/khata-import';

const G = '#10b981';
const SHOW = 50;

const ERRORS = { old_xls: 'eOldXls', pdf: 'ePdf' };

export default function ImportPage() {
  const router = useRouter();
  const { accessToken } = useAuth();
  const { t } = useBizLang('bizImport');
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState(null);     // { kind, rows, skipped }
  const [error, setError] = useState('');
  const [result, setResult] = useState(null); // { added, already }

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(''); setResult(null); setList(null); setBusy(true);
    try {
      const rows = await readSheetFile(file.name, await file.arrayBuffer());
      const got = understand(rows);
      if (!got.kind || (!got.rows.length && !got.unsure?.length)) setError(t('eNothing'));
      else setList(got);
    } catch (err) {
      setError(t(ERRORS[err?.message] || 'eRead'));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!list?.rows?.length) return;
    if (!accessToken) { setError(t('eSignIn')); return; }
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/business/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ kind: list.kind, rows: list.rows }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401) { setError(t('eSignIn')); return; }
      if (res.status === 403) { setError(t('eNoRight')); return; }
      if (!res.ok) throw new Error('save');
      setResult(json);
      setList(null);
    } catch {
      setError(t('eSave'));
    } finally {
      setBusy(false);
    }
  }

  const n = list?.rows?.length || 0;

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)', paddingTop: 56, paddingBottom: 'calc(52px + env(safe-area-inset-bottom,0px) + 16px)' }}>
      <BizNavbar />
      <div style={{ maxWidth: 480, margin: '0 auto', padding: '20px 16px' }}>
        <h1 className="qk-h1">{t('title')}</h1>
        <p className="qk-desc" style={{ marginBottom: 12 }}>{t('how')}</p>
        <p style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 14 }}>{t('onlyAdds')}</p>

        <label className="qk-btn qk-btn-primary" style={{ display: 'block', textAlign: 'center', marginBottom: 14, opacity: busy ? 0.6 : 1 }}>
          {busy && !list ? t('reading') : t('pick')}
          <input type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={pick} disabled={busy} style={{ display: 'none' }} data-testid="import-file" />
        </label>

        {error && (
          <div className="qk-card" role="alert" style={{ padding: 12, marginBottom: 12, borderColor: '#ef4444', color: '#ef4444', fontSize: 13 }}>{error}</div>
        )}

        {result && (
          <div className="qk-card" data-testid="import-done" style={{ padding: 12, marginBottom: 12, borderColor: G, fontSize: 13 }}>
            {t('done', { added: result.added || 0, already: result.already || 0 })}
            {result.phoneTakenCount > 0 && (
              <div data-testid="import-phone-taken" style={{ marginTop: 8, color: '#d97706' }}>
                {t('phoneTaken', { names: result.phoneTaken.join(', ') + (result.phoneTakenCount > result.phoneTaken.length ? '…' : '') })}
              </div>
            )}
            <div style={{ marginTop: 10 }}>
              <button onClick={() => router.push('/b/customers')} className="qk-btn qk-btn-sm">{t('back')}</button>
            </div>
          </div>
        )}

        {list && (
          <div data-testid="import-preview">
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)', marginBottom: 4 }}>
              {t(list.kind === 'items' ? 'items' : 'customers', { n })}
            </div>
            {list.skipped > 0 && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>{t('skipped', { n: list.skipped })}</div>}
            {list.kind === 'items' && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>{t('itemsHidden')}</div>}
            {list.kind === 'customers' && list.rows.some((r) => r.owes < 0) && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>{t('advanceNote')}</div>}
            {list.unsure?.length > 0 && (
              <div data-testid="import-unsure" style={{ fontSize: 12, color: '#d97706', marginBottom: 8 }}>
                {t('unsure', { names: list.unsure.slice(0, 20).join(', ') + (list.unsure.length > 20 ? ` … +${list.unsure.length - 20}` : '') })}
              </div>
            )}
            {list.cut > 0 && <div data-testid="import-cut" style={{ fontSize: 12, color: '#d97706', marginBottom: 8 }}>{t('cut', { n: list.cut })}</div>}

            <div className="qk-card" style={{ padding: 0, marginBottom: 12 }}>
              {list.rows.slice(0, SHOW).map((r, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '9px 12px', borderTop: i ? '1px solid var(--border)' : 'none', fontSize: 13 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</div>
                    {list.kind === 'customers' && r.phone && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{r.phone}</div>}
                    {list.kind === 'items' && r.stock != null && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t('stock', { n: r.stock })}</div>}
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0, fontSize: 12 }}>
                    {list.kind === 'customers' && r.owes > 0 && <span style={{ color: '#f59e0b', fontWeight: 700 }}>{t('owes', { amount: inr(r.owes) })}</span>}
                    {list.kind === 'customers' && r.owes < 0 && <span style={{ color: G, fontWeight: 700 }}>{t('youOwe', { amount: inr(-r.owes) })}</span>}
                    {list.kind === 'items' && r.sale != null && <span style={{ color: 'var(--text)' }}>{t('price', { amount: inr(r.sale) })}</span>}
                  </div>
                </div>
              ))}
              {n > SHOW && <div style={{ padding: '9px 12px', fontSize: 12, color: 'var(--text-muted)', borderTop: '1px solid var(--border)' }}>{t('more', { n: n - SHOW })}</div>}
            </div>

            <button onClick={save} disabled={busy || n === 0} className="qk-btn qk-btn-primary" style={{ width: '100%' }} data-testid="import-save">
              {busy ? t('saving') : t('save', { n })}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
