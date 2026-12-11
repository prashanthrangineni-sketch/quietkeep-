'use client';
// "Put SOS in your quick settings" on the Emergency screen, inside the app only.
// Android 13+: one tap shows Android's own "Add tile?" prompt. Older phones,
// or when the person says no: the steps to add it by hand. Gone once the
// tile is in the panel. Never blocks or delays the SOS button.

import { useEffect, useState } from 'react';
import { sosTileStatus, requestSosTile } from '@/lib/sos';
import { tileWords } from '@/lib/sos-tile-words';
import { useLanguage } from '@/lib/context/language';

const HIDE_KEY = 'qk_sos_tile_hidden';

export default function SosTileCard() {
  const { voiceLang } = useLanguage();
  const w = tileWords(voiceLang);
  const [state, setState] = useState(null); // null = not shown
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState(''); // '' | added | not_added

  useEffect(() => {
    let live = true;
    try { if (localStorage.getItem(HIDE_KEY) === '1') return; } catch {}
    sosTileStatus().then((s) => { if (live && s && !s.added) setState(s); });
    return () => { live = false; };
  }, []);

  if (!state && answer !== 'added') return null;

  async function add() {
    setBusy(true);
    const r = await requestSosTile();
    setBusy(false);
    if (r.added) { setAnswer('added'); setState(null); return; }
    setAnswer('not_added');
    setState((s) => ({ ...(s || {}), supported: false }));
  }

  function hide() {
    try { localStorage.setItem(HIDE_KEY, '1'); } catch {}
    setState(null);
    setAnswer('');
  }

  const box = { margin: '0 16px 8px', padding: '14px', borderRadius: '14px', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)' };

  if (answer === 'added') {
    return <div data-testid="sos-tile-added" style={box}><p style={{ margin: 0, fontSize: '14px' }}>✅ {w.added}</p></div>;
  }

  return (
    <div data-testid="sos-tile-card" style={box}>
      <p style={{ margin: '0 0 4px', fontSize: '15px', fontWeight: 700 }}>{w.title}</p>
      <p style={{ margin: '0 0 10px', fontSize: '13px', color: 'var(--text-muted)' }}>{w.why}</p>
      {state.supported ? (
        <button
          data-testid="sos-tile-add"
          onClick={add}
          disabled={busy}
          style={{ padding: '10px 14px', borderRadius: '10px', border: 'none', background: '#dc2626', color: '#fff', fontSize: '14px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
        >
          {busy ? w.adding : w.add}
        </button>
      ) : (
        <div data-testid="sos-tile-steps">
          <p style={{ margin: '0 0 6px', fontSize: '13px', fontWeight: 600 }}>{answer === 'not_added' ? w.notAdded : w.stepsTitle}</p>
          <ol style={{ margin: 0, paddingLeft: '20px', fontSize: '13px', lineHeight: 1.5 }}>
            {w.steps.map((s) => <li key={s}>{s}</li>)}
          </ol>
        </div>
      )}
      <button
        onClick={hide}
        style={{ marginTop: '10px', padding: 0, border: 'none', background: 'none', color: 'var(--text-muted)', fontSize: '12px', textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit' }}
      >
        {w.hide}
      </button>
    </div>
  );
}
