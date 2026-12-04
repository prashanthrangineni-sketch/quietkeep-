// src/lib/audio-route.js
// V1 (3 Dec 2026): with Bluetooth earbuds, Aaria's replies play as media
// (loud, full quality), not as a phone call.
//
// The native side (android/.../plugins/AudioRoutePlugin.java) moves the phone
// off the call channel that the WebView's microphone switched on. It changes
// nothing when no media-capable Bluetooth output is connected, or during a
// real phone call. On the web and on iOS there is no plugin and every call
// here does nothing.
//
//   prepareReplyAudio() - the microphone has closed and a reply is coming.
//                         Called early so the earbuds can switch before the
//                         first word. Never waits.
//   replyAudioStarting() - a reply (or the thinking sound) starts playing:
//                         same, plus short media audio focus (music ducks).
//                         Waits at most 120 ms for the plugin.
//   replyAudioDone()    - playback ended: focus given back.

function plugin() {
  try {
    if (typeof window === 'undefined') return null;
    const p = window.Capacitor?.Plugins?.AudioRoute;
    return p && typeof p.forReply === 'function' ? p : null;
  } catch { return null; }
}

export const ROUTE_WAIT_MS = 120;

/** True only inside the Android app with the plugin (so the web path stays exactly as it was). */
export function hasAudioRoute() { return !!plugin(); }

export function prepareReplyAudio() {
  const p = plugin();
  if (!p) return;
  try { p.prepare().catch(() => {}); } catch { /* never breaks a turn */ }
}

export async function replyAudioStarting(waitMs = ROUTE_WAIT_MS) {
  const p = plugin();
  if (!p) return;
  try {
    await Promise.race([p.forReply().catch(() => {}), new Promise((r) => setTimeout(r, waitMs))]);
  } catch { /* never breaks a turn */ }
}

export function replyAudioDone() {
  const p = plugin();
  if (!p) return;
  try { p.done().catch(() => {}); } catch { /* never breaks a turn */ }
}
