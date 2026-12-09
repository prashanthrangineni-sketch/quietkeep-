'use client';
/**
 * DailyBriefCard — collapsible daily brief summary on dashboard.
 * Shows: today's reminders (and the next one), open keeps, festival.
 *
 * RV-QK-1 (10 Dec 2026), three things this card got wrong:
 *  1. "N reminders" counted EVERY active reminder, next week's included,
 *     under a heading that says Today. It now counts today's only, and
 *     names the next one by its clean title.
 *  2. The lock was decided once, from the first tier the dashboard had,
 *     which is always 'free' before the profile loads. On Tue/Thu/Sat/Sun
 *     a Pro or beta user saw "Mon/Wed/Fri only - Upgrade" and it never went
 *     away. The lock now follows tier and isBeta as they arrive.
 *  3. English only. The words are now in the person's display language.
 */
import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { supabase } from '@/lib/supabase';
import { checkDailyBriefAccess } from '@/lib/usage-gate';
import { reminderTitle } from '@/lib/reminder-title';

function todayBounds(now = new Date()) {
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const end = new Date(start); end.setDate(end.getDate() + 1);
  return { start: start.toISOString(), end: end.toISOString() };
}

function timeOf(iso) {
  try { return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); }
  catch { return ''; }
}

export default function DailyBriefCard({ userId, tier, isBeta }) {
  const t = useTranslations('dailyBrief');
  const [brief, setBrief] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [festival, setFestival] = useState(null);
  const locked = !checkDailyBriefAccess({ tier, isBeta }).allowed;

  useEffect(() => {
    if (!userId) return;
    loadBrief();
  }, [userId]);

  async function loadBrief() {
    try {
      // Check today's festival
      const today = new Date().toISOString().split('T')[0];
      const { data: events } = await supabase
        .from('calendar_events')
        .select('title, event_type, tradition')
        .eq('event_date', today)
        .in('event_type', ['festival', 'national_holiday', 'religious'])
        .limit(1);
      if (events?.length) setFestival(events[0]);

      // Today's reminders only: from local midnight to the next one.
      const { start, end } = todayBounds();
      const { data: rems } = await supabase.from('reminders')
        .select('id, reminder_text, scheduled_for')
        .eq('user_id', userId).eq('is_active', true)
        .gte('scheduled_for', start).lt('scheduled_for', end)
        .order('scheduled_for', { ascending: true })
        .limit(50);
      const list = rems || [];
      const nowMs = Date.now();
      const next = list.find((r) => new Date(r.scheduled_for).getTime() >= nowMs) || null;

      const { count: keepCount } = await supabase.from('keeps')
        .select('id', { count: 'exact', head: true })
        // Archived keeps are not open work. The dashboard tiles above this
        // card filter the same way; two counts on one screen that disagree
        // about what they are counting is worse than either being wrong alone.
        .eq('user_id', userId).eq('status', 'open').is('archived_at', null);
      setBrief({
        reminders: list.length,
        next: next ? { title: reminderTitle(next.reminder_text), at: timeOf(next.scheduled_for) } : null,
        openKeeps: keepCount || 0,
      });
    } catch {}
  }

  if (!brief && !locked) return null;

  if (locked) {
    return (
      <div style={{ marginBottom: 16 }}>
        <div style={{
          padding: '14px 16px', borderRadius: 14,
          background: 'var(--surface)', border: '1px solid var(--border)',
          opacity: 0.7, position: 'relative', overflow: 'hidden',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span style={{ fontSize: 18 }}>📋</span>
            <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>{t('card')}</span>
            <span style={{ fontSize: 10, fontWeight: 700, color: '#f59e0b', background: 'rgba(245,158,11,0.15)', padding: '2px 8px', borderRadius: 6 }}>{t('freeDaysOnly')}</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10 }}>{t('freeDaysNote')}</div>
          <a href="/subscription?plan=personal" style={{
            display: 'inline-block', padding: '8px 16px', borderRadius: 8,
            background: '#6366f1', color: '#fff', fontSize: 12, fontWeight: 600,
            textDecoration: 'none',
          }}>{t('upgradeDaily')}</a>
        </div>
      </div>
    );
  }

  return (
    <div style={{ marginBottom: 16 }}>
      <div
        onClick={() => setExpanded(!expanded)}
        style={{
          padding: '14px 16px', borderRadius: 14, cursor: 'pointer',
          background: 'var(--surface)', border: '1px solid var(--border)',
          transition: 'all 0.2s',
        }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 18 }}>📋</span>
            <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>{t('card')}</span>
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-subtle)', transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}>▼</span>
        </div>

        {/* Quick stats always visible */}
        <div style={{ display: 'flex', gap: 12, marginTop: 10 }}>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>⏰ {brief.reminders ? t('remindersToday', { count: brief.reminders }) : t('nothingToday')}</span>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>📝 {t('openKeeps', { count: brief.openKeeps })}</span>
        </div>
        {brief.next && (
          <div style={{ marginTop: 8, fontSize: 13, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            <span style={{ color: 'var(--text-subtle)', fontSize: 11, fontWeight: 700, marginRight: 6 }}>{t('nextUp')} · {brief.next.at}</span>
            {brief.next.title}
          </div>
        )}

        {/* Festival highlight */}
        {festival && (
          <div style={{
            marginTop: 10, padding: '8px 12px', borderRadius: 8,
            background: 'rgba(245,158,11,0.08)',
            border: '1px solid rgba(245,158,11,0.15)',
            fontSize: 12, color: '#f59e0b', fontWeight: 600,
          }}>
            🎉 {festival.title}
            {festival.tradition && <span style={{ fontWeight: 400, color: 'var(--text-muted)', marginLeft: 6 }}>({festival.tradition})</span>}
          </div>
        )}

        {/* Expanded content */}
        {expanded && (
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <a href="/daily-brief" style={{
              display: 'block', padding: '10px 14px', borderRadius: 8,
              background: 'rgba(99,102,241,0.08)', border: '1px solid rgba(99,102,241,0.2)',
              color: 'var(--primary)', fontSize: 13, fontWeight: 600,
              textDecoration: 'none', textAlign: 'center',
            }}>
              {t('openFull')}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
