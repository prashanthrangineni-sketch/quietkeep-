'use client';
// src/components/AariaDock.jsx
// ─────────────────────────────────────────────────────────────────────────────
// The face Aaria wears on every screen.
//
// Rendered once from the root layout, so it survives navigation — the panel
// does not unmount and remount as the user moves between screens, which is what
// lets "open invoices" flow straight into "add 2000 for Ravi" without losing
// the thread.
//
// DESIGN CONSTRAINTS THAT ARE NOT NEGOTIABLE
//  - It must never cover the bottom navigation. Every screen in this app has a
//    tab bar; an assistant that sits on top of it is a bug wearing a feature's
//    clothes. Hence the bottom offset and the safe-area inset.
//  - It must use theme variables only. 353 hardcoded colours were removed from
//    this codebase in PRs #63-#66 precisely so that dark mode is not a lie.
//    Two colours are hardcoded deliberately below and are commented where they
//    appear: they sit on a filled accent surface, not on the theme surface.
//  - Typing must always be possible. Speech recognition is unavailable in some
//    browsers and behind some corporate proxies, and the keyboard is the only
//    honest fallback.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useRef, useEffect } from 'react';
import { refillBox } from '@/lib/unsent-words';
import { useAaria } from '@/lib/context/aaria';
import AariaFace from '@/components/AariaFace';
import AariaLiveFace from '@/components/avatar/AariaLiveFace';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useFaceOn } from '@/lib/avatar/useAvatar';
import { setFaceOn } from '@/lib/avatar/face-pref';
import { useFaceAccountSync } from '@/lib/avatar/face-sync';
import { useAuth } from '@/lib/context/auth';
import { avatarBus, connectSources, fromStatus, fromError } from '@/lib/avatar/events';
import { onSpeechSignal } from '@/lib/avatar/speech-signal';
import { onOutcome } from '@/lib/avatar/outcome';

