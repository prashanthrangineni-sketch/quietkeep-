// src/lib/listen-stream.js
// Hear the person WHILE they speak, through Aaria's engine. (plan step 11, part 3)
//
// WHAT THIS REPLACES, AND WHY
// The live microphone in QuietKeep (src/lib/context/aaria.jsx) used the
// phone's own built-in recogniser - the one the browser provides. That
// recogniser:
//   - is not the one we measured: every number on the NVIDIA slide is Sarvam
//     saaras:v4 through the engine, not the phone's recogniser;
//   - cannot be handed the names this user says, so "Surya Kiran" stays at the
//     mercy of a general model (the boost list in src/lib/spoken-names.js only
//     ever reached the Android background service, not the dock);
//   - is tuned for English and cannot be configured.
//
// The engine's /api/voice/listen-stream socket (pranix-aaria #164/#165) takes
// audio as it is spoken and returns words as they are heard. Measured on the
// same 150 recordings (realtime-asr-benchmark run #1, 1 Oct 2026):
//   Telugu 13.3% word error (batch 13.0%), Hindi 7.0%, English 4.4%;
//   finished sentence 0.50 s p50 / 0.65 s p95 after "stop".
//
// HOW A TURN WORKS
//   1. The socket opens and the microphone starts AT THE SAME TIME. Audio
//      spoken before the engine says "ready" is kept and sent the moment it
//      does, so a slow first connection does not cost the first words.
//   2. 100 ms frames of 16 kHz mono 16-bit audio go up as they are captured.
//   3. "Has the person stopped?" is decided HERE, with the same per-language
//      silence wait the old path used (src/lib/endpointing.js). Loudness on
//      the microphone and any word coming back both count as speech.
//   4. On stop: {"event":"stop"}, wait for {"event":"done"}, hand the text on.
//
// FALLBACK IS THE DEFAULT POSTURE
// If anything goes wrong before a single word has been heard - no socket, no
// "ready" in time, a refusal, no microphone - the caller falls back to the
// phone's own recogniser and the person never sees a difference. If it goes
// wrong after words were heard, we keep the words.
//
// Everything that touches the browser is injectable, so the whole turn runs
// under plain node in tests/listen-stream.test.mjs.

export const LISTEN_STREAM_URL = 'wss://pranix-aaria.onrender.com/api/voice/listen-stream';
// The engine checks who opens a listening socket (pranix-aaria
// src/caller_auth.py). A browser cannot set headers on a WebSocket, so the
// short-lived pass rides as ?pass=. No pass -> the URL is exactly as before.
export function withPass(url, pass) {
  if (!pass || typeof pass !== 'string') return url;
  return `${url}${url.includes('?') ? '&' : '?'}pass=${encodeURIComponent(pass)}`;
}

export const ENGINE_HEALTH_URL = 'https://pranix-aaria.onrender.com/api/health';
// T36 part 2 (3 Dec 2026): wake with the engine's cheapest endpoint. /api/health
// probes ffmpeg and memory on every call; /api/ping does nothing, and ?warm=1
// also opens the engine's pooled connection to the speech provider, so the
// turn that follows skips DNS + TCP + TLS. An older engine without /api/ping
// answers 404 - and is woken up all the same.
export const ENGINE_WARM_URL = 'https://pranix-aaria.onrender.com/api/ping?warm=1';

export const TARGET_RATE   = 16000;
export const FRAME_SAMPLES = 1600;   // 100 ms at 16 kHz
export const READY_TIMEOUT_MS   = 7000;
export const RETRY_DELAY_MS     = 800;
export const DONE_TIMEOUT_MS    = 5000;
export const LATE_READY_GRACE_MS = 4000;  // person stopped before the engine was ready: wait this long for it
export const NOTHING_HEARD_MS   = 8000;  // tapped the mic and said nothing
export const BUZZ_FRAMES       = 3;     // the first 300 ms after the mic opens: the "speak now" buzz, not the person
export const ENGINE_HOLD_MS     = 1000;  // new words from the engine count only this soon after a voice
export const MAX_KEYTERMS       = 40;

const PREF_KEY = 'qk_listen_stream';
const LAST_KEY = 'qk_listen_last';

// ── preferences ──────────────────────────────────────────────────────────────

/** On unless the person switched it off in Voice settings. */
export function listenStreamWanted(storage) {
  try {
    const s = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    return (s?.getItem(PREF_KEY) ?? '1') !== '0';
  } catch { return true; }
}

