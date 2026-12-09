'use client';
// src/components/biz/BizNavbar.jsx
// Completely separate navbar for business workspace — does NOT touch NavbarClient.jsx
// Green brand, business-specific nav items, workspace switcher

import { useState, useEffect } from 'react';
import { claimMembership } from '@/lib/biz-after-login';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import AariaMark from '@/components/AariaMark';
import QkIcon from '@/components/QkIcon';
import { useBizLang } from '@/lib/hooks/useBizLang';

// `icon` is a rendered element, not a string, so the JSX below is unchanged.
const BIZ_BOTTOM_TABS = [
  { href: '/b/dashboard', icon: <QkIcon name="dashboard" size={22} />,  k: 'dashboard' },
  { href: '/b/ledger',    icon: <QkIcon name="ledger" size={22} />,     k: 'ledger' },
  { href: '/b/attendance',icon: <QkIcon name="attendance" size={22} />, k: 'attend' },
  { href: '/b/invoices',  icon: <QkIcon name="invoice" size={22} />,    k: 'invoice' },
  { href: '/b/more',      icon: <QkIcon name="more" size={22} />,       k: 'more' },
];

const BIZ_NAV_LINKS = [
  { href: '/b/dashboard',   icon: <QkIcon name="dashboard" size={20} />,  k: 'dashboard' },
  { href: '/b/counter',     icon: <QkIcon name="invoice" size={20} />,    k: 'counter' },
  { href: '/b/closing',     icon: <QkIcon name="tasks" size={20} />,      k: 'closing' },
  { href: '/b/ledger',      icon: <QkIcon name="ledger" size={20} />,     k: 'ledger' },
  { href: '/b/scan',        icon: <QkIcon name="scan" size={20} />,       k: 'scan' },
  { href: '/b/team',        icon: <QkIcon name="team" size={20} />,       k: 'team' },
  { href: '/b/team/invite', icon: <QkIcon name="invite" size={20} />,     k: 'invite' },
  { href: '/b/attendance',  icon: <QkIcon name="attendance" size={20} />, k: 'attendance' },
  { href: '/b/payroll',     icon: <QkIcon name="payroll" size={20} />,    k: 'payroll' },
  { href: '/b/invoices',    icon: <QkIcon name="invoice" size={20} />,    k: 'invoices' },
  { href: '/b/inventory',   icon: <QkIcon name="inventory" size={20} />,  k: 'inventory' },
  { href: '/b/compliance',  icon: <QkIcon name="compliance" size={20} />, k: 'compliance' },
  { href: '/b/reports',     icon: <QkIcon name="reports" size={20} />,    k: 'reports' },
  { href: '/b/customers',   icon: <QkIcon name="customers" size={20} />,  k: 'customers' },
  { href: '/b/collections', icon: <QkIcon name="collections" size={20} />,k: 'collections' },
  { href: '/b/tasks',       icon: <QkIcon name="tasks" size={20} />,      k: 'tasks' },
  { href: '/b/geo',         icon: <QkIcon name="geo" size={20} />,        k: 'field' },
  { href: '/b/chat',        icon: <QkIcon name="chat" size={20} />,       k: 'chat' },
];

