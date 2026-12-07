'use client';
import { useRouter } from 'next/navigation';
import { resolveWorkspace } from '@/lib/resolve-workspace';
import { useAuth } from '@/lib/context/auth';
// src/app/b/compliance/page.jsx — GST, IT, licences, renewals compliance tracker

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import BizNavbar from '@/components/biz/BizNavbar';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { inr, bizDate } from '@/lib/biz-lang';
const G = '#10b981';

const COMPLIANCE_TYPES = {
  gst_return:      { label: 'GST Return', icon: '🧾', color: '#6366f1', freq: 'monthly' },
  tds:             { label: 'TDS Payment', icon: '💸', color: '#f59e0b', freq: 'monthly' },
  pf_payment:      { label: 'PF Payment', icon: '👥', color: '#3b82f6', freq: 'monthly' },
  esic:            { label: 'ESIC Payment', icon: '🏥', color: '#3b82f6', freq: 'monthly' },
  it_return:       { label: 'IT Return', icon: '📊', color: '#8b5cf6', freq: 'annual' },
  advance_tax:     { label: 'Advance Tax', icon: '💰', color: '#f59e0b', freq: 'quarterly' },
  gst_annual:      { label: 'GST Annual Return', icon: '📋', color: '#6366f1', freq: 'annual' },
  mca_filing:      { label: 'MCA/ROC Filing', icon: '🏛️', color: '#64748b', freq: 'annual' },
  trade_licence:   { label: 'Trade Licence', icon: '📜', color: '#22c55e', freq: 'annual' },
  fssai:           { label: 'FSSAI Licence', icon: '🍽️', color: '#f97316', freq: 'annual' },
  fire_noc:        { label: 'Fire NOC', icon: '🔥', color: '#ef4444', freq: 'annual' },
  drug_licence:    { label: 'Drug Licence', icon: '💊', color: '#3b82f6', freq: 'annual' },
  iso_renewal:     { label: 'ISO Renewal', icon: '🏅', color: '#f59e0b', freq: 'annual' },
  insurance:       { label: 'Insurance Renewal', icon: '🛡️', color: '#22c55e', freq: 'annual' },
  rent_agreement:  { label: 'Rent Agreement', icon: '🏠', color: '#64748b', freq: 'annual' },
};

function daysLeft(due) {
  return Math.ceil((new Date(due) - Date.now()) / 86400000);
}
function urgencyColor(days) {
  if (days < 0) return '#ef4444';
  if (days <= 7) return '#ef4444';
  if (days <= 30) return '#f59e0b';
  return G;
}