export function setListenStreamWanted(on, storage) {
  try {
    const s = storage || localStorage;
    s.setItem(PREF_KEY, on ? '1' : '0');
  } catch {}
}

// NVIDIA Nemotron for English (Aaria plan item 7, due 6 November).
// OFF unless the person switches it on in Voice settings. Measured through
// the engine on 13 Oct 2026 (50 FLEURS English recordings): 7.7% word error,
// finished sentence ~0.25 s after stop - faster than Sarvam, but Sarvam was
// more accurate on the same set (4.3%). So it is a choice, not the default.
const NEMOTRON_KEY = 'qk_listen_nemotron';

export function nemotronWanted(storage) {
  try {
    const s = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    return s?.getItem(NEMOTRON_KEY) === '1';
  } catch { return false; }
}

export function setNemotronWanted(on, storage) {
  try {
    const s = storage || localStorage;
    s.setItem(NEMOTRON_KEY, on ? '1' : '0');
  } catch {}
}

/** Which recogniser to ask the engine for. Nemotron serves English only;
 *  every other language stays on the engine's default. */
export function engineFor(lang, wantNemotron) {
  const short = String(lang || '').split('-')[0].toLowerCase();
  return wantNemotron && short === 'en' ? 'nemotron' : undefined;
}

const INDIC_FALLBACK_LOCALES = {
  te: 'te-IN', hi: 'hi-IN', ta: 'ta-IN', kn: 'kn-IN',
  ml: 'ml-IN', bn: 'bn-IN', gu: 'gu-IN', mr: 'mr-IN',
};

/**
 * Pick the browser SpeechRecognition fallback language without forcing en-IN
 * when the user may speak another language. Explicit non-English choice wins;
 * otherwise returns '' so the device recognizer uses auto/system default.
 */
export function resolveFallbackListenLang({ voiceLang = '', browserLang = '' } = {}) {
  const normalize = (v) => {
    const raw = String(v || '').trim();
    if (!raw || /^(auto|unknown)$/i.test(raw)) return '';
    return INDIC_FALLBACK_LOCALES[raw.toLowerCase()] || raw;
  };
  const chosen = normalize(voiceLang);
  if (chosen && !/^en\b/i.test(chosen)) return chosen;
  const browser = normalize(browserLang);
  if (browser && !/^en\b/i.test(browser)) return browser;
  return '';
}

/** What happened on the last turn - shown in Voice settings so a phone test has evidence. */
export function recordLastListen(info, storage) {
  try {
    const s = storage || localStorage;
    s.setItem(LAST_KEY, JSON.stringify({ ...info, at: new Date().toISOString() }));
  } catch {}
}

export function readLastListen(storage) {
  try {
    const s = storage || localStorage;
    return JSON.parse(s.getItem(LAST_KEY) || 'null');
  } catch { return null; }
}

/**
 * What the server keeps about how a sentence was heard: a fixed set of small
 * fields, nothing free-form beyond two short labels. Anything else the phone
 * sends is dropped. Returns null when there is nothing worth keeping.
 */
