'use client';
// src/app/b/join/page.jsx — redeem a staff invite link (/b/join?token=...)
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useBizLang } from '@/lib/hooks/useBizLang';

export default function JoinPage() {
  const [status, setStatus] = useState('working'); // working | login | done | error
  const { t } = useBizLang('join');
  // msg holds a word key (shown in the chosen language) or, for a server
  // refusal, the server's own sentence.
  const [msg, setMsg] = useState({ k: 'joining' });
  const [signInHref, setSignInHref] = useState('/biz-login');

  useEffect(() => {
    (async () => {
      const token = new URLSearchParams(window.location.search).get('token');
      if (!token) { setStatus('error'); setMsg({ k: 'missingToken' }); return; }

      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        // The common case: a new employee who has never used QuietKeep. The
        // Sign in button used to point at a bare /biz-login, so the token was
        // gone by the time they got back and they had to hunt down the
        // original WhatsApp message. Carry it through the detour instead.
        setSignInHref('/biz-login?next=' + encodeURIComponent(`/b/join?token=${token}`));
        setStatus('login');
        setMsg({ k: 'signInFirst' });
        return;
      }

      try {
        const res = await fetch('/api/business/team/accept-invite', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({ token }),
        });
        const data = await res.json();
        if (!res.ok) { setStatus('error'); setMsg(data.message || data.error ? { text: data.message || data.error } : { k: 'joinFailed' }); return; }
        document.cookie = 'qk_app_mode=business; path=/; max-age=2592000; SameSite=Lax';
        setStatus('done');
        setMsg({ k: 'joined' });
        setTimeout(() => { window.location.href = '/b/dashboard'; }, 1200);
      } catch (e) {
        setStatus('error');
        setMsg({ k: 'joinFailed' });
      }
    })();
  }, []);

  return (
    <div style={wrap}>
      <div style={card}>
        <div style={{ fontSize: 44, marginBottom: 12 }}>
          {status === 'done' ? '✅' : status === 'error' ? '⚠️' : status === 'login' ? '🔐' : '⏳'}
        </div>
        <h1 style={{ fontSize: 20, fontWeight: 800, margin: '0 0 8px' }}>QuietKeep Business</h1>
        <p style={{ color: '#475569', fontSize: 15, lineHeight: 1.6, margin: 0 }}>{msg.k ? t(msg.k) : msg.text}</p>
        {status === 'login' && (
          <Link href={signInHref} style={btn}>{t('signIn')}</Link>
        )}
        {status === 'error' && (
          <Link href="/b/dashboard" style={btn}>{t('goDashboard')}</Link>
        )}
      </div>
    </div>
  );
}

const wrap = { minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16, background: 'linear-gradient(135deg,#f7f8ff,#ecfdf5)', fontFamily: 'inherit' };
const card = { width: '100%', maxWidth: 400, background: '#fff', border: '1px solid rgba(0,0,0,.08)', borderRadius: 20, padding: '36px 28px', textAlign: 'center', boxShadow: '0 20px 50px rgba(80,90,160,.14)' };
const btn = { display: 'inline-block', marginTop: 18, padding: '11px 22px', borderRadius: 12, background: '#0e9f6e', color: '#fff', fontWeight: 700, textDecoration: 'none' };
