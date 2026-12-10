'use client';
import { useRouter } from 'next/navigation';
import { GST_STATES, resolvePlaceOfSupply, splitGst, stateCodeFromGstin } from '@/lib/gst-place-of-supply';
import { resolveWorkspace } from '@/lib/resolve-workspace';
import { useAuth } from '@/lib/context/auth';
import { apiPost, apiGet, safeFetch } from '@/lib/safeFetch';
import { canFrom, loadBizPermissions } from '@/lib/biz-can';
/**
 * src/app/b/invoices/page.jsx
 * GST Invoice system with client-side PDF (print window) + WhatsApp sharing.
 * No server or external library required for PDF generation.
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import BizNavbar from '@/components/biz/BizNavbar';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { bizDate, billLang } from '@/lib/biz-lang';
import { buildInvoiceHTML, buildInvoiceWhatsApp } from '@/lib/biz-bill';
import { billAmountDue } from '@/lib/upi-qr';
import PayQr from '@/components/biz/PayQr';
import { cleanHsn, isValidHsn } from '@/lib/gst-invoice-number';

const G          = '#10b981';
const GST_RATES  = [0, 5, 12, 18, 28];
const EMPTY_ITEM = { name: '', hsn: '', qty: 1, unit: 'pcs', rate: 0, gst_rate: 18 };

function calcItem(i) {
  const base = parseFloat(i.qty || 1) * parseFloat(i.rate || 0);
  const gst  = base * (parseFloat(i.gst_rate || 0) / 100);
  return { ...i, base, gst, total: base + gst };
}

function rupee(n) {
  return '₹' + (parseFloat(n) || 0).toLocaleString('en-IN',
    { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// GST place-of-supply. Delegates to src/lib/gst-place-of-supply.js so the B2C
// case is handled: a customer with no GSTIN in another state still owes IGST,
// because place of supply for B2C is the recipient's location, not a GSTIN they
// do not have. The old version here compared GSTINs only and so charged
// CGST+SGST on every B2C inter-state sale.
function isInterState(ws, form) {
  return resolvePlaceOfSupply(ws?.gstin, form?.customer_gstin, form?.customer_state_code).interState;
}

const STATUS_STYLE = {
  draft:     { bg: 'rgba(100,116,139,0.15)', color: '#94a3b8' },
  sent:      { bg: 'rgba(59,130,246,0.15)',  color: '#60a5fa' },
  paid:      { bg: `${G}20`,                  color: G },
  overdue:   { bg: 'rgba(239,68,68,0.15)',   color: '#f87171' },
  cancelled: { bg: 'rgba(100,116,139,0.1)',  color: '#64748b' },
};

// The bill itself is built in src/lib/biz-bill.js (shared with the stored bill
// link), in the shop's customer language.
function printInvoice(inv, ws, lang, blockedMsg) {
  const w = window.open('', '_blank', 'width=820,height=920');
  if (!w) { alert(blockedMsg); return; }
  w.document.write(buildInvoiceHTML(inv, ws, lang));
  w.document.close();
  w.onload = () => { w.focus(); w.print(); };
}

export default function InvoicesPage() {
  const router = useRouter();
  const { user, accessToken, loading: authLoading } = useAuth();
  const [workspace, setWorkspace] = useState(null);
  const [invoices, setInvoices]   = useState([]);
  const [loading, setLoading]     = useState(true);
  const [view, setView]           = useState('list'); // list | create | detail
  const { t, lang } = useBizLang('invoices');
  // These three were used below but never declared, so saving a bill and
  // opening one both stopped with an error. Declared 7 Dec 2026.
  // null until /api/business/permissions answers; nothing is allowed before then.
  const [permissions, setPermissions] = useState(null);
  const permsRef = useRef(null);
  const [pdfLoading, setPdfLoading]   = useState(false);
  // Bills and messages go out in the shop's customer language.
  const custLang = billLang(workspace?.customer_languages);
  const [selectedInv, setSelectedInv] = useState(null);
  const [stockRetry, setStockRetry]   = useState(false);
  const [showQr, setShowQr]           = useState(false);
  useEffect(() => { setShowQr(false); }, [selectedInv?.id]);
  const [loadFailed, setLoadFailed]   = useState(false);
  // The shop's stock items, so a bill line can pick up its HSN code, GST rate
  // and price when its name matches.
  const [stockItems, setStockItems]   = useState([]);
  // The permission check itself failed (not "not allowed"): say so, with a retry.
  const [permsFailed, setPermsFailed] = useState(false);
  // The shop's own state, used to pre-select the dropdown so the common
  // intra-state sale needs no thought from the shopkeeper.
  const homeStateCode = stateCodeFromGstin(workspace?.gstin);

  const [form, setForm]           = useState({
    customer_name:'', customer_phone:'', customer_gstin:'', customer_address:'',
    customer_state_code:'',
    invoice_type:'sales', invoice_date: new Date().toISOString().split('T')[0],
    due_date:'', notes:'',
  });
  const [items, setItems]   = useState([{ ...EMPTY_ITEM }]);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState('all');

  const canDo = canFrom(permissions);

  function loadPerms() {
    setPermsFailed(false);
    permsRef.current = loadBizPermissions(apiGet, accessToken);
    permsRef.current.then((p) => { setPermissions(p || {}); setPermsFailed(p === null); });
  }

  useEffect(() => {
    if (authLoading) return; // wait for auth context to resolve
    if (!user) { router.replace('/biz-login'); return; }
    (async () => {
            const ws = await resolveWorkspace(supabase, user?.id, '*');
            if (ws) {
        setWorkspace(ws);
        loadInvoices(ws.id);
        supabase.from('inventory_items').select('name,hsn_code,gst_rate,selling_price,unit')
          .eq('workspace_id', ws.id).then(({ data }) => setStockItems(data || []));
        loadPerms();
      } else {
        // No shop yet: set one up. This screen used to show its loading
        // circle forever, because loading only ended once a shop was found.
        setLoading(false);
        router.replace('/b/onboarding');
      }
    })();
  }, [user, authLoading]);

  const loadInvoices = useCallback(async (wsId) => {
    setLoading(true);
    const { data, error } = await supabase.from('business_invoices').select('*')
      .eq('workspace_id', wsId).order('invoice_date', { ascending: false });
    // A failed load used to look like "No bills yet".
    setLoadFailed(!!error);
    setInvoices(data || []);
    setLoading(false);
  }, []);

  function calcTotals() {
    const ci       = items.map(calcItem);
    const subtotal = ci.reduce((s, i) => s + i.base, 0);
    const totalGst = ci.reduce((s, i) => s + i.gst,  0);
    return { ci, subtotal, totalGst, total: subtotal + totalGst };
  }

  async function saveInvoice() {
    if (!form.customer_name || !workspace) return;
    // Bills are the 'billing' permission ('invoices' never existed, so this
    // check could only pass while permissions were missing).
    const perms = permissions || (permsRef.current ? await permsRef.current : null);
    if (!perms) { alert(t('saveFailed')); return; } // could not check: never say "not allowed"
    if (!canFrom(perms)('billing', 'create')) { alert(t('noPermission')); return; }
    if (items.some(i => !isValidHsn(i.hsn))) { alert(t('hsnBad')); return; }
    setSaving(true);
    const { ci, subtotal, totalGst, total } = calcTotals();
    // Place of supply: the customer's GSTIN state, else the state chosen, else
    // the shop's own state (the common sale across the counter).
    const pos = stateCodeFromGstin(form.customer_gstin) || form.customer_state_code || homeStateCode || null;
    // Saved through /api/business/invoices, which checks the permission and
    // is the only place stock is lowered (it used to write the table directly).
    // retries: 0 - if the reply is lost, a second automatic send could make
    // the same bill twice.
    const { data: res, error, status, network } = await safeFetch('/api/business/invoices', { method: 'POST', retries: 0, token: accessToken, body: JSON.stringify({
      // The bill number is given by the server (next in the shop's series).
      place_of_supply: pos,
      invoice_type: form.invoice_type,
      customer_name: form.customer_name, customer_phone: form.customer_phone||null,
      customer_gstin: form.customer_gstin||null, customer_address: form.customer_address||null,
      line_items: ci, subtotal,
      // splitGst gives the rounding remainder to SGST, so cgst + sgst always
      // equals total_gst exactly. An invoice whose parts do not sum to its
      // whole is rejected at filing.
      ...splitGst(totalGst, isInterState(workspace, form)),
      total_gst: totalGst, total_amount: total, amount_paid: 0, amount_due: total,
      invoice_date: form.invoice_date, due_date: form.due_date||null,
      notes: form.notes||null,
    }) });
    setSaving(false);
    const data = res?.data;
    if (data) { setSelectedInv(data); setView('detail'); loadInvoices(workspace.id); }
    else if (network) { alert(t('maybeSaved')); loadInvoices(workspace.id); setView('list'); }
    else alert(status === 403 ? t('noPermission') : t('saveFailed'));
  }

  // Sent / paid / cancelled. The server lowers stock the first time a bill
  // leaves draft and puts it back if a sent or paid bill is cancelled.
  async function setBillStatus(inv, status) {
    const { data: res, error, status: code } = await safeFetch('/api/business/invoices', {
      method: 'PATCH', body: JSON.stringify({ id: inv.id, status }), token: accessToken,
    });
    if (error || !res?.data) {
      alert(code === 403 ? t('noPermissionChange') : code === 409 ? t('changedReload') : t('saveFailed'));
      if (code === 409) loadInvoices(workspace.id);
      return null;
    }
    if (res.stock?.error) alert(t('stockNotUpdated'));
    loadInvoices(workspace.id);
    // A cancel that could not put all stock back stays on the bill, which then
    // offers to finish it (tapping cancel again is safe: nothing returns twice).
    if (status === 'cancelled' && res.stock?.error === 'stock_not_returned') {
      setStockRetry(true);
      return { ...res.data, __stockNotReturned: true };
    }
    setStockRetry(false);
    return { ...res.data, __returned: res.stock?.returned || 0 };
  }


  async function generatePdf(inv) {
    if (!accessToken) return null;
    setPdfLoading(true);
    const { data, error } = await apiPost('/api/business/invoices/pdf',
      { invoice_id: inv.id }, accessToken);
    setPdfLoading(false);
    if (error || !data?.pdf_url) {
      alert(t('pdfFailed'));
      return null;
    }
    // Update local invoice state with pdf_url
    setInvoices(prev => prev.map(i => i.id === inv.id ? { ...i, pdf_url: data.pdf_url } : i));
    if (selectedInv?.id === inv.id) setSelectedInv(s => ({ ...s, pdf_url: data.pdf_url }));
    return data.pdf_url;
  }

  async function shareViaWhatsApp(inv) {
    const pdfUrl = inv.pdf_url || (await generatePdf(inv));
    if (!pdfUrl) return;
    const ph = String(inv.customer_phone || '').replace(/[^0-9]/g, '');
    if (!ph) { alert(t('noPhone')); return; }
    const prefix = ph.startsWith('91') ? '' : '91';
    const msg = buildInvoiceWhatsApp(inv, workspace, custLang, { url: pdfUrl });
    window.open('https://wa.me/' + prefix + ph + '?text=' + encodeURIComponent(msg), '_blank');
  }

  function sendWhatsApp(inv) {
    if (!inv.customer_phone) return;
    const msg = buildInvoiceWhatsApp(inv, workspace, custLang);
    const ph = inv.customer_phone.replace(/[^0-9]/g,'');
    window.open(`https://wa.me/${ph.startsWith('91')?'':91}${ph}?text=${encodeURIComponent(msg)}`, '_blank');
  }

  const { ci, subtotal, totalGst, total } = calcTotals();
  const filtered     = invoices.filter(i => filter === 'all' || i.status === filter);
  const totalPending = invoices.filter(i => !['paid','cancelled'].includes(i.status))
    .reduce((s,i) => s + (parseFloat(i.amount_due)||0), 0);

  const inp = {
    width:'100%', background:'var(--surface)', border:'1px solid var(--border)',
    borderRadius:10, padding:'10px 14px', color:'var(--text)', fontSize:14,
    outline:'none', boxSizing:'border-box', fontFamily:'inherit', minWidth:0,
  };

  return (
    <div style={{ minHeight:'100dvh', background:'var(--bg)',
      paddingTop:56, paddingBottom:'calc(52px + env(safe-area-inset-bottom,0px) + 16px)' }}>
      <BizNavbar />
      <div style={{ maxWidth:520, margin:'0 auto', padding:'20px 16px' }}>

        {/* ── LIST ── */}
        {view === 'list' && (
          <>
            <div style={{ display:'flex', justifyContent:'space-between',
              alignItems:'flex-start', marginBottom:16 }}>
              <div>
                <div style={{ fontSize:20, fontWeight:800, color:'var(--text)' }}>{t('title')}</div>
                <div style={{ fontSize:12, color:'var(--text-subtle)', marginTop:2 }}>
                  {t('subtitle')}
                </div>
              </div>
              {canDo('billing', 'create') && <button onClick={() => {
                setForm({ customer_name:'', customer_phone:'', customer_gstin:'', customer_state_code:'',
                  customer_address:'', invoice_type:'sales',
                  invoice_date: new Date().toISOString().split('T')[0],
                  due_date:'', notes:'' });
                setItems([{ ...EMPTY_ITEM }]);
                setView('create');
              }} style={{ padding:'8px 16px', borderRadius:8, border:'none',
                background:G, color:'#fff', fontSize:13, fontWeight:700,
                cursor:'pointer', fontFamily:'inherit', whiteSpace:'nowrap' }}>{t('newBtn')}</button>}
            </div>

            {totalPending > 0 && (
              <div style={{ background:'rgba(245,158,11,0.08)', border:'1px solid rgba(245,158,11,0.2)',
                borderRadius:12, padding:'12px 16px', marginBottom:12 }}>
                <div style={{ fontSize:20, fontWeight:900, color:'#f59e0b' }}>{rupee(totalPending)}</div>
                <div style={{ fontSize:11, color:'var(--text-subtle)', marginTop:2 }}>{t('outstanding')}</div>
              </div>
            )}

            <div style={{ display:'flex', gap:5, marginBottom:12, overflowX:'auto', paddingBottom:4 }}>
              {['all','draft','sent','paid','overdue'].map(f => (
                <button key={f} onClick={() => setFilter(f)}
                  style={{ padding:'4px 12px', borderRadius:20, fontSize:11, flexShrink:0,
                    background: filter===f ? `${G}18` : 'transparent',
                    border:`1px solid ${filter===f ? G : 'var(--border)'}`,
                    color: filter===f ? G : 'var(--text-muted)',
                    cursor:'pointer', fontFamily:'inherit', textTransform:'capitalize' }}>
                  {f === 'all' ? t('all') : t(`st_${f}`)}
                </button>
              ))}
            </div>

            {permsFailed && (
              <div role="alert" style={{ background:'rgba(220,38,38,0.06)', border:'1px solid rgba(220,38,38,0.25)',
                borderRadius:10, padding:'10px 12px', marginBottom:12, fontSize:13, color:'#b91c1c',
                display:'flex', gap:10, alignItems:'center', justifyContent:'space-between' }}>
                <span>{t('permsFailed')}</span>
                <button onClick={loadPerms} className="qk-btn qk-btn-sm">{t('retry')}</button>
              </div>
            )}
            {loading ? (
              <div style={{ display:'flex', justifyContent:'center', padding:40 }}>
                <div className="qk-spinner" />
              </div>
            ) : loadFailed ? (
              <div role="alert" style={{ textAlign:'center', padding:'48px 20px' }}>
                <div style={{ fontSize:14, fontWeight:700, color:'#dc2626', marginBottom:10 }}>{t('loadFailed')}</div>
                <button onClick={() => workspace && loadInvoices(workspace.id)} className="qk-btn qk-btn-sm">{t('retry')}</button>
              </div>
            ) : filtered.length === 0 ? (
              <div style={{ textAlign:'center', padding:'48px 20px' }}>
                <div style={{ fontSize:40, marginBottom:12 }}>🧾</div>
                <div style={{ fontSize:15, fontWeight:700, color:'var(--text)', marginBottom:6 }}>
                  {t('noneTitle')}
                </div>
                <div style={{ fontSize:13, color:'var(--text-muted)' }}>
                  {t('noneBody')}
                </div>
              </div>
            ) : filtered.map(inv => {
              const ss = STATUS_STYLE[inv.status]||STATUS_STYLE.draft;
              return (
                <div key={inv.id}
                  onClick={() => { setSelectedInv(inv); setView('detail'); }}
                  style={{ background:'var(--surface)', border:'1px solid var(--border)',
                    borderRadius:12, padding:'13px 14px', marginBottom:8, cursor:'pointer' }}>
                  <div style={{ display:'flex', gap:12, alignItems:'center' }}>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:700, color:'var(--text)' }}>
                        {inv.customer_name}
                      </div>
                      <div style={{ fontSize:11, color:'var(--text-subtle)' }}>
                        {inv.invoice_number} · {bizDate(inv.invoice_date, lang)}
                      </div>
                    </div>
                    <div style={{ textAlign:'right' }}>
                      <div style={{ fontSize:15, fontWeight:800, color:'var(--text)' }}>
                        {rupee(inv.total_amount)}
                      </div>
                      <span style={{ fontSize:8, fontWeight:700, padding:'2px 7px', borderRadius:999,
                        ...ss, border:`1px solid ${ss.color}30`,
                        textTransform:'uppercase', letterSpacing:'0.06em' }}>
                        {t(`st_${inv.status}`)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </>
        )}

        {/* ── CREATE ── */}
        {view === 'create' && (
          <>
            <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:18 }}>
              <button onClick={() => setView('list')}
                style={{ padding:'7px 14px', borderRadius:8, border:'1px solid var(--border)',
                  background:'transparent', color:'var(--text-muted)', fontSize:13,
                  cursor:'pointer', fontFamily:'inherit' }}>{t('back')}</button>
              <div style={{ fontSize:18, fontWeight:800, color:'var(--text)' }}>{t('newInvoice')}</div>
            </div>

            {/* Customer */}
            <div style={{ background:'var(--surface)', border:'1px solid var(--border)',
              borderRadius:14, padding:16, marginBottom:12 }}>
              <div style={{ fontSize:11, fontWeight:700, color:'var(--text-subtle)',
                textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:12 }}>
                {t('customerDetails')}
              </div>
              {[
                { label:t('custName'),    key:'customer_name',    type:'text',  ph:t('custNamePh') },
                { label:t('custPhone'),   key:'customer_phone',   type:'tel',   ph:'98765 43210' },
                { label:t('custGstin'),   key:'customer_gstin',   type:'text',  ph:'29AABCU...' },
                { label:t('custAddress'), key:'customer_address', type:'text',  ph:t('custAddressPh') },
              ].map(f => (
                <div key={f.key} style={{ marginBottom:10 }}>
                  <label style={{ fontSize:11, fontWeight:600, color:'var(--text-muted)',
                    display:'block', marginBottom:4, textTransform:'uppercase', letterSpacing:'0.05em' }}>
                    {f.label}
                  </label>
                  <input type={f.type} value={form[f.key]}
                    onChange={e => setForm(p => ({ ...p, [f.key]: e.target.value }))}
                    placeholder={f.ph} style={inp} />
                </div>
              ))}

              {/* Place of supply. Only shown when the customer has no GSTIN --
                  with a GSTIN the state is already known and asking again is
                  noise. This is the B2C case that was being taxed incorrectly:
                  an unregistered buyer in another state owes IGST, and there is
                  nothing in a free-text address we can safely read it from. */}
              {!String(form.customer_gstin || '').trim() && (
                <div style={{ marginBottom:10 }}>
                  <label style={{ fontSize:11, fontWeight:600, color:'var(--text-muted)',
                    display:'block', marginBottom:4, textTransform:'uppercase', letterSpacing:'0.05em' }}>
                    {t('custState')}
                  </label>
                  <select
                    value={form.customer_state_code || homeStateCode || ''}
                    onChange={e => setForm(p => ({ ...p, customer_state_code: e.target.value }))}
                    style={inp}>
                    {GST_STATES.map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}{code === homeStateCode ? ` ${t('yourState')}` : ''}
                      </option>
                    ))}
                  </select>
                  <p style={{ fontSize:10, color:'var(--text-subtle)', margin:'4px 0 0', lineHeight:1.5 }}>
                    {t('stateHint')}
                  </p>
                </div>
              )}

              <div style={{ display:'grid', gridTemplateColumns:'minmax(0,1fr) minmax(0,1fr)', gap:10 }}>
                <div>
                  <label style={{ fontSize:11, fontWeight:600, color:'var(--text-muted)',
                    display:'block', marginBottom:4 }}>{t('invoiceDate')}</label>
                  <input type="date" value={form.invoice_date}
                    onChange={e => setForm(p=>({...p,invoice_date:e.target.value}))} style={inp} />
                </div>
                <div>
                  <label style={{ fontSize:11, fontWeight:600, color:'var(--text-muted)',
                    display:'block', marginBottom:4 }}>{t('dueDate')}</label>
                  <input type="date" value={form.due_date}
                    onChange={e => setForm(p=>({...p,due_date:e.target.value}))} style={inp} />
                </div>
              </div>
            </div>

            {/* Line items */}
            <div style={{ background:'var(--surface)', border:'1px solid var(--border)',
              borderRadius:14, padding:16, marginBottom:12 }}>
              <div style={{ fontSize:11, fontWeight:700, color:'var(--text-subtle)',
                textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:12 }}>
                {t('lineItems')}
              </div>
              {items.map((item, idx) => (
                <div key={idx} style={{ background:'var(--surface)',
                  border:'1px solid var(--border)', borderRadius:10,
                  padding:'10px 12px', marginBottom:8 }}>
                  <input value={item.name}
                    onChange={e => {
                      const name = e.target.value;
                      const a=[...items]; a[idx]={...a[idx],name};
                      // Fill in from the stock item of the same name, never over what was typed.
                      const hit = stockItems.find(s => String(s.name||'').trim().toLowerCase() === name.trim().toLowerCase());
                      if (hit) {
                        if (!a[idx].hsn && hit.hsn_code) a[idx].hsn = cleanHsn(hit.hsn_code);
                        if (!(parseFloat(a[idx].rate) > 0) && hit.selling_price) a[idx].rate = hit.selling_price;
                        if (hit.gst_rate !== null && hit.gst_rate !== undefined && GST_RATES.includes(Number(hit.gst_rate))) a[idx].gst_rate = Number(hit.gst_rate);
                      }
                      setItems(a);
                    }}
                    placeholder={t('itemPh')}
                    list="qk-stock-items"
                    style={{ ...inp, marginBottom:8, fontSize:13 }} />
                  <input value={item.hsn || ''} inputMode="numeric" maxLength={8}
                    onChange={e => { const a=[...items]; a[idx]={...a[idx],hsn:e.target.value.replace(/[^0-9]/g,'')}; setItems(a); }}
                    placeholder={t('hsnPh')} aria-label={t('hsn')}
                    style={{ ...inp, marginBottom:8, fontSize:12,
                      borderColor: isValidHsn(item.hsn) ? 'var(--border)' : '#dc2626' }} />
                  <div style={{ display:'grid', gridTemplateColumns:'minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) auto', gap:6, alignItems:'end' }}>
                    {[
                      { label:t('qty'),  key:'qty',      type:'number' },
                      { label:t('rate'), key:'rate',     type:'number' },
                    ].map(f => (
                      <div key={f.key}>
                        <label style={{ fontSize:9, color:'var(--text-subtle)', display:'block', marginBottom:3 }}>
                          {f.label}
                        </label>
                        <input type={f.type} value={item[f.key]}
                          onChange={e => { const a=[...items]; a[idx]={...a[idx],[f.key]:e.target.value}; setItems(a); }}
                          style={{ ...inp, fontSize:12 }} />
                      </div>
                    ))}
                    <div>
                      <label style={{ fontSize:9, color:'var(--text-subtle)', display:'block', marginBottom:3 }}>
                        {t('gstPct')}
                      </label>
                      <select value={item.gst_rate}
                        onChange={e => { const a=[...items]; a[idx]={...a[idx],gst_rate:e.target.value}; setItems(a); }}
                        style={{ ...inp, fontSize:12 }}>
                        {GST_RATES.map(r => <option key={r} value={r}>{r}%</option>)}
                      </select>
                    </div>
                    <div style={{ fontSize:13, fontWeight:700, color:G, paddingBottom:8, whiteSpace:'nowrap' }}>
                      {rupee(calcItem(item).total)}
                    </div>
                  </div>
                  {items.length > 1 && (
                    <button onClick={() => setItems(items.filter((_,i)=>i!==idx))}
                      style={{ background:'none', border:'none', color:'#ef4444',
                        fontSize:11, cursor:'pointer', marginTop:4, fontFamily:'inherit' }}>
                      {t('remove')}
                    </button>
                  )}
                </div>
              ))}
              <datalist id="qk-stock-items">
                {stockItems.map(s => <option key={s.name} value={s.name} />)}
              </datalist>
              <button onClick={() => setItems([...items, { ...EMPTY_ITEM }])}
                style={{ width:'100%', padding:'8px', borderRadius:8,
                  border:'1px dashed var(--border)', background:'transparent',
                  color:'var(--text-muted)', fontSize:12, cursor:'pointer',
                  fontFamily:'inherit', marginBottom:12 }}>{t('addItem')}</button>

              {/* Totals summary */}
              <div style={{ borderTop:'1px solid var(--border)', paddingTop:12 }}>
                {[[t('subtotal'),subtotal,false],
                  ...(isInterState(workspace, form)
                    ? [['IGST',totalGst,false]]
                    : [['CGST',totalGst/2,false],['SGST',totalGst/2,false]]),
                  [t('total'),total,true]].map(([l,v,big]) => (
                  <div key={l} style={{ display:'flex', justifyContent:'space-between',
                    fontSize: big?16:13, fontWeight: big?800:500,
                    color: big?G:'var(--text-muted)', marginBottom:4,
                    borderTop: big?`2px solid ${G}`:'none',
                    paddingTop: big?8:0, marginTop: big?4:0 }}>
                    <span>{l}</span><span>{rupee(v)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div style={{ marginBottom:14 }}>
              <label style={{ fontSize:11, fontWeight:600, color:'var(--text-muted)',
                display:'block', marginBottom:4 }}>{t('notesLabel')}</label>
              <textarea value={form.notes} rows={2}
                onChange={e => setForm(p=>({...p,notes:e.target.value}))}
                placeholder={t('notesPh')}
                style={{ ...inp, resize:'vertical', lineHeight:1.5 }} />
            </div>

            <div style={{ display:'flex', gap:8 }}>
              <button onClick={saveInvoice} disabled={saving||!form.customer_name}
                style={{ flex:2, padding:'14px', borderRadius:12, border:'none',
                  background: form.customer_name ? G : 'var(--surface-hover)',
                  color: form.customer_name ? '#fff' : 'var(--text-subtle)',
                  fontSize:15, fontWeight:700,
                  cursor: form.customer_name ? 'pointer' : 'not-allowed',
                  fontFamily:'inherit' }}>
                {saving ? t('creating') : t('create')}
              </button>
              <button onClick={() => setView('list')}
                style={{ flex:1, padding:'14px', borderRadius:12,
                  border:'1px solid var(--border)', background:'transparent',
                  color:'var(--text-muted)', fontSize:14, cursor:'pointer',
                  fontFamily:'inherit' }}>{t('cancel')}</button>
            </div>
          </>
        )}

        {/* ── DETAIL ── */}
        {view === 'detail' && selectedInv && (
          <>
            <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:18 }}>
              <button onClick={() => setView('list')}
                style={{ padding:'7px 14px', borderRadius:8, border:'1px solid var(--border)',
                  background:'transparent', color:'var(--text-muted)', fontSize:13,
                  cursor:'pointer', fontFamily:'inherit' }}>{t('back')}</button>
              <div style={{ flex:1 }}>
                <div style={{ fontSize:16, fontWeight:800, color:'var(--text)' }}>
                  {selectedInv.invoice_number}
                </div>
              </div>
              {(() => { const ss = STATUS_STYLE[selectedInv.status]||STATUS_STYLE.draft; return (
                <span style={{ fontSize:9, fontWeight:700, padding:'3px 9px', borderRadius:999,
                  ...ss, border:`1px solid ${ss.color}30`, textTransform:'uppercase' }}>
                  {t(`st_${selectedInv.status}`)}
                </span>
              );})()}
            </div>

            {/* Invoice card */}
            <div style={{ background:'var(--surface)', border:`2px solid ${G}30`,
              borderRadius:16, padding:18, marginBottom:14 }}>
              <div style={{ display:'grid', gridTemplateColumns:'minmax(0,1fr) minmax(0,1fr)', gap:16, marginBottom:14 }}>
                <div>
                  <div style={{ fontSize:9, fontWeight:700, color:'var(--text-subtle)',
                    textTransform:'uppercase', marginBottom:4 }}>{t('from')}</div>
                  <div style={{ fontSize:13, fontWeight:700, color:'var(--text)' }}>{workspace?.name}</div>
                  {workspace?.gstin && (
                    <div style={{ fontSize:10, color:'var(--text-subtle)' }}>GSTIN: {workspace.gstin}</div>
                  )}
                </div>
                <div>
                  <div style={{ fontSize:9, fontWeight:700, color:'var(--text-subtle)',
                    textTransform:'uppercase', marginBottom:4 }}>{t('billTo')}</div>
                  <div style={{ fontSize:13, fontWeight:700, color:'var(--text)' }}>
                    {selectedInv.customer_name}
                  </div>
                  {selectedInv.customer_phone && (
                    <div style={{ fontSize:10, color:'var(--text-subtle)' }}>📞 {selectedInv.customer_phone}</div>
                  )}
                  {selectedInv.customer_gstin && (
                    <div style={{ fontSize:10, color:'var(--text-subtle)' }}>GSTIN: {selectedInv.customer_gstin}</div>
                  )}
                </div>
              </div>

              {/* Items */}
              <div style={{ borderTop:'1px solid var(--border)', paddingTop:12, marginBottom:12 }}>
                {(selectedInv.line_items||[]).map((item,i) => (
                  <div key={i} style={{ display:'flex', justifyContent:'space-between',
                    fontSize:12, padding:'5px 0',
                    borderBottom: i < selectedInv.line_items.length-1 ? '1px solid var(--border)' : 'none' }}>
                    <span style={{ color:'var(--text)' }}>
                      {item.name} <span style={{ color:'var(--text-subtle)' }}>×{item.qty}</span>
                    </span>
                    <span style={{ fontWeight:600, color:'var(--text)' }}>{rupee(item.total)}</span>
                  </div>
                ))}
              </div>

              {/* Totals */}
              <div style={{ background:'var(--surface)', borderRadius:10, padding:'10px 12px' }}>
                {[[t('subtotal'),selectedInv.subtotal],
                  ...((parseFloat(selectedInv.igst)||0) > 0
                    ? [['IGST',selectedInv.igst]]
                    : [['CGST',selectedInv.cgst],['SGST',selectedInv.sgst]])].map(([l,v]) => (
                  <div key={l} style={{ display:'flex', justifyContent:'space-between',
                    fontSize:12, color:'var(--text-muted)', marginBottom:4 }}>
                    <span>{l}</span><span>{rupee(v)}</span>
                  </div>
                ))}
                <div style={{ display:'flex', justifyContent:'space-between',
                  fontSize:18, fontWeight:900, color:G,
                  borderTop:`2px solid ${G}`, paddingTop:7, marginTop:4 }}>
                  <span>{t('total')}</span><span>{rupee(selectedInv.total_amount)}</span>
                </div>
              </div>

              {selectedInv.notes && (
                <div style={{ marginTop:10, fontSize:11, color:'var(--text-muted)', fontStyle:'italic' }}>
                  {t('note', { text: selectedInv.notes })}
                </div>
              )}
            </div>

            {/* The shop's UPI QR for what is still due (readiness item 5) */}
            {billAmountDue(selectedInv) > 0 && (
              showQr
                ? <div style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:14, padding:12, marginBottom:10 }}>
                    <PayQr ws={workspace} amount={billAmountDue(selectedInv)} note={selectedInv.invoice_number} />
                    <button onClick={() => setShowQr(false)} style={{ width:'100%', padding:'10px', borderRadius:10, border:'1px solid var(--border)',
                      background:'transparent', color:'var(--text-subtle)', fontSize:13, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>{t('qrHide')}</button>
                  </div>
                : <button onClick={() => setShowQr(true)} style={{ width:'100%', padding:'12px', borderRadius:10, marginBottom:8,
                    border:'none', background:'#3b82f6', color:'#fff', fontSize:14, fontWeight:800, cursor:'pointer', fontFamily:'inherit' }}>
                    {t('qrShow', { amount: rupee(billAmountDue(selectedInv)) })}
                  </button>
            )}

            {/* Actions */}
            <div style={{ display:'flex', flexWrap:'wrap', gap:8, marginBottom:10 }}>
              <button onClick={() => printInvoice(selectedInv, workspace, custLang, t('allowPopups'))}
                style={{ flex:1, padding:'12px 8px', borderRadius:10,
                  border:'1px solid var(--border)', background:'var(--surface)',
                  color:'var(--text)', fontSize:13, fontWeight:600,
                  cursor:'pointer', fontFamily:'inherit',
                  display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}>
                {t('printPdf')}
              </button>
              {selectedInv.pdf_url && (
                <a href={selectedInv.pdf_url} target="_blank" rel="noopener noreferrer"
                  style={{ display:'block', textAlign:'center', padding:'8px', borderRadius:8,
                    background:'rgba(16,185,129,0.08)', border:'1px solid rgba(16,185,129,0.2)',
                    color:'#6ee7b7', fontSize:12, textDecoration:'none', marginBottom:6 }}>
                  {t('linkActive')}
                </a>
              )}
              <button
                onClick={() => generatePdf(selectedInv)}
                disabled={pdfLoading}
                style={{ flex:1, padding:'10px 0', borderRadius:10, border:'none',
                  background: pdfLoading ? 'rgba(16,185,129,0.1)' : '#10b981',
                  color: pdfLoading ? '#6ee7b7' : '#fff',
                  fontSize:13, fontWeight:700, cursor:'pointer', fontFamily:'inherit' }}>
                {pdfLoading ? t('generating') : (selectedInv.pdf_url ? t('refreshPdf') : t('generatePdf'))}
              </button>
              <button onClick={() => shareViaWhatsApp(selectedInv)}
                disabled={!selectedInv.customer_phone}
                style={{ flex:1, padding:'12px 8px', borderRadius:10,
                  border:'1px solid rgba(37,211,102,0.3)',
                  background:'rgba(37,211,102,0.08)', color:'#25D366',
                  fontSize:13, fontWeight:600,
                  cursor: selectedInv.customer_phone ? 'pointer' : 'not-allowed',
                  fontFamily:'inherit', opacity: selectedInv.customer_phone ? 1 : 0.4,
                  display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}>
                {t('whatsapp')}
              </button>
            </div>
            {/* Shown on every cancelled sales bill, not only right after the
                cancel, so stock a cancel could not put back can be finished
                later. Repeating it never returns anything twice. */}
            {selectedInv.status === 'cancelled'
              && String(selectedInv.invoice_type || 'sales').toLowerCase() === 'sales'
              && canDo('billing', 'delete') && (
              <button onClick={async () => {
                const saved = await setBillStatus(selectedInv, 'cancelled');
                if (saved && !saved.__stockNotReturned) {
                  alert(saved.__returned > 0 ? t('stockReturnedNow') : t('stockAlreadyBack'));
                  setView('list');
                }
              }} style={{ width:'100%', padding:'12px', borderRadius:10, marginBottom:8,
                border:'1px solid rgba(220,38,38,0.3)', background:'rgba(220,38,38,0.06)',
                color:'#b91c1c', fontSize:13, fontWeight:700, cursor:'pointer', fontFamily:'inherit' }}>
                {stockRetry ? t('returnStockAgain') : t('checkStockBack')}
              </button>
            )}
            <div style={{ display:'flex', gap:8 }}>
              {selectedInv.status !== 'paid' && selectedInv.status !== 'cancelled' && canDo('billing', 'create') && (
                <button onClick={async () => {
                  const saved = await setBillStatus(selectedInv, 'paid');
                  if (saved) setSelectedInv(saved);
                }} style={{ flex:1, padding:'12px', borderRadius:10, border:'none',
                  background:G, color:'#fff', fontSize:13, fontWeight:700,
                  cursor:'pointer', fontFamily:'inherit' }}>
                  {t('markPaid')}
                </button>
              )}
              {selectedInv.status === 'draft' && canDo('billing', 'create') && (
                <button onClick={async () => {
                  const saved = await setBillStatus(selectedInv, 'sent');
                  if (saved) setSelectedInv(saved);
                }} style={{ flex:1, padding:'12px', borderRadius:10,
                  border:'1px solid rgba(59,130,246,0.3)', background:'rgba(59,130,246,0.08)',
                  color:'#60a5fa', fontSize:13, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
                  {t('markSent')}
                </button>
              )}
              {selectedInv.status !== 'cancelled' && canDo('billing', 'delete') && (
              <button onClick={async () => {
                if (!confirm(t('confirmCancel'))) return;
                const saved = await setBillStatus(selectedInv, 'cancelled');
                if (saved && !saved.__stockNotReturned) setView('list');
                else if (saved) setSelectedInv(saved);
              }} style={{ width:42, padding:'12px', borderRadius:10,
                border:'1px solid rgba(239,68,68,0.2)', background:'rgba(239,68,68,0.06)',
                color:'#ef4444', fontSize:13, cursor:'pointer', fontFamily:'inherit' }}>
                ✕
              </button>)}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
