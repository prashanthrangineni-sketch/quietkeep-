'use client';
/**
 * src/components/BiometricGate.jsx — App-level biometric gate (CARD 51)
 *
 * App lock rules:
 *   • Locks on cold start (if biometric_enabled)
 *   • Locks after app has been in background for > 5 minutes (App 'appStateChange')
 *   • Opt-in, default OFF
 *   • Web/PWA: renders children immediately (no prompt, no block)
 *   • If plugin is missing at runtime, falls back safely so app still opens
 */

import { useEffect, useState, useCallback, useRef, createElement, Fragment } from 'react';
import { usePathname } from 'next/navigation';
import { triggerSOS, nativeSosAvailable } from '@/lib/sos';
import { lockLayout } from '@/lib/lock-layout';
import { isEmergencyCountdownActive } from '@/lib/emergency-active';

// SAFETY RULE (10 Dec 2026): SOS never waits for a fingerprint. The lock and
// "Verifying…" screens below cover the whole app, Aaria dock and Emergency
// screen included, so they carry their own SOS button. On the phone it starts
// the same native countdown + SMS as everywhere else (SosCountdownActivity,
// which needs no unlock). On a build without the native SOS, or if the native
// SOS fails to start, it offers 112 (opens the dialler with 112 filled in).
function SosOnLock() {
  const [note, setNote] = useState('');
  const [offer112, setOffer112] = useState(false);
  const [native, setNative] = useState(false);
  // Known only in the browser; read after the first paint so the server and
  // the phone render the same thing first.
  useEffect(() => { setNative(nativeSosAvailable()); }, []);
  async function go() {
    const r = await triggerSOS('lock_screen');
    if (r.path === 'native' && r.started) { setNote('SOS started. Ten seconds to cancel.'); return; }
    if (r.path === 'native' && r.reason === 'already_running') { setNote('SOS is already running.'); return; }
    setNote('SOS could not start. Call 112.');
    setOffer112(true);
  }
  const red = { background: '#dc2626', color: '#fff', border: 'none', borderRadius: 999, fontWeight: 800, cursor: 'pointer', textDecoration: 'none' };
  return (
    <div data-testid="sos-on-lock" style={{ position: 'absolute', left: 0, right: 0, bottom: 'calc(28px + env(safe-area-inset-bottom, 0px))', zIndex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
      {native && !offer112 && (
        <button onClick={go} aria-label="SOS" style={{ ...red, padding: '14px 40px', fontSize: 18, letterSpacing: 1 }}>
          SOS
        </button>
      )}
      {(!native || offer112) && (
        <a href="tel:112" style={{ ...red, padding: '14px 32px', fontSize: 16 }}>
          SOS · Call 112
        </a>
      )}
      {note && <div role="status" style={{ fontSize: 13, color: 'var(--foreground, var(--text))' }}>{note}</div>}
    </div>
  );
}

// Public marketing pages hold no personal data, so they render straight away while
// the gate is still checking. Without this, the server-rendered HTML of these pages
// is only the "Verifying…" screen, so anyone reading the page without running
// JavaScript (search engines, program reviewers) sees an empty page. A locked app
// (status 'locked') still shows the lock screen on every page.
// The sign-in pages hold no personal data either, and they carry the
// signed-out SOS button, which must be in the server HTML too.
const PUBLIC_PATHS = ['/', '/about', '/pricing', '/contact', '/privacy', '/terms', '/refunds', '/trust', '/guides', '/login', '/biz-login'];
function isPublicPath(pathname) {
  if (!pathname) return false;
  return PUBLIC_PATHS.some((p) => pathname === p || (p !== '/' && pathname.startsWith(`${p}/`)));
}
const BACKGROUND_LOCK_MS = 5 * 60 * 1000; // 5 minutes

export default function BiometricGate({ children }) {
  const [status, setStatus] = useState('checking'); // checking | unlocked | locked
  // Once the app has been shown, re-locking must not unmount it: unmounting
  // stops the Ride crash watch and Drive's ride guard (and any crash
  // countdown) without telling anyone. So the app always sits in the SAME
  // wrapper (React keeps it mounted only if the structure never changes),
  // shown when unlocked and hidden + inert under the lock screen. Before the
  // app has been shown once (cold start, locked) it is not mounted at all.
  const shownOnce = useRef(false);
  const pathname = usePathname();
  const backgroundTimeRef = useRef(null);

  const runGate = useCallback(async ({ ask = false } = {}) => {
    try {
      const { checkBiometricGate, getBiometricEnabled, isBiometricEnabled } = await import('@/lib/biometricLock');
      const enabled = typeof getBiometricEnabled === 'function' ? await getBiometricEnabled() : isBiometricEnabled();
      if (!enabled) {
        setStatus('unlocked');
        return;
      }
      // Opened on the Emergency screen (an SOS link, or a reload there): the
      // fingerprint prompt must not cover it. Unlocked within the last few
      // minutes (the same time the app stays open in the background): show
      // the Emergency screen. Otherwise the lock screen, which has its own
      // SOS button needing no fingerprint; "Try Again" asks for it.
      if (!ask && typeof window !== 'undefined' && /^\/emergency\/?$/.test(window.location.pathname)) {
        let recent = false;
        try {
          const { wasUnlockedRecently } = await import('@/lib/biometricLock');
          recent = typeof wasUnlockedRecently === 'function' && await wasUnlockedRecently(BACKGROUND_LOCK_MS);
        } catch { recent = false; }
        setStatus(recent ? 'unlocked' : 'locked');
        return;
      }
      const allowed = await checkBiometricGate();
      if (allowed) {
        try {
          const { markBiometricVerified } = await import('@/lib/trustState');
          markBiometricVerified();
        } catch {}
      }
      setStatus(allowed ? 'unlocked' : 'locked');
    } catch (e) {
      // QuietKeep must never break: if the plugin is missing at runtime, the app must still open
      console.warn('[BiometricGate] runtime fallback:', e);
      setStatus('unlocked');
    }
  }, []);

  useEffect(() => {
    // Web/PWA: skip biometric check entirely — render children immediately.
    if (typeof window !== 'undefined' && !window.Capacitor?.isNativePlatform?.()) {
      setStatus('unlocked');
      return;
    }

    // Cold start check
    runGate();

    // App state listener via Capacitor App plugin (appStateChange)
    let appStateHandle = null;

    import('@capacitor/app')
      .then(({ App }) => {
        return App.addListener('appStateChange', async ({ isActive }) => {
          if (!isActive) {
            // App went to background
            backgroundTimeRef.current = Date.now();
          } else {
            // App resumed to foreground
            if (backgroundTimeRef.current) {
              const elapsed = Date.now() - backgroundTimeRef.current;
              backgroundTimeRef.current = null;
              if (elapsed >= BACKGROUND_LOCK_MS) {
                const { getBiometricEnabled, isBiometricEnabled } = await import('@/lib/biometricLock');
                const enabled = typeof getBiometricEnabled === 'function' ? await getBiometricEnabled() : isBiometricEnabled();
                if (enabled) {
                  // A crash countdown is on screen: lock, but do NOT put the
                  // fingerprint prompt over it. The countdown stays on top of
                  // the lock screen; "Try Again" unlocks afterwards.
                  if (isEmergencyCountdownActive()) { setStatus('locked'); return; }
                  setStatus('checking');
                  runGate();
                }
              }
            }
          }
        });
      })
      .then(handle => {
        appStateHandle = handle;
      })
      .catch(() => {
        // Fallback to visibilitychange if @capacitor/app is not available
        function onVisibilityChange() {
          if (document.visibilityState === 'hidden') {
            backgroundTimeRef.current = Date.now();
          } else if (document.visibilityState === 'visible') {
            if (backgroundTimeRef.current) {
              const elapsed = Date.now() - backgroundTimeRef.current;
              backgroundTimeRef.current = null;
              if (elapsed >= BACKGROUND_LOCK_MS) {
                if (isEmergencyCountdownActive()) { setStatus('locked'); return; }
                runGate();
              }
            }
          }
        }
        document.addEventListener('visibilitychange', onVisibilityChange);
      });

    return () => {
      if (appStateHandle && typeof appStateHandle.remove === 'function') {
        appStateHandle.remove();
      }
    };
  }, [runGate]);

  // Checking: render minimal loading state
  let screen = null;
  if (status === 'checking' && !isPublicPath(pathname)) {
    screen = (
      <div style={{
        position: 'fixed', inset: 0, zIndex: 99990, // over app toasts (9999), under the crash alert (99999)
        background: 'var(--background, var(--bg))',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <div style={{ textAlign: 'center', color: 'var(--muted, #64748b)' }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>🔐</div>
          <div style={{ fontSize: 13 }}>Verifying…</div>
        </div>
        <SosOnLock />
      </div>
    );
  }

  // Locked: show lock screen with retry button
  else if (status === 'locked') {
    screen = (
      <div style={{
        position: 'fixed', inset: 0, zIndex: 99990, // over app toasts (9999), under the crash alert (99999)
        background: 'var(--background, var(--bg))',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        flexDirection: 'column', gap: 16,
      }}>
        <div style={{ fontSize: 48 }}>👆</div>
        <p style={{ color: 'var(--foreground, var(--text))', fontSize: 18, fontWeight: 600 }}>
          QuietKeep is Locked
        </p>
        <p style={{ color: 'var(--muted, #64748b)', fontSize: 13, textAlign: 'center', maxWidth: 260 }}>
          Use your fingerprint or device PIN to unlock
        </p>
        <button
          onClick={() => runGate({ ask: true })}
          style={{
            background: 'var(--accent, #6366f1)', color: '#fff',
            border: 'none', borderRadius: 10, padding: '12px 28px',
            fontSize: 14, fontWeight: 600, cursor: 'pointer', marginTop: 8,
          }}
        >
          Try Again
        </button>
        <SosOnLock />
      </div>
    );
  }

  if (!screen) shownOnce.current = true;
  return lockLayout({ createElement, Fragment }, { children, screen, shownOnce: shownOnce.current });
}
