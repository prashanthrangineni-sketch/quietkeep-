'use client';
import { useRouter } from 'next/navigation';
import { resolveWorkspace } from '@/lib/resolve-workspace';
import { useAuth } from '@/lib/context/auth';
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import BizNavbar from '@/components/biz/BizNavbar';
import KhataPanel from '@/components/biz/KhataPanel';
import { normalizePhoneNumber } from '@/lib/business-limits';
import { useBizLang, useCustomerLang } from '@/lib/hooks/useBizLang';
import { inr, bizDate, bizT } from '@/lib/biz-lang';
const G = '#10b981';

const EMPTY = { name:'', phone:'', email:'', gstin:'', address:'', notes:'', credit_limit:'0' };

export default function CustomersPage() {
  const router = useRouter();
  const { user, accessToken, loading: authLoading } = useAuth();
  const { t, lang } = useBizLang('customers');
  const [workspace, setWorkspace] = useState(null);
  // Messages to customers go out in the shop's customer language.
  const tCust = bizT(useCustomerLang(workspace?.id), 'custmsg');
  const tImp = bizT(lang, 'bizImport');
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editCustomer, setEditCustomer] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (authLoading) return; // wait for auth context to resolve
    if (!user) { router.replace('/biz-login'); return; }
    (async () => {
            const ws = await resolveWorkspace(supabase, user?.id, 'id,name');
            if (ws) { setWorkspace(ws); loadCustomers(ws.id); }
        else {
          // No shop yet: set one up (this screen used to show its loading circle forever).
          setLoading(false);
          router.replace('/b/onboarding');
        }
    })();
  }, [user, authLoading]);

  const loadCustomers = useCallback(async (wsId) => {
    setLoading(true);
    const { data } = await supabase.from('business_customers').select('*').eq('workspace_id', wsId).order('name');
    setCustomers(data || []);
    setLoading(false);
  }, []);

  function openAdd() {
    setEditCustomer(null);
    setForm(EMPTY);
    setShowForm(true);
  }

  function openEdit(c) {
    setEditCustomer(c);
    setForm({
      name: c.name || '',
      phone: c.phone || '',
      email: c.email || '',
      gstin: c.gstin || '',
      address: c.address || '',
      notes: c.notes || '',
      credit_limit: String(c.credit_limit || '0'),
    });
    setShowForm(true);
    setSelected(null);
  }

  async function saveCustomer() {
    if (!form.name || !workspace) return;
    setSaving(true);
    const normalizedPhone = form.phone ? normalizePhoneNumber(form.phone) : '';
    const payload = { ...form, phone: normalizedPhone, credit_limit: parseFloat(form.credit_limit) || 0 };
    await fetch('/api/business/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(editCustomer ? { ...payload, id: editCustomer.id } : payload),
    });
    setSaving(false);
    setShowForm(false);
    setEditCustomer(null);
    setForm(EMPTY);
    loadCustomers(workspace.id);
  }

  async function deleteCustomer(id, name) {
    if (!window.confirm(t('confirmDelete', { name }))) return;
    await fetch(`/api/business/customers?id=${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    setCustomers(prev => prev.filter(c => c.id !== id));
    setSelected(null);
  }

  // The khata panel reports the balance after each entry; keep the list in step.
  // (Returns the same list when nothing changed, so the page does not redraw.)
  const KHATA_FIELDS = ['outstanding_balance', 'total_business', 'last_transaction_date'];
  const setKhataFields = useCallback((id, fresh) => {
    setCustomers(prev => {
      const i = prev.findIndex(c => c.id === id);
      if (i < 0 || KHATA_FIELDS.every(k => String(prev[i][k] ?? '') === String(fresh[k] ?? ''))) return prev;
      const next = prev.slice();
      next[i] = { ...prev[i], ...Object.fromEntries(KHATA_FIELDS.map(k => [k, fresh[k]])) };
      return next;
    });
  }, []);

  const filtered = customers.filter(c =>
    c.name.toLowerCase().includes(search.toLowerCase()) || (c.phone || '').includes(search)
  );
  const totalOutstanding = customers.reduce((s, c) => s + Math.max(0, parseFloat(c.outstanding_balance) || 0), 0);

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)', paddingTop: 56, paddingBottom: 'calc(52px + env(safe-area-inset-bottom,0px) + 16px)' }}>
      <BizNavbar />
      <div style={{ maxWidth: 480, margin: '0 auto', padding: '20px 16px' }}>

        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 }}>
          <div style={{ minWidth: 0 }}><h1 className="qk-h1">{t('title')}</h1><p className="qk-desc">{t('subtitle')}</p></div>
          <button onClick={openAdd} className="qk-btn qk-btn-primary qk-btn-sm">{t('addBtn')}</button>
        </div>

        <button onClick={() => router.push('/b/customers/import')} className="qk-btn qk-btn-sm" data-testid="import-link" style={{ marginBottom: 12 }}>
          {tImp('importLink')}
        </button>

        {/* Outstanding banner */}
        {totalOutstanding > 0 && (
          <div className="qk-card" style={{ padding: '12px 14px', marginBottom: 12, background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.2)' }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: '#f59e0b' }}>
              {t('totalOutstanding', { amount: inr(totalOutstanding) })}
            </span>
          </div>
        )}

        {/* Search */}
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={t('searchPh')}
          className="qk-input"
          style={{ marginBottom: 12 }}
        />

        {/* Add / Edit form */}
        {showForm && (
          <div className="qk-card" style={{ padding: 16, marginBottom: 12, borderColor: G }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 12 }}>
              {editCustomer ? t('editCustomer') : t('newCustomer')}
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {[
                { label: t('fName'),   key: 'name',         type: 'text',   ph: t('fNamePh'),    full: true },
                { label: t('fPhone'),             key: 'phone',        type: 'tel',    ph: '98765...' },
                { label: t('fEmail'),             key: 'email',        type: 'email',  ph: 'email@example.com' },
                { label: t('fGstin'),             key: 'gstin',        type: 'text',   ph: '29AABCU...' },
                { label: t('fCredit'), key: 'credit_limit', type: 'number', ph: '0' },
                { label: t('fAddress'), key: 'address',      type: 'text',   ph: t('fAddress'),          full: true },
                { label: t('fNotes'),   key: 'notes',        type: 'text',   ph: t('fNotesPh'),        full: true },
              ].map(f => (
                <div key={f.key} style={{ gridColumn: f.full ? '1/-1' : undefined }}>
                  <label className="qk-lbl">{f.label}</label>
                  <input
                    type={f.type}
                    value={form[f.key]}
                    onChange={e => setForm(p => ({ ...p, [f.key]: e.target.value }))}
                    placeholder={f.ph}
                    className="qk-input"
                    style={{ marginTop: 4 }}
                  />
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button onClick={saveCustomer} disabled={saving} className="qk-btn qk-btn-primary" style={{ flex: 1, justifyContent: 'center' }}>
                {saving ? t('saving') : editCustomer ? t('update') : t('addCustomer')}
              </button>
              <button onClick={() => { setShowForm(false); setEditCustomer(null); setForm(EMPTY); }} className="qk-btn qk-btn-ghost">
                {t('cancel')}
              </button>
            </div>
          </div>
        )}

        {/* List */}
        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><div className="qk-spinner" /></div>
        ) : filtered.length === 0 ? (
          <div className="qk-empty">
            <div className="qk-empty-icon">🤝</div>
            <div className="qk-empty-title">{t('noneTitle')}</div>
            <div className="qk-empty-sub">{t('noneBody')}</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filtered.map(c => {
              const outstanding = parseFloat(c.outstanding_balance) || 0;
              const isSelected = selected === c.id;
              return (
                <div key={c.id} className="qk-card" style={{ overflow: 'hidden' }}>

                  {/* Row summary */}
                  <div
                    style={{ padding: '13px 14px', display: 'flex', gap: 12, alignItems: 'center', cursor: 'pointer' }}
                    onClick={() => setSelected(isSelected ? null : c.id)}
                  >
                    <div style={{ width: 38, height: 38, borderRadius: '50%', background: outstanding > 0 ? 'rgba(245,158,11,0.15)' : G + '15', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 700, color: outstanding > 0 ? '#f59e0b' : G, flexShrink: 0 }}>
                      {c.name[0].toUpperCase()}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)' }}>{c.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-subtle)' }}>{c.phone || c.email || t('noContact')}</div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      {outstanding > 0 ? (
                        <>
                          <div style={{ fontSize: 13, fontWeight: 800, color: '#f59e0b' }}>{inr(outstanding)}</div>
                          <div style={{ fontSize: 10, color: '#f59e0b' }}>{t('outstanding')}</div>
                        </>
                      ) : outstanding < 0 ? (
                        <>
                          <div style={{ fontSize: 13, fontWeight: 800, color: G }}>{inr(-outstanding)}</div>
                          <div style={{ fontSize: 10, color: G }}>{t('advance')}</div>
                        </>
                      ) : (
                        <span className="qk-badge qk-badge-accent" style={{ fontSize: 10 }}>{t('clear')}</span>
                      )}
                    </div>
                  </div>

                  {/* Expanded detail */}
                  {isSelected && (
                    <div style={{ padding: '0 14px 14px', borderTop: '1px solid var(--border)' }}>

                      {/* Stats grid */}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, margin: '10px 0', fontSize: 12 }}>
                        {[
                          [t('totalBusiness'), inr(parseFloat(c.total_business || 0))],
                          [t('creditLimit'),   inr(parseFloat(c.credit_limit || 0))],
                          ['GSTIN',          c.gstin || '-'],
                          [t('lastTxn'),       c.last_transaction_date ? bizDate(c.last_transaction_date, lang) : '-'],
                        ].map(([k, v]) => (
                          <div key={k} style={{ background: 'var(--surface-hover)', padding: '6px 10px', borderRadius: 6 }}>
                            <div style={{ color: 'var(--text-subtle)', fontSize: 10 }}>{k}</div>
                            <div style={{ color: 'var(--text)', fontWeight: 600 }}>{v}</div>
                          </div>
                        ))}
                      </div>

                      <KhataPanel customerId={c.id} accessToken={accessToken} onChange={fresh => setKhataFields(c.id, fresh)} />

                      {/* Notes */}
                      {c.notes && (
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '8px 10px', background: 'var(--surface-hover)', borderRadius: 8, marginBottom: 10 }}>
                          {c.notes}
                        </div>
                      )}

                      {/* Action buttons */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>

                        {/* WhatsApp reminder — only when phone + outstanding */}
                        {c.phone && outstanding > 0 && (
                          <a
                            href={'https://wa.me/' + c.phone.replace(/[^0-9]/g, '') + '?text=' + encodeURIComponent(tCust('reminder', { name: c.name, amount: inr(outstanding), shop: workspace ? workspace.name : '' }))}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ display: 'block', textAlign: 'center', padding: '10px', borderRadius: 10, background: 'rgba(37,211,102,0.1)', border: '1px solid rgba(37,211,102,0.3)', color: '#25D366', fontSize: 13, fontWeight: 700, textDecoration: 'none' }}
                          >
                            {t('waReminder')}
                          </a>
                        )}

                        {/* Edit + Delete row */}
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            onClick={() => openEdit(c)}
                            className="qk-btn qk-btn-ghost qk-btn-sm"
                            style={{ flex: 1, justifyContent: 'center' }}
                          >
                            {t('edit')}
                          </button>
                          <button
                            onClick={() => deleteCustomer(c.id, c.name)}
                            className="qk-btn qk-btn-sm"
                            style={{ flex: 1, justifyContent: 'center', background: 'var(--red-dim)', border: '1px solid rgba(220,38,38,0.2)', color: 'var(--red)' }}
                          >
                            {t('delete')}
                          </button>
                        </div>

                      </div>
                    </div>
                  )}

                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
                      }
