'use client';
// src/app/b/tables/page.jsx — a restaurant's tables (readiness item 10, part 1).
// Everyone in the shop who takes orders sees the tables; the owner (settings
// edit) adds, renames and removes them. All writes go through
// /api/business/tables. "Remove" only hides a table; nothing is deleted.
// Orders per table, kitchen tickets and the bill come in the next parts.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/context/auth';
import { resolveWorkspace } from '@/lib/resolve-workspace';
import { supabase } from '@/lib/supabase';
import BizNavbar from '@/components/biz/BizNavbar';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { nextTableName, isRestaurant } from '@/lib/restaurant-tables';
import { inr } from '@/lib/biz-lang';

const G = '#10b981';

export default function TablesPage() {
  const router = useRouter();
  const { user, accessToken, loading: authLoading } = useAuth();
  const { t } = useBizLang('tables');
  const [tables, setTables] = useState([]);
  const [state, setState] = useState('loading'); // loading | ready | not_ready | no_access | not_restaurant | error
  const [canEdit, setCanEdit] = useState(false);
  const [editing, setEditing] = useState(null);   // { id?, name, seats }
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  // Open orders by table (part 2). null: not known (orders not switched on
  // yet, or not loaded), so the tiles say nothing about busy or free.
  const [open, setOpen] = useState(null);
  // Tables with a bill not finished (part 4): flagged on the tile, so it is seen.
  const [toFinish, setToFinish] = useState({});

  const call = useCallback(async (method, payload, sub = '') => {
    const res = await fetch(`/api/business/tables${sub}`, {
      method,
      headers: { Authorization: `Bearer ${accessToken}`, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    const json = await res.json().catch(() => null);
    return { res, json };
  }, [accessToken]);

  const load = useCallback(async () => {
    try {
      const { res, json } = await call('GET');
      if (res.status === 503 && json?.error === 'tables_not_ready') { setState('not_ready'); return; }
      // Trying again cannot help here, so no "Try again" button.
      if (res.status === 403) { setState('no_access'); return; }
      if (res.status === 401) { router.replace('/biz-login'); return; }
      if (!res.ok || !Array.isArray(json?.tables)) { setState('error'); return; }
      setTables(json.tables);
      setState('ready');
      try {
        const o = await call('GET', null, '/orders');
        setOpen(o.res.ok && Array.isArray(o.json?.orders)
          ? Object.fromEntries(o.json.orders.map((x) => [x.table_id, x])) : null);
      } catch { setOpen(null); }
      try {
        const b = await call('GET', null, '/bill');
        setToFinish(b.res.ok && Array.isArray(b.json?.unfinished) ? Object.fromEntries(b.json.unfinished.map((x) => [x.table_id, x])) : {});
      } catch { setToFinish({}); }
    } catch {
      setState('error');
    }
  }, [call, router]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.replace('/biz-login'); return; }
    (async () => {
      const ws = await resolveWorkspace(supabase, user.id, 'id,business_type');
      if (!ws) { router.replace('/b/onboarding'); return; }
      // Tables are for restaurants (the shop type chosen at set-up).
      if (!isRestaurant(ws.business_type)) { setState('not_restaurant'); return; }
      load();
      fetch('/api/business/permissions', { headers: { Authorization: `Bearer ${accessToken}` } })
        .then((r) => (r.ok ? r.json() : null))
        // The owner always may (the server passes owners even when the shop has no
        // owner permission list); staff need settings edit.
        .then((d) => setCanEdit(d?.is_owner === true || d?.permissions?.settings?.edit === true))
        .catch(() => setCanEdit(false)); // the server checks again on every change
    })();
  }, [authLoading, user, accessToken, router, load]);

  const why = (json, status) => {
    const k = json?.error;
    if (status === 403) return t('notAllowed');
    if (status === 401) return t('signedOut');
    if (status === 404 && k === 'not_found') return t('gone');
    if (k === 'not_restaurant') return t('notRestaurant');
    if (k === 'name_taken') return t('nameTaken');
    if (k === 'name_required') return t('nameRequired');
    if (k === 'name_too_long') return t('nameTooLong');
    if (k === 'seats_invalid') return t('seatsInvalid');
    if (k === 'too_many_tables') return t('tooMany');
    if (k === 'table_busy') return t('tableBusy');
    if (k === 'tables_not_ready') return t('notReady');
    return t('serverError');
  };

  async function save() {
    if (!editing || busy) return;
    setBusy(true); setMsg('');
    try {
      const payload = { name: editing.name, seats: editing.seats === '' ? null : editing.seats };
      const { res, json } = editing.id ? await call('PATCH', { id: editing.id, ...payload }) : await call('POST', payload);
      if (res.ok && json?.table) { setEditing(null); await load(); }
      else {
        setMsg(why(json, res.status));
        if (res.status === 404 && json?.error === 'not_found') { setEditing(null); await load(); }
      }
    } catch {
      setMsg(t('notSaved'));
    } finally {
      setBusy(false);
    }
  }

  async function remove(table) {
    if (busy || !window.confirm(t('removeConfirm', { name: table.name }))) return;
    setBusy(true); setMsg('');
    try {
      const { res, json } = await call('DELETE', { id: table.id });
      if (res.ok && json?.ok) { setEditing(null); await load(); }
      else {
        setMsg(why(json, res.status));
        if (res.status === 404 && json?.error === 'not_found') { setEditing(null); await load(); }
      }
    } catch {
      setMsg(t('notSaved'));
    } finally {
      setBusy(false);
    }
  }

  const input = { width: '100%', padding: '12px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 16, boxSizing: 'border-box' };

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)', paddingBottom: 90 }}>
      <BizNavbar />
      <main style={{ maxWidth: 720, margin: '0 auto', padding: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
          <h1 style={{ margin: 0, fontSize: 22 }}>{t('title')}</h1>
          {canEdit && state === 'ready' && (
            <button type="button" data-testid="add-table" onClick={() => { setMsg(''); setEditing({ name: nextTableName(tables, t('tableWord')), seats: '' }); }}
              style={{ padding: '10px 16px', borderRadius: 10, border: 'none', background: G, color: '#fff', fontWeight: 700, fontSize: 15 }}>
              + {t('add')}
            </button>
          )}
        </div>

        {state === 'loading' && <p>{t('loading')}</p>}
        {state === 'not_ready' && <p role="status" data-testid="tables-not-ready">{t('notReady')}</p>}
        {state === 'no_access' && <p role="status" data-testid="tables-no-access">{t('noAccess')}</p>}
        {state === 'not_restaurant' && <p role="status" data-testid="tables-not-restaurant">{t('notRestaurant')}</p>}
        {state === 'error' && (
          <p role="alert">{t('loadFailed')} <button type="button" onClick={load} style={{ marginLeft: 8 }}>{t('retry')}</button></p>
        )}
        {state === 'ready' && tables.length === 0 && (
          <p data-testid="tables-empty" style={{ color: 'var(--text-muted)' }}>{canEdit ? t('emptyOwner') : t('emptyStaff')}</p>
        )}
        {msg && <p role="alert" style={{ color: '#b91c1c' }}>{msg}</p>}

        {state === 'ready' && tables.length > 0 && (
          <div data-testid="table-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 12 }}>
            {tables.map((tb) => (
              <div key={tb.id} data-testid="table-tile" style={{ padding: 16, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--border)', minHeight: 96 }}>
                <Link href={`/b/tables/${tb.id}`} data-testid="table-open" style={{ color: 'inherit', textDecoration: 'none', display: 'block' }}>
                  <div style={{ fontSize: 18, fontWeight: 800 }}>{tb.name}</div>
                  {open && (open[tb.id]
                    ? <div data-testid="table-busy" style={{ fontSize: 13, color: '#b45309', fontWeight: 700, marginTop: 4 }}>{t('busy', { amount: inr(open[tb.id].total) })}</div>
                    : <div data-testid="table-free" style={{ fontSize: 13, color: G, marginTop: 4 }}>{t('free')}</div>)}
                  {toFinish[tb.id] && <div data-testid="table-bill-unfinished" role="alert" style={{ fontSize: 13, color: '#b91c1c', fontWeight: 800, marginTop: 4 }}>{t('billToFinish')}</div>}
                </Link>
                {/* Busy or free only when the orders are known; otherwise only the seats. */}
                {tb.seats ? (
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>{t('seatsN', { n: tb.seats })}</div>
                ) : null}
                {canEdit && (
                  <button type="button" onClick={() => { setMsg(''); setEditing({ id: tb.id, name: tb.name, seats: tb.seats ?? '' }); }}
                    style={{ marginTop: 10, padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 13 }}>
                    {t('edit')}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {editing && (
          <div role="dialog" aria-modal="true" aria-label={editing.id ? t('editTitle') : t('addTitle')}
            style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.5)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 50 }}>
            <div style={{ width: '100%', maxWidth: 520, background: 'var(--surface)', borderRadius: '18px 18px 0 0', padding: 20 }}>
              <h2 style={{ margin: '0 0 14px', fontSize: 18 }}>{editing.id ? t('editTitle') : t('addTitle')}</h2>
              <label style={{ display: 'block', marginBottom: 12, fontSize: 14 }}>{t('name')}
                <input value={editing.name} maxLength={40} onChange={(e) => setEditing({ ...editing, name: e.target.value })} style={{ ...input, marginTop: 6 }} />
              </label>
              <label style={{ display: 'block', marginBottom: 12, fontSize: 14 }}>{t('seats')}
                <input value={editing.seats} inputMode="numeric" maxLength={2} onChange={(e) => setEditing({ ...editing, seats: e.target.value.replace(/\D/g, '') })} style={{ ...input, marginTop: 6 }} />
              </label>
              {msg && <p role="alert" style={{ color: '#b91c1c', margin: '0 0 10px' }}>{msg}</p>}
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" onClick={save} disabled={busy} style={{ flex: 1, padding: 14, borderRadius: 12, border: 'none', background: G, color: '#fff', fontWeight: 800, fontSize: 16, opacity: busy ? 0.6 : 1 }}>
                  {busy ? t('saving') : t('save')}
                </button>
                <button type="button" onClick={() => { setEditing(null); setMsg(''); }} style={{ padding: '14px 18px', borderRadius: 12, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)' }}>
                  {t('cancel')}
                </button>
              </div>
              {editing.id && (
                <button type="button" onClick={() => remove(editing)} disabled={busy} style={{ marginTop: 14, padding: 10, border: 'none', background: 'transparent', color: '#b91c1c', fontSize: 14 }}>
                  {t('remove')}
                </button>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
