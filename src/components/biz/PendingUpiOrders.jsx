'use client';
// src/components/biz/PendingUpiOrders.jsx
// ─────────────────────────────────────────────────────────────────────────────
// Shop payments, option A: "UPI orders waiting".
//
// A customer who paid the shop's own UPI ID from the shop page (/s/[shop])
// and tapped "I have paid" appears here. The shopkeeper checks their payment
// app and taps one button:
//   Received      the order is completed and stock is lowered
//   Not received  the order is closed, stock is not touched
//
// Shown on the Counter and Dashboard screens. It draws nothing at all when no
// order is waiting, and a failed refresh never disturbs the screen around it.
// The list refreshes by itself every 15 seconds while the screen is visible,
// and the phone buzzes once when a new order arrives.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useRef, useState } from 'react';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { inr } from '@/lib/biz-lang';
import { orderCard, shopOrderWords, minutesSince } from '@/lib/shop-orders';
import { creditsFromAlerts, mergeCredits, recentMoney, paymentAlertWords } from '@/lib/payment-alerts';

// D10-B: payment-app alerts the phone kept (PaymentNotificationListener.java).
// Only in the Android app; on the web this is null and nothing changes.
function perception() {
  try { return typeof window !== 'undefined' ? window.Capacitor?.Plugins?.Perception || null : null; }
  catch { return null; }
}
// v2 (10 Dec): lines kept under older, looser rules are not shown again.
const CREDITS_KEY = 'qk_biz_payment_credits_v2';
function readKeptCredits() {
  try { return JSON.parse(localStorage.getItem(CREDITS_KEY) || '[]'); } catch { return []; }
}
const G = '#10b981';
const REFRESH_MS = 15000;

