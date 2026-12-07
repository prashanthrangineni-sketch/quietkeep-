'use client';
// src/app/biz-login/page.jsx — Business Login with Welcome Intro & (◕‿◕) Brand Orb
// Primary Auth: Phone Number SMS OTP via MSG91
// Secondary Auth: Email + Password / Beta Code / Magic Link

import { useState, useRef, useEffect } from 'react';
import { getAppType } from '@/lib/app-type';
import Link from 'next/link';
import { supabase as _supabaseSingleton } from '@/lib/supabase';
import { routeAfterBusinessLogin } from '@/lib/biz-after-login';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { BIZ_FONT_STACK, BIZ_LANGS, BIZ_LANG_NAMES } from '@/lib/biz-lang';

const BETA_OTP_LEN = 8;
const SMS_OTP_LEN = 6;
const G = '#10b981';
const G2 = '#059669';

function getClient() {
  return _supabaseSingleton;
}

/**
 * The destination middleware asked for, if any. Without this an invite link
 * (/b/join?token=...) is lost the moment the invitee is bounced to sign in.
 */
function pendingNext() {
  if (typeof window === 'undefined') return '/b/dashboard';
  const n = new URLSearchParams(window.location.search).get('next');
  if (!n) return '/b/dashboard';
  let v = n;
  try { v = decodeURIComponent(n); } catch { /* use as-is */ }
  return (v.startsWith('/') && !v.startsWith('//')) ? v : '/b/dashboard';
}

function setBusinessMode() {
  document.cookie = 'qk_app_mode=business; path=/; max-age=2592000; SameSite=Lax';
}

function SmileyOrb({ size = 36, bg1 = G, bg2 = G2 }) {
  return (
    <div style={{
      width: size, height: size, borderRadius: Math.round(size * 0.28),
      background: `linear-gradient(135deg, ${bg1}, ${bg2})`,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      boxShadow: `0 4px 14px rgba(16,185,129,0.35)`, flexShrink: 0
    }}>
      <svg width={Math.round(size * 0.72)} height={Math.round(size * 0.72)} viewBox="0 0 100 100" aria-hidden="true">
        <ellipse cx="35" cy="42" rx="8.5" ry="12" fill="#ffffff" />
        <ellipse cx="65" cy="42" rx="8.5" ry="12" fill="#ffffff" />
        <path d="M 32 58 Q 50 74 68 58" fill="none" stroke="#ffffff" strokeWidth="7.5" strokeLinecap="round" />
      </svg>
    </div>
  );
}

