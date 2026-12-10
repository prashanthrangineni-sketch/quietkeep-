'use client';
// src/components/biz/BizAccessGate.jsx — readiness item 8 (hybrid access).
//
// Wraps every /b screen. Asks /api/business/access whether this shop may use
// the Business screens (free trial, free-period code, or paid plan; the rule
// is src/lib/biz-access.js) and, when not, shows a friendly upgrade screen in
// the shop's language INSTEAD of the screen. Nothing is deleted or changed:
// the moment a plan or code is on, the same screens and data are back.
//
// When the check itself cannot answer (no network, server trouble) the screen
// is shown: an outage of this check must never lock a shop out of its own
// bills. Making a shop and joining one never wait on it.
import { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/lib/context/auth';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { accessFree, needsTeamPlan } from '@/lib/biz-access';
import { PLAN_CHANGED_EVENT, announcePlanChange } from '@/lib/plan-gate';
import { supabase } from '@/lib/supabase';

export default function BizAccessGate({ children }) {
  const pathname = usePathname() || '';
  const { accessToken } = useAuth();
  const { t } = useBizLang('access');
  const [access, setAccess] = useState(null);
  const free = accessFree(pathname);

  const load = useCallback(async () => {
    if (!accessToken) return;
    try {
      const res = await fetch('/api/business/access', { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' });
      const json = res.ok ? await res.json().catch(() => null) : null;
      // Only a clear answer from the server changes what is shown.
      const next = json && typeof json.allowed === 'boolean' ? json : null;
      setAccess(next);
      return next;
    } catch {
      setAccess(null);
      return null;
    }
  }, [accessToken]);

  useEffect(() => { if (!free) load(); }, [load, free, pathname]);
  useEffect(() => {
    const again = () => load();
    window.addEventListener(PLAN_CHANGED_EVENT, again);
    window.addEventListener('focus', again);
    return () => { window.removeEventListener(PLAN_CHANGED_EVENT, again); window.removeEventListener('focus', again); };
  }, [load]);

  // The screen always sits in the same place (a note, then the screen), so
  // the access answer arriving never rebuilds it: nothing typed is lost and
  // nothing is loaded twice.
  if (free || !access) return <>{null}{children}</>;
  if (!access.allowed) return <Upgrade access={access} t={t} accessToken={accessToken} onDone={load} />;
  if (needsTeamPlan(access, pathname)) return <TeamPlan access={access} t={t} />;
  const showNote = (access.via === 'trial' || access.via === 'code') && access.daysLeft !== null && access.daysLeft <= 7;
  return (
    <>
      {showNote && (
        <div role="status" data-testid="access-days-left" style={{ margin: '8px 12px 0', padding: '10px 14px', borderRadius: 12, background: '#fef3c7', color: '#78350f', fontSize: 13, display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span>{access.via === 'code'
            ? (access.daysLeft <= 1 ? t('codeLastDay') : t('codeLeft', { n: access.daysLeft }))
            : (access.daysLeft <= 1 ? t('trialLastDay') : t('trialLeft', { n: access.daysLeft }))}</span>
          {access.is_owner && <Link href="/subscription?app=business" style={{ color: '#78350f', fontWeight: 700 }}>{t('seePlans')}</Link>}
        </div>
      )}
      {children}
    </>
  );
}

const box = { maxWidth: 460, margin: '40px auto', padding: '28px 22px', borderRadius: 18, background: 'var(--surface, #fff)', border: '1px solid var(--border, #e2e8f0)', color: 'var(--text, #0f172a)' };
const btn = { display: 'block', width: '100%', textAlign: 'center', padding: '14px', borderRadius: 12, background: '#10b981', color: '#fff', fontWeight: 800, fontSize: 16, textDecoration: 'none', border: 'none', cursor: 'pointer' };

function Upgrade({ access, t, accessToken, onDone }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const title = access.ended === 'code' ? t('endedCodeTitle') : access.ended === 'paid' ? t('endedPaidTitle') : t('endedTrialTitle');
  async function apply() {
    const c = code.trim().toUpperCase();
    if (!c || busy) return;
    setBusy(true); setMsg('');
    try {
      const res = await fetch('/api/referral', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: c, app: 'business' }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setMsg(t('codeOk'));
        announcePlanChange();
        const now = await onDone();
        // Accepted but the shop is still closed (for example the days went to
        // another plan): say so instead of "opening your shop".
        if (!now || !now.allowed) setMsg(t('codeNoEffect'));
      } else {
        setMsg(t('codeFailed', { why: json?.error || String(res.status) }));
      }
    } catch {
      setMsg(t('codeFailed', { why: '—' }));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main data-testid="access-upgrade" style={{ padding: 16 }}>
      <div style={box}>
        <h1 style={{ fontSize: 22, margin: '0 0 10px' }}>{title}</h1>
        <p style={{ margin: '0 0 16px', fontSize: 15, lineHeight: 1.5 }}>{t('safe')}</p>
        {!access.is_owner ? (
          <p style={{ margin: 0, fontSize: 15 }}>{t('staffEnded')}</p>
        ) : (
          <>
            <p style={{ margin: '0 0 8px', fontSize: 14 }}>{t('choose')}</p>
            <ul style={{ margin: '0 0 16px', paddingLeft: 20, fontSize: 14, lineHeight: 1.6 }}>
              <li>{t('planSmall')}</li>
              <li>{t('planTeam')}</li>
            </ul>
            <Link href="/subscription?app=business" style={btn}>{t('choosePlan')}</Link>
            {access.personal_plan ? (
              <p data-testid="access-personal-plan" style={{ margin: '20px 0 0', fontSize: 14 }}>{t('codePersonal')}</p>
            ) : (<>
            <label htmlFor="qk-biz-code" style={{ display: 'block', margin: '20px 0 6px', fontSize: 14, fontWeight: 700 }}>{t('haveCode')}</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input id="qk-biz-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder={t('codePlaceholder')}
                autoCapitalize="characters" maxLength={32}
                style={{ flex: 1, padding: '12px', borderRadius: 10, border: '1px solid var(--border, #cbd5e1)', fontSize: 15, textTransform: 'uppercase' }} />
              <button type="button" onClick={apply} disabled={busy || !code.trim()}
                style={{ padding: '0 18px', borderRadius: 10, border: 'none', background: '#0f172a', color: '#fff', fontWeight: 700, opacity: busy || !code.trim() ? 0.6 : 1 }}>
                {busy ? t('checking') : t('applyCode')}
              </button>
            </div>
            {msg && <p role="status" style={{ margin: '10px 0 0', fontSize: 14 }}>{msg}</p>}
            </>)}
          </>
        )}
        <button type="button" data-testid="access-sign-out"
          onClick={async () => { try { await supabase.auth.signOut(); } finally { window.location.href = '/biz-login'; } }}
          style={{ display: 'block', margin: '18px auto 0', background: 'none', border: 'none', color: 'var(--text-muted, #64748b)', fontSize: 14, textDecoration: 'underline', cursor: 'pointer' }}>
          {t('signOut')}
        </button>
      </div>
    </main>
  );
}

function TeamPlan({ access, t }) {
  return (
    <main data-testid="access-team-plan" style={{ padding: 16 }}>
      <div style={box}>
        <h1 style={{ fontSize: 20, margin: '0 0 10px' }}>{t('teamTitle')}</h1>
        <p style={{ margin: '0 0 16px', fontSize: 15, lineHeight: 1.5 }}>{t('teamBody')}</p>
        {access.is_owner
          ? <Link href="/subscription?app=business" style={btn}>{t('upgradeTeam')}</Link>
          : <p style={{ margin: 0, fontSize: 15 }}>{t('teamStaff')}</p>}
        <Link href="/b/dashboard" style={{ display: 'block', marginTop: 14, textAlign: 'center', fontSize: 14 }}>{t('backHome')}</Link>
      </div>
    </main>
  );
}