export default function PendingUpiOrders({ accessToken, onSettled }) {
  // The Business app language (More > Language), the same one every other
  // Business screen follows. Before 7 Dec 2026 this panel followed the Aaria
  // voice language instead, so it could be the only Telugu thing on an English screen.
  const { lang } = useBizLang('common');
  const w = shopOrderWords(lang);
  const pw = paymentAlertWords(lang);
  const [credits, setCredits] = useState([]);
  const [alertsOn, setAlertsOn] = useState(null);   // null = not the Android app

  const [orders, setOrders] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [note, setNote] = useState(null);       // { kind: 'ok' | 'error', text }
  const knownIds = useRef(new Set());
  const firstLoad = useRef(true);

  // D10-B: pick up money-in alerts the phone kept since the last look.
  // They are matched on this screen only; nothing is sent anywhere.
  const takeAlerts = useCallback(async () => {
    const p = perception();
    if (!p) return;
    try {
      if (typeof p.takePaymentAlerts !== 'function') return;
      // Ask whether alerts are on BEFORE taking them: taking empties the
      // phone's list, so nothing may fail after it.
      let on = true;
      try {
        if (typeof p.isNotificationListenerEnabled === 'function') {
          const st = await p.isNotificationListenerEnabled();
          on = Boolean(st?.enabled);
        }
      } catch { }
      setAlertsOn(on);
      // What the phone already kept shows even if taking new alerts fails.
      setCredits(mergeCredits(readKeptCredits(), []));
      const res = await p.takePaymentAlerts();
      const fresh = creditsFromAlerts(res?.alerts || []);
      const all = mergeCredits(readKeptCredits(), fresh);
      try { localStorage.setItem(CREDITS_KEY, JSON.stringify(all)); } catch { }
      setCredits(all);
    } catch {
      // An app build from before D10-B has no takePaymentAlerts: show no line.
    }
  }, []);

  const load = useCallback(async () => {
    if (!accessToken) return;
    takeAlerts();
    try {
      const res = await fetch('/api/business/orders?status=pending', {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
      });
      if (!res.ok) return;   // keep what is on screen; the next refresh tries again
      const json = await res.json();
      const cards = (Array.isArray(json?.data) ? json.data : []).map(orderCard).filter((c) => c.id);
      const fresh = cards.some((c) => !knownIds.current.has(c.id));
      knownIds.current = new Set(cards.map((c) => c.id));
      if (fresh && !firstLoad.current) {
        try { navigator.vibrate?.([80, 60, 80]); } catch { }
      }
      firstLoad.current = false;
      setOrders(cards);
    } catch { /* offline: leave the list as it is */ }
  }, [accessToken, takeAlerts]);

  useEffect(() => {
    if (!accessToken) return undefined;
    load();
    const tick = () => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') load(); };
    const timer = setInterval(tick, REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [accessToken, load]);

  // A result line clears itself, so it never sits over the counter all day.
  useEffect(() => {
    if (!note) return undefined;
    const t = setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(t);
  }, [note]);

  const settle = async (card, action) => {
    if (busyId) return;
    if (action === 'not_received' && typeof window !== 'undefined' && !window.confirm(w.confirmNotReceived)) return;
    setBusyId(card.id);
    setNote(null);
    try {
      const res = await fetch('/api/business/orders/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ sale_id: card.id, action }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || 'failed');
      setOrders((list) => list.filter((o) => o.id !== card.id));
      knownIds.current.delete(card.id);
      setNote({
        kind: 'ok',
        text: json.already_confirmed ? w.alreadyDone : (action === 'received' ? w.doneReceived : w.doneNotReceived),
      });
      try { onSettled?.(json); } catch { }
    } catch {
      setNote({ kind: 'error', text: w.failed });
    } finally {
      setBusyId(null);
    }
  };

  if (orders.length === 0 && !note) return null;

  const money = recentMoney(credits);

  return (
    <div data-testid="pending-upi-orders" style={{ marginBottom: 16 }}>
      {orders.length > 0 && (
        <div className="qk-card" style={{ border: `1.5px solid ${G}`, background: 'rgba(16, 185, 129, 0.07)', padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--text)' }}>{w.heading}</span>
            <span style={{ background: '#ef4444', color: '#fff', borderRadius: 10, padding: '1px 7px', fontSize: 11, fontWeight: 800 }}>
              {orders.length}
            </span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginBottom: 10 }}>{w.hint}</div>

          {alertsOn === false && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text)', background: 'rgba(59,130,246,0.08)', border: '1px solid rgba(59,130,246,0.25)', borderRadius: 8, padding: '8px 10px', marginBottom: 8 }}>
              <span style={{ flex: 1, lineHeight: 1.4 }}>{pw.turnOnText}</span>
              <button
                onClick={() => { try { perception()?.openNotificationListenerSettings?.(); } catch { } }}
                className="qk-btn"
                style={{ flexShrink: 0, background: '#3b82f6', color: '#fff', border: 'none', fontWeight: 700, fontSize: 12, padding: '6px 10px', borderRadius: 8 }}>
                {pw.turnOn}
              </button>
            </div>
          )}

          {alertsOn === true && (
            <div data-testid="money-seen" style={{ fontSize: 12, color: 'var(--text)', background: 'rgba(16,185,129,0.06)', border: '1px solid rgba(16,185,129,0.3)', borderRadius: 8, padding: '8px 10px', marginBottom: 8 }}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>{pw.heading}</div>
              {money.length === 0 && <div style={{ color: 'var(--text-subtle)' }}>{pw.none}</div>}
              {money.map((c) => (
                <div key={c.key} style={{ padding: '3px 0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <b>{inr(c.amount, c.amount % 1 ? { decimals: 2 } : undefined)}</b> · {c.party}
                    </span>
                    <span style={{ flexShrink: 0, color: 'var(--text-subtle)' }}>{pw.line(c.appName, c.at, lang)}</span>
                  </div>
                  {c.said && (
                    <div data-testid="alert-said" style={{ fontSize: 11, color: 'var(--text-subtle)', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere' }}>
                      “{c.said}”
                    </div>
                  )}
                </div>
              ))}
              {money.length > 0 && <div style={{ color: 'var(--text-subtle)', marginTop: 4 }}>{pw.note}</div>}
            </div>
          )}

          {orders.map((card) => (
            <div key={card.id} style={{ borderTop: '1px dashed rgba(16, 185, 129, 0.35)', paddingTop: 10, marginTop: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--text)' }}>
                  {inr(card.total, card.total % 1 ? { decimals: 2 } : undefined)}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-subtle)', textAlign: 'right' }}>
                  {w.minutesAgo(minutesSince(card.createdAt))}
                  <div style={{ fontFamily: 'monospace' }}>{w.ref} {card.ref}</div>
                </div>
              </div>

              {card.customerTotal !== null && card.customerTotal !== card.total && (
                <div style={{ fontSize: 12, fontWeight: 700, color: '#d97706', marginTop: 2 }}>
                  {w.customerSaw} {inr(card.customerTotal)}
                </div>
              )}

              {(card.customerName || card.customerPhone) && (
                <div style={{ fontSize: 12, color: 'var(--text)', marginTop: 4 }}>
                  {w.customer}: {[card.customerName, card.customerPhone].filter(Boolean).join(' · ')}
                </div>
              )}

              <div style={{ fontSize: 13, color: 'var(--text)', marginTop: 6, lineHeight: 1.5 }}>
                {card.lines.map((li, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span>{li.quantity} × {li.name}</span>
                    <span style={{ color: 'var(--text-subtle)' }}>{inr(li.price * li.quantity)}</span>
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                <button
                  onClick={() => settle(card, 'received')}
                  disabled={busyId !== null}
                  className="qk-btn"
                  style={{ flex: '2 1 150px', whiteSpace: 'normal', background: G, color: '#fff', border: 'none', fontWeight: 800, fontSize: 15, padding: '12px 10px', borderRadius: 10, opacity: busyId !== null ? 0.6 : 1 }}>
                  {busyId === card.id ? w.saving : `✓ ${w.received}`}
                </button>
                <button
                  onClick={() => settle(card, 'not_received')}
                  disabled={busyId !== null}
                  className="qk-btn"
                  style={{ flex: '1 1 100px', whiteSpace: 'normal', background: 'transparent', color: '#ef4444', border: '1px solid #ef4444', fontWeight: 700, fontSize: 13, padding: '12px 8px', borderRadius: 10, opacity: busyId !== null ? 0.6 : 1 }}>
                  {w.notReceived}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {note && (
        <div
          role="status"
          onClick={() => setNote(null)}
          style={{
            marginTop: orders.length > 0 ? 8 : 0, fontSize: 13, fontWeight: 600, padding: '8px 12px', borderRadius: 10,
            color: note.kind === 'ok' ? '#047857' : '#b91c1c',
            background: note.kind === 'ok' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.10)',
          }}>
          {note.text}
        </div>
      )}
    </div>
  );
}
