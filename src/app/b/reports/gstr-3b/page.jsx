'use client';
// src/app/b/reports/gstr-3b/page.jsx
// GSTR-3B DRAFT viewer — computed from your ledger + invoices.
//
// Deliberate framing: this page shows a DRAFT return the merchant reviews and
// files elsewhere (GST portal or a GSP). The disclaimer is loud because
// wrong 3B numbers attract interest under Section 50 and late fees under
// Section 47 — automating the arithmetic without owning the filing is the
// safe, useful thing to do now.
import { useState, useEffect, useCallback } from 'react';
import { resolveWorkspace } from '@/lib/resolve-workspace';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/context/auth';
import { supabase } from '@/lib/supabase';
import { apiGet } from '@/lib/safeFetch';
import BizNavbar from '@/components/biz/BizNavbar';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { bizDate } from '@/lib/biz-lang';
import {
  AuroraPage, PageHeader, SectionTitle, Grid, GlassCard,
  StatTile, NudgeCard, Pill, SkeletonCard,
} from '@/components/aurora';

function fmt(v) {
  return `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function nowMonth() { return new Date().toISOString().slice(0, 7); }
function prevMonth(period) {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}
function labelMonth(period, lang) {
  const [y, m] = period.split('-').map(Number);
  return bizDate(new Date(y, m - 1, 1), lang, { month: 'long', year: 'numeric' });
}

// The server names each note with a code; the words for each code are in
// src/lib/biz-words (keys w_<code>).
const ROW_KEY = {
  '3.1_b_zero_rated': 'row31b', '3.1_c_nil_exempt': 'row31c',
  '3.1_d_inward_rcm': 'row31d', '3.1_e_non_gst': 'row31e',
};

export default function GSTR3BPage() {
  const router = useRouter();
  const { user, accessToken, loading: authLoading } = useAuth();
  const [period, setPeriod] = useState(prevMonth(nowMonth())); // default: last month (filing month)
  // Named tr because this screen already uses `t` for the report tables.
  const { t: tr, lang } = useBizLang('gstr3b');
  const warningText = (w) => { const k = `w_${w}`; const v = tr(k); return v === k ? w.replace(/_/g, ' ') : v; };
  const [workspace, setWorkspace] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async (p) => {
    setLoading(true); setError(null);
    try {
      const res = await apiGet(`/api/business/gstr-3b?period=${p}`, accessToken);
      if (res?.error) setError(res.error); else setData(res);
    } catch (e) { setError(tr('loadErrorBody')); }
    setLoading(false);
  }, [accessToken]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.replace('/biz-login'); return; }
    (async () => {
      const ws = await resolveWorkspace(supabase, user.id, 'id,name');
      if (!ws) { router.replace('/b/onboarding'); return; }
      setWorkspace(ws);
      load(period);
    })();
  }, [user, authLoading, router, load, period]);

  const t = data?.tables || {};
  const tot = data?.totals || {};

  return (
    <AuroraPage mode="business">
      <BizNavbar />

      <PageHeader
        title={tr('title')}
        subtitle={tr('subtitle', { month: labelMonth(period, lang) })}
        action={
          <input
            type="month" value={period}
            onChange={e => setPeriod(e.target.value || nowMonth())}
            max={nowMonth()} className="qk-month"
          />
        }
      />

      <NudgeCard
        title={tr('draftTitle')}
        body={tr('draftBody')}
        icon="⚖️" tone="amber"
      />

      {error && <NudgeCard title={tr('loadError')} body={error} icon="⚠️" tone="amber" onDismiss={() => setError(null)} />}

      {loading ? (
        <Grid min={220}><SkeletonCard lines={3} /><SkeletonCard lines={3} /><SkeletonCard lines={3} /></Grid>
      ) : data && (
        <>
          <Grid min={170}>
            <StatTile label={tr('outputTax')} hue="#0ea5e9"
              value={Math.round((tot.output_tax?.cgst || 0) + (tot.output_tax?.sgst || 0) + (tot.output_tax?.igst || 0))}
              prefix="₹" />
            <StatTile label={tr('itcAvailable')} hue="#10b981"
              value={Math.round((tot.itc_available?.cgst || 0) + (tot.itc_available?.sgst || 0) + (tot.itc_available?.igst || 0))}
              prefix="₹" />
            <StatTile label={tr('netPayable')} hue="#f59e0b"
              value={Math.round(tot.net_payable?.total || 0)} prefix="₹"
              hint={tr('counts', { inv: data.counts?.invoices_included || 0, pur: data.counts?.purchases_with_gst || 0 })} />
          </Grid>

          <SectionTitle hint={tr('sec31Hint')}>{tr('sec31')}</SectionTitle>
          <GlassCard>
            <div className="qk-tbl-wrap"><table className="qk-tbl">
              <thead><tr><th>{tr('row')}</th><th className="qk-r">{tr('taxable')}</th><th className="qk-r">CGST</th><th className="qk-r">SGST</th><th className="qk-r">IGST</th></tr></thead>
              <tbody>
                <tr>
                  <td>{tr('row31a')}</td>
                  <td className="qk-r">{fmt(t['3.1_a_outward_taxable']?.taxable_value)}</td>
                  <td className="qk-r">{fmt(t['3.1_a_outward_taxable']?.cgst)}</td>
                  <td className="qk-r">{fmt(t['3.1_a_outward_taxable']?.sgst)}</td>
                  <td className="qk-r">{fmt(t['3.1_a_outward_taxable']?.igst)}</td>
                </tr>
                {['3.1_b_zero_rated','3.1_c_nil_exempt','3.1_d_inward_rcm','3.1_e_non_gst'].map(k => (
                  <tr key={k} className="qk-manual">
                    <td>{ROW_KEY[k] ? tr(ROW_KEY[k]) : t[k]?.label} <Pill tone="warn">{tr('manual')}</Pill></td>
                    <td className="qk-r qk-dash" colSpan={4}>{tr('enterOnPortal')}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </GlassCard>

          <SectionTitle hint={tr('sec4Hint')}>{tr('sec4')}</SectionTitle>
          <GlassCard>
            <div className="qk-tbl-wrap"><table className="qk-tbl">
              <thead><tr><th>{tr('row')}</th><th className="qk-r">CGST</th><th className="qk-r">SGST</th><th className="qk-r">IGST</th></tr></thead>
              <tbody>
                <tr>
                  <td>{tr('row4a5')}</td>
                  <td className="qk-r">{fmt(t['4_A_5_other_itc']?.cgst)}</td>
                  <td className="qk-r">{fmt(t['4_A_5_other_itc']?.sgst)}</td>
                  <td className="qk-r">{fmt(t['4_A_5_other_itc']?.igst)}</td>
                </tr>
                <tr className="qk-manual">
                  <td>{tr('row4b')} <Pill tone="warn">{tr('manual')}</Pill></td>
                  <td className="qk-r qk-dash" colSpan={3}>{tr('enterOnPortal')}</td>
                </tr>
                <tr className="qk-manual">
                  <td>{tr('row4d')} <Pill tone="warn">{tr('manual')}</Pill></td>
                  <td className="qk-r qk-dash" colSpan={3}>{tr('enterOnPortal')}</td>
                </tr>
              </tbody>
            </table></div>
          </GlassCard>

          <SectionTitle>{tr('secNet')}</SectionTitle>
          <GlassCard>
            <div className="qk-tbl-wrap"><table className="qk-tbl">
              <thead><tr><th></th><th className="qk-r">CGST</th><th className="qk-r">SGST</th><th className="qk-r">IGST</th><th className="qk-r">{tr('total')}</th></tr></thead>
              <tbody>
                <tr><td>{tr('rowOutput')}</td>
                  <td className="qk-r">{fmt(tot.output_tax?.cgst)}</td>
                  <td className="qk-r">{fmt(tot.output_tax?.sgst)}</td>
                  <td className="qk-r">{fmt(tot.output_tax?.igst)}</td>
                  <td className="qk-r">{fmt((tot.output_tax?.cgst||0)+(tot.output_tax?.sgst||0)+(tot.output_tax?.igst||0))}</td></tr>
                <tr><td>{tr('rowLessItc')}</td>
                  <td className="qk-r">−{fmt(tot.itc_available?.cgst)}</td>
                  <td className="qk-r">−{fmt(tot.itc_available?.sgst)}</td>
                  <td className="qk-r">−{fmt(tot.itc_available?.igst)}</td>
                  <td className="qk-r">−{fmt((tot.itc_available?.cgst||0)+(tot.itc_available?.sgst||0)+(tot.itc_available?.igst||0))}</td></tr>
                <tr className="qk-total"><td><strong>{tr('rowNet')}</strong></td>
                  <td className="qk-r"><strong>{fmt(tot.net_payable?.cgst)}</strong></td>
                  <td className="qk-r"><strong>{fmt(tot.net_payable?.sgst)}</strong></td>
                  <td className="qk-r"><strong>{fmt(tot.net_payable?.igst)}</strong></td>
                  <td className="qk-r"><strong>{fmt(tot.net_payable?.total)}</strong></td></tr>
              </tbody>
            </table></div>
            <p className="qk-note">{tr('netNote')}</p>
          </GlassCard>

          {data.warnings?.length > 0 && (
            <>
              <SectionTitle hint={tr('secNotesHint')}>{tr('secNotes')}</SectionTitle>
              <GlassCard>
                <ul className="qk-warn">
                  {data.warnings.map((w, i) => (
                    <li key={i}>{warningText(w)}</li>
                  ))}
                </ul>
              </GlassCard>
            </>
          )}

          <SectionTitle>{tr('secExport')}</SectionTitle>
          <GlassCard>
            <p className="qk-note">
              {tr('exportBody')}
            </p>
            <details className="qk-details">
              <summary>{tr('showRaw')}</summary>
              <pre className="qk-pre">{JSON.stringify(data, null, 2)}</pre>
            </details>
          </GlassCard>
        </>
      )}

      <style jsx global>{`
        .qk-month { padding: 8px 12px; border-radius: 10px; font-size: 13px; font-weight: 600;
          border: 1px solid rgba(255,255,255,0.9); background: rgba(255,255,255,0.8); color: var(--ink); }
        .qk-tbl-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }
        .qk-tbl { width: 100%; border-collapse: collapse; font-size: 13.5px; font-variant-numeric: tabular-nums; }
        .qk-tbl td.qk-r, .qk-tbl th.qk-r { white-space: nowrap; }
        .qk-tbl th { text-align: left; padding: 8px 6px; color: var(--muted); font-weight: 600; font-size: 12px;
          border-bottom: 1px solid rgba(15,23,42,0.09); }
        .qk-tbl td { padding: 10px 6px; border-bottom: 1px solid rgba(15,23,42,0.06); }
        .qk-r { text-align: right; }
        .qk-manual td:first-child { color: var(--muted); }
        .qk-dash { color: var(--muted); font-style: italic; font-size: 12.5px; }
        .qk-total td { border-top: 2px solid rgba(15,23,42,0.15); padding-top: 12px; }
        .qk-note { margin: 10px 0 0; font-size: 12.5px; color: var(--muted); }
        .qk-warn { margin: 0; padding-left: 22px; font-size: 13px; color: var(--ink); line-height: 1.6; }
        .qk-warn li { margin-bottom: 4px; }
        .qk-details { margin-top: 8px; }
        .qk-details summary { cursor: pointer; font-size: 13px; color: var(--muted); font-weight: 600; }
        .qk-pre { margin-top: 10px; padding: 12px; border-radius: 8px; background: rgba(15,23,42,0.06);
          font-size: 11px; overflow-x: auto; max-height: 400px; }
      `}</style>
    </AuroraPage>
  );
}