export function cleanListenEvidence(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  if (['engine', 'phone', 'none'].includes(raw.path)) out.path = raw.path;
  if (['nemotron', 'sarvam'].includes(raw.engine)) out.engine = raw.engine;
  for (const k of ['firstWordsMs', 'finaliseMs', 'keyterms', 'heardMs', 'speechMs', 'liveSpeechMs', 'peak', 'floor', 'chars', 'micLiveMs']) {
    const v = raw[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(v * 10000) / 10000;
  }
  for (const k of ['reason', 'stopReason']) {
    if (typeof raw[k] === 'string' && raw[k]) out[k] = raw[k].slice(0, 80);
  }
  return out.path ? out : null;
}

/** Does this browser have everything a streaming turn needs? */
export function streamingSupported(win) {
  const w = win || (typeof window !== 'undefined' ? window : null);
  if (!w) return false;
  return !!(w.WebSocket
    && w.navigator?.mediaDevices?.getUserMedia
    && (w.AudioContext || w.webkitAudioContext));
}

/** Wake the engine before the person taps the mic (free hosting sleeps). Never throws. */
export function warmEngine(fetchImpl) {
  try {
    const f = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    f?.(ENGINE_WARM_URL, { mode: 'no-cors', cache: 'no-store' }).catch(() => {});
  } catch {}
}

// T36 part 2: warm the WHOLE reply path the moment a turn is coming - the wake
// word, the mic button, a hotword - not only the engine:
//   1. the engine itself (and its provider connection), straight from the phone;
//   2. QuietKeep's own voice function on Vercel (GET /api/voice/tts), which
//      starts a cold function instance and has it ping the engine, so the
//      reply's voice fetch lands on a warm function with a warm connection.
// At most once every 20 s, so a conversation does not ping on every turn.
export const PREWARM_MIN_GAP_MS = 20 * 1000;
export const VOICE_FN_WARM_URL = '/api/voice/tts';
let lastPrewarmAt = -Infinity;
export function prewarmVoicePath({ fetchImpl, now } = {}) {
  try {
    const t = (now || Date.now)();
    if (t - lastPrewarmAt < PREWARM_MIN_GAP_MS) return false;
    lastPrewarmAt = t;
    warmEngine(fetchImpl);
    const f = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    // The voice function's answer says whether the engine is up, waking or
    // refusing (see "THE ENGINE IS DOWN" below). Reading it costs nothing more.
    f?.(VOICE_FN_WARM_URL, { method: 'GET', cache: 'no-store' })
      ?.then?.((r) => (r && typeof r.json === 'function' ? r.json() : null))
      ?.then?.((j) => { noteEngineHealth(j?.engine); })
      ?.catch?.(() => {});
    return true;
  } catch { return false; }
}
export function _resetPrewarmForTests() { lastPrewarmAt = -Infinity; }

// THE ENGINE IS DOWN: DO NOT MAKE THE PERSON SAY IT TWICE. (7 December 2026)
// On 7 December the engine's hosting was switched off over an unpaid bill and
// every address on it answered "503". QuietKeep already falls back to the
// phone's own recogniser when the engine cannot be reached - but it found that
// out afresh on EVERY turn: open the socket, fail, wait 0.8 s, fail, wait
// 0.8 s, fail, and only then open the phone's recogniser. The person had
// usually finished the sentence by then and was asked to say it again. Every
// turn, for as long as the engine stayed down.
//
// Now a failed connection is remembered for a short while:
//   - the engine refused or could not be reached   -> two minutes
//   - the engine was only slow to wake              -> 45 seconds
// While it is remembered, a turn does not try the engine at all: it goes
// straight to the phone's recogniser, with no wait and nothing to repeat.
// After that the next turn tries the engine ONCE, without the two retries, so
// a still-dead engine costs a fraction of a second, not two and a half.
// Anything that shows the engine alive (a socket that says "ready", or the
// voice function reporting it up) forgets the failure at once, so the better
// recogniser comes back by itself the turn after the engine does.
// Kept in memory only: closing the app forgets it.
export const ENGINE_DOWN_HOLD_MS   = 2 * 60 * 1000;
export const ENGINE_WAKING_HOLD_MS = 45 * 1000;
let engineDownUntil = 0;
let engineSuspect = false;   // it failed last time and has not been seen alive since

export function noteEngineDown(nowMs = Date.now(), holdMs = ENGINE_DOWN_HOLD_MS) {
  engineSuspect = true;
  engineDownUntil = Math.max(engineDownUntil, nowMs + holdMs);
}
export function noteEngineUp() { engineSuspect = false; engineDownUntil = 0; }
/** True while a recent failure is remembered: go straight to the phone's recogniser. */
export function engineLikelyDown(nowMs = Date.now()) { return nowMs < engineDownUntil; }
/** True from a failure until the engine is next seen alive. */
export function engineIsSuspect() { return engineSuspect; }
/**
 * What GET /api/voice/tts said about the engine: "up", "waking" or "http_503".
 * A 5xx is the hosting saying the engine is not there. Any other HTTP answer
 * (an older engine without /api/ping says 404) came from a live engine.
 * "waking" and anything unrecognised change nothing.
 */
export function noteEngineHealth(engine, nowMs = Date.now()) {
  const v = String(engine || '');
  if (v === 'up' || /^http_[1-4]\d\d$/.test(v)) noteEngineUp();
  else if (/^http_5\d\d$/.test(v)) noteEngineDown(nowMs);
}
export function _resetEngineDownForTests() { engineDownUntil = 0; engineSuspect = false; }

// Reasons that mean "the engine could not be reached", as opposed to the
// microphone being blocked or the person saying nothing.
const ENGINE_UNREACHABLE = new Set(['socket error', 'socket closed', 'could not open the socket']);
const ENGINE_SLOW = new Set(['engine not ready in time', 'not ready when the person stopped']);

// KEEP THE ENGINE AWAKE WHILE QUIETKEEP IS ON SCREEN. (7 October 2026)
// At the NVIDIA meetup one of the founder's three turns never reached the
// engine: "engine not ready in time", and the phone's own recogniser took
// over. The engine runs on free hosting that goes to sleep after about
// fifteen minutes with no traffic and takes far longer than the four-second
// wait to wake. QuietKeep woke it once, when the assistant first loaded; an
// app left open longer than that found it asleep again.
// Now: wake it on load, again whenever QuietKeep comes back on screen, and
// every ten minutes while it stays on screen. Nothing is sent while the app
// is in the background, so a phone in a pocket costs nothing.
export const ENGINE_KEEP_WARM_MS = 10 * 60 * 1000;

/** Returns a function that stops keeping the engine warm. Never throws. */
export function keepEngineWarm({ doc, fetchImpl, setInt, clearInt, everyMs = ENGINE_KEEP_WARM_MS } = {}) {
  const d = doc || (typeof document !== 'undefined' ? document : null);
  const si = setInt || (typeof setInterval !== 'undefined' ? setInterval : null);
  const ci = clearInt || (typeof clearInterval !== 'undefined' ? clearInterval : null);
  const onScreen = () => !d || d.visibilityState !== 'hidden';
  const wake = () => { if (onScreen()) warmEngine(fetchImpl); };
  wake();
  try { d?.addEventListener?.('visibilitychange', wake); } catch {}
  let timer = null;
  try { timer = si ? si(wake, everyMs) : null; } catch {}
  return () => {
    try { d?.removeEventListener?.('visibilitychange', wake); } catch {}
    try { if (timer !== null && ci) ci(timer); } catch {}
  };
}

// ── audio arithmetic (pure) ──────────────────────────────────────────────────

/** Average-down to 16 kHz. Input already at 16 kHz is returned as is. */
export function downsampleTo16k(input, inRate) {
  if (!input || !input.length) return new Float32Array(0);
  if (!inRate || inRate === TARGET_RATE) return input;
  if (inRate < TARGET_RATE) return input; // never upsample; the engine copes
  const ratio = inRate / TARGET_RATE;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  let pos = 0;
  for (let i = 0; i < outLen; i++) {
    const end = Math.min(input.length, Math.round((i + 1) * ratio));
    let sum = 0, n = 0;
    for (; pos < end; pos++) { sum += input[pos]; n++; }
    out[i] = n ? sum / n : 0;
  }
  return out;
}

/** Float [-1, 1] → 16-bit little-endian samples. */
export function floatToPcm16(input) {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const v = Math.max(-1, Math.min(1, input[i]));
    out[i] = v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff);
  }
  return out;
}

