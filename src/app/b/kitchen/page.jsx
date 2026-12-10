'use client';
// src/app/b/kitchen/page.jsx — the kitchen screen (readiness item 10, part 3).
// Tickets still being made, oldest first, each with its table, KOT number,
// minutes waiting and dishes; "Ready" when done. Refreshes every 15 seconds
// and when the screen comes back into view. Reads and marks through
// /api/business/kitchen only.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/context/auth';
import BizNavbar from '@/components/biz/BizNavbar';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { bizTime } from '@/lib/biz-lang';
import { minutesSince, qtyText } from '@/lib/kitchen-tickets';

const REFRESH_MS = 15000;

export default function KitchenPage() {
  const router = useRouter();
  const { user, accessToken, loading: authLoading } = useAuth();
  const { t, lang } = useBizLang('kitchen');
  const [data, setData] = useState(null);           // { tickets, ready }
  const [state, setState] = useState('loading');    // loading | ready | not_ready | no_access | error
  const [stale, setStale] = useState(false);        // last refresh failed: what is shown may be old
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/business/kitchen', { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.status === 503 && json?.error === 'kitchen_not_ready') { setState('not_ready'); return; }
      if (res.status === 403) { setState('no_access'); return; }
      if (res.status === 401) { router.replace('/biz-login'); return; }
      if (!res.ok || !Array.isArray(json?.tickets)) { setStale(true); setState((s) => (s === 'ready' ? s : 'error')); return; }
      setData(json); setStale(false); setState('ready'); setNow(Date.now());
    } catch {
      setStale(true); setState((s) => (s === 'ready' ? s : 'error'));
    }
  }, [accessToken, router]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.replace('/biz-login'); return; }
    load();
    const id = setInterval(load, REFRESH_MS);
    const again = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', again); };
  }, [authLoading, user, router, load]);

  async function ready(ticket) {
    if (busy) return;
    setBusy(ticket.id); setMsg('');
    try {
      const res = await fetch('/api/business/kitchen', {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket_id: ticket.id }),
      });
      const json = await res.json().catch(() => null);
      if (!(res.ok && json?.ok)) setMsg(res.status === 403 ? t('notAllowed') : t('notSaved'));
    } catch {
      setMsg(t('notSaved'));
    } finally {
      setBusy('');
      await load();
    }
  }

  const card = { padding: 14, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--border)' };
  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)', paddingBottom: 90 }}>
      <BizNavbar />
      <main style={{ maxWidth: 960, margin: '0 auto', padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <h1 style={{ margin: '0 0 12px', fontSize: 22 }}>{t('title')}</h1>
          <Link href="/b/tables" style={{ color: '#10b981', fontSize: 14 }}>{t('tables')}</Link>
        </div>
        {state === 'loading' && <p>{t('loading')}</p>}
        {state === 'not_ready' && <p role="status" data-testid="kitchen-not-ready">{t('notReady')}</p>}
        {state === 'no_access' && <p role="status">{t('noAccess')}</p>}
        {state === 'error' && <p role="alert">{t('loadFailed')} <button type="button" onClick={load}>{t('retry')}</button></p>}
        {stale && state === 'ready' && <p role="alert" data-testid="kitchen-stale" style={{ color: '#b45309' }}>{t('stale')}</p>}
        {msg && <p role="alert" style={{ color: '#b91c1c' }}>{msg}</p>}

        {state === 'ready' && data && (
          <>
            {data.more && <p role="status" data-testid="kitchen-more" style={{ color: '#b45309' }}>{t('moreHidden', { n: data.tickets.length })}</p>}
            {data.tickets.length === 0 && <p data-testid="kitchen-empty" style={{ color: 'var(--text-muted)' }}>{t('empty')}</p>}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12 }}>
              {data.tickets.map((k) => (
                <div key={k.id} data-testid="kitchen-ticket" style={k.order_cancelled ? { ...card, border: '2px solid #b91c1c' } : card}>
                  {k.order_cancelled && <div role="alert" data-testid="kitchen-order-cancelled" style={{ background: '#b91c1c', color: '#fff', fontWeight: 800, padding: '6px 8px', borderRadius: 8, marginBottom: 8 }}>{t('orderCancelled')}</div>}
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: 17 }}>
                    <span>{k.table || t('tableGone')}</span><span>KOT {k.kot_no}</span>
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', margin: '2px 0 8px' }}>
                    {bizTime(k.created_at, lang)} · {t('waiting', { n: minutesSince(k.created_at, now) ?? 0 })}
                  </div>
                  {k.lines.map((l) => (
                    <div key={l.id} style={{ fontSize: 16, padding: '4px 0', textDecoration: (l.cancelled || k.order_cancelled) ? 'line-through' : 'none', color: (l.cancelled || k.order_cancelled) ? 'var(--text-muted)' : 'inherit' }}>
                      <b>{qtyText(l.quantity)} ×</b> {l.name}{l.cancelled ? ` (${t('cancelled')})` : ''}
                      {l.now != null && !l.cancelled && <span data-testid="kitchen-changed" style={{ marginLeft: 6, background: '#fde68a', color: '#000', fontWeight: 800, padding: '0 6px', borderRadius: 6 }}>{t('changedQty', { n: qtyText(l.now) })}</span>}
                      {l.note && <div style={{ fontSize: 13, color: '#b45309' }}>{l.note}</div>}
                    </div>
                  ))}
                  {k.lines_cut && <p role="alert" data-testid="kitchen-lines-cut" style={{ color: '#b91c1c', fontSize: 13 }}>{t('linesCut')}</p>}
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    {data.can_mark !== false && <button type="button" onClick={() => ready(k)} disabled={!!busy} data-testid="kitchen-ready"
                      style={{ flex: 1, padding: 12, borderRadius: 10, border: 'none', background: k.order_cancelled ? '#6b7280' : '#10b981', color: '#fff', fontWeight: 800, fontSize: 15 }}>
                      {busy === k.id ? t('saving') : k.order_cancelled ? t('clear') : t('ready')}
                    </button>}
                    <Link href={`/b/kitchen/ticket/${k.id}`} style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)', color: 'var(--text)', fontSize: 14 }}>{t('print')}</Link>
                  </div>
                </div>
              ))}
            </div>
            {data.ready.length > 0 && (
              <section style={{ marginTop: 20 }}>
                <h2 style={{ fontSize: 15, color: 'var(--text-muted)' }}>{t('readyRecently')}</h2>
                {data.ready_more && <p role="status" data-testid="kitchen-ready-more" style={{ fontSize: 13, color: '#b45309' }}>{t('readyMore', { n: data.ready.length })}</p>}
                {data.ready.map((k) => {
                  // Changed after it was sent (a quantity, or the order cancelled): say so, so the cook looks.
                  const changed = k.order_cancelled || k.lines.some((l) => l.now != null || l.cancelled);
                  return (
                    <div key={k.id} style={{ fontSize: 14, padding: '4px 0', color: 'var(--text-muted)' }}>
                      <Link href={`/b/kitchen/ticket/${k.id}`} style={{ color: 'inherit' }}>KOT {k.kot_no} · {k.table || t('tableGone')} · {bizTime(k.ready_at, lang)}</Link>
                      {changed && <span data-testid="kitchen-ready-changed" style={{ marginLeft: 6, background: '#fde68a', color: '#000', fontWeight: 800, padding: '0 6px', borderRadius: 6 }}>{k.order_cancelled ? t('orderCancelled') : t('changedSinceReady')}</span>}
                    </div>
                  );
                })}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
