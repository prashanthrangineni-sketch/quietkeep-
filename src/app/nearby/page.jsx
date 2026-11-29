'use client';
// src/app/nearby/page.jsx — "Shops near me" (nearby plan, map step, 29 Nov 2026).
// Switched off until NEARBY_SEARCH_ENABLED=true on the server: until then this page says
// "not available yet" and sends nothing anywhere.
//
// Privacy (Thread 3 review, 25 Nov):
//  - Location is asked only when the person taps "Use my location", once, coarse (about 1 km),
//    and kept in this page only. A pincode works instead.
//  - The search goes to QuietKeep's own server, which asks Cart2Save without saying who asked.
//  - Nothing here is saved to the account.
import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/context/auth';
import NavbarClient from '@/components/NavbarClient';
import ShopCard from '@/components/map/ShopCard';
import { getCoarsePosition, searchNearby } from '@/lib/nearby-client';

const NearbyMapView = dynamic(() => import('@/components/map/NearbyMapView'), {
  ssr: false,
  loading: () => <div style={{ height: 320, borderRadius: 14, border: '1px solid var(--border)' }} />,
});

const input = {
  flex: 1, minWidth: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10,
  padding: '10px 12px', color: 'var(--text)', fontSize: 14,
};
const button = (primary) => ({
  padding: '10px 14px', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer', flexShrink: 0,
  border: primary ? 'none' : '1px solid var(--border)',
  background: primary ? 'var(--primary)' : 'var(--surface)', color: primary ? '#fff' : 'var(--text)',
});

export default function NearbyPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [enabled, setEnabled] = useState(null); // null = checking
  const [query, setQuery] = useState('');
  const [pincode, setPincode] = useState('');
  const [position, setPosition] = useState(null); // rounded { lat, lng }, this page only
  const [locating, setLocating] = useState(false);
  const [searching, setSearching] = useState(false);
  const [shops, setShops] = useState(null);
  const [fromCache, setFromCache] = useState(false);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.replace('/login'); return; }
    fetch('/api/nearby/status', { cache: 'no-store' })
      .then((r) => r.json()).then((d) => setEnabled(d && d.enabled === true))
      .catch(() => setEnabled(false));
    try {
      const q = new URLSearchParams(window.location.search).get('q');
      if (q) setQuery(q.slice(0, 80));
    } catch {}
  }, [user, authLoading, router]);

  const useMyLocation = useCallback(async () => {
    setLocating(true); setError('');
    const pos = await getCoarsePosition();
    setLocating(false);
    if (pos) setPosition(pos);
    else setError('Location was not allowed. Enter your pincode instead.');
  }, []);

  const runSearch = useCallback(async (e) => {
    if (e) e.preventDefault();
    const q = query.trim();
    if (q.length < 2) { setError('Type what you are looking for.'); return; }
    const where = position || (/^\d{6}$/.test(pincode.trim()) ? { pincode: pincode.trim() } : null);
    if (!where) { setError('Tap "Use my location" or enter your 6-digit pincode.'); return; }
    setSearching(true); setError('');
    const res = await searchNearby(q, where);
    setSearching(false);
    if (!res.ok) { setError(res.error); setShops(null); return; }
    setShops(res.shops); setFromCache(res.fromCache); setSelected(0);
  }, [query, position, pincode]);

  const onSelect = useCallback((i) => setSelected(i), []);
  const center = useMemo(() => position, [position]);

  if (authLoading || enabled === null) {
    return (<><NavbarClient /><div style={{ minHeight: '100dvh', background: 'var(--bg)' }} /></>);
  }

  return (
    <>
      <NavbarClient />
      <div style={{ minHeight: '100dvh', background: 'var(--bg)', paddingTop: 56, paddingBottom: 90, fontFamily: "'Inter',-apple-system,sans-serif", color: 'var(--text)' }}>
        <div style={{ maxWidth: 640, margin: '0 auto', padding: '16px 14px' }}>
          <h1 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>Shops near me</h1>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
            See which nearby shops have what you need, with price and distance.
          </div>

          {!enabled ? (
            <div data-testid="nearby-off" style={{ marginTop: 20, padding: 16, borderRadius: 14, border: '1px solid var(--border)', background: 'var(--surface)', fontSize: 14 }}>
              This is not available yet. It will appear here when it is ready.
            </div>
          ) : (
            <>
              <form onSubmit={runSearch} style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                <input value={query} onChange={(e) => setQuery(e.target.value.slice(0, 80))} placeholder="e.g. Dolo 650, atta, milk" style={input} aria-label="What are you looking for" />
                <button type="submit" disabled={searching} style={button(true)}>{searching ? 'Searching…' : 'Search'}</button>
              </form>

              <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center' }}>
                <button type="button" onClick={useMyLocation} disabled={locating} style={button(false)}>
                  {locating ? 'Finding…' : position ? '📍 Location set (about 1 km)' : '📍 Use my location'}
                </button>
                {!position && (
                  <input value={pincode} onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" placeholder="or pincode" style={{ ...input, flex: '0 1 130px' }} aria-label="Pincode" />
                )}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6 }}>
                Your location is rounded to about 1 km, used for this search only, and never shared with shops.
              </div>

              {error && <div style={{ marginTop: 12, color: '#dc2626', fontSize: 13 }}>{error}</div>}

              {Array.isArray(shops) && (
                <div style={{ marginTop: 16 }}>
                  {fromCache && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>No connection: showing your last result for this search.</div>}
                  {shops.length === 0 ? (
                    <div data-testid="nearby-empty" style={{ padding: 16, borderRadius: 14, border: '1px solid var(--border)', background: 'var(--surface)', fontSize: 14 }}>
                      No nearby shop has listed this yet.
                    </div>
                  ) : (
                    <>
                      <NearbyMapView center={center} shops={shops} selectedIndex={selected} onSelect={onSelect} />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
                        {shops.map((s, i) => (
                          <ShopCard key={`${s.shop_name}-${s.item_name}-${i}`} shop={s} selected={i === selected} onClick={() => setSelected(i)} />
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