export default function BizLoginPage() {
  const { t, lang, setLang } = useBizLang('login');
  const [isNativeApp, setIsNativeApp] = useState(false);

  useEffect(() => {
    setIsNativeApp(
      typeof window !== 'undefined' &&
      window.Capacitor &&
      window.Capacitor.isNativePlatform &&
      window.Capacitor.isNativePlatform()
    );
    if (!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID) {
      console.error('Google client ID (NEXT_PUBLIC_GOOGLE_CLIENT_ID) is not configured. Google Sign-In button is hidden.');
    }
  }, []);

  const [phone, setPhone] = useState('');
  const [smsOtp, setSmsOtp] = useState(Array(SMS_OTP_LEN).fill(''));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [step, setStep] = useState('welcome'); // 'welcome' | 'phone' | 'phone_otp' | 'email' | 'password' | 'signup' | 'forgot' | 'otp' | 'sent' | 'reset_sent'
  const [otp, setOtp] = useState(Array(BETA_OTP_LEN).fill(''));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [isBeta, setIsBeta] = useState(false);
  const refs = useRef([]);
  const smsRefs = useRef([]);
  const otpTokenRef = useRef('');

  // ── MSG91 Phone SMS OTP (Business) ─────────────────────────────────────────
  async function handleSendSmsOtp() {
    const clean = phone.replace(/\D/g, '');
    if (clean.length < 10) {
      setError(t('eMobile'));
      return;
    }
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: clean, type: 'business' }),
      });
      const data = await res.json();
      setLoading(false);

      if (!res.ok || data.error) {
        setError(data.error || t('eSendOtp'));
        return;
      }

      otpTokenRef.current = data.otpToken || '';
      setStep('phone_otp');
      setTimeout(() => smsRefs.current[0]?.focus(), 120);
    } catch (err) {
      setLoading(false);
      setError(t('eNetwork'));
    }
  }

  async function handleVerifySmsOtp(otpArr) {
    const clean = phone.replace(/\D/g, '');
    const code = (otpArr || smsOtp).join('');
    if (code.length !== SMS_OTP_LEN) {
      setError(t('eOtpDigits', { n: SMS_OTP_LEN }));
      return;
    }

    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: clean, otp: code, otpToken: otpTokenRef.current }),
      });
      const data = await res.json();
      setLoading(false);

      if (!res.ok || data.error || !data.session) {
        setError(data.error || t('eOtpWrong'));
        setSmsOtp(Array(SMS_OTP_LEN).fill(''));
        setTimeout(() => smsRefs.current[0]?.focus(), 100);
        return;
      }

      await getClient().auth.setSession({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });

      setBusinessMode();
      window.location.href = await routeAfterBusinessLogin(getClient(), data.session);
    } catch (err) {
      setLoading(false);
      setError(t('eVerify'));
    }
  }

  function handleSmsDigit(i, val) {
    const char = val.replace(/\D/g, '').slice(-1);
    const next = [...smsOtp]; next[i] = char; setSmsOtp(next);
    if (char && i < SMS_OTP_LEN - 1) smsRefs.current[i + 1]?.focus();
    if (next.every(d => d !== '') && next.join('').length === SMS_OTP_LEN) {
      setTimeout(() => handleVerifySmsOtp(next), 80);
    }
  }

  function handleSmsKey(i, e) {
    if (e.key === 'Backspace' && !smsOtp[i] && i > 0) smsRefs.current[i - 1]?.focus();
    if (e.key === 'Enter') handleVerifySmsOtp();
  }

  // ── Email Step ────────────────────────────────────────────────────────────
  async function handleContinueEmail() {
    if (!email.trim()) return;
    const norm = email.trim().toLowerCase();
    setLoading(true);
    setError('');

    try {
      const betaRes = await fetch('/api/auth/beta-verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: norm }),
      });
      const betaData = await betaRes.json();
      if (betaData.isBeta) {
        setLoading(false);
        setIsBeta(true);
        setStep('otp');
        setTimeout(() => refs.current[0]?.focus(), 120);
        return;
      }
    } catch {}

    try {
      const checkRes = await fetch('/api/auth/check-email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: norm }),
      });
      const checkData = await checkRes.json();
      setLoading(false);

      setStep('password');
      setTimeout(() => document.getElementById('qk-biz-password-input')?.focus(), 100);
    } catch (err) {
      setLoading(false);
      setStep('password');
      setTimeout(() => document.getElementById('qk-biz-password-input')?.focus(), 100);
    }
  }

  async function verifyPassword() {
    if (!password) { setError(t('ePassword')); return; }
    setLoading(true);
    setError('');

    const { data, error: authErr } = await getClient().auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });

    setLoading(false);

    if (authErr) {
      const msg = authErr.message || '';
      if (msg.includes('Invalid login credentials') || msg.includes('invalid_credentials')) {
        setError(t('eWrongPassword'));
      } else {
        setError(msg || t('eSignIn'));
      }
      return;
    }

    setBusinessMode();
    const session = data?.session;
    window.location.href = await routeAfterBusinessLogin(getClient(), session);
  }

  async function signUp() {
    if (!password || password.length < 8) {
      setError(t('ePassword8'));
      return;
    }
    if (password !== confirm) {
      setError(t('eMismatch'));
      return;
    }
    setLoading(true);
    setError('');

    const { data, error: signUpErr } = await getClient().auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(pendingNext())}`,
      },
    });

    setLoading(false);

    if (signUpErr) {
      setError(signUpErr.message || t('eSignUp'));
      return;
    }

    if (data.session) {
      setBusinessMode();
      window.location.href = await routeAfterBusinessLogin(getClient(), data.session);
    } else {
      setStep('sent');
    }
  }

  async function sendReset() {
    setLoading(true);
    setError('');

    const { error: resetErr } = await getClient().auth.resetPasswordForEmail(
      email.trim().toLowerCase(),
      { redirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent(pendingNext())}` }
    );

    setLoading(false);
    if (resetErr) { setError(resetErr.message || t('eReset')); return; }
    setStep('reset_sent');
  }

  async function sendMagicLink() {
    setLoading(true); setError('');
    const sb = getClient();
    const { error: err } = await sb.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(pendingNext())}` },
    });
    setLoading(false);
    if (err) { setError(err.message || t('eLink')); return; }
    setStep('sent');
  }

  function handleOtpInput(idx, val) {
    const next = [...otp];
    next[idx] = val.slice(-1);
    setOtp(next);
    if (val && idx < BETA_OTP_LEN - 1) refs.current[idx + 1]?.focus();
    if (isBeta && next.every(d => d !== '') && next.join('').length === BETA_OTP_LEN) {
      setTimeout(verifyBeta, 80);
    }
  }

  function handleOtpKey(idx, e) {
    if (e.key === 'Backspace' && !otp[idx] && idx > 0) refs.current[idx - 1]?.focus();
    if (e.key === 'Enter' && isBeta) verifyBeta();
  }

  async function verifyBeta() {
    const norm = email.trim().toLowerCase();
    const pwd = otp.join('');
    if (!pwd || pwd.length < BETA_OTP_LEN) { setError(t('eBeta')); return; }

    setLoading(true); setError('');
    try {
      const res = await fetch('/api/auth/beta-verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: norm, code: pwd }),
      });
      const data = await res.json();
      if (!data.access_token) {
        setError(data.error || t('eSignIn'));
        setOtp(Array(BETA_OTP_LEN).fill(''));
        setTimeout(() => refs.current[0]?.focus(), 100);
        setLoading(false);
        return;
      }
      const sb = getClient();
      await sb.auth.setSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token,
      });
    } catch {
      setError(t('eSignIn'));
      setOtp(Array(BETA_OTP_LEN).fill(''));
      setLoading(false);
      return;
    }
    setLoading(false);
    setBusinessMode();
    {
      const { data: { session } } = await getClient().auth.getSession();
      window.location.href = await routeAfterBusinessLogin(getClient(), session);
    }
  }

  const inp = {
    width: '100%', background: 'var(--surface)',
    border: '1.5px solid var(--border)',
    borderRadius: 12, padding: '14px 16px',
    color: 'var(--text)', fontSize: 15, outline: 'none',
    boxSizing: 'border-box', fontFamily: 'inherit',
  };

  async function handleGoogleSignIn() {
    setLoading(true);
    setError('');
    try {
      const isNativeApp = typeof window !== 'undefined'
        && window.Capacitor
        && typeof window.Capacitor.isNativePlatform === 'function'
        && window.Capacitor.isNativePlatform();

      // Web / PWA: use Supabase OAuth redirect
      if (!isNativeApp) {
        const { error: oauthErr } = await getClient().auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(pendingNext())}` },
        });
        if (oauthErr) {
          setError(oauthErr.message || t('eGoogle'));
          setLoading(false);
        }
        return;
      }

      const { GoogleAuth } = await import('@codetrix-studio/capacitor-google-auth');
      if (!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID) {
        setError(t('eGoogle'));
        setLoading(false);
        return;
      }
      GoogleAuth.initialize({
        clientId: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
        scopes: ['profile', 'email'],
        grantOfflineAccess: true,
      });
      const user = await GoogleAuth.signIn();
      const idToken = user?.authentication?.idToken || user?.idToken;
      if (idToken) {
        const { data, error: authErr } = await getClient().auth.signInWithIdToken({
          provider: 'google',
          token: idToken,
        });
        if (authErr) {
          setError(authErr.message || t('eGoogle'));
          setLoading(false);
          return;
        }
        setBusinessMode();
        {
          const { data: { session } } = await getClient().auth.getSession();
          window.location.href = await routeAfterBusinessLogin(getClient(), session);
        }
      } else {
        setError(t('eGoogle'));
      }
    } catch (err) {
      console.error('Google Auth Error:', err);
      setError(err?.message || t('eGoogle'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ minHeight: '100dvh', background: 'linear-gradient(135deg,var(--bg) 0%,#0d2a1e 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: lang === 'en' ? "'Inter',-apple-system,sans-serif" : BIZ_FONT_STACK, position: 'relative', overflow: 'hidden' }} lang={lang}>
      {/* Aurora Glow */}
      <div style={{ position: 'absolute', top: -200, right: -200, width: 600, height: 600, background: 'radial-gradient(circle,rgba(16,185,129,0.12) 0%,transparent 70%)', pointerEvents: 'none' }} />
      <div style={{ position: 'absolute', bottom: -200, left: -200, width: 600, height: 600, background: 'radial-gradient(circle,rgba(5,150,105,0.1) 0%,transparent 70%)', pointerEvents: 'none' }} />

      <div style={{ width: '100%', maxWidth: 420, position: 'relative', zIndex: 1 }}>

        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 }}>
          <Link href="/" style={{ display: 'flex', alignItems: 'center', gap: 8, textDecoration: 'none' }}>
            <SmileyOrb size={32} bg1={G} bg2={G2} />
            <span style={{ fontWeight: 800, fontSize: 16, color: 'var(--text)' }}>
              QuietKeep <span style={{ color: G }}>Business</span>
            </span>
          </Link>
          {!isNativeApp && (
            <Link href="/login" style={{ fontSize: 12, color: '#64748b', textDecoration: 'none', background: 'var(--surface)', padding: '5px 12px', borderRadius: 8, border: '1px solid var(--border)' }}>
            {t('personal')}
          </Link> 
          )}
        </div>

        {/* Welcome / Intro Step */}
        {step === 'welcome' && (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 24, padding: '36px 28px', backdropFilter: 'blur(20px)', textAlign: 'center' }}>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
              <SmileyOrb size={54} bg1={G} bg2={G2} />
            </div>

            <div style={{ display: 'inline-block', background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.25)', borderRadius: 999, padding: '4px 14px', fontSize: 11, color: G, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 16 }}>
              🏢 Built for Indian SMBs
            </div>

            {/* Language first, before anything has to be read. */}
            <div data-testid="login-lang" style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
              {BIZ_LANGS.map((l) => (
                <button key={l} type="button" lang={l} aria-pressed={lang === l} onClick={() => setLang(l)}
                  style={{ padding: '6px 12px', borderRadius: 999, fontSize: 13, fontWeight: 700, lineHeight: 1.3, minHeight: 34,
                    border: `1.5px solid ${lang === l ? G : 'var(--border)'}`, background: lang === l ? 'rgba(16,185,129,0.14)' : 'transparent',
                    color: lang === l ? G : 'var(--text-muted, #64748b)', cursor: 'pointer', fontFamily: 'inherit' }}>
                  {BIZ_LANG_NAMES[l]}
                </button>
              ))}
            </div>
            <h1 style={{ fontSize: 24, fontWeight: 900, color: 'var(--text)', margin: '0 0 10px', lineHeight: 1.15 }}>
              {t('heroLine1')}<br />
              <span style={{ background: `linear-gradient(135deg,${G},#34d399)`, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
                {t('heroLine2')}
              </span>
            </h1>

            <p style={{ fontSize: 13, color: '#94a3b8', margin: '0 0 28px', lineHeight: 1.6 }}>
              {t('heroBody')}
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 20 }}>
              <button onClick={() => setStep('phone')}
                style={{ width: '100%', background: `linear-gradient(135deg,${G},#059669)`, color: '#fff', border: 'none', borderRadius: 12, padding: '15px', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', boxShadow: '0 4px 18px rgba(16,185,129,0.35)' }}>
                {t('otpBtn')}
              </button>

              {process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID && (
              <button onClick={handleGoogleSignIn} disabled={loading}
                style={{ width: '100%', padding: '12px', background: '#ffffff', border: '1px solid var(--border)', color: '#0f172a', borderRadius: 12, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/></svg>
                {t('google')}
              </button> 
              )}

              <button onClick={() => setStep('email')}
                style={{ width: '100%', background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 12, padding: '13px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                {t('emailBtn')}
              </button>
            </div>

            <p style={{ fontSize: 12, color: '#64748b', margin: 0 }}>
              {t('replaces')}
            </p>
          </div>
        )}

        {/* Phone Step (Primary) */}
        {step === 'phone' && (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 22, padding: '36px 28px', backdropFilter: 'blur(20px)' }}>
            <div style={{ display: 'inline-block', background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.25)', borderRadius: 999, padding: '3px 12px', fontSize: 11, color: G, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 16 }}>
              🏢 Business Mobile OTP
            </div>
            <h1 style={{ fontSize: 24, fontWeight: 800, color: 'var(--text)', margin: '0 0 6px' }}>{t('signInTitle')}</h1>
            <p style={{ fontSize: 14, color: '#64748b', margin: '0 0 24px', lineHeight: 1.6 }}>
              {t('phoneIntro')}
            </p>
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 12, color: '#64748b', display: 'block', marginBottom: 6, fontWeight: 500 }}>
                {t('mobile')}
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <div style={{ background: 'var(--surface)', border: '1.5px solid var(--border)', borderRadius: 12, padding: '14px 14px', fontSize: 15, fontWeight: 700, color: 'var(--text)', display: 'flex', alignItems: 'center' }}>
                  +91
                </div>
                <input
                  type="tel" value={phone}
                  onChange={e => { setPhone(e.target.value.replace(/\D/g, '').slice(0, 10)); setError(''); }}
                  onKeyDown={e => e.key === 'Enter' && !loading && phone.trim().length >= 10 && handleSendSmsOtp()}
                  placeholder="9876543210"
                  autoFocus
                  style={{ ...inp, flex: 1, letterSpacing: '0.05em' }}
                />
              </div>
            </div>
            {error && <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 12 }}>⚠️ {error}</div>}
            <button onClick={handleSendSmsOtp} disabled={loading || phone.trim().length < 10}
              style={{ width: '100%', background: `linear-gradient(135deg,${G},#059669)`, color: '#fff', border: 'none', borderRadius: 12, padding: '15px', fontSize: 15, fontWeight: 700, cursor: loading || phone.trim().length < 10 ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: loading || phone.trim().length < 10 ? 0.6 : 1 }}>
              {loading ? t('sendingOtp') : t('sendOtp')}
            </button>
            <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <button onClick={() => setStep('welcome')} style={{ background: 'none', border: 'none', color: '#64748b', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }}>
                {t('back')}
              </button>
              <button onClick={() => { setStep('email'); setError(''); }}
                style={{ background: 'none', border: 'none', color: G, cursor: 'pointer', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', textDecoration: 'underline' }}>
                {t('orEmail')}
              </button>
            </div>
          </div>
        )}

        {/* Phone OTP Step */}
        {step === 'phone_otp' && (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 22, padding: '36px 28px', backdropFilter: 'blur(20px)', textAlign: 'center' }}>
            <div style={{ fontSize: 40, marginBottom: 10 }}>💬</div>
            <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text)', margin: '0 0 6px' }}>{t('enterOtp')}</h1>
            <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 6px' }}>
              {t('sentTo')} <strong style={{ color: G }}>+91 {phone}</strong>
            </p>
            <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 20, lineHeight: 1.6, background: 'rgba(16,185,129,0.1)', borderRadius: 8, padding: '8px 12px' }}>
              {t('otpValid')}
            </div>
            {error && <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 12, textAlign: 'left' }}>⚠️ {error}</div>}
            <div style={{ display: 'flex', gap: 6, marginBottom: 20, justifyContent: 'center' }}>
              {smsOtp.map((v, i) => (
                <input
                  key={i}
                  ref={el => { smsRefs.current[i] = el; }}
                  type="text" inputMode="numeric" pattern="[0-9]" maxLength={1} value={v}
                  onChange={e => handleSmsDigit(i, e.target.value)}
                  onKeyDown={e => handleSmsKey(i, e)}
                  style={{
                    width: 44, height: 54, textAlign: 'center',
                    background: v ? 'rgba(16,185,129,0.15)' : 'var(--surface)',
                    border: `1.5px solid ${v ? G : 'var(--border)'}`,
                    borderRadius: 10, color: 'var(--text)', fontSize: 22,
                    fontWeight: 700, outline: 'none', fontFamily: 'inherit',
                  }}
                />
              ))}
            </div>
            <button onClick={() => handleVerifySmsOtp()} disabled={loading || smsOtp.some(d => !d)}
              style={{ width: '100%', background: `linear-gradient(135deg,${G},#059669)`, color: '#fff', border: 'none', borderRadius: 12, padding: '15px', fontSize: 15, fontWeight: 700, cursor: loading || smsOtp.some(d => !d) ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: loading || smsOtp.some(d => !d) ? 0.6 : 1 }}>
              {loading ? t('verifying') : t('verify')}
            </button>
            <div style={{ marginTop: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <button onClick={handleSendSmsOtp} disabled={loading}
                style={{ background: 'none', border: 'none', color: G, cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', fontWeight: 600 }}>
                ↩ Resend SMS
              </button>
              <button onClick={() => { setStep('phone'); setSmsOtp(Array(SMS_OTP_LEN).fill('')); setError(''); }}
                style={{ background: 'none', border: 'none', color: '#64748b', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }}>
                {t('changeNumber')}
              </button>
            </div>
          </div>
        )}

        {/* Sent / Reset sent state */}
        {(step === 'sent' || step === 'reset_sent') && (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 22, padding: '40px 28px', textAlign: 'center' }}>
            <div style={{ fontSize: 48, marginBottom: 16 }}>{step === 'reset_sent' ? '🔑' : '📬'}</div>
            <h2 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text)', margin: '0 0 10px' }}>
              {step === 'reset_sent' ? t('resetSent') : t('checkEmail')}
            </h2>
            <p style={{ fontSize: 14, color: '#64748b', lineHeight: 1.7, marginBottom: 20 }}>
              {step === 'reset_sent' ? (
                t('resetSentBody', { email })
              ) : (
                t('linkSentBody', { email })
              )}
            </p>
            <button onClick={() => { setStep('welcome'); setError(''); }}
              style={{ background: 'none', border: 'none', color: '#64748b', fontSize: 13, cursor: 'pointer', textDecoration: 'underline' }}>
              {t('backStart')}
            </button>
          </div>
        )}

        {/* Email step */}
        {step === 'email' && (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 22, padding: '36px 28px', backdropFilter: 'blur(20px)' }}>
            <div style={{ display: 'inline-block', background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.25)', borderRadius: 999, padding: '3px 12px', fontSize: 11, color: G, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 16 }}>
              🏢 Business Workspace
            </div>
            <h1 style={{ fontSize: 24, fontWeight: 800, color: 'var(--text)', margin: '0 0 6px' }}>{t('emailTitle')}</h1>
            <p style={{ fontSize: 14, color: '#64748b', margin: '0 0 24px', lineHeight: 1.6 }}>
              {t('emailIntro')}
            </p>
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 12, color: '#64748b', display: 'block', marginBottom: 6, fontWeight: 500 }}>
                {t('emailLabel')}
              </label>
              <input
                type="email" value={email}
                onChange={e => { setEmail(e.target.value); setError(''); }}
                onKeyDown={e => e.key === 'Enter' && !loading && email.trim() && handleContinueEmail()}
                placeholder="you@company.com"
                autoFocus
                style={inp}
                onFocus={e => e.target.style.borderColor = 'rgba(16,185,129,0.5)'}
                onBlur={e => e.target.style.borderColor = 'rgba(255,255,255,0.1)'}
              />
            </div>
            {error && <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 12 }}>⚠️ {error}</div>}
            <button onClick={handleContinueEmail} disabled={loading || !email.trim()}
              style={{ width: '100%', background: `linear-gradient(135deg,${G},#059669)`, color: '#fff', border: 'none', borderRadius: 12, padding: '15px', fontSize: 15, fontWeight: 700, cursor: loading ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: loading || !email.trim() ? 0.7 : 1 }}>
              {loading ? t('checking') : t('continue')}
            </button>
            <div style={{ marginTop: 16, textAlign: 'center' }}>
              <button onClick={() => { setStep('welcome'); setError(''); }}
                style={{ background: 'none', border: 'none', color: '#64748b', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', textDecoration: 'underline' }}>
                {t('backWelcome')}
              </button>
            </div>
          </div>
        )}

        {/* Password step (Email + Password Login) */}
        {step === 'password' && (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 22, padding: '36px 28px', backdropFilter: 'blur(20px)' }}>
            <div style={{ display: 'inline-block', background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.25)', borderRadius: 999, padding: '3px 12px', fontSize: 11, color: G, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 16 }}>
              🏢 Business Sign In
            </div>
            <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text)', margin: '0 0 4px' }}>{t('welcomeBack')}</h1>
            <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 20px' }}>{email}</p>
            {error && <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 12 }}>⚠️ {error}</div>}
            
            <div style={{ marginBottom: 8 }}>
              <label style={{ fontSize: 12, color: '#64748b', display: 'block', marginBottom: 6, fontWeight: 500 }}>
                {t('password')}
              </label>
              <input
                id="qk-biz-password-input"
                type="password"
                value={password}
                onChange={e => { setPassword(e.target.value); setError(''); }}
                onKeyDown={e => e.key === 'Enter' && !loading && verifyPassword()}
                placeholder={t('passwordPh')}
                autoFocus
                style={inp}
                onFocus={e => e.target.style.borderColor = 'rgba(16,185,129,0.5)'}
                onBlur={e => e.target.style.borderColor = 'rgba(255,255,255,0.1)'}
              />
            </div>

            <button onClick={() => { setStep('forgot'); setPassword(''); setError(''); }}
              style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', textDecoration: 'underline', marginBottom: 16, display: 'block' }}>
              {t('forgot')}
            </button>

            <button onClick={verifyPassword} disabled={!password || loading}
              style={{ width: '100%', background: `linear-gradient(135deg,${G},#059669)`, color: '#fff', border: 'none', borderRadius: 12, padding: '15px', fontSize: 15, fontWeight: 700, cursor: !password || loading ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: !password || loading ? 0.7 : 1 }}>
              {loading ? t('signingIn') : t('signIn')}
            </button>

            <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}>
              <button onClick={() => { setStep('signup'); setPassword(''); setConfirm(''); setError(''); }}
                style={{ background: 'none', border: '1px solid var(--border)', color: '#94a3b8', cursor: 'pointer', fontSize: 13, fontFamily: 'inherit', borderRadius: 8, padding: '8px 16px' }}>
                {t('noAccount')}
              </button>
              <button onClick={() => sendMagicLink()}
                style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', textDecoration: 'underline' }}>
                {t('magicLink')}
              </button>
            </div>

            <button onClick={() => { setStep('email'); setPassword(''); setError(''); }}
              style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', marginTop: 12, display: 'block', width: '100%', textAlign: 'center' }}>
              {t('changeEmail')}
            </button>
          </div>
        )}

        {/* Sign up step */}
        {step === 'signup' && (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 22, padding: '36px 28px', backdropFilter: 'blur(20px)' }}>
            <div style={{ display: 'inline-block', background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.25)', borderRadius: 999, padding: '3px 12px', fontSize: 11, color: G, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 16 }}>
              🏢 New Business Account
            </div>
            <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text)', margin: '0 0 4px' }}>{t('createAccount')}</h1>
            <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 20px' }}>{email}</p>
            {error && <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 12 }}>⚠️ {error}</div>}

            <label style={{ fontSize: 12, color: '#64748b', display: 'block', marginBottom: 6, fontWeight: 500 }}>{t('choosePassword')}</label>
            <input type="password" value={password} onChange={e => { setPassword(e.target.value); setError(''); }}
              placeholder={t('passwordHintPh')} autoFocus style={{ ...inp, marginBottom: 12 }} />
            
            <label style={{ fontSize: 12, color: '#64748b', display: 'block', marginBottom: 6, fontWeight: 500 }}>{t('confirmPassword')}</label>
            <input type="password" value={confirm} onChange={e => { setConfirm(e.target.value); setError(''); }}
              onKeyDown={e => e.key === 'Enter' && !loading && signUp()}
              placeholder={t('confirmPh')} style={{ ...inp, marginBottom: 16 }} />

            <button onClick={signUp} disabled={!password || !confirm || loading}
              style={{ width: '100%', background: `linear-gradient(135deg,${G},#059669)`, color: '#fff', border: 'none', borderRadius: 12, padding: '15px', fontSize: 15, fontWeight: 700, cursor: !password || !confirm || loading ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: !password || !confirm || loading ? 0.7 : 1 }}>
              {loading ? t('creating') : t('createBtn')}
            </button>

            <button onClick={() => { setStep('password'); setPassword(''); setConfirm(''); setError(''); }}
              style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', marginTop: 12, display: 'block', width: '100%', textAlign: 'center', textDecoration: 'underline' }}>
              {t('backSignIn')}
            </button>
          </div>
        )}

        {/* Forgot password step */}
        {step === 'forgot' && (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 22, padding: '36px 28px', backdropFilter: 'blur(20px)' }}>
            <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text)', margin: '0 0 6px' }}>{t('resetTitle')}</h1>
            <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 20px', lineHeight: 1.6 }}>
              {t('resetBody', { email })}
            </p>
            {error && <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 12 }}>⚠️ {error}</div>}

            <button onClick={sendReset} disabled={loading}
              style={{ width: '100%', background: `linear-gradient(135deg,${G},#059669)`, color: '#fff', border: 'none', borderRadius: 12, padding: '15px', fontSize: 15, fontWeight: 700, cursor: loading ? 'not-allowed' : 'pointer', fontFamily: 'inherit', marginBottom: 12, opacity: loading ? 0.7 : 1 }}>
              {loading ? t('sending') : t('sendReset')}
            </button>

            <button onClick={() => { setStep('password'); setError(''); }}
              style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: 13, fontFamily: 'inherit', display: 'block', width: '100%', textAlign: 'center', textDecoration: 'underline' }}>
              {t('back')}
            </button>
          </div>
        )}

        {/* Beta Password step */}
        {step === 'otp' && (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 22, padding: '36px 28px', backdropFilter: 'blur(20px)' }}>
            <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text)', margin: '0 0 4px' }}>{t('betaTitle')}</h1>
            <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 24px' }}>
              {email}
            </p>

            <label style={{ fontSize: 12, color: '#64748b', display: 'block', marginBottom: 10, fontWeight: 500 }}>
              {t('betaLabel')}
            </label>
            <div style={{ display: 'flex', gap: 6, marginBottom: 16, justifyContent: 'center' }}>
              {otp.map((v, i) => (
                <input
                  key={i}
                  ref={el => { refs.current[i] = el; }}
                  type="password"
                  maxLength={1}
                  value={v}
                  onChange={e => handleOtpInput(i, e.target.value)}
                  onKeyDown={e => handleOtpKey(i, e)}
                  style={{
                    width: 36, height: 44, textAlign: 'center',
                    background: 'var(--surface)',
                    border: `1.5px solid ${v ? 'rgba(16,185,129,0.5)' : 'var(--border)'}`,
                    borderRadius: 8, color: 'var(--text)', fontSize: 18,
                    fontWeight: 700, outline: 'none', fontFamily: 'inherit',
                  }}
                />
              ))}
            </div>

            <div style={{ background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.2)', borderRadius: 8, padding: '10px 12px', fontSize: 12, color: '#94a3b8', marginBottom: 16, lineHeight: 1.6 }}>
              {t('betaHint')}
            </div>

            {error && <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 12 }}>⚠️ {error}</div>}

            <button onClick={verifyBeta} disabled={loading || otp.join('').length < BETA_OTP_LEN}
              style={{ width: '100%', background: `linear-gradient(135deg,${G},#059669)`, color: '#fff', border: 'none', borderRadius: 12, padding: '15px', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', opacity: loading || otp.join('').length < BETA_OTP_LEN ? 0.6 : 1 }}>
              {loading ? t('signingIn') : t('signInArrow')}
            </button>

            <button onClick={() => { setStep('email'); setOtp(Array(BETA_OTP_LEN).fill('')); setError(''); setIsBeta(false); }}
              style={{ background: 'none', border: 'none', color: '#64748b', fontSize: 12, cursor: 'pointer', width: '100%', marginTop: 12, fontFamily: 'inherit' }}>
              {t('back')}
            </button>
          </div>
        )}

        <p style={{ textAlign: 'center', marginTop: 20, fontSize: 12, color: '#334155' }}>
          {t('agree')}{' '}
          <Link href="/brand" style={{ color: G, textDecoration: 'none' }}>{t('terms')}</Link>
        </p>
      </div>
    </div>
  );
}
