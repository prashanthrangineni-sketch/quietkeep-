'use client';
// src/app/b/counter/page.jsx
// ─────────────────────────────────────────────────────────────────────────────
// TASK B2: Quick Counter Screen in Business (/b/counter)
// - Big picture tiles of shop top items (one tap = one sale)
// - Cash / UPI mode toggle switch
// - 10-second Undo banner with countdown
// - Offline support: saves to localStorage, syncs later with idempotency
// - Text command sale parser (English, Hindi, Telugu) with confirmation card
//   and unknown word item pickers
// - Unmatched UPI payment matching ('What was this for?')
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/lib/context/auth';
import { resolveWorkspace } from '@/lib/resolve-workspace';
import { supabase } from '@/lib/supabase';
import BizNavbar from '@/components/biz/BizNavbar';
import PendingUpiOrders from '@/components/biz/PendingUpiOrders';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { inr, billLang } from '@/lib/biz-lang';
import PayQr from '@/components/biz/PayQr';
import { buildCounterReceiptHTML, buildCounterReceiptText, receiptNumber, receiptLines } from '@/lib/biz-bill';

const G = '#10b981';
const G_DIM = 'rgba(16, 185, 129, 0.12)';
const OFFLINE_STORAGE_KEY = 'quietkeep_offline_counter_sales';
// Undone sales whose stock did not all go back yet (finished from the red bar).
const UNDO_RETRY_KEY = 'quietkeep_counter_undo_unfinished';
const SYNC_CHUNK = 200; // the most sales the server takes in one batch
const BASKET_MODE_KEY = 'quietkeep_counter_basket_mode';
const qtyBtn = { width: 30, height: 30, borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', fontSize: 16, fontWeight: 800, cursor: 'pointer', color: 'var(--text)' };
const sheetBtn = { flex: 1, padding: '12px 8px', borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', fontWeight: 800, fontSize: 13, cursor: 'pointer', color: 'var(--text)' };

// Helper emoji picker for common retail items
function getItemEmoji(name = '') {
  const n = name.toLowerCase();
  if (n.includes('chai') || n.includes('tea') || n.includes('టీ') || n.includes('चाय')) return '☕';
  if (n.includes('coffee') || n.includes('काफी') || n.includes('కాఫీ')) return '☕';
  if (n.includes('samosa') || n.includes('సమోసా') || n.includes('समोसा')) return '🥟';
  if (n.includes('biscuit') || n.includes('cookie') || n.includes('బిస్కెట్')) return '🍪';
  if (n.includes('bun') || n.includes('bread') || n.includes('बన్')) return '🍞';
  if (n.includes('milk') || n.includes('दूध') || n.includes('పాలు')) return '🥛';
  if (n.includes('water') || n.includes('నీళ్ళు') || n.includes('पानी')) return '💧';
  if (n.includes('dosa') || n.includes('దోశ') || n.includes('डोसा')) return '🥞';
  if (n.includes('idli') || n.includes('ఇడ్లీ') || n.includes('इडली')) return '⚪';
  if (n.includes('vada') || n.includes('వడ') || n.includes('वड़ा')) return '🍩';
  if (n.includes('cigarette') || n.includes('sutta') || n.includes('సిగరెట్')) return '🚬';
  if (n.includes('maggi') || n.includes('noodles') || n.includes('మ్యాగీ')) return '🍜';
  return '📦';
}

function generateUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'sale_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);
}

export default function CounterPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const matchUpiId = searchParams.get('match_upi');
  const matchUpiAmount = searchParams.get('amount');

  const { user, accessToken, loading: authLoading } = useAuth();
  const { t } = useBizLang('counter');
  const [workspace, setWorkspace] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [paymentMode, setPaymentMode] = useState('cash'); // 'cash' | 'upi'

  // Offline queue state
  const [offlineQueue, setOfflineQueue] = useState([]);
  const [isOnline, setIsOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);

  // Undo banner state (10 seconds)
  const [basketMode, setBasketModeState] = useState(false); // false: one tap = one sale
  const [basket, setBasket] = useState([]);   // [{ item, qty }]
  const [charging, setCharging] = useState(false);
  const [receipt, setReceipt] = useState(null); // the sale whose receipt is shown
  const setBasketMode = (on) => {
    setBasketModeState(on);
    try { localStorage.setItem(BASKET_MODE_KEY, on ? '1' : '0'); } catch (_) {}
  };
  useEffect(() => {
    try { setBasketModeState(localStorage.getItem(BASKET_MODE_KEY) === '1'); } catch (_) {}
  }, []);
  const [undoRetry, setUndoRetry] = useState([]); // [{ sale_id, name }]
  const pendingSalesRef = useRef(new Map()); // clientSaleId -> Promise<server sale id | null>
  const [activeUndo, setActiveUndo] = useState(null); // { saleId, item, timerId, secondsLeft, totalSeconds: 10 }
  const [undoProgress, setUndoProgress] = useState(100);

  // Text command state
  const [commandText, setCommandText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [confirmCard, setConfirmCard] = useState(null); // parsed command waiting for confirmation
  const [disambiguations, setDisambiguations] = useState({}); // { [unknownRaw]: selectedItemId }

  // Unmatched UPI banner state
  const [unmatchedCard, setUnmatchedCard] = useState(null);
  const [matchedSelectedItems, setMatchedSelectedItems] = useState([]);

  // Load offline queue from localStorage
  const loadOfflineQueue = useCallback(() => {
    try {
      const saved = localStorage.getItem(OFFLINE_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        setOfflineQueue(Array.isArray(parsed) ? parsed : []);
      }
    } catch (_) {}
  }, []);

  const saveOfflineQueue = (queue) => {
    setOfflineQueue(queue);
    try {
      localStorage.setItem(OFFLINE_STORAGE_KEY, JSON.stringify(queue));
    } catch (_) {}
  };

  const saveUndoRetry = (list) => {
    setUndoRetry(list);
    try { localStorage.setItem(UNDO_RETRY_KEY, JSON.stringify(list)); } catch (_) {}
  };
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(UNDO_RETRY_KEY) || '[]');
      if (Array.isArray(saved)) setUndoRetry(saved);
    } catch (_) {}
  }, []);

  // Ask the server to undo a sale. 'ok', 'denied' (not allowed), 'gone'
  // (never reached the server) or 'failed' (stock not all back yet).
  const sendUndo = async (body) => {
    try {
      const res = await fetch('/api/business/counter/undo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.ok !== false) return 'ok';
      if (res.status === 403) return 'denied';
      if (res.status === 404 && !body.sale_id) return 'gone';
      return 'failed';
    } catch (_) {
      return 'failed';
    }
  };

  const finishUnfinishedUndos = async (quiet = false) => {
    const left = [];
    for (const u of undoRetry) {
      const r = await sendUndo(u.sale_id ? { sale_id: u.sale_id } : { client_sale_id: u.client_sale_id });
      if (r === 'failed') left.push(u);
      else if (r === 'denied') alert(t('undoNotAllowed'));
    }
    saveUndoRetry(left);
    if (!quiet && left.some((u) => !u.check)) alert(t('undoFailed'));
    if (workspace?.id) loadCounterData(accessToken, workspace.id);
  };

  // Sync offline queue to server with idempotency
  const syncRef = useRef(null); // the offline sync in progress, if any
  const syncOfflineQueue = useCallback((token, wsId) => {
    if (syncRef.current) return syncRef.current;
    const run = (async () => {
      // Yield first, so syncRef.current is set before the finally below
      // clears it (an empty queue would otherwise leave it set for good).
      await Promise.resolve();
      try {
        const saved = localStorage.getItem(OFFLINE_STORAGE_KEY);
        if (!saved) return;
        const queue = JSON.parse(saved);
        if (!Array.isArray(queue) || queue.length === 0) return;

        setSyncing(true);
        // Sent in groups the server accepts (it takes at most 200 at once).
        // A group is cleared from the phone only when the server answered for
        // it: saved, refused one by one, or refused as "not allowed" (403).
        // Any other answer (a sign-in that expired offline, no shop found,
        // server trouble) keeps every sale queued for the next try.
        let refused = 0, notAllowed = false;
        for (let i = 0; i < queue.length; i += SYNC_CHUNK) {
          const chunk = queue.slice(i, i + SYNC_CHUNK);
          const res = await fetch('/api/business/counter', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ batch: chunk }),
          });
          if (!res.ok && res.status !== 403) break;
          // Clear only what was sent: a sale queued meanwhile stays queued.
          const sent = new Set(chunk.map((q) => q.client_sale_id));
          let now = [];
          try { now = JSON.parse(localStorage.getItem(OFFLINE_STORAGE_KEY) || '[]'); } catch (_) {}
          saveOfflineQueue((Array.isArray(now) ? now : []).filter((q) => !sent.has(q.client_sale_id)));
          if (res.status === 403) { refused += chunk.length; notAllowed = true; continue; }
          const json = await res.json().catch(() => null);
          refused += (json?.results || []).filter((r) => r && r.ok === false).length;
        }
        // Sales the server would not save are not sold: say so, and show
        // the real stock again (the screen had lowered it).
        if (refused > 0) {
          alert(notAllowed ? t('offlineNotAllowed', { n: refused }) : t('offlineRefused', { n: refused }));
          loadCounterData(token, wsId);
        }
      } catch (e) {
        console.warn('[COUNTER SYNC ERROR]', e.message);
      } finally {
        setSyncing(false);
        if (syncRef.current === run) syncRef.current = null;
      }
    })();
    syncRef.current = run;
    return run;
  }, []);

  // Monitor network status
  useEffect(() => {
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
    const handleOnline = () => {
      setIsOnline(true);
      if (accessToken && workspace?.id) syncOfflineQueue(accessToken, workspace.id);
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [accessToken, workspace?.id, syncOfflineQueue]);

  // Auth & initial data load
  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace('/biz-login');
      return;
    }

    (async () => {
      loadOfflineQueue();
      // The whole shop row: the receipt needs its name, phone, GSTIN and language.
      const ws = await resolveWorkspace(supabase, user.id, '*');
      if (ws) {
        setWorkspace(ws);
        await loadCounterData(accessToken, ws.id);
        if (navigator.onLine && accessToken) {
          syncOfflineQueue(accessToken, ws.id);
        }
      } else {
        // No shop yet: set one up. Before 7 Dec 2026 this screen showed its
        // loading circle forever, because loading only ended inside the branch above.
        router.replace('/b/onboarding');
      }
    })();
  }, [user, authLoading, accessToken]);

  // After "Received" lowers stock: fetch the tiles again without the full-screen
  // loading circle, so the counter never blanks in front of a customer.
  const refreshItemsQuietly = async () => {
    if (!accessToken) return;
    try {
      const res = await fetch('/api/business/counter', { headers: { Authorization: `Bearer ${accessToken}` } });
      const data = await res.json();
      if (data.ok && Array.isArray(data.items)) {
        // Sales still waiting on this phone are not on the server yet: keep
        // them off the tiles, as the screen showed before the refresh.
        let queued = [];
        try { queued = JSON.parse(localStorage.getItem(OFFLINE_STORAGE_KEY) || '[]'); } catch (_) {}
        const waiting = {};
        for (const sale of Array.isArray(queued) ? queued : []) {
          for (const li of sale?.items || []) {
            if (li?.item_id) waiting[li.item_id] = (waiting[li.item_id] || 0) + (Number(li.quantity) || 0);
          }
        }
        setItems(data.items.map((it) => (waiting[it.id]
          ? { ...it, current_stock: Math.max(0, Number(it.current_stock || 0) - waiting[it.id]) } : it)));
      }
    } catch (_) {}
  };

  const loadCounterData = async (token, wsId) => {
    setLoading(true);
    try {
      const res = await fetch('/api/business/counter', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.ok && Array.isArray(data.items)) {
        setItems(data.items);
      }

      // Check for unmatched UPI card if passed in URL or from API
      if (matchUpiId) {
        setUnmatchedCard({
          id: matchUpiId,
          amount: matchUpiAmount || '0',
          snippet: t('upiReceivedTap', { amount: inr(matchUpiAmount || 0) }),
        });
      } else {
        const upiRes = await fetch('/api/business/counter/unmatched-payments', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const upiData = await upiRes.json();
        if (upiData.ok && upiData.cards && upiData.cards.length > 0) {
          const first = upiData.cards[0];
          setUnmatchedCard({
            id: first.id,
            amount: first.payload?.amount || '0',
            snippet: t('upiReceivedTap', { amount: inr(first.payload?.amount || 0) }),
          });
        }
      }
    } catch (e) {
      console.error('[COUNTER LOAD ERROR]', e.message);
    } finally {
      setLoading(false);
    }
  };

  // Back online: finish any undo that could not reach the server.
  useEffect(() => {
    if (isOnline && accessToken && undoRetry.length) finishUnfinishedUndos(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, accessToken, undoRetry.length]);

  // Undo Timer countdown effect
  useEffect(() => {
    if (!activeUndo) return;
    const interval = setInterval(() => {
      setActiveUndo((prev) => {
        if (!prev) return null;
        const nextSeconds = prev.secondsLeft - 0.1;
        if (nextSeconds <= 0) {
          return null; // timer expired, sale stays permanent
        }
        setUndoProgress((nextSeconds / prev.totalSeconds) * 100);
        return { ...prev, secondsLeft: nextSeconds };
      });
    }, 100);

    return () => clearInterval(interval);
  }, [activeUndo]);

  // Add a sale to the offline queue (read fresh, so nothing queued meanwhile is lost).
  const queueOffline = (payload) => {
    let q = [];
    try { q = JSON.parse(localStorage.getItem(OFFLINE_STORAGE_KEY) || '[]'); } catch (_) {}
    saveOfflineQueue([...(Array.isArray(q) ? q : []), payload]);
  };

  // Record one sale (one tap or a whole basket): lower the stock on screen,
  // show Undo, then send it. A sale the server refuses is put back on screen
  // and the reason shown; a network failure keeps it queued for later.
  // lines: [{ item, qty }]. Returns the sale (for the receipt) or null.
  const submitSale = async (lines, source = 'counter') => {
    const clientSaleId = generateUuid();
    const saleItems = lines.map(({ item, qty }) => ({
      item_id: item.id, name: item.name, quantity: qty, unit_price: Number(item.selling_price || 0),
    }));
    const total = Math.round(saleItems.reduce((a, i) => a + i.quantity * i.unit_price, 0) * 100) / 100;
    const salePayload = {
      client_sale_id: clientSaleId,
      items: saleItems,
      payment_mode: paymentMode,
      total_amount: total,
      source,
      created_at: new Date().toISOString(),
    };
    // What the screen actually took off each tile (it never shows below 0),
    // so a refused sale puts back exactly that and no more.
    const taken = {};
    for (const l of lines) {
      const shown = Number(items.find((it) => it.id === l.item.id)?.current_stock || 0);
      taken[l.item.id] = (taken[l.item.id] || 0) + Math.max(0, Math.min(l.qty, shown - (taken[l.item.id] || 0)));
    }
    const moveLocal = (sign) => setItems((prev) => prev.map((it) => {
      if (!(it.id in taken)) return it;
      const next = Number(it.current_stock || 0) + sign * taken[it.id];
      return { ...it, current_stock: Math.max(0, next) };
    }));

    moveLocal(-1);
    setActiveUndo({
      clientSaleId, lines, price: total, paymentMode,
      sale: salePayload, secondsLeft: 10, totalSeconds: 10,
    });
    setUndoProgress(100);

    if (!isOnline) {
      queueOffline(salePayload);
      return salePayload;
    }

    // Undo may be tapped before this answer arrives; it waits for it.
    let settle;
    pendingSalesRef.current.set(clientSaleId, new Promise((r) => { settle = r; }));
    try {
      const res = await fetch('/api/business/counter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify(salePayload),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.sale) {
        settle(json.sale.id || null);
        if (json.sale.id) {
          setActiveUndo((prev) => (prev && prev.clientSaleId === clientSaleId ? { ...prev, serverSaleId: json.sale.id } : prev));
        }
        if (json.stock?.error) alert(t('stockNotUpdated'));
        return { ...salePayload, ...json.sale };
      }
      if (res.status >= 400 && res.status < 500) {
        // Refused (not allowed, or something wrong in the sale): not recorded.
        settle(null);
        moveLocal(1);
        setActiveUndo((prev) => (prev && prev.clientSaleId === clientSaleId ? null : prev));
        alert(res.status === 403 ? t('saleNotAllowed') : t('saleFailed', { reason: json?.error || res.status }));
        return null;
      }
      // Server trouble: keep it and send it again later (the server records
      // each sale once, by the phone's sale id).
      queueOffline(salePayload);
      settle(null);
      return salePayload;
    } catch (err) {
      queueOffline(salePayload);
      settle(null);
      return salePayload;
    } finally {
      setTimeout(() => pendingSalesRef.current.delete(clientSaleId), 60000);
    }
  };

  // Basket mode: taps add to the basket; Charge records it as one sale.
  const addToBasket = (item, delta = 1) => {
    setBasket((prev) => {
      const found = prev.find((l) => l.item.id === item.id);
      if (!found) return delta > 0 ? [...prev, { item, qty: delta }] : prev;
      const qty = found.qty + delta;
      return qty <= 0 ? prev.filter((l) => l.item.id !== item.id) : prev.map((l) => (l.item.id === item.id ? { ...l, qty } : l));
    });
  };
  const basketTotal = basket.reduce((a, l) => a + l.qty * Number(l.item.selling_price || 0), 0);
  const basketCount = basket.reduce((a, l) => a + l.qty, 0);

  const chargeBasket = async () => {
    if (!basket.length || charging) return;
    setCharging(true);
    const lines = basket;
    setBasket([]);
    const sale = await submitSale(lines, 'counter');
    setCharging(false);
    if (sale) setReceipt(sale);
    else {
      // Refused: give the basket back, keeping anything tapped meanwhile.
      setBasket((now) => {
        const merged = lines.map((l) => ({ ...l }));
        for (const n of now) {
          const m = merged.find((x) => x.item.id === n.item.id);
          if (m) m.qty += n.qty; else merged.push(n);
        }
        return merged;
      });
    }
  };

  // One Tap = One Sale (or add to the basket)
  const handleTileTap = async (item) => {
    if (!workspace) return;

    // If in unmatched UPI matching mode, add to matched list
    if (unmatchedCard) {
      setMatchedSelectedItems((prev) => {
        const existing = prev.find((i) => i.id === item.id);
        if (existing) {
          return prev.map((i) => (i.id === item.id ? { ...i, quantity: i.quantity + 1 } : i));
        }
        return [...prev, { ...item, quantity: 1 }];
      });
      return;
    }

    if (basketMode) { addToBasket(item, 1); return; }
    await submitSale([{ item, qty: 1 }], 'counter');
  };

  const printReceipt = (sale) => {
    const w = window.open('', '_blank', 'width=420,height=720');
    if (!w) { alert(t('allowPopups')); return; }
    w.document.write(buildCounterReceiptHTML(sale, workspace, billLang(workspace?.customer_languages)));
    w.document.close();
    w.onload = () => { w.focus(); w.print(); };
  };
  const shareReceipt = (sale) => {
    const msg = buildCounterReceiptText(sale, workspace, billLang(workspace?.customer_languages));
    window.open('https://wa.me/?text=' + encodeURIComponent(msg), '_blank');
  };

  // Trigger Undo
  const handleUndo = async () => {
    if (!activeUndo) return;
    const { clientSaleId, lines } = activeUndo;
    let { serverSaleId } = activeUndo;
    setActiveUndo(null);

    // If the sale is still on its way to the server, wait for it first.
    const pending = pendingSalesRef.current.get(clientSaleId);
    if (!serverSaleId && pending) serverSaleId = await pending;
    // If offline sales are being sent right now, let that finish first, so
    // the undo cannot reach the server before the sale it undoes.
    if (syncRef.current) await syncRef.current;

    // Not sent yet (offline): dropping it from the queue is the undo.
    let queue = [];
    try { queue = JSON.parse(localStorage.getItem(OFFLINE_STORAGE_KEY) || '[]'); } catch (_) {}
    const inQueue = Array.isArray(queue) && queue.some((s) => s.client_sale_id === clientSaleId);
    if (inQueue) saveOfflineQueue(queue.filter((s) => s.client_sale_id !== clientSaleId));

    // Restore stock locally
    setItems((prev) => prev.map((it) => {
      const line = lines.find((l) => l.item.id === it.id);
      return line ? { ...it, current_stock: Number(it.current_stock || 0) + line.qty } : it;
    }));
    const undoName = lines.map((l) => l.item.name).join(', ');
    if (receipt && receipt.client_sale_id === clientSaleId) setReceipt(null);

    // Even a sale that looked unsent may have reached the server (its reply
    // lost), so the server is always told, by its id or the phone's own id.
    const body = serverSaleId ? { sale_id: serverSaleId } : { client_sale_id: clientSaleId };
    if (!isOnline) {
      // Finished automatically when back online. A sale that was only in the
      // offline queue is just checked (nothing to show: it never left).
      saveUndoRetry([...undoRetry, { ...body, name: undoName, ...(inQueue ? { check: true } : {}) }]);
      if (!inQueue) alert(t('undoFailed'));
      return;
    }

    const result = await sendUndo(body);
    if (result === 'ok' || result === 'gone') {
      // Show the server's stock (quietly, no spinner): the screen never shows
      // below 0, so adding the undone amount back on screen could overshoot.
      refreshItemsQuietly();
      return;
    }
    if (result === 'denied') {
      alert(t('undoNotAllowed'));
    } else {
      // Kept on screen (red bar, also after leaving the page) until finished.
      saveUndoRetry([...undoRetry, { ...body, name: undoName }]);
      alert(t('undoFailed'));
    }
    if (workspace?.id) loadCounterData(accessToken, workspace.id);
  };

  // Text Command Parse
  const handleParseCommand = async (e) => {
    if (e) e.preventDefault();
    if (!commandText.trim()) return;

    setParsing(true);
    try {
      const res = await fetch('/api/business/counter/parse', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ command: commandText }),
      });
      const data = await res.json();
      if (data.ok) {
        setConfirmCard(data);
        setDisambiguations({});
      }
    } catch (err) {
      alert(t('parseError'));
    } finally {
      setParsing(false);
    }
  };

  // Confirm Text Command Sale
  const handleConfirmTextSale = async () => {
    if (!confirmCard) return;

    // Resolve any unknown items from disambiguation picker
    const resolvedItems = [];
    for (const item of confirmCard.items) {
      if (item.matched) {
        resolvedItems.push(item);
      } else {
        const pickedId = disambiguations[item.raw_name];
        if (pickedId) {
          const matchedShopItem = items.find((si) => si.id === pickedId);
          if (matchedShopItem) {
            resolvedItems.push({
              item_id: matchedShopItem.id,
              name: matchedShopItem.name,
              quantity: item.quantity,
              unit_price: Number(matchedShopItem.selling_price || 0),
              total_price: item.quantity * Number(matchedShopItem.selling_price || 0),
            });
          }
        }
      }
    }

    if (resolvedItems.length === 0) {
      alert(t('pickValid'));
      return;
    }

    const total = resolvedItems.reduce((acc, i) => acc + (i.total_price || 0), 0);
    const clientSaleId = generateUuid();
    const payload = {
      client_sale_id: clientSaleId,
      items: resolvedItems,
      payment_mode: confirmCard.payment_mode || paymentMode,
      total_amount: total,
      source: 'text_command',
      created_at: new Date().toISOString(),
    };

    // Save offline or online. A refused sale is shown, not dropped quietly.
    if (!isOnline) {
      queueOffline(payload);
    } else {
      try {
        const res = await fetch('/api/business/counter', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify(payload),
        });
        const json = await res.json().catch(() => null);
        if (res.status >= 400 && res.status < 500) {
          alert(res.status === 403 ? t('saleNotAllowed') : t('saleFailed', { reason: json?.error || res.status }));
          return;
        }
        if (!res.ok) queueOffline(payload);
        else if (json?.stock?.error) alert(t('stockNotUpdated'));
      } catch (_) {
        queueOffline(payload);
      }
    }

    // Refresh inventory
    loadCounterData(accessToken, workspace.id);
    setConfirmCard(null);
    setCommandText('');
  };

  // Resolve Unmatched UPI Payment
  const handleResolveUnmatchedUpi = async (action) => {
    if (!unmatchedCard) return;
    try {
      await fetch('/api/business/counter/unmatched-payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          approval_id: unmatchedCard.id,
          action,
          items: matchedSelectedItems,
        }),
      });
      setUnmatchedCard(null);
      setMatchedSelectedItems([]);
      loadCounterData(accessToken, workspace.id);
    } catch (e) {
      alert(t('upiUpdateError'));
    }
  };

  if (loading) {
    return (
      <div style={{ minHeight: '100dvh', background: 'var(--bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div className="qk-spinner" />
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)', paddingTop: 56, paddingBottom: 120, color: 'var(--text)' }}>
      <BizNavbar />

      <div style={{ maxWidth: 600, margin: '0 auto', padding: '16px' }}>
        {/* Header Bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div>
            <h1 style={{ fontSize: 20, fontWeight: 800, margin: 0, letterSpacing: '-0.5px' }}>
              {t('title')}
            </h1>
            <p style={{ fontSize: 12, color: 'var(--text-subtle)', margin: '2px 0 0 0' }}>
              {t('subtitle')}
            </p>
          </div>

          {/* Offline / Online indicator & sync button */}
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {!isOnline ? (
              <span style={{ fontSize: 11, background: '#ef4444', color: '#fff', padding: '3px 8px', borderRadius: 12, fontWeight: 700 }}>
                {t('offline')}
              </span>
            ) : offlineQueue.length > 0 ? (
              <button
                onClick={() => syncOfflineQueue(accessToken, workspace.id)}
                disabled={syncing}
                className="qk-btn qk-btn-sm"
                style={{ background: '#f59e0b', color: '#000', fontSize: 11, padding: '4px 8px', border: 'none', fontWeight: 700 }}>
                {syncing ? t('syncing') : t('sync', { n: offlineQueue.length })}
              </button>
            ) : (
              <span style={{ fontSize: 11, background: G_DIM, color: G, padding: '3px 8px', borderRadius: 12, fontWeight: 700 }}>
                {t('online')}
              </span>
            )}
          </div>
        </div>

        {/* Option A: orders paid to the shop's UPI, waiting for "Received" */}
        <PendingUpiOrders
          accessToken={accessToken}
          onSettled={refreshItemsQuietly}
        />

        {/* Unmatched UPI Card Banner (What was this for?) */}
        {unmatchedCard && (
          <div className="qk-card" style={{ marginBottom: 16, border: '1.5px solid #f59e0b', background: 'rgba(245, 158, 11, 0.08)', padding: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 800, color: '#d97706', marginBottom: 4 }}>
                  {t('unmatchedTitle', { amount: inr(unmatchedCard.amount) })}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text)' }}>
                  {unmatchedCard.snippet}
                </div>
              </div>
              <button
                onClick={() => handleResolveUnmatchedUpi('skip')}
                className="qk-btn qk-btn-sm"
                style={{ background: 'transparent', border: '1px solid var(--border)', fontSize: 11, padding: '2px 8px' }}>
                {t('skip')}
              </button>
            </div>

            {matchedSelectedItems.length > 0 && (
              <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px dashed rgba(245, 158, 11, 0.3)' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text)' }}>
                  {t('selectedItems')}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                  {matchedSelectedItems.map((mi) => (
                    <span key={mi.id} style={{ fontSize: 11, background: 'var(--surface)', padding: '2px 8px', borderRadius: 6, border: '1px solid var(--border)' }}>
                      {mi.quantity}× {mi.name}
                    </span>
                  ))}
                </div>
                <button
                  onClick={() => handleResolveUnmatchedUpi('pick_items')}
                  className="qk-btn qk-btn-sm"
                  style={{ marginTop: 8, background: G, color: '#fff', border: 'none', width: '100%', fontWeight: 700 }}>
                  {t('confirmItems')}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Text Command Sale Bar */}
        <div className="qk-card" style={{ marginBottom: 16, padding: '10px 12px' }}>
          <form onSubmit={handleParseCommand} style={{ display: 'flex', gap: 6 }}>
            <input
              type="text"
              value={commandText}
              onChange={(e) => setCommandText(e.target.value)}
              placeholder={t('commandPh')}
              className="qk-input"
              style={{ fontSize: 13, flex: 1 }}
            />
            <button
              type="submit"
              disabled={parsing || !commandText.trim()}
              className="qk-btn qk-btn-sm"
              style={{ background: G, color: '#fff', border: 'none', fontWeight: 700, padding: '0 14px' }}>
              {parsing ? '…' : t('parse')}
            </button>
          </form>

          {/* Text Command Confirmation Card */}
          {confirmCard && (
            <div style={{ marginTop: 12, padding: 12, background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 800, color: G }}>
                  {t('confirmSale')}
                </span>
                <span style={{ fontSize: 11, background: confirmCard.payment_mode === 'upi' ? '#3b82f6' : G, color: '#fff', padding: '2px 8px', borderRadius: 10, fontWeight: 700, textTransform: 'uppercase' }}>
                  {confirmCard.payment_mode === 'upi' ? t('upi') : t('cash')}
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
                {confirmCard.items.map((it, idx) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                    <span>
                      {it.quantity}× {it.name}
                      {it.is_made_on_spot && <span style={{ fontSize: 10, color: '#f59e0b', marginLeft: 4 }}>{t('madeFresh')}</span>}
                    </span>
                    {it.matched ? (
                      <span style={{ fontWeight: 700 }}>{inr(it.total_price)}</span>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ color: '#ef4444', fontSize: 11 }}>{t('unknown')}</span>
                        <select
                          className="qk-input"
                          style={{ fontSize: 11, padding: '2px 4px' }}
                          value={disambiguations[it.raw_name] || ''}
                          onChange={(e) =>
                            setDisambiguations({ ...disambiguations, [it.raw_name]: e.target.value })
                          }>
                          <option value="">{t('pickItem')}</option>
                          {items.map((si) => (
                            <option key={si.id} value={si.id}>
                              {si.name} ({inr(si.selling_price || 0)})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, borderTop: '1px solid var(--border)', marginBottom: 10 }}>
                <span style={{ fontSize: 12, fontWeight: 700 }}>{t('total')}</span>
                <span style={{ fontSize: 16, fontWeight: 800, color: G }}>
                  {inr(confirmCard.total_amount)}
                </span>
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={handleConfirmTextSale}
                  className="qk-btn qk-btn-sm"
                  style={{ flex: 1, background: G, color: '#fff', border: 'none', fontWeight: 700 }}>
                  {t('recordSale')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmCard(null)}
                  className="qk-btn qk-btn-sm"
                  style={{ background: 'transparent', border: '1px solid var(--border)' }}>
                  {t('cancel')}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* One tap = one sale, or fill a basket and charge once */}
        <div style={{ display: 'flex', background: 'var(--surface)', padding: 4, borderRadius: 10, border: '1px solid var(--border)', marginBottom: 8 }}>
          {[[false, t('modeQuick')], [true, t('modeBasket')]].map(([on, label]) => (
            <button key={String(on)} type="button" onClick={() => setBasketMode(on)} aria-pressed={basketMode === on}
              style={{ flex: 1, padding: '9px 0', borderRadius: 8, border: 'none', fontWeight: 800, fontSize: 13, cursor: 'pointer',
                background: basketMode === on ? '#0f172a' : 'transparent', color: basketMode === on ? '#fff' : 'var(--text-subtle)' }}>
              {label}
            </button>
          ))}
        </div>
        {basketMode && basket.length === 0 && (
          <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginBottom: 8 }}>{t('basketHint')}</div>
        )}

        {/* Payment Mode Switch (Cash vs UPI) */}
        <div style={{ display: 'flex', background: 'var(--surface)', padding: 4, borderRadius: 10, border: '1px solid var(--border)', marginBottom: 16 }}>
          <button
            type="button"
            onClick={() => setPaymentMode('cash')}
            style={{
              flex: 1,
              padding: '10px 0',
              borderRadius: 8,
              border: 'none',
              fontWeight: 800,
              fontSize: 14,
              cursor: 'pointer',
              background: paymentMode === 'cash' ? G : 'transparent',
              color: paymentMode === 'cash' ? '#fff' : 'var(--text-subtle)',
              transition: 'all 0.15s ease',
            }}>
            {t('cashMode')}
          </button>
          <button
            type="button"
            onClick={() => setPaymentMode('upi')}
            style={{
              flex: 1,
              padding: '10px 0',
              borderRadius: 8,
              border: 'none',
              fontWeight: 800,
              fontSize: 14,
              cursor: 'pointer',
              background: paymentMode === 'upi' ? '#3b82f6' : 'transparent',
              color: paymentMode === 'upi' ? '#fff' : 'var(--text-subtle)',
              transition: 'all 0.15s ease',
            }}>
            {t('upiMode')}
          </button>
        </div>

        {/* An empty shop used to show a blank screen here. */}
        {items.length === 0 && (
          <div style={{ textAlign: 'center', padding: '36px 16px' }}>
            <div style={{ fontSize: 36, marginBottom: 8 }}>📦</div>
            <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--text)', marginBottom: 4 }}>{t('noItemsTitle')}</div>
            <div style={{ fontSize: 13, color: 'var(--text-subtle)', lineHeight: 1.6, marginBottom: 14 }}>{t('noItemsBody')}</div>
            <a href="/b/inventory" style={{ display: 'inline-block', padding: '10px 18px', borderRadius: 10, background: G, color: '#fff', fontWeight: 700, fontSize: 13, textDecoration: 'none' }}>{t('addItems')}</a>
          </div>
        )}

        {/* Big Picture Tiles Grid */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 12 }}>
          {items.map((item) => {
            const stock = Number(item.current_stock || 0);
            const isOutOfStock = !item.is_made_on_spot && stock <= 0;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleTileTap(item)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'var(--surface)',
                  border: `1.5px solid ${isOutOfStock ? 'rgba(239, 68, 68, 0.3)' : 'var(--border)'}`,
                  borderRadius: 14,
                  padding: '16px 10px',
                  cursor: 'pointer',
                  textAlign: 'center',
                  position: 'relative',
                  userSelect: 'none',
                  WebkitTapHighlightColor: 'transparent',
                  opacity: isOutOfStock ? 0.6 : 1,
                  boxShadow: '0 2px 6px rgba(0,0,0,0.04)',
                }}>
                {basketMode && basket.find((l) => l.item.id === item.id) && (
                  <span style={{ position: 'absolute', top: 6, right: 6, minWidth: 22, height: 22, borderRadius: 11, background: G, color: '#fff', fontSize: 12, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 6px' }}>
                    {basket.find((l) => l.item.id === item.id).qty}
                  </span>
                )}
                {/* Item Image or Emoji */}
                {item.image_url ? (
                  <img
                    src={item.image_url}
                    alt={item.name}
                    style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 8, marginBottom: 8 }}
                  />
                ) : (
                  <div style={{ fontSize: 36, marginBottom: 6 }}>
                    {getItemEmoji(item.name)}
                  </div>
                )}

                {/* Name */}
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', lineHeight: 1.2, marginBottom: 4 }}>
                  {item.name}
                </div>

                {/* Price */}
                <div style={{ fontSize: 14, fontWeight: 800, color: G }}>
                  {inr(item.selling_price || 0)}
                </div>

                {/* Stock or Recipe badge */}
                <div style={{ marginTop: 4 }}>
                  {item.is_made_on_spot ? (
                    <span style={{ fontSize: 10, background: 'rgba(245, 158, 11, 0.15)', color: '#d97706', padding: '2px 6px', borderRadius: 4, fontWeight: 700 }}>
                      {t('fresh')}
                    </span>
                  ) : (
                    <span style={{ fontSize: 10, background: isOutOfStock ? 'rgba(239,68,68,0.1)' : 'rgba(16,185,129,0.1)', color: isOutOfStock ? '#ef4444' : G, padding: '2px 6px', borderRadius: 4, fontWeight: 700 }}>
                      {t('left', { n: stock })}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Undone sales whose stock is not all back yet */}
      {undoRetry.some((u) => !u.check) && (
        <div style={{ position: 'fixed', top: 72, left: 16, right: 16, maxWidth: 500, margin: '0 auto', zIndex: 1001,
          background: '#fef2f2', border: '1px solid #fca5a5', color: '#b91c1c', borderRadius: 12, padding: '10px 14px',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, fontSize: 13, fontWeight: 600 }}>
          <span>{t('undoUnfinished', { n: undoRetry.filter((u) => !u.check).length })}</span>
          <button onClick={() => finishUnfinishedUndos()}
            style={{ border: 'none', background: '#b91c1c', color: '#fff', borderRadius: 8, padding: '8px 12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
            {t('finishUndo')}
          </button>
        </div>
      )}

      {/* Basket: what is being sold, and Charge */}
      {basketMode && basket.length > 0 && (
        <div style={{ position: 'fixed', bottom: activeUndo ? 104 : 24, left: 16, right: 16, maxWidth: 500, margin: '0 auto', zIndex: 999,
          background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, boxShadow: '0 10px 25px rgba(0,0,0,0.18)', padding: 12 }}>
          <div style={{ maxHeight: '32vh', overflowY: 'auto', marginBottom: 8 }}>
            {basket.map((l) => (
              <div key={l.item.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', fontSize: 13 }}>
                <span style={{ flex: 1, fontWeight: 700, color: 'var(--text)', overflowWrap: 'anywhere' }}>{l.item.name}</span>
                <button type="button" aria-label="-" onClick={() => addToBasket(l.item, -1)} style={qtyBtn}>−</button>
                <span style={{ minWidth: 22, textAlign: 'center', fontWeight: 800 }}>{l.qty}</span>
                <button type="button" aria-label="+" onClick={() => addToBasket(l.item, 1)} style={qtyBtn}>+</button>
                <span style={{ minWidth: 64, textAlign: 'right', color: 'var(--text-subtle)' }}>{inr(l.qty * Number(l.item.selling_price || 0))}</span>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={() => setBasket([])}
              style={{ padding: '12px 14px', borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-subtle)', fontWeight: 700, cursor: 'pointer' }}>
              {t('clearBasket')}
            </button>
            <button type="button" onClick={chargeBasket} disabled={charging}
              style={{ flex: 1, padding: '12px 14px', borderRadius: 10, border: 'none', background: paymentMode === 'upi' ? '#3b82f6' : G, color: '#fff', fontWeight: 800, fontSize: 15, cursor: charging ? 'wait' : 'pointer' }}>
              {t('charge', { n: basketCount, amount: inr(basketTotal), mode: paymentMode === 'upi' ? t('upi') : t('cash') })}
            </button>
          </div>
        </div>
      )}

      {/* Receipt for the sale just made */}
      {receipt && (
        <div role="dialog" aria-modal="true" onClick={() => setReceipt(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', zIndex: 1100, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
          <div onClick={(e) => e.stopPropagation()}
            style={{ background: 'var(--surface)', color: 'var(--text)', width: '100%', maxWidth: 500, borderRadius: '16px 16px 0 0', padding: 18, maxHeight: '85vh', overflowY: 'auto' }}>
            <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 2 }}>{t('receiptTitle', { n: receiptNumber(receipt) })}</div>
            <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginBottom: 10 }}>{receipt.payment_mode === 'upi' ? t('upi') : t('cash')}</div>
            {receipt.payment_mode === 'upi' && (
              <PayQr ws={workspace} amount={receipt.total_amount} note={t('receiptTitle', { n: receiptNumber(receipt) })} />
            )}
            {receiptLines(receipt).map((l, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, padding: '4px 0', borderBottom: '1px dotted var(--border)' }}>
                <span style={{ overflowWrap: 'anywhere' }}>{l.qty} × {l.name}</span><span>{inr(l.amount)}</span>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 17, fontWeight: 800, marginTop: 8 }}>
              <span>{t('total')}</span><span>{inr(receipt.total_amount)}</span>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button type="button" onClick={() => printReceipt(receipt)} style={sheetBtn}>{t('print')}</button>
              <button type="button" onClick={() => shareReceipt(receipt)} style={{ ...sheetBtn, background: '#25D366', color: '#fff', border: 'none' }}>{t('whatsapp')}</button>
              <button type="button" onClick={() => setReceipt(null)} style={sheetBtn}>{t('close')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Floating 10-Second Undo Banner */}
      {activeUndo && (
        <div
          style={{
            position: 'fixed',
            bottom: 24,
            left: 16,
            right: 16,
            maxWidth: 500,
            margin: '0 auto',
            background: '#1e293b',
            color: '#fff',
            borderRadius: 12,
            boxShadow: '0 10px 25px rgba(0,0,0,0.3)',
            zIndex: 1000,
            overflow: 'hidden',
          }}>
          <div style={{ padding: '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>
                {(activeUndo.lines.length === 1 && activeUndo.lines[0].qty === 1)
                  ? t('sold', { name: activeUndo.lines[0].item.name, amount: inr(activeUndo.price), mode: activeUndo.paymentMode === 'upi' ? t('upi') : t('cash') })
                  : t('soldBasket', { n: activeUndo.lines.reduce((a, l) => a + l.qty, 0), amount: inr(activeUndo.price), mode: activeUndo.paymentMode === 'upi' ? t('upi') : t('cash') })}
              </div>
              <div style={{ fontSize: 11, color: '#94a3b8' }}>
                {t('undoHint', { s: Math.ceil(activeUndo.secondsLeft) })}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              onClick={() => setReceipt(activeUndo.sale)}
              style={{ background: 'transparent', color: '#fff', border: '1px solid #475569', padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
              {activeUndo.paymentMode === 'upi' ? t('qrReceipt') : t('receipt')}
            </button>
            <button
              type="button"
              onClick={handleUndo}
              style={{
                background: '#ef4444',
                color: '#fff',
                border: 'none',
                padding: '6px 14px',
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 800,
                cursor: 'pointer',
              }}>
              {t('undo', { s: Math.ceil(activeUndo.secondsLeft) })}
            </button>
            </div>
          </div>

          {/* Progress bar countdown */}
          <div
            style={{
              height: 4,
              background: G,
              width: `${undoProgress}%`,
              transition: 'width 0.1s linear',
            }}
          />
        </div>
      )}
    </div>
  );
}
