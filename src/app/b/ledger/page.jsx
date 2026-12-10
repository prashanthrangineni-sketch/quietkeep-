'use client';
import { useRouter } from 'next/navigation';
import { resolveWorkspace } from '@/lib/resolve-workspace';
import { useAuth } from '@/lib/context/auth';
import { apiPost, apiGet, safeFetch } from '@/lib/safeFetch';
import { canFrom, loadBizPermissions } from '@/lib/biz-can';
// src/app/b/ledger/page.jsx — Voice-first business ledger with edit + delete

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import BizNavbar from '@/components/biz/BizNavbar';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { inr, bizDate } from '@/lib/biz-lang';

const G = '#10b981';
const CATS = ['sales','purchase','expense','salary','rent','utilities','tax','loan','investment','other'];
const EMPTY = { entry_type: 'credit', party_name: '', amount: '', description: '', category: 'sales', payment_method: 'cash', payment_status: 'paid', transaction_date: new Date().toISOString().split('T')[0] };

export default function LedgerPage() {
  const router = useRouter();
  const { user, accessToken, loading: authLoading } = useAuth();
  // Named tr here because this screen already uses `t` for the spoken words it heard.
  const { t: tr, lang } = useBizLang('ledger');
  const [workspace, setWorkspace]   = useState(null);
  const [permissions, setPermissions] = useState(null);   // null until loaded: nothing allowed
  const [entries, setEntries]       = useState([]);
  const [loading, setLoading]       = useState(true);
  const [showForm, setShowForm]     = useState(false);
  const [editEntry, setEditEntry]   = useState(null);
  const [filter, setFilter]         = useState('all');
  const [form, setForm]             = useState(EMPTY);
  const [saving, setSaving]         = useState(false);
  const [deleting, setDeleting]     = useState(null);
  const [listening, setListening]   = useState(false);
  const [voiceMsg, setVoiceMsg]     = useState('');       // v2: voice feedback
  const [summary, setSummary]       = useState({ totalCredit: 0, totalDebit: 0, pending: 0 });

  // What this person may do, from /api/business/permissions. Nothing is
  // allowed until it answers (it used to allow everything when it failed).
  const canDo = canFrom(permissions);

  useEffect(() => {
    if (authLoading) return; // wait for auth context to resolve
    if (!user) { router.replace('/biz-login'); return; }
    (async () => {
            const ws = await resolveWorkspace(supabase, user?.id, 'id');
            if (ws) {
              setWorkspace(ws);
              loadEntries(ws.id);
              loadBizPermissions(apiGet, accessToken).then(setPermissions);
            } else {
              // No shop yet: set one up (this screen used to show its loading circle forever).
              setLoading(false);
              router.replace('/b/onboarding');
            }
    })();
  }, [user, authLoading]);

  const loadEntries = useCallback(async (wsId) => {
    setLoading(true);
    const { data } = await supabase.from('business_ledger').select('*').eq('workspace_id', wsId)
      .order('transaction_date', { ascending: false }).order('created_at', { ascending: false }).limit(100);
    const d = data || [];
    setEntries(d);
    setSummary({
      totalCredit: d.filter(e => e.entry_type === 'credit').reduce((s,e) => s + parseFloat(e.amount), 0),
      totalDebit:  d.filter(e => e.entry_type === 'debit').reduce((s,e)  => s + parseFloat(e.amount), 0),
      pending:     d.filter(e => e.payment_status === 'pending').reduce((s,e) => s + parseFloat(e.amount_pending||0), 0),
    });
    setLoading(false);
  }, []);

  function openAdd() { setEditEntry(null); setForm(EMPTY); setShowForm(true); }

  function openEdit(e) {
    setEditEntry(e);
    setForm({ entry_type: e.entry_type, party_name: e.party_name||'', amount: String(e.amount), description: e.description||'', category: e.category||'sales', payment_method: e.payment_method||'cash', payment_status: e.payment_status||'paid', transaction_date: e.transaction_date||new Date().toISOString().split('T')[0] });
    setShowForm(true);
  }

  async function saveEntry() {
    if (!form.amount || !workspace) return;
    setSaving(true);
    const payload = { ...form, amount: parseFloat(form.amount) };
    // The form used to close whatever happened: a refused or failed save
    // looked like a saved one, and a lost connection left it stuck on Saving.
    const { error, status } = await apiPost('/api/business/ledger',
      editEntry ? { ...payload, id: editEntry.id } : payload, accessToken);
    setSaving(false);
    if (error) { alert(status === 403 ? tr('noAccess') : tr('saveFailed')); return; }
    setShowForm(false); setEditEntry(null); setForm(EMPTY);
    loadEntries(workspace.id);
  }

  async function deleteEntry(id) {
    if (!window.confirm(tr('confirmDelete'))) return;
    setDeleting(id);
    // Removed from the list only once the server has deleted it.
    const { error, status } = await safeFetch('/api/business/ledger', {
      method: 'DELETE', body: JSON.stringify({ id }), token: accessToken,
    });
    setDeleting(null);
    if (error) { alert(status === 403 ? tr('noAccess') : tr('saveFailed')); return; }
    setEntries(prev => prev.filter(e => e.id !== id));
  }

  function startVoice() {
    // v2: Records transcript via browser STT, then routes through /api/voice/capture
    // with workspace_id → full intent pipeline (business-resolver + ledger INSERT).
    // On API success → refreshes entries. On any failure → falls back to form pre-fill.
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { alert(tr('voiceNotSupported')); return; }
    const r = new SR(); r.lang = 'en-IN'; r.continuous = false;
    r.onresult = async e => {
      const t = e.results[0][0].transcript;
      setListening(false);
      if (!t.trim() || !workspace || !accessToken) {
        // Pre-fill form as fallback
        const entryType = /paid me|received|sale|collected/i.test(t.toLowerCase()) ? 'credit' : 'debit';
        const amt   = t.match(/[₹]?\s*(\d+[\d,]*)/);
        const party = t.match(/(?:from|to|by|for)\s+([A-Za-z]+)/i);
        setForm(f => ({ ...f, description: t, entry_type: entryType, amount: amt ? amt[1].replace(',','') : f.amount, party_name: party ? party[1] : f.party_name }));
        setShowForm(true);
        return;
      }
      // Route through voice/capture with workspace_id
      try {
        const { data: res, error: resErr } = await apiPost('/api/voice/capture', {
          transcript: t.trim(), source: 'voice', workspace_id: workspace.id, language: 'en-IN',
        }, accessToken);
        if (!resErr && res) {
          const data = res;
          const biz  = data.biz_entry;
          const msg  = biz?.amount
            ? tr(biz.entry_type === 'credit' ? 'incomeRecorded' : 'expenseRecorded', { amount: inr(biz.amount) })
            : ((lang === 'en' && data.tts_response) || tr('entrySaved'));
          setVoiceMsg(msg);
          setTimeout(() => setVoiceMsg(''), 3500);
          loadEntries(workspace.id);
        } else {
          // API error → pre-fill form so user can manually confirm
          const entryType = /paid me|received|sale|collected/i.test(t.toLowerCase()) ? 'credit' : 'debit';
          const amt   = t.match(/[₹]?\s*(\d+[\d,]*)/);
          const party = t.match(/(?:from|to|by|for)\s+([A-Za-z]+)/i);
          setForm(f => ({ ...f, description: t, entry_type: entryType, amount: amt ? amt[1].replace(',','') : f.amount, party_name: party ? party[1] : f.party_name }));
          setShowForm(true);
        }
      } catch {
        // Network error → pre-fill form (original behaviour preserved)
        const entryType = /paid me|received|sale|collected/i.test(t.toLowerCase()) ? 'credit' : 'debit';
        const amt   = t.match(/[₹]?\s*(\d+[\d,]*)/);
        const party = t.match(/(?:from|to|by|for)\s+([A-Za-z]+)/i);
        setForm(f => ({ ...f, description: t, entry_type: entryType, amount: amt ? amt[1].replace(',','') : f.amount, party_name: party ? party[1] : f.party_name }));
        setShowForm(true);
      }
    };
    r.onerror = () => setListening(false);
    r.onend   = () => setListening(false);
    r.start(); setListening(true);
  }

  const filtered = entries.filter(e => filter === 'all' || e.entry_type === filter);

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)', paddingTop: 56, paddingBottom: 'calc(52px + env(safe-area-inset-bottom,0px) + 16px)' }}>
      <BizNavbar />
      <div style={{ maxWidth: 480, margin: '0 auto', padding: '20px 16px' }}>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
          <div style={{ minWidth: 0 }}><h1 className="qk-h1">{tr('title')}</h1><p className="qk-desc">{tr('subtitle')}</p></div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button onClick={startVoice} className="qk-btn qk-btn-sm"
              style={{ background: listening ? G : 'var(--primary-dim)', border: '1px solid ' + (listening ? G : 'var(--primary-glow)'), color: listening ? '#fff' : 'var(--primary)' }}>
              {listening ? tr('listening') : tr('voice')}
            </button>
            {canDo('ledger','create') && (
            <button onClick={openAdd} className="qk-btn qk-btn-primary qk-btn-sm">{tr('addBtn')}</button>)}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, marginBottom: 16 }}>
          {[
            { label: tr('totalIncome'),  value: inr(summary.totalCredit), color: G },
            { label: tr('totalExpense'), value: inr(summary.totalDebit),  color: '#ef4444' },
            { label: tr('netProfit'),    value: inr(summary.totalCredit - summary.totalDebit), color: summary.totalCredit >= summary.totalDebit ? G : '#ef4444' },
          ].map(s => (
            <div key={s.label} className="qk-card" style={{ padding: '12px', textAlign: 'center' }}>
              <div style={{ fontSize: 14, fontWeight: 800, color: s.color }}>{s.value}</div>
              <div style={{ fontSize: 9, color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{s.label}</div>
            </div>
          ))}
        </div>

        {showForm && (
          <div className="qk-card" style={{ padding: 16, marginBottom: 16, borderColor: G }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 12 }}>
              {editEntry ? tr('editEntry') : tr('newEntry')}
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10 }}>
              {[['credit',tr('income'), G], ['debit',tr('expense'),'#ef4444']].map(([v,l,c]) => (
                <button key={v} onClick={() => setForm(f => ({...f, entry_type: v}))} className="qk-btn qk-btn-sm"
                  style={{ justifyContent: 'center', background: form.entry_type === v ? c + '20' : 'transparent', border: '1.5px solid ' + (form.entry_type === v ? c : 'var(--border)'), color: form.entry_type === v ? c : 'var(--text-muted)' }}>
                  {l}
                </button>
              ))}
            </div>
            {[
              { label: tr('fAmount'),   key: 'amount',           type: 'number', ph: '0' },
              { label: tr('fParty'),   key: 'party_name',       type: 'text',   ph: tr('fPartyPh') },
              { label: tr('fDesc'),      key: 'description',      type: 'text',   ph: tr('fDescPh') },
              { label: tr('fDate'),             key: 'transaction_date', type: 'date',   ph: '' },
            ].map(f => (
              <div key={f.key} style={{ marginBottom: 8 }}>
                <label className="qk-lbl">{f.label}</label>
                <input type={f.type} value={form[f.key]} onChange={e => setForm(p => ({...p, [f.key]: e.target.value}))} placeholder={f.ph} className="qk-input" style={{ marginTop: 4 }} />
              </div>
            ))}
            <div style={{ marginBottom: 8 }}>
              <label className="qk-lbl">{tr('category')}</label>
              <select value={form.category} onChange={e => setForm(p => ({...p, category: e.target.value}))} className="qk-input" style={{ marginTop: 4 }}>
                {CATS.map(c => <option key={c} value={c}>{tr(`cat_${c}`)}</option>)}
              </select>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
              <div>
                <label className="qk-lbl">{tr('payment')}</label>
                <select value={form.payment_method} onChange={e => setForm(p => ({...p, payment_method: e.target.value}))} className="qk-input" style={{ marginTop: 4 }}>
                  {['cash','upi','card','bank','cheque','credit'].map(m => <option key={m} value={m}>{tr(`pm_${m}`)}</option>)}
                </select>
              </div>
              <div>
                <label className="qk-lbl">{tr('status')}</label>
                <select value={form.payment_status} onChange={e => setForm(p => ({...p, payment_status: e.target.value}))} className="qk-input" style={{ marginTop: 4 }}>
                  {['paid','pending','partial','overdue'].map(s => <option key={s} value={s}>{tr(`st_${s}`)}</option>)}
                </select>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={saveEntry} disabled={saving} className="qk-btn qk-btn-primary" style={{ flex: 1, justifyContent: 'center' }}>
                {saving ? tr('saving') : editEntry ? tr('update') : tr('save')}
              </button>
              <button onClick={() => { setShowForm(false); setEditEntry(null); setForm(EMPTY); }} className="qk-btn qk-btn-ghost">{tr('cancel')}</button>
            </div>
          </div>
        )}

        {voiceMsg && (
          <div style={{ color: '#10b981', fontWeight: 700, fontSize: 13, marginBottom: 10, padding: '8px 12px', background: 'rgba(16,185,129,0.1)', borderRadius: 8, border: '1px solid rgba(16,185,129,0.25)' }}>{voiceMsg}</div>
        )}
        <div className="qk-tabs" style={{ marginBottom: 12 }}>
          {[['all',tr('all')],['credit',tr('income')],['debit',tr('expense')]].map(([v,l]) => (
            <button key={v} onClick={() => setFilter(v)} className={'qk-tab' + (filter===v?' active':'')}>{l}</button>
          ))}
        </div>

        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><div className="qk-spinner" /></div>
        ) : filtered.length === 0 ? (
          <div className="qk-empty">
            <div className="qk-empty-icon">📒</div>
            <div className="qk-empty-title">{tr('noneTitle')}</div>
            <div className="qk-empty-sub">{tr('noneBody')}</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filtered.map(e => (
              <div key={e.id} className="qk-card"
                style={{ padding: '13px 14px', display: 'flex', gap: 12, alignItems: 'center', borderLeft: '3px solid ' + (e.entry_type === 'credit' ? G : '#ef4444'), opacity: deleting === e.id ? 0.4 : 1 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 3 }}>
                    {e.party_name || e.description || tr('entry')}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-subtle)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <span>{e.category ? tr(`cat_${e.category}`) : ''}</span><span>·</span>
                    <span>{e.payment_method ? tr(`pm_${e.payment_method}`) : ''}</span><span>·</span>
                    <span>{bizDate(e.transaction_date, lang)}</span>
                    {e.payment_status !== 'paid' && <span style={{ color: '#f59e0b', fontWeight: 600 }}>⚠ {tr(`st_${e.payment_status}`)}</span>}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 5, flexShrink: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 800, color: e.entry_type === 'credit' ? G : '#ef4444' }}>
                    {e.entry_type === 'credit' ? '+' : '-'}{inr(parseFloat(e.amount))}
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {canDo('ledger','edit') && (
                    <button onClick={() => openEdit(e)} className="qk-btn qk-btn-ghost qk-btn-sm" style={{ padding: '3px 8px', fontSize: 11 }}>{tr('editShort')}</button>)}
                    {canDo('ledger','delete') && (
                    <button onClick={() => deleteEntry(e.id)} disabled={deleting === e.id} className="qk-btn qk-btn-sm"
                      style={{ padding: '3px 8px', fontSize: 11, background: 'var(--red-dim)', border: '1px solid rgba(220,38,38,0.2)', color: 'var(--red)' }}>
                      {tr('delShort')}
                    </button>)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
            }
