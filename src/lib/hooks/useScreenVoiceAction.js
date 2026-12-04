'use client';
// src/lib/hooks/useScreenVoiceAction.js
// The screen side of voice actions (master plan H1/H2; src/lib/screen-actions.js).
//
// A screen lists what it can do by voice, each with the same function its
// buttons use:
//
//   const voice = useScreenVoiceAction('/mood', {
//     mood_log: async ({ mood }) => { await logMood(mood); return 'Mood saved.'; },
//   });
//   ...
//   <VoiceConfirmBar confirm={voice.confirm} />
//
// When Aaria hears a matching phrase she queues it; this hook picks it up the
// moment the screen is open (or at once if it already is), runs the handler,
// and hands the handler's sentence back to Aaria to say.
//
// For a spoken-yes action ('confirm' mode) the handler calls
// helpers.confirm(question, onYes): a Yes / No bar shows on the screen and
// nothing is written until Yes is tapped.
import { useCallback, useEffect, useRef, useState } from 'react';
import { SCREEN_ACTION_EVENT, SCREEN_ACTION_DONE_EVENT, takePendingScreenAction } from '@/lib/screen-actions';

export function reportScreenAction(id, spoken) {
  if (typeof window === 'undefined' || !spoken) return;
  try { window.dispatchEvent(new CustomEvent(SCREEN_ACTION_DONE_EVENT, { detail: { id, spoken: String(spoken) } })); } catch { /* never block */ }
}

export function useScreenVoiceAction(path, handlers, { ready = true } = {}) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const [confirm, setConfirm] = useState(null);

  const run = useCallback(async (item) => {
    const fn = item && handlersRef.current?.[item.id];
    if (!fn) return;
    const helpers = {
      confirm: (question, onYes) => setConfirm({
        question,
        yes: async () => { setConfirm(null); const said = await onYes(); reportScreenAction(item.id, said); },
        no: () => { setConfirm(null); reportScreenAction(item.id, 'Okay, left as it is.'); },
      }),
    };
    try {
      const said = await fn(item.params || {}, helpers);
      reportScreenAction(item.id, said);
    } catch {
      reportScreenAction(item.id, 'Sorry, that did not work. Please try on the screen.');
    }
  }, []);

  // Wait until the screen has its data (ready) before acting on it.
  useEffect(() => {
    if (!ready) return undefined;
    const pending = takePendingScreenAction(path);
    if (pending) run(pending);
    const onAction = (e) => {
      if (e?.detail?.path !== path) return;
      const item = takePendingScreenAction(path);
      if (item) run(item);
    };
    window.addEventListener(SCREEN_ACTION_EVENT, onAction);
    return () => window.removeEventListener(SCREEN_ACTION_EVENT, onAction);
  }, [path, ready, run]);

  return { confirm };
}

/** The on-screen Yes / No for a spoken-yes voice action. */
export function VoiceConfirmBar({ confirm }) {
  if (!confirm) return null;
  return (
    <div role="alertdialog" aria-label="Confirm voice action" style={{
      position: 'sticky', top: 8, zIndex: 50, margin: '8px 0', padding: '12px 14px', borderRadius: 12,
      background: 'var(--surface)', border: '1px solid var(--primary)', display: 'flex', gap: 10,
      alignItems: 'center', flexWrap: 'wrap',
    }}>
      <span style={{ flex: 1, minWidth: 180, fontSize: 14, color: 'var(--text)', fontWeight: 600 }}>{confirm.question}</span>
      <button onClick={confirm.yes} style={{ padding: '8px 18px', borderRadius: 8, border: 'none', background: 'var(--primary)', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Yes</button>
      <button onClick={confirm.no} style={{ padding: '8px 18px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontWeight: 600, cursor: 'pointer' }}>No</button>
    </div>
  );
}

export default useScreenVoiceAction;
