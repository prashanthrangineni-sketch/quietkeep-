'use client';
import { useRouter } from 'next/navigation';
import { resolveWorkspace } from '@/lib/resolve-workspace';
import { useAuth } from '@/lib/context/auth';
// src/app/b/attendance/page.jsx — Attendance with geo check-in

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import BizNavbar from '@/components/biz/BizNavbar';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { apiPost } from '@/lib/safeFetch';
const G = '#10b981';

function fmtDate(d) { return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); }

export default function AttendancePage() {
  const router = useRouter();
  const { user, accessToken, loading: authLoading } = useAuth();
  const { t } = useBizLang('attendance');
  const shown = (prefix, v) => { const k = `${prefix}_${v}`; const s = t(k); return s === k ? (v || '') : s; };
  const [workspace, setWorkspace] = useState(null);
  const [members, setMembers] = useState([]);
  const [logs, setLogs] = useState({});
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(null);
  const [geoLoading, setGeoLoading] = useState(null);

  useEffect(() => {
    if (authLoading) return; // wait for auth context to resolve
    if (!user) { router.replace('/biz-login'); return; }
    (async () => {
            const ws = await resolveWorkspace(supabase, user?.id, 'id,name');
            if (!ws) {
              // No shop yet: set one up (this screen used to show its loading circle forever).
              setLoading(false);
              router.replace('/b/onboarding');
              return;
            }
            setWorkspace(ws);
            loadData(ws.id, date);
    })();
  }, [user, authLoading]);

  const loadData = useCallback(async (wsId, d) => {
    setLoading(true);
    const [membersRes, logsRes] = await Promise.all([
      supabase.from('business_members').select('id,name,role,department,daily_wage').eq('workspace_id', wsId).eq('status', 'active').order('name'),
      supabase.from('attendance_logs').select('*').eq('workspace_id', wsId).eq('log_date', d),
    ]);
    setMembers(membersRes.data || []);
    const logMap = {};
    (logsRes.data || []).forEach(l => { logMap[l.member_id] = l; });
    setLogs(logMap);
    setLoading(false);
  }, []);

  // Saves through /api/business/attendance, which checks this person may
  // mark attendance (it used to write the table straight from the phone, with
  // no permission check and no word if the save failed).
  async function saveAttendance(row) {
    const { error, status } = await apiPost('/api/business/attendance', row, accessToken);
    if (error) { alert(status === 403 ? t('noAccess') : t('saveFailed')); return false; }
    return true;
  }

  async function markAttendance(memberId, status) {
    if (!workspace) return false;
    setSaving(memberId);
    const ok = await saveAttendance({ member_id: memberId, log_date: date, status });
    if (ok) setLogs(prev => ({ ...prev, [memberId]: { ...(prev[memberId] || {}), member_id: memberId, status } }));
    setSaving(null);
    return ok;
  }

  async function geoCheckIn(memberId) {
    setGeoLoading(memberId);
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const ok = await saveAttendance({
        member_id: memberId, log_date: date,
        status: 'present', check_in: new Date().toISOString(),
        check_in_lat: pos.coords.latitude, check_in_lng: pos.coords.longitude, geo_verified: true,
      });
      if (ok) setLogs(prev => ({ ...prev, [memberId]: { ...(prev[memberId] || {}), status: 'present', geo_verified: true } }));
      setGeoLoading(null);
    }, () => { setGeoLoading(null); alert(t('noLocation')); });
  }

  const STATUS_OPTS = [
    { v: 'present', l: t('s_present'), color: G },
    { v: 'absent', l: t('s_absent'), color: '#ef4444' },
    { v: 'half_day', l: t('s_half_day'), color: '#f59e0b' },
    { v: 'late', l: t('s_late'), color: '#f59e0b' },
    { v: 'leave', l: t('s_leave'), color: '#6366f1' },
  ];

  const presentCount = Object.values(logs).filter(l => l.status === 'present').length;
  const absentCount = Object.values(logs).filter(l => l.status === 'absent').length;

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)', paddingTop: 56, paddingBottom: 'calc(52px + env(safe-area-inset-bottom,0px) + 16px)' }}>
      <BizNavbar />
      <div style={{ maxWidth: 480, margin: '0 auto', padding: '20px 16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
          <div style={{ minWidth: 0 }}>
            <h1 className="qk-h1">{t('title')}</h1>
            <p className="qk-desc">{t('subtitle')}</p>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <a href="/b/team" style={{ fontSize: 11, color: G, textDecoration: 'none', background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.3)', padding: '6px 10px', borderRadius: 7, fontWeight: 600 }}>{t('addEmployee')}</a>
            <input type="date" value={date} onChange={e => { setDate(e.target.value); workspace && loadData(workspace.id, e.target.value); }}
            className="qk-input" style={{ width: 'auto', fontSize: 12, padding: '6px 10px' }} />
          </div>
        </div>

        {/* Summary */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, marginBottom: 16 }}>
          {[
            { label: t('present'), value: presentCount, color: G },
            { label: t('absent'), value: absentCount, color: '#ef4444' },
            { label: t('total'), value: members.length, color: 'var(--primary)' },
          ].map(s => (
            <div key={s.label} className="qk-card" style={{ padding: '12px', textAlign: 'center' }}>
              <div style={{ fontSize: 22, fontWeight: 800, color: s.color }}>{s.value}</div>
              <div style={{ fontSize: 10, color: 'var(--text-subtle)', textTransform: 'uppercase' }}>{s.label}</div>
            </div>
          ))}
        </div>

        {/* What the round buttons mean, spelled out in the chosen language. */}
        <div style={{ fontSize: 11, color: 'var(--text-subtle)', lineHeight: 1.6, marginBottom: 10 }}>
          {STATUS_OPTS.map(s => `${s.l} = ${t(`full_${s.v}`)}`).join(' · ')}
        </div>

        {/* Mark all present */}
        <button onClick={async () => { for (const m of members) { if (!(await markAttendance(m.id, 'present'))) break; } }}
          className="qk-btn qk-btn-sm" style={{ width: '100%', justifyContent: 'center', background: `rgba(16,185,129,0.1)`, border: `1px solid ${G}40`, color: G, marginBottom: 14 }}>
          {t('markAll')}
        </button>

        {loading ? <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><div className="qk-spinner" /></div> : (
          members.length === 0 ? (
            <div className="qk-empty">
              <div className="qk-empty-icon">👥</div>
              <div className="qk-empty-title">{t('noneTitle')}</div>
              <div className="qk-empty-sub">{t('noneBody')}</div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {members.map(m => {
                const log = logs[m.id];
                const currentStatus = log?.status;
                return (
                  <div key={m.id} className="qk-card" style={{ padding: '13px 14px', display: 'flex', flexWrap: 'wrap', gap: '8px 12px', alignItems: 'center' }}>
                    <div style={{ width: 36, height: 36, borderRadius: '50%', background: currentStatus === 'present' ? `rgba(16,185,129,0.15)` : currentStatus === 'absent' ? 'rgba(239,68,68,0.1)' : 'var(--surface-hover)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 700, color: currentStatus === 'present' ? G : currentStatus === 'absent' ? '#ef4444' : 'var(--text-subtle)', flexShrink: 0 }}>
                      {m.name[0].toUpperCase()}
                    </div>
                    <div style={{ flex: '1 1 120px', minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 2 }}>{m.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-subtle)' }}>{m.designation || shown('role', m.role)}{m.department ? ` · ${shown('dept', m.department)}` : ''}</div>
                      {log?.geo_verified && <div style={{ fontSize: 10, color: G, marginTop: 2 }}>{t('geoVerified')}</div>}
                    </div>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center' , marginLeft: 'auto', flexShrink: 0 }}>
                      {STATUS_OPTS.map(s => (
                        <button key={s.v} onClick={() => markAttendance(m.id, s.v)} disabled={saving === m.id} title={t(`full_${s.v}`)} aria-label={t(`full_${s.v}`)}
                          style={{
                            width: 28, height: 28, borderRadius: '50%', border: `1.5px solid ${currentStatus === s.v ? s.color : 'var(--border)'}`,
                            background: currentStatus === s.v ? `${s.color}20` : 'transparent',
                            color: currentStatus === s.v ? s.color : 'var(--text-subtle)',
                            fontSize: 10, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                            transition: 'all 0.15s',
                          }}>
                          {saving === m.id ? '...' : s.l}
                        </button>
                      ))}
                      <button onClick={() => geoCheckIn(m.id)} disabled={geoLoading === m.id}
                        style={{ width: 28, height: 28, borderRadius: '50%', border: '1.5px solid var(--border)', background: 'transparent', fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                        title={t('geoTitle')}>
                        {geoLoading === m.id ? '⏳' : '📍'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        )}
      </div>
    </div>
  );
}
