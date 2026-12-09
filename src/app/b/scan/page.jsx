'use client';
// src/app/b/scan/page.jsx — "Scan & Pay" surface (mounts the ScanPay component)
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import ScanPay from '@/components/biz/ScanPay';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { inr } from '@/lib/biz-lang';

export default function ScanPage() {
  const [token, setToken] = useState(null);
  const [ready, setReady] = useState(false);
  const [last, setLast] = useState('');
  const { t } = useBizLang('scan');

  useEffect(() => {
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      setToken(session?.access_token || null);
      setReady(true);
    })();
  }, []);

  return (
    <div style={{ maxWidth: 480, margin: '0 auto', padding: 16, fontFamily: "'Inter',-apple-system,sans-serif" }}>
      <h1 style={{ fontSize: 22, fontWeight: 800, margin: '4px 0 4px' }}>{t('title')}</h1>
      <p style={{ color: '#64748b', fontSize: 14, margin: '0 0 16px' }}>
        {t('intro')}
      </p>

      {!ready ? (
        <p style={{ color: '#64748b' }}>{t('loading')}</p>
      ) : !token ? (
        <p style={{ color: '#dc2626' }}>{t('signInFirst')}</p>
      ) : (
        <ScanPay
          token={token}
          onProduct={(code) => setLast(t('barcode', { code }))}
          onUpi={(u) => setLast(t('upi', { who: u.name || u.vpa || '', amount: u.amount ? inr(u.amount) : '' }))}
          onText={(text) => setLast(t('scanned', { text }))}
        />
      )}

      {last && (
        <div style={{ marginTop: 16, padding: 12, borderRadius: 12, background: '#ecfdf5', color: '#065f46', fontSize: 14, fontWeight: 600 }}>
          {last}
        </div>
      )}
    </div>
  );
}