export default function AariaDock() {
  const {
    status, open, setOpen, interim, transcript, reply, error, hotwordOn, notice,
    here, silent, signedIn, submit, toggleListening, stopAll, setError,
    heardBy, micLive, choices, choose,
    conversationMode, startConversationMode, unsent,
  } = useAaria();

  const [typed, setTyped] = useState('');
  // RV-QK-2: words Aaria could not save come back into the box, so one tap on
  // Send retries them. A draft being typed stays, with the words after it.
  useEffect(() => {
    if (!unsent?.text) return;
    setTyped((cur) => refillBox(cur, unsent.text));
    setOpen?.(true);
  }, [unsent]); // eslint-disable-line react-hooks/exhaustive-deps
  // The animated face: only when the person switched it on (off by default).
  const faceOn = useFaceOn();
  // The face choice follows the person to a new phone (once the account column exists).
  const auth = useAuth();
  useFaceAccountSync(auth?.user?.id || null);
  // AARIA 4.4: every face is drawn from one checked list of events
  // (src/lib/avatar/events.js). The dock is where status and errors live, so
  // it feeds them in; speech and outcomes are connected once, here.
  useEffect(() => connectSources(avatarBus, { onSpeechSignal, onOutcome }), []);
  useEffect(() => { const e = fromStatus(status); if (e) avatarBus.emit(e); }, [status]);
  useEffect(() => { const e = fromError(error); if (e) avatarBus.emit(e); }, [error]);

  // The faces page already shows the chosen face large; do not draw it twice there.
  const onStagePage = usePathname() === '/aaria-stage';
  const inputRef = useRef(null);
  const pressTimerRef = useRef(null);
  const isLongPressRef = useRef(false);

  const handlePointerDown = (e) => {
    if (e.button && e.button !== 0) return;
    isLongPressRef.current = false;
    if (pressTimerRef.current) clearTimeout(pressTimerRef.current);
    pressTimerRef.current = setTimeout(() => {
      isLongPressRef.current = true;
      try { navigator.vibrate?.(50); } catch {}
      setOpen(true);
      startConversationMode?.();
    }, 500);
  };

  const clearPressTimer = () => {
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const handleOrbClick = () => {
    if (isLongPressRef.current) {
      isLongPressRef.current = false;
      return;
    }
    if (conversationMode || busy) {
      stopAll();
    } else {
      setOpen(true);
      toggleListening();
    }
  };

  // Focus the box when the panel opens by keyboard, not when it opens by voice —
  // stealing focus mid-utterance pops the on-screen keyboard over the transcript.
  useEffect(() => {
    // Not on a phone. Focusing the box there raises the keyboard, which
    // covered the name buttons Aaria had just offered (3 October 2026).
    const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
    if (open && status === 'idle' && inputRef.current && !touch) inputRef.current.focus();
  }, [open, status]);

  if (silent || !signedIn) return null;

  const listening = status === 'listening';
  const thinking  = status === 'thinking';
  const speaking  = status === 'speaking';
  const busy      = listening || thinking || speaking;

  const orbColour = listening ? 'var(--red, #ef4444)'
    : thinking    ? 'var(--amber, #f59e0b)'
    : speaking    ? 'var(--green, #10b981)'
    : 'var(--primary)';

  const statusLine = listening ? (micLive ? 'Listening — speak now' : 'Opening the mic…')
    : thinking     ? 'Thinking…'
    : speaking     ? 'Speaking…'
    : here         ? `On ${here}. Say "open invoices", or ask me anything.`
    : 'Tap the mic, or type below.';

  function sendTyped(e) {
    e?.preventDefault?.();
    const t = typed.trim();
    if (!t) return;
    setTyped('');
    submit(t);
  }

  return (
    <>
      <style>{`
        @keyframes qkAariaPulse {
          0%,100% { box-shadow: 0 0 0 0 rgba(91,94,244,.42); }
          50%     { box-shadow: 0 0 0 14px rgba(91,94,244,0); }
        }
        @keyframes qkAariaRise {
          from { opacity: 0; transform: translateY(12px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        .qk-aaria-panel { animation: qkAariaRise .18s ease-out; background: #f4f6fb; }
        [data-theme="dark"] .qk-aaria-panel { background: #161b27; }
        [data-theme="amoled"] .qk-aaria-panel { background: #0a0a0a; }
        .qk-aaria-orb:focus-visible { outline: 3px solid var(--primary); outline-offset: 3px; }
        @media (prefers-reduced-motion: reduce) {
          .qk-aaria-orb, .qk-aaria-panel { animation: none !important; }
        }
      `}</style>

      {/* ── panel ────────────────────────────────────────────────────────── */}
      {open && (
        <div
          className="qk-aaria-panel"
          role="dialog"
          aria-label="Aaria assistant"
          style={{
            position: 'fixed',
            right: 16,
            bottom: 'calc(150px + env(safe-area-inset-bottom, 0px))',
            width: 'min(370px, calc(100vw - 32px))',
            // SOLID, NOT --surface. --surface is a translucent glass tint in the
            // light theme, so the dashboard's text showed straight through the
            // panel and made Aaria's reply hard to read (founder's screenshot,
            // 1 Oct 2026). --bg turned out to be see-through too: the light
            // theme redefines it as 55%-clear glass (globals.css), and the
            // screenshots of 3 Oct still show the dashboard through the panel.
            // So the colour is set by the .qk-aaria-panel rule above, as a
            // fixed opaque value per theme - no theme variable can thin it.
            border: '1px solid var(--border)',
            borderRadius: 16,
            boxShadow: '0 18px 44px rgba(0,0,0,.17)',
            padding: 16,
            // A long list of names must scroll inside the panel, not push the
            // panel off the top of the screen.
            maxHeight: 'calc(100dvh - 190px - env(safe-area-inset-bottom, 0px))',
            overflowY: 'auto',
            zIndex: 9998,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <span style={{
              width: 8, height: 8, borderRadius: '50%', background: orbColour,
              flexShrink: 0,
            }} />
            <strong style={{ fontSize: 14, color: 'var(--text)' }}>Aaria</strong>
            <span style={{ flex: 1 }} />
            <button
              onClick={() => { stopAll(); setOpen(false); setError(''); }}
              aria-label="Close Aaria"
              style={{
                border: 'none', background: 'transparent', cursor: 'pointer',
                color: 'var(--text-muted)', fontSize: 20, lineHeight: 1, padding: 4,
              }}
            >×</button>
          </div>

          {/* The chosen face, alive, while the panel is open - on every screen,
              including keep-listening mode. Only with the switch on. */}
          {faceOn && !onStagePage && (
            <>
              <AariaLiveFace status={status} height={190} />
              <p style={{ margin: '-4px 0 8px', fontSize: 11, textAlign: 'right' }}>
                <Link href="/aaria-stage" style={{ color: 'var(--text-subtle)' }} onClick={() => { stopAll(); setOpen(false); }}>Change face</Link>
              </p>
            </>
          )}

          <p style={{
            margin: '0 0 10px', fontSize: 12.5, color: 'var(--text-subtle)', lineHeight: 1.5,
          }}>{statusLine}</p>

          {interim && (
            <p style={{
              margin: '0 0 8px', fontSize: 14, color: 'var(--text-muted)',
              fontStyle: 'italic', lineHeight: 1.5,
            }}>{interim}</p>
          )}

          {transcript && (
            <p style={{
              margin: '0 0 8px', fontSize: 14.5, color: 'var(--text)', lineHeight: 1.5,
            }}>{transcript}</p>
          )}

          {reply && (
            <div style={{
              background: 'var(--bg)', border: '1px solid var(--border)',
              borderRadius: 10, padding: '10px 12px', marginBottom: 10,
            }}>
              <p style={{ margin: 0, fontSize: 14, color: 'var(--text)', lineHeight: 1.55 }}>
                {reply}
              </p>
            </div>
          )}

          {/* "Which Venu?" - every match as a button. Saying the name works
              too; tapping is exact, which matters when two share a name. */}
          {Array.isArray(choices) && choices.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
              {choices.map((c, i) => (
                <button
                  key={c.id || `${c.name}-${i}`}
                  type="button"
                  onClick={() => choose(c)}
                  style={{
                    textAlign: 'left', padding: '10px 12px', borderRadius: 10,
                    border: '1.5px solid var(--primary)', background: 'transparent',
                    color: 'var(--text)', fontSize: 14, fontWeight: 600,
                    fontFamily: 'inherit', cursor: 'pointer',
                  }}
                >{c.label || c.name}</button>
              ))}
            </div>
          )}

          {error && (
            <div style={{
              background: 'var(--red-dim, rgba(220,38,38,.08))',
              border: '1px solid rgba(220,38,38,.22)',
              borderRadius: 10, padding: '8px 11px', marginBottom: 10,
            }}>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--red, #c0392b)' }}>{error}</p>
            </div>
          )}

          <form onSubmit={sendTyped} style={{ display: 'flex', gap: 8 }}>
            <input
              ref={inputRef}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Type instead…"
              aria-label="Type a message to Aaria"
              style={{
                flex: 1, minWidth: 0, background: 'var(--bg)',
                border: '1.5px solid var(--border)', borderRadius: 10,
                color: 'var(--text)', padding: '9px 11px', fontSize: 14,
                fontFamily: 'inherit', outline: 'none',
              }}
            />
            <button
              type="submit"
              disabled={!typed.trim()}
              style={{
                border: 'none', borderRadius: 10, padding: '9px 15px',
                background: typed.trim() ? 'var(--primary)' : 'var(--surface-hover, var(--border))',
                // #fff is deliberate: this sits on the filled accent colour, not
                // on the theme surface, so it must stay light in both themes.
                color: typed.trim() ? '#fff' : 'var(--text-subtle)',
                fontSize: 14, fontWeight: 600, fontFamily: 'inherit',
                cursor: typed.trim() ? 'pointer' : 'not-allowed',
              }}
            >Send</button>
          </form>

          <p style={{
            margin: '10px 0 0', fontSize: 11, color: 'var(--text-subtle)', lineHeight: 1.5,
          }}>
            Ctrl+Space to talk from anywhere · Esc to stop
          </p>

          {/* The face switch, where it can be found: in Aaria's own panel.
              Off by default; one tap turns the animated face on or off. */}
          <p style={{ margin: '8px 0 0', fontSize: 12 }}>
            <button
              type="button"
              onClick={() => setFaceOn(!faceOn)}
              aria-pressed={faceOn}
              data-testid="aaria-face-switch"
              style={{
                border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)',
                borderRadius: 999, padding: '5px 12px', fontSize: 12, fontFamily: 'inherit', cursor: 'pointer',
              }}
            >{faceOn ? 'Hide Aaria’s face' : 'Show Aaria’s face'}</button>
            {faceOn && (
              <Link href="/aaria-stage" style={{ marginLeft: 10, color: 'var(--text-subtle)' }}
                onClick={() => { stopAll(); setOpen(false); }}>Choose her face</Link>
            )}
          </p>

          {/* Which listener heard the last sentence. On screen, at the moment
              it happened, so nobody has to dig in settings to find out. */}
          {heardBy && (
            <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--text-subtle)' }}>
              {heardBy.path === 'engine'
                ? `Heard by Aaria${heardBy.finaliseMs != null ? ` · ready in ${(heardBy.finaliseMs / 1000).toFixed(1)} s` : ''}`
                : `Heard by your phone's own listener${heardBy.reason ? ` (${heardBy.reason})` : ''}`}
            </p>
          )}

          {/* An always-open microphone must always be visible. This line is the
              only honest way to ship a wake word in a browser. */}
          {hotwordOn && (
            <p style={{
              margin: '6px 0 0', fontSize: 11, color: 'var(--text-subtle)',
              display: 'flex', alignItems: 'center', gap: 5,
            }}>
              <span style={{
                width: 6, height: 6, borderRadius: '50%',
                background: 'var(--green, #10b981)', flexShrink: 0,
              }} />
              Wake word on — this tab is listening for your wake word.
            </p>
          )}

          {/* Conversation mode indicator */}
          {conversationMode && (
            <p
              data-testid="conversation-mode-indicator"
              style={{
                margin: '6px 0 0', fontSize: 11, color: 'var(--text-subtle)',
                display: 'flex', alignItems: 'center', gap: 5,
              }}
            >
              <span style={{
                width: 6, height: 6, borderRadius: '50%',
                background: 'var(--primary)', flexShrink: 0,
              }} />
              Listening continuously — tap to stop
            </p>
          )}
        </div>
      )}

      {/* ── orb ──────────────────────────────────────────────────────────── */}
      <button
        className="qk-aaria-orb"
        onPointerDown={handlePointerDown}
        onPointerUp={clearPressTimer}
        onPointerCancel={clearPressTimer}
        onPointerLeave={clearPressTimer}
        onClick={handleOrbClick}
        onContextMenu={(e) => { e.preventDefault(); setOpen((v) => !v); }}
        aria-label={conversationMode ? 'Listening continuously — tap to stop' : busy ? 'Stop Aaria' : 'Talk to Aaria'}
        title={conversationMode ? 'Listening continuously — tap to stop' : busy ? 'Stop (Esc)' : 'Talk to Aaria (Ctrl+Space)'}
        style={{
          position: 'fixed',
          right: 16,
          bottom: 'calc(86px + env(safe-area-inset-bottom, 0px))',
          width: 56, height: 56, borderRadius: '50%', border: 'none',
          background: faceOn ? 'transparent' : orbColour, padding: 0,
          // #fff on a filled accent circle — same reasoning as the Send button.
          color: '#fff',
          fontSize: 23, cursor: 'pointer', zIndex: 9999,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: '0 6px 20px rgba(0,0,0,.22)',
          animation: listening ? 'qkAariaPulse 1.5s infinite' : 'none',
          transition: 'background .2s',
        }}
      >
        {faceOn
          ? <AariaFace status={status} size={56} />
          : (listening ? '⏹' : thinking ? '…' : speaking ? '🔊' : '🎙️')}

        {/* Aaria noticed something. A dot, not a sound — she tells you when you
            open her, never on her own. See rule 1 in src/lib/aaria-watch.js. */}
        {notice && !open && (
          <span
            aria-hidden="true"
            style={{
              position: 'absolute', top: 2, right: 2,
              minWidth: 18, height: 18, padding: '0 4px',
              borderRadius: 9, background: 'var(--red, #ef4444)',
              // On a filled badge, not on the theme surface.
              color: '#fff',
              fontSize: 11, fontWeight: 700, lineHeight: '18px',
              border: '2px solid var(--surface)',
            }}
          >{notice.count > 9 ? '9+' : notice.count}</span>
        )}
      </button>
    </>
  );
}
