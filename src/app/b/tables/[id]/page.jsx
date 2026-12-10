'use client';
// src/app/b/tables/[id]/page.jsx — one restaurant table's order (readiness
// item 10, part 2). Waiters add dishes from the shop's item list (or type
// one with its price), change quantities and remove lines. All changes go
// through /api/business/tables/orders; nothing is deleted. The kitchen
// ticket (part 3) and the bill (part 4, components/biz/TableBill) sit
// below the order.
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/context/auth';
import BizNavbar from '@/components/biz/BizNavbar';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { inr } from '@/lib/biz-lang';
import { newLineId } from '@/lib/table-orders';
import TableBill from '@/components/biz/TableBill';

const G = '#10b981';
const API = '/api/business/tables/orders';

export default function TableOrderPage() {
  const router = useRouter();
  const { id: tableId } = useParams();
  const { user, accessToken, loading: authLoading } = useAuth();
  const { t } = useBizLang('tableOrder');
  const [st, setSt] = useState(null);           // { table, order, lines, total, menu }
  const [state, setState] = useState('loading'); // loading | ready | not_ready | not_found | no_access | error
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [retry, setRetry] = useState(null);      // a line that did not reach the server: sent again with the SAME id
  const [q, setQ] = useState('');
  const [custom, setCustom] = useState(null);    // { name, price } for a dish typed by hand
  // Kitchen (part 3): a send keeps its ticket id until it is known to have
  // arrived, so "Send again" never makes a second ticket.
  const [kot, setKot] = useState(null);           // { pendingId } while unsure, { no, id } once sent
  const [kotMsg, setKotMsg] = useState('');

  const call = useCallback(async (method, payload, query = '') => {
    const res = await fetch(`${API}${query}`, {
      method,
      headers: { Authorization: `Bearer ${accessToken}`, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    return { res, json: await res.json().catch(() => null) };
  }, [accessToken]);

  const load = useCallback(async () => {
    try {
      const { res, json } = await call('GET', null, `?table_id=${encodeURIComponent(tableId)}`);
      if (res.status === 503) { setState('not_ready'); return; }
      if (res.status === 404) { setState('not_found'); return; }
      if (res.status === 403) { setState('no_access'); return; }
      if (res.status === 401) { router.replace('/biz-login'); return; }
      if (!res.ok || !json?.table || !Array.isArray(json.lines)) { setState('error'); return; }
      setSt(json); setState('ready');
    } catch { setState('error'); }
  }, [call, tableId, router]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.replace('/biz-login'); return; }
    load();
  }, [authLoading, user, router, load]);

  const why = (json, status) => {
    const k = json?.error;
    if (status === 401) return t('signedOut');
    if (k === 'line_sent') return t('lineSent');
    if (status === 403) return t('notAllowed');
    if (k === 'orders_not_ready') return t('notReady');
    if (k === 'order_closed' || k === 'order_not_found') return t('orderClosed');
    if (k === 'line_changed' || k === 'line_cancelled') return t('lineChanged');
    if (k === 'line_not_found') return t('lineGone');
    if (k === 'item_not_found') return t('itemGone');
    if (k === 'price_missing') return t('priceMissing');
    if (k === 'item_price_invalid') return t('itemPriceInvalid');
    if (k === 'price_invalid') return t('priceInvalid');
    if (k === 'quantity_invalid') return t('qtyInvalid');
    if (k === 'name_required') return t('nameRequired');
    if (k === 'name_too_long') return t('nameTooLong');
    if (k === 'too_many_lines') return t('tooMany');
    if (k === 'table_not_found') return t('tableGone');
    return t('serverError');
  };

  // Every change returns the table's new state; on a refusal the state is
  // read again so the screen never shows what the server does not have.
  async function send(method, payload) {
    if (busy) return false;
    setBusy(true); setMsg('');
    try {
      const { res, json } = await call(method, payload);
      if (res.ok && json?.table) { setSt((old) => ({ ...json, menu: old?.menu || [] })); setRetry(null); return true; }
      if (res.ok && json?.ok) { setRetry(null); await load(); return true; }
      // A clear refusal from the server: say why. Anything else (server
      // trouble, a timeout on the way back): it is not known whether the
      // change was saved, so say that, and a dish can be sent again safely
      // (same id: never added twice).
      const known = res.status < 500 && typeof json?.error === 'string';
      if (known) { setRetry(null); setMsg(why(json, res.status)); }
      else { setRetry(method === 'POST' ? payload : null); setMsg(t('unknownResult')); }
      await load();
      return false;
    } catch {
      setRetry(method === 'POST' ? payload : null);
      setMsg(t('notSent'));
      await load();   // show what the server has now
      return false;
    } finally {
      setBusy(false);
    }
  }

  const add = (item) => send('POST', { table_id: tableId, line_id: newLineId(), item_id: item.id, quantity: 1 });
  async function addCustom() {
    if (!custom) return;
    const ok = await send('POST', { table_id: tableId, line_id: newLineId(), name: custom.name, unit_price: custom.price, quantity: 1 });
    if (ok) setCustom(null);
  }
  // The quantity seen on this screen goes with the change, so a change made
  // meanwhile on another phone is never overwritten.
  const setQty = (line, qty) => (qty <= 0
    ? send('PATCH', { line_id: line.id, cancel: true })
    : send('PATCH', { line_id: line.id, from: Number(line.quantity), quantity: Math.round(qty * 1000) / 1000 }));
  // Did a ticket whose answer was lost get made? { id, no } if found yet,
  // otherwise 'none' or 'unknown' (neither proves it was not sent).
  async function lookTicket(id) {
    try {
      const res = await fetch(`/api/business/kitchen?ticket_id=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ticket) return { id: json.ticket.id, no: json.ticket.kot_no };
      if (res.status === 404 && json?.error === 'ticket_not_found') return 'none';
      return 'unknown';
    } catch { return 'unknown'; }
  }
  async function sendToKitchen() {
    if (!st?.order || busy) return;
    setBusy(true); setKotMsg('');
    // After a lost answer the same ticket id is sent again: the server either
    // makes that ticket now or answers "already" with its number (it waits if
    // the first send is still running). Dishes added since stay new, and the
    // button then shows again for them with a fresh ticket id.
    let ticketId = kot?.pendingId || null;
    let unsure = false;
    try {
      ticketId = ticketId || newLineId();
      const res = await fetch('/api/business/kitchen', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: st.order.id, ticket_id: ticketId }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setKot({ id: json.ticket_id, no: json.kot_no });
        // "already": this ticket was made by an earlier tap whose answer was lost.
        // Dishes added since stay new, and the send button shows again for them.
        setKotMsg(t(json.already ? 'kotAlready' : 'kotSent', { no: json.kot_no }));
      } else if (res.status === 401) {
        setKot(null); setKotMsg(t('signedOut'));
      } else if (res.status < 500 && typeof json?.error === 'string') {
        setKot(null);
        setKotMsg(json.error === 'kitchen_not_ready' ? t('kitchenNotReady')
          : json.error === 'ticket_id_taken' ? t('serverError')
          : json.error === 'nothing_to_send' ? (kot?.pendingId ? t('kotCheckKitchen') : t('nothingToSend'))
          : json.error === 'order_closed' ? t('orderClosed')
          : res.status === 403 ? t('notAllowed') : t('serverError'));
      } else if (res.status === 503 && json?.error === 'kitchen_not_ready') {
        setKot(null); setKotMsg(t('kitchenNotReady'));
      } else {
        unsure = true;
      }
    } catch {
      unsure = true;
    }
    if (unsure) {
      // Ask once whether the ticket was made. "Not found" is not proof it was
      // not sent (the first send may still be running), so only a found
      // ticket changes the message; otherwise the same ticket id is kept.
      const was = await lookTicket(ticketId);
      if (was && was.no) { setKot({ id: was.id, no: was.no }); setKotMsg(t('kotSent', { no: was.no })); }
      else { setKot({ pendingId: ticketId }); setKotMsg(t('kotUnknown')); }
    }
    setBusy(false);
    await load();
  }

  async function cancelOrder() {
    if (!st?.order || !window.confirm(t('cancelConfirm', { name: st.table.name }))) return;
    await send('DELETE', { order_id: st.order.id });
  }

  const menu = useMemo(() => {
    const all = st?.menu || [];
    const s = q.trim().toLowerCase();
    return (s ? all.filter((i) => i.name.toLowerCase().includes(s)) : all).slice(0, 60);
  }, [st, q]);
  const live = (st?.lines || []).filter((l) => l.status !== 'cancelled');
  const newCount = live.filter((l) => l.status === 'new').length;

  const btn = { padding: '8px 12px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 16, minWidth: 40 };
  const input = { width: '100%', padding: 12, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 16, boxSizing: 'border-box' };

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)', paddingBottom: 120 }}>
      <BizNavbar />
      <main style={{ maxWidth: 720, margin: '0 auto', padding: 16 }}>
        <Link href="/b/tables" style={{ color: G, fontSize: 14 }}>← {t('allTables')}</Link>
        <h1 style={{ margin: '8px 0 12px', fontSize: 22 }}>{st?.table?.name || t('title')}</h1>

        {state === 'loading' && <p>{t('loading')}</p>}
        {state === 'not_ready' && <p role="status" data-testid="orders-not-ready">{t('notReady')}</p>}
        {state === 'not_found' && <p role="status">{t('tableGone')}</p>}
        {state === 'no_access' && <p role="status">{t('noAccess')}</p>}
        {state === 'error' && <p role="alert">{t('loadFailed')} <button type="button" onClick={load}>{t('retry')}</button></p>}
        {msg && (
          <p role="alert" style={{ color: '#b91c1c' }}>
            {msg}{' '}
            {retry && <button type="button" onClick={() => send('POST', retry)} disabled={busy} data-testid="retry-line">{t('sendAgain')}</button>}
          </p>
        )}

        {state === 'ready' && st && (
          <>
            <section data-testid="order-lines" style={{ marginBottom: 16 }}>
              {live.length === 0 && <p style={{ color: 'var(--text-muted)' }}>{t('empty')}</p>}
              {live.map((l) => (
                <div key={l.id} data-testid="order-line" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700 }}>{l.name}</div>
                    <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                      {inr(l.unit_price)} × {Number(l.quantity)}{l.status === 'sent' ? ` · ${t('sentToKitchen')}` : ''}{l.note ? ` · ${l.note}` : ''}
                    </div>
                  </div>
                  <button type="button" style={btn} disabled={busy} aria-label={t('less')} onClick={() => setQty(l, Number(l.quantity) - 1)}>−</button>
                  <button type="button" style={btn} disabled={busy} aria-label={t('more')} onClick={() => setQty(l, Number(l.quantity) + 1)}>+</button>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, fontSize: 18, fontWeight: 800 }}>
                <span>{t('total')}</span><span data-testid="order-total">{inr(st.total)}</span>
              </div>
            </section>

            <TableBill tableId={tableId} tableName={st.table?.name} order={live.length ? st.order : null} lines={live} total={st.total}
              canBill={st.can_take !== false} accessToken={accessToken} onChanged={load} refreshKey={st.order?.id || 'none'} />

            {st.order && (newCount > 0 || kotMsg) && (
              <section data-testid="kitchen-send" style={{ margin: '0 0 18px' }}>
                {newCount > 0 && (
                  <button type="button" onClick={sendToKitchen} disabled={busy} data-testid="send-kitchen"
                    style={{ ...btn, width: '100%', padding: 14, background: '#b45309', color: '#fff', border: 'none', fontWeight: 800 }}>
                    {kot?.pendingId ? t('sendKitchenAgain') : t('sendKitchen', { n: newCount })}
                  </button>
                )}
                {kotMsg && (
                  <p role="status" style={{ margin: '8px 0 0', fontSize: 14 }}>
                    {/* Still unsure, and no dish left to send: the dishes went, so
                        "tap again" would point at a button that is not there. */}
                    {kot?.pendingId && newCount === 0 ? t('kotCheckKitchen') : kotMsg}{' '}
                    {kot?.pendingId && newCount === 0 && <Link href="/b/kitchen" data-testid="open-kitchen" style={{ color: G, fontWeight: 700 }}>{t('openKitchen')}</Link>}
                    {kot?.id && <Link href={`/b/kitchen/ticket/${kot.id}`} data-testid="print-kot" style={{ color: G, fontWeight: 700 }}>{t('printKot')}</Link>}
                  </p>
                )}
              </section>
            )}

            <section>
              <h2 style={{ fontSize: 16, margin: '0 0 8px' }}>{t('addDish')}</h2>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} style={{ ...input, marginBottom: 8 }} />
              {(st.menu || []).length === 0 && <p style={{ color: 'var(--text-muted)' }}>{t('noItems')}</p>}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
                {menu.map((i) => (
                  <button key={i.id} type="button" data-testid="menu-item" disabled={busy} onClick={() => add(i)}
                    style={{ ...btn, textAlign: 'left', padding: 12 }}>
                    <div style={{ fontWeight: 700 }}>{i.name}</div>
                    <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{i.price == null ? t('noPrice') : inr(i.price)}</div>
                  </button>
                ))}
              </div>
              {!custom ? (
                <button type="button" style={{ ...btn, marginTop: 12 }} onClick={() => setCustom({ name: q.trim(), price: '' })}>+ {t('typeDish')}</button>
              ) : (
                <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
                  <input value={custom.name} maxLength={80} placeholder={t('dishName')} onChange={(e) => setCustom({ ...custom, name: e.target.value })} style={input} />
                  <input value={custom.price} inputMode="decimal" placeholder={t('price')} onChange={(e) => setCustom({ ...custom, price: e.target.value.replace(/[^\d.]/g, '') })} style={input} />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" disabled={busy} onClick={addCustom} style={{ ...btn, background: G, color: '#fff', border: 'none', flex: 1 }}>{t('add')}</button>
                    <button type="button" onClick={() => setCustom(null)} style={btn}>{t('cancel')}</button>
                  </div>
                </div>
              )}
            </section>

            {st.order && (
              <button type="button" onClick={cancelOrder} disabled={busy} data-testid="cancel-order"
                style={{ marginTop: 24, padding: 10, border: 'none', background: 'transparent', color: '#b91c1c', fontSize: 14 }}>
                {t('cancelOrder')}
              </button>
            )}
          </>
        )}
      </main>
    </div>
  );
}