export function rms(input) {
  if (!input || !input.length) return 0;
  let s = 0;
  for (let i = 0; i < input.length; i++) s += input[i] * input[i];
  return Math.sqrt(s / input.length);
}

/**
 * Collects samples into fixed 100 ms frames.
 * push(Float32Array) returns the complete frames it produced.
 */
export function createFramer(frameSamples = FRAME_SAMPLES) {
  let buf = new Float32Array(0);
  return {
    push(samples) {
      const merged = new Float32Array(buf.length + samples.length);
      merged.set(buf, 0); merged.set(samples, buf.length);
      const frames = [];
      let off = 0;
      while (merged.length - off >= frameSamples) {
        frames.push(merged.slice(off, off + frameSamples));
        off += frameSamples;
      }
      buf = merged.slice(off);
      return frames;
    },
  };
}

/**
 * Loudness-based speech detector.
 *
 * WHAT WENT WRONG THE FIRST TIME (2 October 2026, the founder's first test)
 * "Remind me to buy milk when I reach Mansoorabad" was cut after "Remind me to
 * buy". The first version learned the room's loudness from the first three
 * frames only. Tap and speak straight away and those frames ARE speech, so the
 * bar for "this is speech" was set above the person's own voice; nothing after
 * the first loud syllable counted, the silence wait ran out mid-sentence.
 *
 * NOW: the room level is the QUIETEST frame of the last three seconds. Speech
 * always has gaps between words, so that minimum finds the room even when the
 * person starts talking at once, keeps following it if the room changes, and
 * can never be set by the voice alone for long. Until a real gap has been
 * seen the detector says "not speech" - which only delays the start of the
 * silence wait, it can never end a turn early.
 */
