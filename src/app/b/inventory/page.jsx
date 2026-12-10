'use client';
import { useRouter } from 'next/navigation';
import { resolveWorkspace } from '@/lib/resolve-workspace';
import { useAuth } from '@/lib/context/auth';
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import BizNavbar from '@/components/biz/BizNavbar';
import { calculateAvailabilityLabel } from '@/lib/cart2save/availability';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { inr, bizDate } from '@/lib/biz-lang';
import PurchaseSheet from '@/components/biz/PurchaseSheet';
import { reorderGroups, reorderText } from '@/lib/low-stock';
const G = '#10b981';
const UNITS = ['pcs','kg','litre','box','metre','dozen','bag','bottle','sheet','roll'];

export default function InventoryPage() {
  const router = useRouter();
  const { user, accessToken, loading: authLoading } = useAuth();
  const { t, lang } = useBizLang('inventory');
  // Units are stored in English; this is only how they are shown.
  const unitName = (u) => { const k = `unit_${u}`; const v = t(k); return v === k ? (u || '') : v; };
  const [workspace, setWorkspace] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: '', category: '', unit: 'pcs', current_stock: '0', min_stock_alert: '5',
    purchase_price: '', selling_price: '', supplier_name: '', supplier_phone: '',
    location: '', gst_rate: '18', expiry_date: '', manufacture_date: '', batch_number: '',
    barcode: '', is_public: false, is_made_on_spot: false, is_top_item: false, recipe_text: '',
  });
  const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState(null);
  const [filter, setFilter] = useState('all');
  const [stockAdj, setStockAdj] = useState({});
  const [bulkUpdating, setBulkUpdating] = useState(false);
  const [purchase, setPurchase] = useState(null); // null, or the items to start the purchase with

  useEffect(() => {
    if (authLoading) return; // wait for auth context to resolve
    if (!user) { router.replace('/biz-login'); return; }
    (async () => {
      const ws = await resolveWorkspace(supabase, user?.id, 'id');
      if (ws) {
        // Fetch full workspace details including opening hours & accuracy score
        const { data: fullWs } = await supabase.from('business_workspaces').select('*').eq('id', ws.id).maybeSingle();
        setWorkspace(fullWs || ws);
        loadItems(ws.id);
      } else {
        // No shop yet: set one up (this screen used to show its loading circle forever).
        setLoading(false);
        router.replace('/b/onboarding');
      }
    })();
  }, [user, authLoading]);

  const loadItems = useCallback(async (wsId) => {
    setLoading(true);
    const { data } = await supabase.from('inventory_items').select('*').eq('workspace_id', wsId).order('name');
    setItems(data || []);
    setLoading(false);
  }, []);

  async function saveItem() {
    if (!form.name || !workspace) return;
    setSaving(true);
    let recipe = [];
    if (form.recipe_text) {
      try { recipe = JSON.parse(form.recipe_text); } catch (_) {}
    }
    const payload = {
      ...form,
      workspace_id: workspace.id,
      current_stock: parseFloat(form.current_stock) || 0,
      min_stock_alert: parseFloat(form.min_stock_alert) || 5,
      purchase_price: parseFloat(form.purchase_price) || null,
      selling_price: parseFloat(form.selling_price) || null,
      gst_rate: parseFloat(form.gst_rate) || 18,
      barcode: form.barcode ? form.barcode.trim() || null : null,
      is_public: Boolean(form.is_public),
      is_made_on_spot: Boolean(form.is_made_on_spot),
      is_top_item: Boolean(form.is_top_item),
      recipe,
    };
    const { workspace_id: _w, recipe_text: _rt, ...fields } = payload;
    await fetch('/api/business/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(editId ? { ...fields, id: editId } : fields),
    });
    setSaving(false); setShowForm(false); setEditId(null);
    setForm({
      name: '', category: '', unit: 'pcs', current_stock: '0', min_stock_alert: '5',
      purchase_price: '', selling_price: '', supplier_name: '', supplier_phone: '',
      location: '', gst_rate: '18', expiry_date: '', manufacture_date: '', batch_number: '',
      barcode: '', is_public: false, is_made_on_spot: false, is_top_item: false, recipe_text: '',
    });
    loadItems(workspace.id);
  }

  function startEditItem(item) {
    setEditId(item.id);
    setForm({
      name: item.name || '',
      category: item.category || '',
      unit: item.unit || 'pcs',
      current_stock: String(item.current_stock ?? 0),
      min_stock_alert: String(item.min_stock_alert ?? 5),
      purchase_price: item.purchase_price ? String(item.purchase_price) : '',
      selling_price: item.selling_price ? String(item.selling_price) : '',
      supplier_name: item.supplier_name || '',
      supplier_phone: item.supplier_phone || '',
      location: item.location || '',
      gst_rate: String(item.gst_rate ?? 18),
      expiry_date: item.expiry_date || '',
      manufacture_date: item.manufacture_date || '',
      batch_number: item.batch_number || '',
      barcode: item.barcode || '',
      is_public: Boolean(item.is_public),
      is_made_on_spot: Boolean(item.is_made_on_spot),
      is_top_item: Boolean(item.is_top_item),
      recipe_text: item.recipe ? JSON.stringify(item.recipe) : '',
    });
    setShowForm(true);
  }

  async function toggleItemPublic(item) {
    const nextPublic = !item.is_public;
    setItems(prev => prev.map(i => i.id === item.id ? { ...i, is_public: nextPublic } : i));
    await fetch('/api/business/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ id: item.id, is_public: nextPublic }),
    });
  }

  async function bulkSetPublic(makePublic = true) {
    if (!workspace) return;
    setBulkUpdating(true);
    await fetch('/api/business/inventory/bulk-public', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ is_public: makePublic }),
    });
    await loadItems(workspace.id);
    setBulkUpdating(false);
  }

  // − / +: one recorded stock change on the server; the screen shows the
  // server's new stock, or says it did not change.
  async function adjustStock(id, delta) {
    try {
      const res = await fetch('/api/business/inventory/adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ item_id: id, delta }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setItems(prev => prev.map(i => i.id === id ? { ...i, current_stock: json.balance } : i));
        return;
      }
      alert(res.status === 403 ? t('adjustNotAllowed') : t('adjustFailed'));
    } catch {
      alert(t('adjustFailed'));
    }
  }


  async function deleteItem(id, name) {
    if (!window.confirm(t('confirmDelete', { name }))) return;
    await fetch(`/api/business/inventory?id=${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    setItems(prev => prev.filter(i => i.id !== id));
  }

  const lowStock = items.filter(i => parseFloat(i.current_stock) <= parseFloat(i.min_stock_alert));
  const filtered = filter === 'low' ? lowStock : filter === 'out' ? items.filter(i => parseFloat(i.current_stock) === 0) : items;

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)', paddingTop: 56, paddingBottom: 'calc(52px + env(safe-area-inset-bottom,0px) + 16px)' }}>
      <BizNavbar />
      <div style={{ maxWidth: 480, margin: '0 auto', padding: '20px 16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
          <div style={{ minWidth: 0 }}><h1 className="qk-h1">{t('title')}</h1><p className="qk-desc">{t('subtitle')}</p></div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              onClick={() => bulkSetPublic(true)}
              disabled={bulkUpdating}
              className="qk-btn qk-btn-ghost qk-btn-sm"
              title={t('makeAllPublicTitle')}
            >
              {bulkUpdating ? '…' : t('makeAllPublic')}
            </button>
            <button
              onClick={() => bulkSetPublic(false)}
              disabled={bulkUpdating}
              className="qk-btn qk-btn-ghost qk-btn-sm"
              title={t('privateAllTitle')}
            >
              {t('privateAll')}
            </button>
            <button onClick={() => setPurchase(purchase ? null : [])} className="qk-btn qk-btn-ghost qk-btn-sm" data-testid="purchase-open">{t('purchaseBtn')}</button>
            <button onClick={() => { setShowForm(!showForm); setEditId(null); }} className="qk-btn qk-btn-primary qk-btn-sm">{t('addBtn')}</button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, marginBottom: 14 }}>
          {[
            { label: t('totalItems'), value: items.length, color: 'var(--primary)', f: 'all' },
            { label: t('lowStock'), value: lowStock.length, color: '#f59e0b', f: 'low' },
            { label: t('outOfStock'), value: items.filter(i => parseFloat(i.current_stock)===0).length, color: '#ef4444', f: 'out' },
          ].map(s => (
            <div key={s.f} className="qk-card" style={{ padding: '12px', textAlign: 'center', cursor: 'pointer', borderColor: filter === s.f ? s.color : 'var(--border)' }} onClick={() => setFilter(s.f)}>
              <div style={{ fontSize: 20, fontWeight: 800, color: s.color }}>{s.value}</div>
              <div style={{ fontSize: 10, color: 'var(--text-subtle)', textTransform: 'uppercase', lineHeight: 1.35 }}>{s.label}</div>
            </div>
          ))}
        </div>

        {purchase && (
          <PurchaseSheet
            items={items}
            accessToken={accessToken}
            startWith={purchase}
            onClose={() => setPurchase(null)}
            onSaved={() => { setPurchase(null); alert(t('purchaseSaved')); if (workspace) loadItems(workspace.id); }}
          />
        )}

        {/* Low-stock alert: one reorder list per supplier */}
        {!loading && reorderGroups(items).length > 0 && (
          <div className="qk-card" style={{ padding: 12, marginBottom: 14, borderColor: '#f59e0b' }} data-testid="low-stock-alert">
            <div style={{ fontSize: 13, fontWeight: 800, color: '#b45309', marginBottom: 6 }}>⚠️ {t('lowAlertTitle', { n: reorderGroups(items).reduce((s, g) => s + g.items.length, 0) })}</div>
            {reorderGroups(items).map((g) => (
              <div key={g.phone || 'none'} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12, padding: '6px 0', borderTop: '1px solid var(--border)' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700 }}>{g.phone ? (g.supplier || t('supplierNoName')) : t('noSupplierPhone')}</div>
                  <div style={{ color: 'var(--text-subtle)' }}>{g.items.map(i => i.name).join(', ')}</div>
                </div>
                <a href={(g.phone ? `https://wa.me/${g.phone}` : 'https://wa.me/') + '?text=' + encodeURIComponent(reorderText(g, workspace?.name, t, unitName))}
                  target="_blank" rel="noopener noreferrer" style={{ color: '#25D366', fontWeight: 700, textDecoration: 'none' }}>
                  {g.phone ? t('sendReorder') : t('shareReorder')}
                </a>
                <button onClick={() => setPurchase(g.items)} className="qk-btn qk-btn-ghost qk-btn-sm">{t('gotStock')}</button>
              </div>
            ))}
          </div>
        )}

        {showForm && (
          <div className="qk-card" style={{ padding: 16, marginBottom: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {[
                { label: t('fName'), key: 'name', type: 'text', ph: t('fNamePh'), full: true },
                { label: t('fCategory'), key: 'category', type: 'text', ph: t('fCategoryPh') },
                { label: t('fStock'), key: 'current_stock', type: 'number', ph: '0' },
                { label: t('fAlert'), key: 'min_stock_alert', type: 'number', ph: '5' },
                { label: t('fBuy'), key: 'purchase_price', type: 'number', ph: '0' },
                { label: t('fSell'), key: 'selling_price', type: 'number', ph: '0' },
                { label: t('fSupplier'), key: 'supplier_name', type: 'text', ph: t('fSupplierPh') },
                { label: t('fSupplierPhone'), key: 'supplier_phone', type: 'tel', ph: '98765...' },
                { label: t('fExpiry'), key: 'expiry_date', type: 'date', ph: '' },
                { label: t('fMfg'), key: 'manufacture_date', type: 'date', ph: '' },
                { label: t('fBatch'), key: 'batch_number', type: 'text', ph: t('fBatchPh') },
                { label: t('fBarcode'), key: 'barcode', type: 'text', ph: t('fBarcodePh') },
              ].map(f => (
                <div key={f.key} style={{ gridColumn: f.full ? '1/-1' : undefined }}>
                  <label className="qk-lbl">{f.label}</label>
                  <input type={f.type} value={form[f.key]} onChange={e => setForm(p => ({...p, [f.key]: e.target.value}))} placeholder={f.ph} className="qk-input" style={{ marginTop: 4 }} />
                </div>
              ))}
              <div>
                <label className="qk-lbl">{t('unit')}</label>
                <select value={form.unit} onChange={e => setForm(p => ({...p, unit: e.target.value}))} className="qk-input" style={{ marginTop: 4 }}>
                  {UNITS.map(u => <option key={u} value={u}>{unitName(u)}</option>)}
                </select>
              </div>
              <div>
                <label className="qk-lbl">{t('gstPct')}</label>
                <select value={form.gst_rate} onChange={e => setForm(p => ({...p, gst_rate: e.target.value}))} className="qk-input" style={{ marginTop: 4 }}>
                  {[0,5,12,18,28].map(r => <option key={r} value={r}>{r}%</option>)}
                </select>
              </div>
              {/* ── Cart2Save Settings for Item ── */}
              <div style={{ gridColumn: '1/-1', display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4, padding: '10px 12px', background: 'var(--surface-hover)', borderRadius: 10 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={form.is_public}
                    onChange={e => setForm(p => ({ ...p, is_public: e.target.checked }))}
                    style={{ width: 16, height: 16, accentColor: G }}
                  />
                  <span>{t('publicLabel')}</span>
                </label>
                <div style={{ fontSize: 11, color: 'var(--text-subtle)', marginLeft: 24 }}>
                  {t('publicHint')}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 4 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={form.is_made_on_spot}
                      onChange={e => setForm(p => ({ ...p, is_made_on_spot: e.target.checked }))}
                      style={{ width: 16, height: 16, accentColor: G }}
                    />
                    <span>{t('madeOnSpot')}</span>
                  </label>

                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={form.is_top_item}
                      onChange={e => setForm(p => ({ ...p, is_top_item: e.target.checked }))}
                    />
                    <span>{t('showOnCounter')}</span>
                  </label>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-subtle)', marginLeft: 24 }}>
                  {t('madeOnSpotHint')}
                </div>
              </div>

              {form.is_made_on_spot && (
                <div style={{ gridColumn: '1/-1' }}>
                  <label className="qk-lbl">{t('recipeLabel')}</label>
                  <input
                    type="text"
                    value={form.recipe_text}
                    onChange={e => setForm(p => ({ ...p, recipe_text: e.target.value }))}
                    placeholder='[{"name":"milk","quantity":0.1},{"name":"tea powder","quantity":5}]'
                    className="qk-input"
                    style={{ marginTop: 4, fontSize: 12 }}
                  />
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button onClick={saveItem} disabled={saving} className="qk-btn qk-btn-primary" style={{ flex: 1, justifyContent: 'center' }}>{saving ? t('saving') : editId ? t('update') : t('addItem')}</button>
              <button onClick={() => setShowForm(false)} className="qk-btn qk-btn-ghost">{t('cancel')}</button>
            </div>
          </div>
        )}

        {loading ? <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><div className="qk-spinner" /></div>
        : filtered.length === 0 ? (
          <div className="qk-empty"><div className="qk-empty-icon">📦</div><div className="qk-empty-title">{t('noneTitle')}</div><div className="qk-empty-sub">{t('noneBody')}</div></div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filtered.map(item => {
              const stock = parseFloat(item.current_stock);
              const alert = parseFloat(item.min_stock_alert);
              const isLow = stock <= alert;
              const isOut = stock === 0;
              const expiryDays = item.expiry_date
                ? Math.floor((new Date(item.expiry_date) - Date.now()) / 86400000)
                : null;
              const isExpired = expiryDays !== null && expiryDays < 0;
              const isExpiringSoon = expiryDays !== null && expiryDays >= 0 && expiryDays <= 30;
              const isPublic = Boolean(item.is_public);
              const isMadeOnSpot = Boolean(item.is_made_on_spot);
              const availLabel = calculateAvailabilityLabel({ item, shop: workspace || {} });

              const labelColors = {
                in_stock: { bg: 'rgba(16,185,129,0.15)', text: '#10b981', label: t('av_in_stock') },
                few_left: { bg: 'rgba(245,158,11,0.15)', text: '#f59e0b', label: t('av_few_left') },
                hidden: { bg: 'rgba(148,163,184,0.15)', text: '#94a3b8', label: t('av_hidden') },
                available_while_open: { bg: 'rgba(59,130,246,0.15)', text: '#3b82f6', label: t('av_available_while_open') },
                call_to_confirm: { bg: 'rgba(168,85,247,0.15)', text: '#a855f7', label: t('av_call_to_confirm') },
                closed: { bg: 'rgba(100,116,139,0.15)', text: '#64748b', label: t('av_closed') },
              };
              const badgeStyle = labelColors[availLabel] || labelColors.in_stock;

              return (
                <div key={item.id} className="qk-card" style={{ padding: '13px 14px', borderLeft: `3px solid ${isOut ? '#ef4444' : isLow ? '#f59e0b' : G}` }}>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 3, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)' }}>{item.name}</span>
                        {/* Cart2Save Public/Private quick toggle */}
                        <button
                          type="button"
                          onClick={() => toggleItemPublic(item)}
                          style={{
                            fontSize: 10, fontWeight: 700,
                            padding: '2px 7px', borderRadius: 6, cursor: 'pointer',
                            border: `1px solid ${isPublic ? G : 'var(--border)'}`,
                            background: isPublic ? `${G}20` : 'var(--surface-hover)',
                            color: isPublic ? G : 'var(--text-subtle)',
                          }}
                          title={t('toggleTitle')}
                        >
                          {isPublic ? t('public') : t('private')}
                        </button>
                        {/* Cart2Save Availability Label */}
                        <span style={{
                          fontSize: 10, fontWeight: 700,
                          padding: '2px 7px', borderRadius: 6,
                          background: badgeStyle.bg, color: badgeStyle.text,
                        }}>
                          {badgeStyle.label}
                        </span>
                        {isMadeOnSpot && <span className="qk-badge qk-badge-blue">{t('fresh')}</span>}
                        {isOut && !isMadeOnSpot && <span className="qk-badge qk-badge-red">{t('out')}</span>}
                        {isLow && !isOut && !isMadeOnSpot && <span className="qk-badge qk-badge-amber">{t('low')}</span>}
                        {isExpired && <span className="qk-badge qk-badge-red">{t('expired')}</span>}
                        {isExpiringSoon && !isExpired && <span className="qk-badge qk-badge-amber">{t('expIn', { n: expiryDays })}</span>}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-subtle)' }}>
                        {item.category && `${item.category} · `}
                        {t('buy', { amount: item.purchase_price ? inr(item.purchase_price) : '—' })} · {t('sell', { amount: item.selling_price ? inr(item.selling_price) : '—' })}
                        {item.barcode && ` · ${t('barcode', { code: item.barcode })}`}
                        {item.supplier_name && ` · ${item.supplier_name}`}
                        {item.batch_number && ` · ${t('batch', { code: item.batch_number })}`}
                        {item.expiry_date && <span style={{ color: isExpired ? '#ef4444' : isExpiringSoon ? '#f59e0b' : 'inherit', marginLeft: 4 }}>· {t('exp', { date: bizDate(item.expiry_date, lang) })}</span>}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                      <button onClick={() => adjustStock(item.id, -1)} style={{ width: 26, height: 26, borderRadius: '50%', border: '1px solid var(--border)', background: 'var(--surface-hover)', cursor: 'pointer', fontSize: 14 }}>−</button>
                      <div style={{ textAlign: 'center', minWidth: 40 }}>
                        <div style={{ fontSize: 16, fontWeight: 800, color: isOut ? '#ef4444' : isLow ? '#f59e0b' : G }}>{stock}</div>
                        <div style={{ fontSize: 10, color: 'var(--text-subtle)' }}>{unitName(item.unit)}</div>
                      </div>
                      <button onClick={() => adjustStock(item.id, 1)} style={{ width: 26, height: 26, borderRadius: '50%', border: `1px solid ${G}40`, background: `${G}15`, cursor: 'pointer', fontSize: 14, color: G }}>+</button>
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                    {item.supplier_phone && isLow ? (
                      <a href={'https://wa.me/' + item.supplier_phone.replace(/[^0-9]/g,'') + '?text=' + encodeURIComponent(t('reorderMsg', { name: item.name, stock, unit: unitName(item.unit) }))} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: '#25D366', textDecoration: 'none', fontWeight: 600, lineHeight: 1.4, minWidth: 0 }}>
                        {t('reorderLink')}
                      </a>
                    ) : <span />}
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0, marginLeft: 'auto' }}>
                      <button
                        onClick={() => startEditItem(item)}
                        style={{ fontSize: 11, background: 'transparent', border: '1px solid var(--border)', borderRadius: 6, padding: '3px 8px', color: 'var(--text)', cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' }}
                      >
                        {t('edit')}
                      </button>
                      <button
                        onClick={() => deleteItem(item.id, item.name)}
                        style={{ fontSize: 11, background: 'transparent', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 6, padding: '3px 8px', color: '#ef4444', cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' }}
                      >
                        {t('delete')}
                      </button>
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
