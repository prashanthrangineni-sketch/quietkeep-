'use client';
import { useAuth } from '@/lib/context/auth';
/**
 * src/app/b/more/page.jsx
 * CHANGE: Added Chat channel to Operations section.
 */
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import BizNavbar from '@/components/biz/BizNavbar';
import BizLanguageSettings from '@/components/biz/BizLanguageSettings';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { normalizeCustomerLangs } from '@/lib/biz-lang';
import { isRestaurant } from '@/lib/restaurant-tables';
const G = '#10b981';

export default function BizMorePage() {
  const { user, accessToken, loading: authLoading } = useAuth();
  const router = useRouter();
  const [workspace, setWorkspace] = useState(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const { t } = useBizLang('more');
  const { t: tt } = useBizLang('tables');
  const { t: tk } = useBizLang('kitchen');
  useEffect(() => {
    if (authLoading) return; // wait for auth context to resolve
    if (!user) { router.replace('/biz-login'); return; }
    (async () => {
      let { data: ws } = await supabase
        .from('business_workspaces').select('*')
        .eq('owner_user_id', user?.id).maybeSingle();

      // Staff joined by invite own nothing — fall back to membership so the
      // workspace card does not read "My Business" for the whole team.
      if (!ws) {
        const { data: membership } = await supabase
          .from('business_members')
          .select('workspace_id')
          .eq('user_id', user.id)
          .eq('status', 'active')
          .maybeSingle();
        if (membership?.workspace_id) {
          const { data: memberWs } = await supabase
            .from('business_workspaces').select('*')
            .eq('id', membership.workspace_id).maybeSingle();
          ws = memberWs || null;
        }
      }
      setWorkspace(ws);

      // Only platform staff see the internal admin panel.
      const { data: admin } = await supabase
        .from('admin_users').select('user_id').eq('user_id', user.id).maybeSingle();
      setIsPlatformAdmin(!!admin);
    })();
  }, [user, authLoading]);

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.replace('/');
  }

  const MENU_SECTIONS = [
    {
      title: t('operations'),
      items: [
        // Restaurants get their table list first (readiness item 10).
        ...(isRestaurant(workspace?.business_type)
          ? [{ href: '/b/tables', icon: '🍽️', title: tt('moreTitle'), sub: tt('moreSub') },
             { href: '/b/kitchen', icon: '👨‍🍳', title: tk('moreTitle'), sub: tk('moreSub') }]
          : []),
        { href: '/b/team',       icon: '👨‍💼', title: t('teamTitle'), sub: t('teamSub') },
        { href: '/b/chat',       icon: '💬', title: t('chatTitle'), sub: t('chatSub') }, // ← NEW
        { href: '/b/attendance', icon: '👥', title: t('attendanceTitle'), sub: t('attendanceSub') },
        { href: '/b/payroll',    icon: '💳', title: t('payrollTitle'), sub: t('payrollSub') },
        { href: '/b/inventory',  icon: '📦', title: t('inventoryTitle'), sub: t('inventorySub') },
        { href: '/b/tasks',      icon: '✅', title: t('tasksTitle'), sub: t('tasksSub') },
        { href: '/b/geo',        icon: '🗺️', title: t('geoTitle'), sub: t('geoSub') },
      ],
    },
    {
      title: t('finance'),
      items: [
        { href: '/b/ledger',      icon: '📒', title: t('ledgerTitle'), sub: t('ledgerSub') },
        { href: '/b/invoices',    icon: '🧾', title: t('invoicesTitle'), sub: t('invoicesSub') },
        { href: '/b/customers',   icon: '🤝', title: t('customersTitle'), sub: t('customersSub') },
        // These three were finished and working but appeared ONLY in the
        // hamburger drawer, so anyone who tapped the "More" tab never found
        // them. Scan & Pay in particular is the fastest way to take money.
        { href: '/b/scan',        icon: '📷', title: t('scanTitle'), sub: t('scanSub') },
        { href: '/b/collections', icon: '💸', title: t('collectionsTitle'), sub: t('collectionsSub') },
        { href: '/b/reports',     icon: '📑', title: t('reportsTitle'), sub: t('reportsSub') },
      ],
    },
    {
      title: t('complianceSec'),
      items: [
        { href: '/b/compliance', icon: '⚖️', title: t('complianceTitle'), sub: t('complianceSub') },
      ],
    },
    {
      title: t('account'),
      items: [
        { href: '/b/onboarding', icon: '⚙️', title: t('settingsTitle'), sub: t('settingsSub') },
        // NOTE: 'Switch to Personal' intentionally removed.
        // In the business APK, middleware does not run — navigating to /dashboard
        // would load the personal UI inside the business APK with no re-isolation.
        // Users who need personal QuietKeep should install the separate personal APK.
        { href: '/pricing',      icon: '💎', title: t('plansTitle'), sub: t('plansSub') },
        // The internal admin panel (platform metrics, all users, feature flags)
        // was linked from every business owner's More menu. It is not a customer
        // feature — it is now hidden unless the account is flagged as staff.
        ...(isPlatformAdmin
          ? [{ href: '/admin', icon: '🔐', title: t('adminTitle'), sub: t('adminSub') }]
          : []),
        { href: '/privacy?app=business', icon: '🔒', title: t('privacyTitle'), sub: t('privacySub') },
        { href: '/terms',                icon: '📄', title: t('termsTitle'), sub: t('termsSub') },
      ],
    },
  ];

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)',
      paddingTop: 56,
      paddingBottom: 'calc(52px + env(safe-area-inset-bottom,0px) + 16px)' }}>
      <BizNavbar />
      <div style={{ maxWidth: 480, margin: '0 auto', padding: '20px 16px' }}>

        {/* Workspace card */}
        <div className="qk-card"
          style={{ padding: '16px', marginBottom: 20, borderColor: `${G}30` }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <div style={{ width: 44, height: 44, borderRadius: 12, flexShrink: 0,
              background: `linear-gradient(135deg,${G},#059669)`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 18, fontWeight: 900, color: '#fff' }}>
              {(workspace?.name || 'B')[0].toUpperCase()}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--text)' }}>
                {workspace?.name || t('myBusiness')}
              </div>
              <div style={{ fontSize: 11, color: G, fontWeight: 600 }}>
                QuietKeep Business · {workspace?.plan || t('starter')}
              </div>
              {workspace?.gstin && (
                <div style={{ fontSize: 10, color: 'var(--text-subtle)', marginTop: 2 }}>
                  GSTIN: {workspace.gstin}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Language: the app language for this person, and (owner only) the
            languages the shop's customers see. This is the Settings screen
            for language. */}
        <div style={{ marginBottom: 16 }}>
          <BizLanguageSettings
            workspaceId={workspace?.id || null}
            customerLangs={normalizeCustomerLangs(workspace?.customer_languages)}
            customerLangsAvailable={!!workspace && 'customer_languages' in workspace}
            canEditCustomer={!!workspace && workspace.owner_user_id === user?.id}
            onCustomerLangs={(list) => setWorkspace((w) => (w ? { ...w, customer_languages: list } : w))}
          />
        </div>

        {/* Menu sections — grouped already, but they stacked in one column at
            every width. .qk-grid-auto lets them reflow to 2 up at 900px and
            3 up at 1280px, same as the personal More page. */}
        <div className="qk-grid-auto" style={{ marginBottom: 16 }}>
        {MENU_SECTIONS.map(section => (
          <div key={section.title} style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
              letterSpacing: '0.08em', color: 'var(--text-subtle)',
              marginBottom: 6, paddingLeft: 4 }}>
              {section.title}
            </div>
            <div className="qk-card" style={{ overflow: 'hidden' }}>
              {section.items.map((item, i) => (
                <Link key={item.href} href={item.href} className="qk-list-item"
                  style={{ borderBottom: i < section.items.length - 1
                    ? '1px solid var(--border)' : 'none' }}>
                  <span style={{ fontSize: 20, marginRight: 12, flexShrink: 0 }}>
                    {item.icon}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                      {item.title}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-subtle)', marginTop: 2 }}>
                      {item.sub}
                    </div>
                  </div>
                  <span style={{ color: 'var(--text-subtle)', fontSize: 14 }}>›</span>
                </Link>
              ))}
            </div>
          </div>
        ))}
        </div>

        {/* Sign out */}
        <button onClick={handleSignOut}
          style={{ width: '100%', padding: '13px', borderRadius: 12,
            border: '1px solid rgba(239,68,68,0.2)',
            background: 'rgba(239,68,68,0.04)', color: '#ef4444',
            fontSize: 14, fontWeight: 600, cursor: 'pointer',
            fontFamily: 'inherit', marginTop: 8 }}>
          {t('signOut')}
        </button>

        <div style={{ textAlign: 'center', marginTop: 20, fontSize: 11,
          color: 'var(--text-subtle)' }}>
          QuietKeep Business · Pranix AI Labs · 🇮🇳
        </div>
      </div>
    </div>
  );
}