//
// COUNTING THE VOICE AFTER THE FACT. (29 October 2026)
// The live answer above is right for "has the person stopped?", but it cannot
// count the words said BEFORE the first quiet frame: until a gap has been seen,
// the voice is its own room level. "call Surya", said as soon as the
// microphone opened, was counted as 0.2 s of speech in a 1.2 s turn, and the
// short-command guard asked again. At the end of the turn the whole turn's
// quietest frame is known, so every frame is counted again against it, and the
// larger of the two counts is the one reported.
export function createLoudness({ minLevel = 0.005, factor = 2.5, windowFrames = 30, keepFrames = 600 } = {}) {
  const recent = [];
  const all = [];
  let peak = 0;
  return {
    isSpeech(level) {
      recent.push(level);
      if (recent.length > windowFrames) recent.shift();
      if (all.length < keepFrames) all.push(level);
      if (level > peak) peak = level;
      let floor = Infinity;
      for (const v of recent) if (v < floor) floor = v;
      return level > Math.max(minLevel, floor * factor);
    },
    floor() { let f = Infinity; for (const v of recent) if (v < f) f = v; return recent.length ? f : 0; },
    peak() { return peak; },
    /** Frames that were speech, judged against the whole turn's quietest frame. */
    speechFramesInHindsight(skip = 0) {
      if (!all.length) return 0;
      let f = Infinity;
      for (const v of all) if (v < f) f = v;
      const bar = Math.max(minLevel, f * factor);
      let n = 0;
      for (let i = skip; i < all.length; i++) if (all[i] > bar) n++;
      return n;
    },
  };
}

export function cleanKeyterms(list) {
  const seen = new Set(), out = [];
  for (const raw of list || []) {
    const t = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!t || t.length > 60) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k); out.push(t);
    if (out.length >= MAX_KEYTERMS) break;
  }
  return out;
}

// ── one listening turn ───────────────────────────────────────────────────────

class ListenStreamError extends Error {
  // fallback:   true = the engine path failed; use the phone's own recogniser.
  // lostSpeech: true = the person had already spoken and those words were not
  //             heard by anyone - ask them to say it again.
  constructor(reason, { fallback = true, lostSpeech = false } = {}) {
    super(reason);
    this.reason = reason;
    this.fallback = fallback;
    this.lostSpeech = lostSpeech;
  }
}

/**
 * Start one turn. Returns { result, stop, abort }.
 *   result  Promise<{ text, firstWordsMs, finaliseMs, keyterms }>
 *           rejects with { reason, fallback, lostSpeech } - fallback === true
 *           means "the engine path failed, use the phone's own recogniser".
 *           Stopping or saying nothing rejects with fallback === false.
 *   stop()  the person tapped stop: finish now and keep what was said.
 *   abort() drop everything (the assistant was closed).
 */
