// src/lib/tts.js  v4 (Safeguards for Cloned Voices - CARD AG-AARIA-24)
// Voice realism: interrupt handling, contextual responses, latency reduction.
//   Option A: Browser SpeechSynthesis (free, immediate, weak on Indic)
//   Option B: ElevenLabs direct (own/preset cloned voice, requires key + consent)
//   Option C: Pranix Aaria (shared voice engine — natural Indic reply voice)
//
// Cloned Voice Safeguards:
// - Refuses custom voices on outbound messages, calls, export, and restricted purposes
//   (money/payment/UPI, SOS, alarm/reminder-alarm, action-confirmation).
// - Shows visible tag "AI voice of <name>" while custom voice is speaking.

import { resolveVoicePlayback, setCustomVoiceSpeaking } from './cloned-voice-safeguards.js';
import { speechStarted, speechEnded } from './avatar/speech-signal.js';
import { hasAudioRoute, replyAudioStarting, replyAudioDone } from './audio-route.js'; // V1

const ELEVENLABS_BASE = 'https://api.elevenlabs.io/v1';
const DEFAULT_VOICES = {
  neutral_female: '21m00Tcm4TlvDq8ikWAM', // Rachel
  neutral_male:   'pNInz6obpgDQGcFmaJgB',  // Adam
};

// A language is "Indic" for reply purposes when it isn't English.
export function isIndicLang(lang) {
  if (!lang) return false;
  return !/^en/i.test(String(lang).trim());
}

// ── Interrupt handling ──────────────────────────────────────────────────────
// Stop any ongoing TTS immediately (called when user starts speaking)
export function interruptTTS() {
  if (typeof window === 'undefined') return;
  setCustomVoiceSpeaking(false);
  if (window.speechSynthesis && window.speechSynthesis.speaking) {
    window.speechSynthesis.cancel();
  }
  // Also stop any ElevenLabs / Aaria audio
  if (window.__qkActiveAudio) {
    try { window.__qkActiveAudio.pause(); window.__qkActiveAudio.src = ''; } catch {}
    window.__qkActiveAudio = null;
  }
}

// ── Browser TTS ─────────────────────────────────────────────────────────────
export function speakBrowser(text, { lang = 'en-IN', rate = 1, pitch = 1 } = {}) {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.speechSynthesis) {
      reject(new Error('SpeechSynthesis not available'));
      return;
    }
    window.speechSynthesis.cancel(); // always interrupt previous
    const utt   = new SpeechSynthesisUtterance(text);
    utt.lang    = lang;
    utt.rate    = rate;
    utt.pitch   = pitch;
    utt.onend   = () => resolve();
    utt.onerror = (e) => reject(new Error('TTS error: ' + e.error));
    window.speechSynthesis.speak(utt);
  });
}

// Note: Direct ElevenLabs synthesis from client removed in AG-AARIA-24.
// Cloned-voice synthesis is performed securely server-side via /api/voice/tts.

// ── Aaria TTS (shared voice engine; Sarvam Bulbul v3 for Indic lives behind it) ──
// Calls our server route /api/voice/tts, which proxies Aaria. No vendor key here.
// Throws on any failure so speak() falls through to the next option.
function base64ToArrayBuffer(b64) {
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export async function speakAaria(text, { lang = 'hi-IN', authToken = null, qualityTier = 'standard', purpose = 'general' } = {}) {
  if (!authToken) throw new Error('Aaria requires an auth token');
  const res = await fetch('/api/voice/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ text, lang, quality_tier: qualityTier, purpose }),
  });
  if (!res.ok) throw new Error(`Aaria route ${res.status}`);
  const json = await res.json();

  // Expose the visual companion (expression + caption timing) for the Aaria orb.
  if (typeof window !== 'undefined' && json?.visual_companion) {
    window.__qkVisualCompanion = json.visual_companion;
  }

  const meta = {
    clonedVoice: Boolean(json?.cloned_voice),
    voiceName: json?.voice_name || '',
    lang,
    codec: json?.codec || '',
  };
  if (typeof console !== 'undefined') {
    console.log('[QK TTS] aaria ok', {
      lang,
      provider: json?.provider || 'aaria',
      speaker: json?.speaker || (json?.cloned_voice ? 'own-voice' : 'engine-default'),
    });
  }
  if (json?.audio) { await playAudioBuffer(base64ToArrayBuffer(json.audio), meta); return; }
  if (json?.audio_url) { await playAudioUrl(json.audio_url, false, meta); return; }
  throw new Error(`Aaria unavailable: ${json?.reason || 'no_audio'}`);
}

// ── Playback with interrupt support ─────────────────────────────────────────
export function playAudioBuffer(buffer, meta = {}) {
  const mime = meta?.codec === 'wav' ? 'audio/wav' : 'audio/mpeg';
  const blob = new Blob([buffer], { type: mime });
  return playAudioUrl(URL.createObjectURL(blob), true, meta);
}