export default function BizNavbar() {
  const pathname = usePathname();
  const { t } = useBizLang('nav');
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [workspace, setWorkspace] = useState(null);
  const [showNav, setShowNav] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!session) return;
      setUser(session.user);

      // 0) Claim any staff row the employer created for this phone or email but
      //    never linked to a login. biz-login does this too, but the OAuth and
      //    magic-link paths return through /auth/callback and skip it, and
      //    anyone already signed in when this shipped never passed through
      //    either. Idempotent: it only ever touches rows with user_id IS NULL.
      await claimMembership(session.access_token);

      // 1) Try ownership.
      let { data: ws } = await supabase
        .from('business_workspaces')
        .select('id, name, business_type')
        .eq('owner_user_id', session.user.id)
        .maybeSingle();

      // 2) BUG FOUND 13 Aug 2026: this only ever looked up workspaces the user
      //    OWNS. A staff member who joined by invite is in business_members but
      //    owns nothing, so every Business screen showed "My Business" with no
      //    workspace at all. Fall back to membership.
      if (!ws) {
        const { data: membership } = await supabase
          .from('business_members')
          .select('workspace_id')
          .eq('user_id', session.user.id)
          .eq('status', 'active')
          .maybeSingle();
        if (membership?.workspace_id) {
          const { data: memberWs } = await supabase
            .from('business_workspaces')
            .select('id, name, business_type')
            .eq('id', membership.workspace_id)
            .maybeSingle();
          ws = memberWs || null;
        }
      }

      setWorkspace(ws);

      // 3) Self-heal: every workspace created before 13 Aug 2026 was created
      //    with ZERO members, so the owner was missing from their own Team,
      //    Attendance and Payroll. Signup now adds them; this repairs the
      //    existing ones the first time the owner opens the app.
      if (ws?.id) {
        const { data: mine } = await supabase
          .from('business_members')
          .select('id')
          .eq('workspace_id', ws.id)
          .eq('user_id', session.user.id)
          .maybeSingle();
        if (!mine) {
          const { data: prof } = await supabase
            .from('profiles')
            .select('full_name')
            .eq('user_id', session.user.id)
            .maybeSingle();
          await supabase.from('business_members').insert({
            workspace_id: ws.id,
            user_id: session.user.id,
            name:
              (prof?.full_name || '').trim() ||
              (session.user.user_metadata?.full_name || '').trim() ||
              ws.name ||
              'Owner',
            phone: (session.user.phone || '').replace(/^\+?91/, '') || null,
            email: session.user.email || null,
            role: 'owner',
            access_role: 'owner',
            status: 'active',
            date_of_joining: new Date().toISOString().slice(0, 10),
          });
        }
      }
    });
  }, []);

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.replace('/');
  }

  const isActive = (href) => pathname === href || pathname.startsWith(href + '/');
  const BIZ_GREEN = '#10b981';
  const BIZ_GREEN_DIM = 'rgba(16,185,129,0.1)';
  const BIZ_GREEN_GLOW = 'rgba(16,185,129,0.25)';

  return (
    <>
      {/* ── TOP NAV ─────────────────────────────────────────────────────── */}
      <header style={{
        position: 'fixed', top: 0, left: 0, right: 0, zIndex: 500,
        background: 'var(--nav-bg)', backdropFilter: 'blur(20px)',
        borderBottom: '1px solid var(--nav-border)',
        height: 56, display: 'flex', alignItems: 'center',
        padding: '0 16px', gap: 12,
      }}>
        {/* Hamburger */}
        <button onClick={() => setShowNav(v => !v)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6, borderRadius: 8, color: 'var(--text)' }}>
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
            <rect y="2" width="18" height="2" rx="1" fill="currentColor"/>
            <rect y="8" width="18" height="2" rx="1" fill="currentColor"/>
            <rect y="14" width="18" height="2" rx="1" fill="currentColor"/>
          </svg>
        </button>

        {/* Logo + workspace */}
        <Link href="/b/dashboard" style={{ display: 'flex', alignItems: 'center', gap: 8, textDecoration: 'none', flex: 1, minWidth: 0 }}>
          {/* Aaria's face in green — the same mark as Personal and the
              homepage, not a "QB" text tile. */}
          <AariaMark size={28} variant="business" />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--text)', lineHeight: 1.2, letterSpacing: '-0.3px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {workspace?.name || t('myBusiness')}
            </div>
            <div style={{ fontSize: 10, color: BIZ_GREEN, fontWeight: 600, lineHeight: 1 }}>QuietKeep Business</div>
          </div>
        </Link>

        {/* Switch to personal */}
        <Link href="/dashboard" style={{ fontSize: 11, color: 'var(--text-subtle)', textDecoration: 'none', background: 'var(--surface)', border: '1px solid var(--border)', padding: '5px 10px', borderRadius: 8, whiteSpace: 'nowrap', fontWeight: 600 }}>
          {t('personal')}
        </Link>

        <button onClick={handleSignOut} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '6px 10px', borderRadius: 8, fontSize: 11, color: 'var(--text-subtle)', fontFamily: 'inherit', fontWeight: 600 }}>
          {t('signOut')}
        </button>
      </header>

      {/* ── SLIDE-OUT NAV ────────────────────────────────────────────────── */}
      {showNav && (
        <>
          <div onClick={() => setShowNav(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 600, backdropFilter: 'blur(2px)' }} />
          <nav style={{
            position: 'fixed', top: 0, left: 0, bottom: 0, width: 260, zIndex: 700,
            background: 'var(--bg-raised)', borderRight: '1px solid var(--border)',
            display: 'flex', flexDirection: 'column', overflowY: 'auto',
            boxShadow: '4px 0 24px rgba(0,0,0,0.15)',
            animation: 'slideIn 0.2s cubic-bezier(0.4,0,0.2,1)',
          }}>
            {/* Nav header */}
            <div style={{ padding: '16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 32, height: 32, borderRadius: 8, background: `linear-gradient(135deg,${BIZ_GREEN},#059669)`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <span style={{ fontSize: 13, fontWeight: 900, color: '#fff' }}>QB</span>
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--text)' }}>{workspace?.name || t('myBusiness')}</div>
                <div style={{ fontSize: 10, color: BIZ_GREEN, fontWeight: 600 }}>{t('workspace')}</div>
              </div>
              <button onClick={() => setShowNav(false)} style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-subtle)', fontSize: 18, padding: 4 }}>✕</button>
            </div>

            {/* Nav items */}
            <div style={{ flex: 1, padding: '8px 0' }}>
              {BIZ_NAV_LINKS.map(({ href, icon, k }) => {
                const active = isActive(href);
                return (
                  <Link key={href} href={href} onClick={() => setShowNav(false)} style={{
                    display: 'flex', alignItems: 'center', gap: 12,
                    padding: '11px 16px', textDecoration: 'none',
                    background: active ? BIZ_GREEN_DIM : 'transparent',
                    borderLeft: `3px solid ${active ? BIZ_GREEN : 'transparent'}`,
                    transition: 'all 0.15s',
                  }}>
                    <span style={{ fontSize: 16, width: 20, textAlign: 'center' }}>{icon}</span>
                    <span style={{ fontSize: 13, fontWeight: active ? 700 : 500, color: active ? BIZ_GREEN : 'var(--text-muted)' }}>{t(k)}</span>
                  </Link>
                );
              })}
            </div>

            {/* Footer links */}
            <div style={{ padding: '12px 16px', borderTop: '1px solid var(--border)' }}>
              <Link href="/b/onboarding" onClick={() => setShowNav(false)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', textDecoration: 'none', color: 'var(--text-muted)', fontSize: 13 }}>
                ⚙️ {t('workspaceSettings')}
              </Link>
              <Link href="/dashboard" onClick={() => setShowNav(false)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', textDecoration: 'none', color: 'var(--text-muted)', fontSize: 13 }}>
                👤 {t('switchPersonal')}
              </Link>
            </div>
          </nav>
        </>
      )}

      {/* ── BOTTOM TABS ──────────────────────────────────────────────────── */}
      <nav style={{
        position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 500,
        background: 'var(--nav-bg)', backdropFilter: 'blur(20px)',
        borderTop: '1px solid var(--nav-border)',
        display: 'grid', gridTemplateColumns: `repeat(${BIZ_BOTTOM_TABS.length},1fr)`,
        height: `calc(52px + env(safe-area-inset-bottom, 0px))`,
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}>
        {BIZ_BOTTOM_TABS.map(({ href, icon, k }) => {
          const active = href === '/b/more' ? pathname === '/b/more' : isActive(href);
          return (
            <Link key={href} href={href} style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              gap: 2, textDecoration: 'none', padding: '6px 4px',
              color: active ? BIZ_GREEN : 'var(--text-subtle)',
              background: active ? BIZ_GREEN_DIM : 'transparent',
              borderTop: `2px solid ${active ? BIZ_GREEN : 'transparent'}`,
              transition: 'all 0.15s',
            }}>
              <span style={{ fontSize: 18 }}>{icon}</span>
              <span style={{ fontSize: 10, fontWeight: active ? 700 : 500, lineHeight: 1.3, whiteSpace: 'nowrap' }}>{t(k)}</span>
            </Link>
          );
        })}
      </nav>

      <style>{`
        @keyframes slideIn { from { transform: translateX(-100%); } to { transform: translateX(0); } }
      `}</style>
    </>
  );
}
