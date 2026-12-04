// src/lib/edge-offline-recognizer.js
// Offline Telugu recogniser (Aaria Edge, ported from PranixQuick/aaria-edge PR #23).
//
// What it is: the phone can write down Telugu speech itself with the Koyal te-120M
// model by Adalat AI (CC-BY-4.0) instead of sending the audio to the cloud.
// It is OFF by default and the setting lives on the phone (Aaria Edge keeps it).
// Whenever any on-phone check says no (wrong or missing model, low memory, heat,
// low battery, long speech, slow phone) the speech goes to the cloud exactly as
// before - nothing here can make QuietKeep stop hearing the person.
//
// This file is the app's side only: read/flip the switch, the credit line, and
// turning the phone's own transcript ('offlineTranscript' event) into the same
// "wake with words" QuietKeep already acts on.

/** The credit line the licence requires wherever the feature is offered. Shown in Settings → Voice. */
export const KOYAL_CREDIT = 'Koyal te-120M by Adalat AI, CC-BY-4.0';

// Same signed model list the set-up screen (/aaria-consent) uses. The plugin keeps
// it only in memory, so it is passed again before switching on, letting the
// Telugu model download start straight away if it is not on the phone yet.
export const MODELS_MANIFEST_URL =
  'https://github.com/PranixQuick/aaria-edge-models/releases/download/models-2026-10/manifest.json';
export const MODELS_MANIFEST_PUBLIC_KEY =
  'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE4hSD5nmqhyiuU76UNMOhBFAJDQDfkq3NqDpHB14Wc7Y9WjDqvQP2eBMyvQ05UdHDBDbr3sqinRzefOETbw2VXg==';

const MAX_TEXT = 300;

function edgeOf(win) {
  const edge = win?.Capacitor?.Plugins?.AariaEdge;
  return edge && typeof edge.getOfflineRecognizer === 'function' ? edge : null;
}

/** True when this phone's Aaria Edge has the offline recogniser (newer engine, Android app). */
export function offlineRecognizerAvailable(win = typeof window !== 'undefined' ? window : undefined) {
  return !!edgeOf(win);
}

/** Plain-words reason the phone is not using it right now. Pure. */
export function offlineReasonText(status) {
  if (!status || !status.on) return '';
  if (status.ready) return 'Ready: short Telugu commands are written down on this phone.';
  switch (status.reason) {
    case 'not_telugu': return 'Only works when your language is Telugu. Other languages use the cloud as usual.';
    case 'model_missing': return 'The Telugu voice file is not on this phone yet. It downloads on Wi-Fi.';
    case 'not_koyal_base': return 'The Telugu voice file on this phone is not the approved one, so the cloud is used.';
    case 'low_ram_phone': return 'This phone has too little memory for it, so the cloud is used.';
    case 'low_memory_now': return 'The phone is short of free memory right now, so the cloud is used.';
    case 'too_hot': return 'The phone is too hot right now, so the cloud is used.';
    case 'low_battery': return 'Battery is low, so the cloud is used until you charge.';
    case 'too_slow': return 'This phone was too slow at it, so it is resting for a day and the cloud is used.';
    default: return 'Not available right now, so the cloud is used as usual.';
  }
}

/** Reads the switch. Never throws; null when the plugin is not on this phone. */
export async function getOfflineRecognizer(win = typeof window !== 'undefined' ? window : undefined) {
  const edge = edgeOf(win);
  if (!edge) return null;
  try { return await edge.getOfflineRecognizer(); } catch { return null; }
}

/**
 * Flips the switch. Turning it on first hands the plugin the signed model list,
 * so a missing Telugu model starts downloading (Wi-Fi only - mobile data is never
 * allowed from here). Never throws; null when it could not be changed.
 */
export async function setOfflineRecognizer(on, win = typeof window !== 'undefined' ? window : undefined) {
  const edge = edgeOf(win);
  if (!edge || typeof edge.setOfflineRecognizer !== 'function') return null;
  if (on && typeof edge.configureSync === 'function') {
    try {
      await edge.configureSync({ manifestUrl: MODELS_MANIFEST_URL, manifestPublicKey: MODELS_MANIFEST_PUBLIC_KEY });
    } catch { /* not set up yet: the switch is still stored; the set-up screen downloads the model */ }
  }
  try { return await edge.setOfflineRecognizer({ on: !!on }); } catch { return null; }
}

/** The phone's transcript event -> the words QuietKeep acts on, or '' when there are none. Pure. */
export function offlineTranscriptText(ev) {
  if (!ev || typeof ev !== 'object' || ev.onDevice !== true) return '';
  if (typeof ev.text !== 'string') return '';
  const text = ev.text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  return /[\p{L}\p{N}]/u.test(text) ? text : '';
}

let attached = null;

/**
 * Listens once for the phone's own transcript and hands the words to QuietKeep
 * through the same door a one-breath "Hey Aaria, ..." uses (window.__qkOnWake with
 * { text }). Returns true when listening. Safe to call more than once.
 */
export function attachOfflineTranscript(win = typeof window !== 'undefined' ? window : undefined) {
  const edge = edgeOf(win);
  if (!edge || typeof edge.addListener !== 'function') return false;
  if (attached === edge) return true;
  attached = edge;
  try {
    Promise.resolve(edge.addListener('offlineTranscript', (ev) => {
      const text = offlineTranscriptText(ev);
      if (!text || typeof win.__qkOnWake !== 'function') return;
      try { win.__qkOnWake('aaria_edge_offline', { text }); } catch { /* the page is changing; nothing to do */ }
    })).catch(() => { attached = null; });
  } catch {
    attached = null;
    return false;
  }
  return true;
}

/** Tests only. */
export function _resetForTests() { attached = null; }