export function playAudioUrl(url, revoke = false, { clonedVoice = false, voiceName = '', lang = 'en' } = {}) {
  return new Promise((resolve, reject) => {
    interruptTTS();
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
      if (revoke && typeof URL !== 'undefined' && URL.revokeObjectURL) {
        try { URL.revokeObjectURL(url); } catch {}
      }
      resolve();
      return;
    }
    const audio = new Audio(url);
    window.__qkActiveAudio = audio;
    const cleanup = () => {
      if (revoke && typeof URL !== 'undefined' && URL.revokeObjectURL) {
        try { URL.revokeObjectURL(url); } catch {}
      }
      window.__qkActiveAudio = null;
      setCustomVoiceSpeaking(false);
      replyAudioDone();
    };
    // 4.1: say when the sound REALLY starts and stops (src/lib/avatar/
    // speech-signal.js). 'playing' is the first audible frame, not the moment
    // play() was asked for; 'pause' is how an interruption shows up, because
    // interruptTTS() pauses the element and never lets it reach 'ended'.
    let signalId = null;
    const signalEnd = (reason) => {
      if (signalId !== null) { speechEnded(signalId, reason); signalId = null; }
    };
    if (typeof audio.addEventListener === 'function') {
      audio.addEventListener('playing', () => {
        if (signalId !== null) return;
        const secs = Number(audio.duration);
        signalId = speechStarted({
          source: 'aaria',
          durationMs: Number.isFinite(secs) && secs > 0 ? secs * 1000 : null,
        });
      });
      audio.addEventListener('ended', () => signalEnd('ended'));
      audio.addEventListener('pause', () => signalEnd(audio.ended ? 'ended' : 'interrupted'));
      audio.addEventListener('error', () => signalEnd('error'));
    }
    audio.onended = () => { cleanup(); resolve(); };
    audio.onerror = () => { cleanup(); reject(new Error('Playback failed')); };
    const start = () => {
      // Interrupted while the route was being set: never start late.
      if (window.__qkActiveAudio !== audio) {
        if (revoke && typeof URL !== 'undefined' && URL.revokeObjectURL) { try { URL.revokeObjectURL(url); } catch {} }
        resolve();
        return;
      }
      try {
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => {
              if (window.__qkActiveAudio === audio && clonedVoice) {
                setCustomVoiceSpeaking(true, voiceName, lang);
              }
            })
            .catch(err => {
              cleanup();
              reject(err);
            });
        } else {
          if (clonedVoice) {
            setCustomVoiceSpeaking(true, voiceName, lang);
          }
        }
      } catch (err) {
        cleanup();
        reject(err);
      }
    };
    // V1: on Bluetooth earbuds, leave the call channel first (Android app only;
    // at most 120 ms). Everywhere else this starts at once, exactly as before.
    if (hasAudioRoute()) replyAudioStarting().then(start, start);
    else start();
  });
}

// ── Primary TTS entry point ──────────────────────────────────────────────────
// Priority:
//   1. Explicit ElevenLabs own/preset voice — IF allowed by safeguards (in-app only, non-restricted).
//   2. Aaria (Indic replies → Sarvam Bulbul v3 behind Aaria, with purpose sent).
//   3. Legacy: Any ElevenLabs key (if permitted).
//   4. Native Android TTS bridge.
//   5. Browser SpeechSynthesis (last resort).
export async function speak(
  text,
  {
    elevenlabsKey = null,
    voiceId = null,
    lang = 'en-IN',
    provider = null,
    authToken = null,
    qualityTier = 'standard',
    purpose = 'general',
    isOutbound = false,
    isCall = false,
    isExport = false,
    hasConsent = false,
    voiceName = 'My Voice',
  } = {}
) {
  interruptTTS(); // Always interrupt before speaking

  // Evaluate safeguards
  const resolved = resolveVoicePlayback({
    provider,
    customVoiceId: voiceId,
    purpose,
    isOutbound,
    isCall,
    isExport,
    hasConsent,
  });

  const isCustomVoice = resolved.provider === 'own' && Boolean(resolved.customVoiceId);

  // 1. Cloned-voice synthesis & Indic speech are routed safely through /api/voice/tts
  if (authToken) {
    try {
      await speakAaria(text, { lang, authToken, qualityTier, purpose });
      return;
    } catch {
      /* fall through to native / browser voices */
    }
  }

  // 2. Native Android TTS bridge
  if (typeof window !== 'undefined' && typeof window.__QK_TTS__ === 'function') {
    try {
      if (typeof window.__QK_SET_LANG__ === 'function') {
        window.__QK_SET_LANG__(lang);
      }
      window.__QK_TTS__(text);
      return;
    } catch { /* fall through */ }
  }

  // 5. Browser last resort
  await speakBrowser(text, { lang });
}

// ── Deterministic TTS response formats ──────────────────────────────────────

// Standard response (used by voice/capture API)
export function buildTTSResponse(keep) {
  const content   = (keep.content    || '').slice(0, 80);
  const status    = (keep.status     || 'open').toUpperCase();
  const loopState = (keep.loop_state || 'open');
  return `Intent recorded: ${content}. Status: ${status}. State: ${loopState}. Next step unresolved.`;
}

// Contextual response: includes last intent + context match info
export function buildContextualTTSResponse(newKeep, prevKeep = null) {
  const content  = (newKeep.content    || '').slice(0, 80);
  const type     = (newKeep.intent_type || 'note');
  const stateMap = {
    START_OF_DAY:   'morning context matched',
    WORKING_HOURS:  'work context matched',
    EVENING:        'evening context matched',
    AT_HOME:        'home context matched',
    AT_WORK:        'work context matched',
    IN_TRANSIT:     'transit context matched',
    OFF_HOURS:      'off-hours context noted',
  };

  const now = new Date();
  const istHour = (now.getUTCHours() + 5.5 + now.getUTCMinutes() / 60) % 24;
  const userState = istHour >= 6 && istHour < 9   ? 'START_OF_DAY'
    : istHour >= 9  && istHour < 18 ? 'WORKING_HOURS'
    : istHour >= 18 && istHour < 21 ? 'EVENING'
    : 'OFF_HOURS';

  const contextNote = stateMap[userState] || '';
  const pendingNote = prevKeep
    ? `Previous pending: ${(prevKeep.content || '').slice(0, 40)}.`
    : '';

  return `Intent recorded: ${content}. Pending action: ${type}. Context: ${contextNote}. ${pendingNote} Next step unresolved.`;
}