export function startListenStream({
  lang,
  engine,               // 'nemotron' to ask the engine for NVIDIA Nemotron (English only)
  keyterms = [],
  silenceMs,
  maxMs = 15000,
  pass = null,          // short-lived engine pass from /api/voice/engine-pass (never the key)
  onPartial = () => {},
  onSpeech = () => {},
  onLive = () => {},     // the microphone is open and audio is flowing
  deps = {},
} = {}) {
  const W = deps.window || (typeof window !== 'undefined' ? window : {});
  const WS = deps.WebSocket || W.WebSocket;
  const getUserMedia = deps.getUserMedia
    || ((c) => W.navigator.mediaDevices.getUserMedia(c));
  const AC = deps.AudioContext || W.AudioContext || W.webkitAudioContext;
  const setT = deps.setTimeout || setTimeout;
  const clearT = deps.clearTimeout || clearTimeout;
  const now = deps.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const wallNow = deps.wallNow || Date.now;   // for the "engine is down" memory
  const url = withPass(deps.url || LISTEN_STREAM_URL, pass);

  // The engine failed moments ago: do not open a socket or the microphone
  // here. The caller's fallback opens the phone's recogniser straight away,
  // and nothing the person says is lost in a wait. (See "THE ENGINE IS DOWN".)
  // Only where the phone HAS its own recogniser to go to. Where it has none,
  // the engine is the only way to be heard, so it is tried on every turn.
  const phoneCanListen = typeof deps.phoneCanListen === 'boolean'
    ? deps.phoneCanListen
    : !!(W.SpeechRecognition || W.webkitSpeechRecognition);
  if (phoneCanListen && engineLikelyDown(wallNow())) {
    return {
      result: Promise.reject(new ListenStreamError('engine down', { fallback: true, lostSpeech: false })),
      stop: () => {},
      abort: () => {},
    };
  }

  const t0 = now();
  const terms = cleanKeyterms(keyterms);
  let ws = null, stream = null, ctx = null, node = null, source = null;
  let ready = false, ended = false, stopSent = false, stopWhenReady = false;
  let speechSeen = false, firstWordsMs = null, tStop = null;
  let lastPartial = '';
  let engineUsed = null;   // what the engine said it used, from its "ready"
  const finals = [];
  const pending = [];                 // frames captured before "ready"
  const framer = createFramer();
  const loud = createLoudness();
  const timers = {};
  let resolveFn, rejectFn;
  const result = new Promise((res, rej) => { resolveFn = res; rejectFn = rej; });

  const clear = (k) => { if (timers[k]) { clearT(timers[k]); timers[k] = null; } };
  const clearAll = () => Object.keys(timers).forEach(clear);

  function releaseAudio() {
    try { node && (node.onaudioprocess = null); } catch {}
    try { node?.disconnect(); } catch {}
    try { source?.disconnect(); } catch {}
    try { stream?.getTracks?.().forEach((t) => t.stop()); } catch {}
    try { ctx?.close?.(); } catch {}
    node = null; source = null; stream = null; ctx = null;
  }

  function closeSocket() {
    try { ws && ws.readyState <= 1 && ws.close(); } catch {}
  }

  function heardText() {
    return [...finals, lastPartial].join(' ').replace(/\s+/g, ' ').trim();
  }

  // WORDS FROM A SILENT ROOM ARE NOT WORDS. (3 October 2026)
  // Aaria asked "Which Venu?", opened the microphone, nobody spoke - the
  // loudest sample was 0.001 - and the recogniser still returned "I mean,"
  // and then a pair of quotation marks. Both were saved as notes. A
  // recogniser handed silence will guess; the microphone knows better. If it
  // heard less than two tenths of a second of voice, nothing was said.
  const MIN_SPEECH_FRAMES = 2;

  function succeed(text) {
    if (ended) return;
    const counted = Math.max(speechFrames, loud.speechFramesInHindsight());
    if (frames > 0 && counted < MIN_SPEECH_FRAMES) {
      ended = true;
      clearAll(); releaseAudio(); closeSocket();
      rejectFn(new ListenStreamError('nothing heard', { fallback: false }));
      return;
    }
    ended = true;
    clearAll(); releaseAudio(); closeSocket();
    resolveFn({
      text,
      ...(engineUsed ? { engine: engineUsed } : {}),
      firstWordsMs,
      finaliseMs: tStop === null ? null : Math.round(now() - tStop),
      keyterms: terms.length,
      // Evidence for the next "it cut me off": how long we listened, how much
      // of it counted as speech, how loud, and what ended the turn.
      heardMs: frames * 100,
      speechMs: counted * 100,
      liveSpeechMs: speechFrames * 100,
      peak: Math.round(loud.peak() * 1000) / 1000,
      floor: Math.round(loud.floor() * 10000) / 10000,
      stopReason,
      // How long after the tap the microphone was actually open. Words said
      // before this were never recorded.
      micLiveMs,
    });
  }

  function fail(reason, { fallback = true } = {}) {
    if (ended) return;
    if (!ready && fallback) {
      if (ENGINE_UNREACHABLE.has(reason)) noteEngineDown(wallNow(), ENGINE_DOWN_HOLD_MS);
      else if (ENGINE_SLOW.has(reason)) noteEngineDown(wallNow(), ENGINE_WAKING_HOLD_MS);
    }
    const text = heardText();
    if (text) { succeed(text); return; }         // keep what was heard
    ended = true;
    clearAll(); releaseAudio(); closeSocket();
    rejectFn(new ListenStreamError(reason, { fallback, lostSpeech: fallback && speechSeen }));
  }

  function send(data) {
    try { ws.send(data); } catch {}
  }

  // The person has stopped (silence, cap, or a tap on stop).
  //
  // A LATE ENGINE IS NOT A LOST SENTENCE. (20 November 2026)
  // On the founder's phone in keep-listening mode the person finished
  // speaking before the engine had said "ready", and the turn was thrown away
  // with "Aaria engine took too long - please say that again". Every frame of
  // that sentence was still held in `pending`. Now the turn waits a little for
  // the engine instead: when "ready" arrives the held audio goes first, then
  // "stop", exactly as if it had been ready all along. Only if the engine is
  // still not ready after LATE_READY_GRACE_MS does the old fallback run.
  function sendStop() {
    if (ended || stopSent) return;
    stopSent = true;
    tStop = now();
    send(JSON.stringify({ event: 'stop' }));
    timers.done = setT(() => {
      const text = heardText();
      if (text) succeed(text); else fail('no finished sentence from the engine', { fallback: speechSeen });
    }, DONE_TIMEOUT_MS);
  }

  function endpoint(why) {
    if (ended || stopSent || stopWhenReady) return;
    stopReason = typeof why === 'string' ? why : 'silence';
    clear('silence'); clear('max'); clear('nothing');
    releaseAudio();
    if (!ready) {
      if (!speechSeen) { fail('not ready when the person stopped'); return; }
      stopWhenReady = true;
      clear('ready');
      timers.ready = setT(() => {
        if (!ready) fail('not ready when the person stopped');
      }, LATE_READY_GRACE_MS);
      return;
    }
    sendStop();
  }

  function armSilence() {
    clear('silence');
    timers.silence = setT(() => endpoint('silence'), silenceMs ?? 1200);
  }

  function speechNow() {
    if (!speechSeen) { speechSeen = true; clear('nothing'); onSpeech(); }
    armSilence();
  }

  // THE MICROPHONE DECIDES WHEN THE PERSON HAS STOPPED. (4 October 2026)
  // The founder spoke Telugu four times this morning and each turn ran to the
  // fifteen-second limit: 0.8 to 4.3 seconds of voice, then ten seconds of a
  // quiet room, and still listening. Twice more he tapped stop himself.
  // Words from the engine used to restart the "has he stopped?" wait every
  // time they arrived. With one sentence held open, the engine keeps sending
  // its running guess while the room is silent, so the wait never ran out.
  // Now words from the engine may hold the turn open only when they are NEW
  // words and the microphone itself heard a voice within the last second.
  // A quiet room ends the turn however much the engine goes on talking.
  let lastLoudAt = null;
  function engineHeardFreshVoice(isNewText) {
    return isNewText && speechFrames > 0 && lastLoudAt !== null
      && now() - lastLoudAt <= ENGINE_HOLD_MS;
  }

  let frames = 0, speechFrames = 0, stopReason = null, micLiveMs = null;
  function onFrame(frame) {
    const pcm = floatToPcm16(frame).buffer;
    if (frames === 0) { micLiveMs = Math.round(now() - t0); try { onLive(); } catch {} }
    frames++;
    if (loud.isSpeech(rms(frame))) { speechFrames++; lastLoudAt = now(); speechNow(); }
    // SPOKEN THE MOMENT THE MIC OPENED. (31 October 2026)
    // "call Surya" said straight away, with no quiet moment before it, is
    // never judged as speech by the live check above (the voice is its own
    // room level), so the "has he stopped?" wait never started, the engine
    // was never told to finish, and after 8 s the person heard "I did not
    // hear anything". As soon as the first quiet frame arrives, look back:
    // if the turn so far holds real voice, the person has spoken - start the
    // silence wait now so the turn ends and the words come back.
    // THE BUZZ IS NOT THE PERSON. (31 October 2026, the same day)
    // The phone buzzes the moment the microphone opens ("speak now", onLive in
    // aaria.jsx) and the microphone hears it. The look-back above took that
    // buzz for speech: the engine log showed turns of only 1.0-1.7 s with a
    // loud start (peak 0.46-0.73) and one stray word back ("What", "Yeah."),
    // because the silence wait started before the founder had begun. The
    // first BUZZ_FRAMES (300 ms) never count as the person speaking here.
    else if (!speechSeen && frames > BUZZ_FRAMES && loud.speechFramesInHindsight(BUZZ_FRAMES) >= MIN_SPEECH_FRAMES) { lastLoudAt = now(); speechNow(); }
    if (ready) send(pcm); else pending.push(pcm);
  }

  // ── socket (with pre-ready warm + retry) ──
  // After a failure, the first turn back tries the engine once, not three times.
  const maxConnectRetries = Number.isFinite(deps.maxConnectRetries) ? deps.maxConnectRetries : (engineIsSuspect() ? 0 : 2);
  const retryDelayMs = Number.isFinite(deps.retryDelayMs) ? deps.retryDelayMs : RETRY_DELAY_MS;
  let connectRetries = 0;

  const wireLang = () => {
    const raw = String(lang || '').trim().toLowerCase();
    if (!raw || raw === 'auto' || raw === 'unknown') return 'auto';
    return raw.split('-')[0];
  };

  function retryOrFail(reason) {
    if (ended || stopSent) return;
    if (!ready && connectRetries < maxConnectRetries) {
      if (timers.retry) return;
      connectRetries++;
      warmEngine(deps.fetch);
      try {
        if (ws) {
          ws.onopen = null; ws.onerror = null; ws.onclose = null; ws.onmessage = null;
        }
      } catch {}
      timers.retry = setT(() => {
        timers.retry = null;
        if (!ended && !stopSent && !ready) openSocket();
      }, retryDelayMs);
      return;
    }
    fail(reason);
  }

  function openSocket() {
    try {
      ws = new WS(url);
      ws.binaryType = 'arraybuffer';
    } catch (e) {
      retryOrFail('could not open the socket');
      return;
    }

    ws.onopen = () => {
      send(JSON.stringify({
        event: 'start',
        lang: wireLang(),
        endpointing: 'manual',
        ...(terms.length ? { keyterms: terms } : {}),
        ...(engine ? { engine } : {}),
      }));
    };
    ws.onerror = () => {
      if (ended || stopSent) return;
      if (!ready) retryOrFail('socket error');
      else fail('socket error');
    };
    ws.onclose = () => {
      if (ended) return;
      const text = heardText();
      if (text) succeed(text);
      else if (!ready && !stopSent) retryOrFail('socket closed');
      else fail('socket closed');
    };
    ws.onmessage = (m) => {
      let msg;
      try { msg = JSON.parse(typeof m.data === 'string' ? m.data : ''); } catch { return; }
      const ev = msg?.event;
      if (ev === 'ready') {
        ready = true;
        noteEngineUp();
        engineUsed = msg.engine === 'nemotron' ? 'nemotron' : 'sarvam';
        clear('ready');
        clear('retry');
        while (pending.length) send(pending.shift());
        if (stopWhenReady) sendStop();
      } else if (ev === 'partial') {
        const t = (msg.text || '').trim();
        if (t) {
          if (firstWordsMs === null) firstWordsMs = Math.round(now() - t0);
          const isNewText = t !== lastPartial;
          lastPartial = t;
          onPartial((finals.join(' ') + ' ' + t).trim());
          if (!stopSent && engineHeardFreshVoice(isNewText)) speechNow();
        }
      } else if (ev === 'final') {
        const t = (msg.text || '').trim();
        if (t) {
          if (firstWordsMs === null) firstWordsMs = Math.round(now() - t0);
          finals.push(t);
          lastPartial = '';
          onPartial(finals.join(' '));
          if (!stopSent && engineHeardFreshVoice(true)) speechNow();
        }
      } else if (ev === 'done') {
        const t = (msg.text || '').trim() || heardText();
        if (t) succeed(t); else fail('engine heard nothing', { fallback: false });
      } else if (ev === 'error' && msg.fatal !== false) {
        fail(`engine: ${String(msg.detail || 'error').slice(0, 120)}`);
      }
    };
  }

  timers.ready = setT(() => { if (!ready) fail('engine not ready in time'); }, READY_TIMEOUT_MS);
  openSocket();
  if (ended) return { result, stop: () => {}, abort: () => {} };

  // ── microphone ──
  (async () => {
    try {
      stream = await getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (ended) { releaseAudio(); return; }
      try { ctx = new AC({ sampleRate: TARGET_RATE }); } catch { ctx = new AC(); }
      try { await ctx.resume?.(); } catch {}
      source = ctx.createMediaStreamSource(stream);
      // 1024, not 4096 (plan item 5, short commands): the first audio
      // arrives after one buffer, so 4096 samples at 16 kHz held back the
      // first 256 ms of every turn - the start of a short command. 1024 is
      // 64 ms. The framer still emits 100 ms frames; only latency changes.
      node = ctx.createScriptProcessor(1024, 1, 1);
      node.onaudioprocess = (e) => {
        if (ended || stopSent) return;
        const raw = e.inputBuffer.getChannelData(0);
        const mono = downsampleTo16k(new Float32Array(raw), ctx.sampleRate);
        for (const f of framer.push(mono)) onFrame(f);
      };
      source.connect(node);
      node.connect(ctx.destination);
      timers.max = setT(() => endpoint('longest turn reached'), maxMs);
      timers.nothing = setT(() => { if (!speechSeen) fail('nothing heard', { fallback: false }); }, NOTHING_HEARD_MS);
    } catch (e) {
      fail(e?.name === 'NotAllowedError' ? 'microphone blocked' : 'microphone unavailable');
    }
  })();

  return {
    result,
    stop: () => {
      if (ended) return;
      if (speechSeen) endpoint('tapped stop');   // not ready yet → falls back, asks to repeat
      else fail('stopped', { fallback: false });
    },
    abort: () => {
      if (ended) return;
      ended = true;
      clearAll(); releaseAudio(); closeSocket();
      rejectFn(new ListenStreamError('aborted', { fallback: false }));
    },
  };
}
