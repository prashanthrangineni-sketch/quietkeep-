'use client';
// src/app/b/kitchen/ticket/[id]/page.jsx — one kitchen order ticket, laid
// out for a small receipt printer (58 mm) or any printer (readiness item 10,
// part 3). Shows only what the server has for the ticket.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/context/auth';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { bizDate, bizTime } from '@/lib/biz-lang';
import { qtyText } from '@/lib/kitchen-tickets';

export default function KotPrintPage() {
  const router = useRouter();
  const { id } = useParams();
  const { user, accessToken, loading: authLoading } = useAuth();
  const { t, lang } = useBizLang('kitchen');
  const [d, setD] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | not_found | not_ready | error

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.replace('/biz-login'); return; }
    (async () => {
      try {
        const res = await fetch(`/api/business/kitchen?ticket_id=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (res.status === 401) { router.replace('/biz-login'); return; }
        if (res.status === 403) { setState('no_access'); return; }
        if (res.status === 404) { setState('not_found'); return; }
        if (res.status === 503) { setState('not_ready'); return; }
        if (!res.ok || !json?.ticket) { setState('error'); return; }
        setD(json); setState('ready');
      } catch { setState('error'); }
    })();
  }, [authLoading, user, accessToken, id, router]);

  return (
    <div style={{ background: '#fff', color: '#000', minHeight: '100vh' }}>
      <style>{`
        @media print { .no-print { display: none !important; } @page { margin: 4mm; } body { background: #fff; } }
        .kot { width: 58mm; max-width: 100%; margin: 0 auto; padding: 8px 0; font-family: ui-monospace, Menlo, monospace; font-size: 13px; }
        .kot h1 { font-size: 18px; margin: 0; text-align: center; }
        .kot .row { display: flex; justify-content: space-between; }
        .kot hr { border: none; border-top: 1px dashed #000; margin: 6px 0; }
      `}</style>
      <div className="no-print" style={{ display: 'flex', gap: 12, padding: 12, justifyContent: 'center' }}>
        <Link href="/b/kitchen" style={{ color: '#10b981' }}>← {t('title')}</Link>
        {state === 'ready' && <button type="button" onClick={() => window.print()} data-testid="kot-print-now" style={{ padding: '8px 16px', fontWeight: 700 }}>{t('printNow')}</button>}
      </div>
      {state === 'loading' && <p style={{ textAlign: 'center' }}>{t('loading')}</p>}
      {state === 'not_found' && <p style={{ textAlign: 'center' }}>{t('ticketGone')}</p>}
      {state === 'not_ready' && <p style={{ textAlign: 'center' }}>{t('notReady')}</p>}
      {state === 'no_access' && <p style={{ textAlign: 'center' }}>{t('noAccess')}</p>}
      {state === 'error' && <p style={{ textAlign: 'center' }}>{t('loadFailed')}</p>}
      {state === 'ready' && d && (
        <div className="kot" data-testid="kot-ticket">
          {d.shop && <div style={{ textAlign: 'center' }}>{d.shop}</div>}
          <h1>KOT {d.ticket.kot_no}</h1>
          {d.ticket.order_cancelled && <h1 data-testid="kot-order-cancelled">*** {t('orderCancelled')} ***</h1>}
          <div className="row"><span>{t('table')}</span><b>{d.ticket.table || t('tableGone')}</b></div>
          <div className="row"><span>{bizDate(d.ticket.kot_date, lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</span><span>{bizTime(d.ticket.created_at, lang)}</span></div>
          <hr />
          {d.ticket.lines.map((l) => (
            <div key={l.id} style={{ padding: '2px 0', textDecoration: l.cancelled ? 'line-through' : 'none' }}>
              <div className="row"><span>{l.name}{l.cancelled ? ` (${t('cancelled')})` : ''}</span><b>{qtyText(l.quantity)}</b></div>
              {l.now != null && !l.cancelled && <div><b>  &gt;&gt; {t('changedQty', { n: qtyText(l.now) })}</b></div>}
              {l.note && <div>  * {l.note}</div>}
            </div>
          ))}
          <hr />
          <div style={{ textAlign: 'center' }}>{t('dishCount', { n: d.ticket.order_cancelled ? 0 : d.ticket.lines.filter((l) => !l.cancelled).length })}</div>
        </div>
      )}
    </div>
  );
}