export default function CompliancePage() {
  const router = useRouter();
  const { user, accessToken, loading: authLoading } = useAuth();
  const { t, lang } = useBizLang('compliance');
  const typeName = (k) => { const key = `ct_${k}`; const v = t(key); return v === key ? (COMPLIANCE_TYPES[k]?.label || k) : v; };
  const [workspace, setWorkspace] = useState(null);
  const [reminders, setReminders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ type: 'gst_return', title: '', due_date: '', amount_estimate: '', assigned_to: '', notes: '', priority: 'high' });
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState('all'); // all, overdue, upcoming

  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.replace('/biz-login'); return; }
    initPage();
  }, [user, authLoading]);

  async function initPage() {
    setLoadError('');
    try {
      const ws = await resolveWorkspace(supabase, user?.id, 'id,business_type,gstin');
      if (ws) { setWorkspace(ws); await loadData(ws.id); } else { setLoading(false); }
    } catch { setLoadError(t('loadFailed')); setLoading(false); }
  }

  const loadData = useCallback(async (wsId) => {
    setLoading(true);
    try {
      const { data } = await supabase.from('compliance_reminders').select('*').eq('workspace_id', wsId).order('due_date', { ascending: true });
      setReminders(data || []);
    } catch { setLoadError(t('loadFailed')); }
    setLoading(false);
  }, []);

  async function seedDefaultCompliance(wsId, bizType) {
    const now = new Date();
    const defaults = [];
    // GST monthly returns (GSTR-3B due on 20th)
    for (let i = 0; i < 3; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 20);
      defaults.push({ workspace_id: wsId, type: 'gst_return', title: `GSTR-3B — ${bizDate(d, lang, { month: 'long', year: 'numeric' })}`, due_date: d.toISOString().split('T')[0], frequency: 'monthly', priority: 'high', auto_generated: true });
    }
    // PF payment (15th of each month)
    for (let i = 0; i < 3; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 15);
      defaults.push({ workspace_id: wsId, type: 'pf_payment', title: t('seedPf', { month: bizDate(d, lang, { month: 'long' }) }), due_date: d.toISOString().split('T')[0], frequency: 'monthly', priority: 'medium', auto_generated: true });
    }
    // IT return (July 31)
    const itYear = now.getMonth() >= 7 ? now.getFullYear() + 1 : now.getFullYear();
    defaults.push({ workspace_id: wsId, type: 'it_return', title: t('seedIt', { fy: `${itYear - 1}-${String(itYear).slice(2)}` }), due_date: `${itYear}-07-31`, frequency: 'annual', priority: 'critical', auto_generated: true });

    await fetch('/api/business/compliance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ seed: true, items: defaults }),
    });
    loadData(wsId);
  }

  async function saveReminder() {
    if (!form.due_date || !workspace) return;
    setSaving(true);
    const ct = COMPLIANCE_TYPES[form.type];
    await fetch('/api/business/compliance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        type: form.type,
        title: form.title || typeName(form.type),
        due_date: form.due_date,
        amount_estimate: form.amount_estimate ? parseFloat(form.amount_estimate) : null,
        assigned_to: form.assigned_to || null,
        notes: form.notes || null,
        priority: form.priority,
        frequency: ct?.freq || 'once',
      }),
    });
    setSaving(false); setShowAdd(false);
    setForm({ type: 'gst_return', title: '', due_date: '', amount_estimate: '', assigned_to: '', notes: '', priority: 'high' });
    loadData(workspace.id);
  }

  async function markFiled(id) {
    await fetch('/api/business/compliance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ id, status: 'filed' }),
    });
    setReminders(prev => prev.map(r => r.id === id ? { ...r, status: 'filed' } : r));
  }

  const filtered = reminders.filter(r => {
    const d = daysLeft(r.due_date);
    if (filter === 'overdue') return d < 0 && r.status === 'pending';
    if (filter === 'upcoming') return d >= 0 && d <= 30 && r.status === 'pending';
    return true;
  });


  async function deleteReminder(id) {
    if (!window.confirm(t('confirmDelete'))) return;
    await supabase.from('compliance_reminders').delete().eq('id', id);
    setReminders(prev => prev.filter(r => r.id !== id));
  }

  const overdueCount = reminders.filter(r => daysLeft(r.due_date) < 0 && r.status === 'pending').length;
  const dueSoonCount = reminders.filter(r => { const d = daysLeft(r.due_date); return d >= 0 && d <= 30 && r.status === 'pending'; }).length;

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)', paddingTop: 56, paddingBottom: 'calc(52px + env(safe-area-inset-bottom,0px) + 16px)' }}>
      <BizNavbar />
      <div style={{ maxWidth: 480, margin: '0 auto', padding: '20px 16px' }}>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
          <div style={{ minWidth: 0 }}><h1 className="qk-h1">{t('title')}</h1><p className="qk-desc">{t('subtitle')}</p></div>
          <button onClick={() => setShowAdd(!showAdd)} className="qk-btn qk-btn-primary qk-btn-sm">{t('addBtn')}</button>
        </div>

        {/* Summary */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, marginBottom: 12 }}>
          {[
            { label: t('overdue'), value: overdueCount, color: '#ef4444', f: 'overdue' },
            { label: t('dueIn30'), value: dueSoonCount, color: '#f59e0b', f: 'upcoming' },
            { label: t('total'), value: reminders.length, color: 'var(--text-muted)', f: 'all' },
          ].map(s => (
            <div key={s.label} className="qk-card" style={{ padding: '12px', textAlign: 'center', cursor: 'pointer', borderColor: filter === s.f ? s.color : 'var(--border)' }} onClick={() => setFilter(s.f)}>
              <div style={{ fontSize: 20, fontWeight: 800, color: s.color }}>{s.value}</div>
              <div style={{ fontSize: 10, color: 'var(--text-subtle)', textTransform: 'uppercase' }}>{s.label}</div>
            </div>
          ))}
        </div>

        {/* Seed defaults */}
        {reminders.length === 0 && !loading && (
          <button onClick={() => seedDefaultCompliance(workspace.id, workspace.business_type)}
            className="qk-btn qk-btn-ghost" style={{ width: '100%', justifyContent: 'center', marginBottom: 14 }}>
            {t('seed')}
          </button>
        )}

        {/* Add form */}
        {showAdd && (
          <div className="qk-card" style={{ padding: 16, marginBottom: 16, borderColor: '#6366f1' }}>
            <div style={{ marginBottom: 8 }}>
              <label className="qk-lbl">{t('type')}</label>
              <select value={form.type} onChange={e => setForm(p => ({...p, type: e.target.value, title: typeName(e.target.value)}))} className="qk-input" style={{ marginTop: 4 }}>
                {Object.entries(COMPLIANCE_TYPES).map(([k,v]) => <option key={k} value={k}>{v.icon} {typeName(k)}</option>)}
              </select>
            </div>
            {[
              { label: t('fTitle'), key: 'title', type: 'text', ph: typeName(form.type) },
              { label: t('fDue'), key: 'due_date', type: 'date', ph: '' },
              { label: t('fAmount'), key: 'amount_estimate', type: 'number', ph: '0' },
              { label: t('fAssigned'), key: 'assigned_to', type: 'text', ph: t('fAssignedPh') },
            ].map(f => (
              <div key={f.key} style={{ marginBottom: 8 }}>
                <label className="qk-lbl">{f.label}</label>
                <input type={f.type} value={form[f.key]} onChange={e => setForm(p => ({...p, [f.key]: e.target.value}))} placeholder={f.ph} className="qk-input" style={{ marginTop: 4 }} />
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button onClick={saveReminder} disabled={saving} className="qk-btn qk-btn-primary" style={{ flex: 1, justifyContent: 'center' }}>{saving ? t('saving') : t('addReminder')}</button>
              <button onClick={() => setShowAdd(false)} className="qk-btn qk-btn-ghost">{t('cancel')}</button>
            </div>
          </div>
        )}

        {loadError ? <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:12, padding:40 }}><div style={{ color:'#ef4444', fontSize:13 }}>{loadError}</div><button onClick={initPage} style={{ padding:'8px 16px', borderRadius:8, border:'none', background:G, color:'#fff', fontSize:13, fontWeight:600, cursor:'pointer' }}>{t('retry')}</button></div>
        : loading ? <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><div className="qk-spinner" /></div>
        : filtered.length === 0 ? (
          <div className="qk-empty"><div className="qk-empty-icon">⚖️</div><div className="qk-empty-title">{t('noneTitle')}</div><div className="qk-empty-sub">{t('noneBody')}</div></div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filtered.map(r => {
              const ct = COMPLIANCE_TYPES[r.type] || { icon: '⚖️', color: '#64748b', label: r.type };
              const days = daysLeft(r.due_date);
              const uc = urgencyColor(days);
              const filed = r.status === 'filed';
              return (
                <div key={r.id} className="qk-card" style={{ padding: '13px 14px', opacity: filed ? 0.6 : 1, borderLeft: `3px solid ${filed ? 'var(--border)' : uc}` }}>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                    <span style={{ fontSize: 20, flexShrink: 0 }}>{ct.icon}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: filed ? 'var(--text-subtle)' : 'var(--text)', textDecoration: filed ? 'line-through' : 'none' }}>{r.title}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-subtle)', marginTop: 3, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <span>{t('due', { date: bizDate(r.due_date, lang) })}</span>
                        {r.amount_estimate && <span>≈ {inr(parseFloat(r.amount_estimate))}</span>}
                        {r.assigned_to && <span>👤 {r.assigned_to}</span>}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      {filed ? (
                        <span className="qk-badge qk-badge-accent">{t('filed')}</span>
                      ) : (
                        <>
                          <div style={{ fontSize: 13, fontWeight: 800, color: uc }}>{days < 0 ? t('daysOverdue', { n: Math.abs(days) }) : days === 0 ? t('dueToday') : t('daysLeft', { n: days })}</div>
                          <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>
                          <button onClick={() => markFiled(r.id)} className="qk-btn qk-btn-sm" style={{ background: `${G}15`, border: `1px solid ${G}40`, color: G, fontSize: 11, padding: '4px 10px' }}>
                            {t('markFiled')}
                          </button>
                          <button onClick={() => deleteReminder(r.id)} className="qk-btn qk-btn-sm" style={{ background: 'var(--red-dim)', border: '1px solid rgba(220,38,38,0.2)', color: 'var(--red)', fontSize: 11, padding: '4px 10px' }}>
                            {t('delete')}
                          </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
                                                       }
