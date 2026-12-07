// Pure payload builder for QuietKeep -> Pranix Aaria /api/voice/speak requests.
// Default voices omit any speaker/voice override so the engine's current
// language default (e.g. Telugu Tarun) wins automatically.

export function normalizeTtsLang(lang) {
  if (!lang) return 'en';
  return String(lang).trim();
}

export function buildAariaSpeakPayload({
  text,
  lang,
  qualityTier = 'standard',
  purpose = 'general',
  userId,
  voiceId = null,
  speaker = null,
}) {
  const payload = {
    text,
    lang: normalizeTtsLang(lang),
    product: 'QuietKeep',
    quality_tier: qualityTier || 'standard',
    purpose: purpose || 'general',
    user_id: userId,
  };
  if (voiceId) {
    payload.voice_id = voiceId;
  }
  if (speaker) {
    payload.speaker = speaker;
  }
  return payload;
}


// THE REPLY'S VOICE MUST NOT WAIT FOR EVER. (7 December 2026)
// /api/voice/tts asked the engine for the reply's audio with no time limit.
// When the engine's hosting is switched off it answers "503" at once and the
// app falls back to the phone's own voice - fine. But an engine that is
// asleep and waking, or stuck, holds the request open: the reply sat on
// screen in silence until the hosting platform gave up, which can be minutes.
// Now each request to the engine has a limit, and the whole exchange (headers
// AND body) must finish inside it. Past the limit the app is told
// "aaria_timeout" and speaks with the phone's voice instead.
export const ENGINE_SPEAK_TIMEOUT_MS = 12000;   // one request to the engine
export const ENGINE_SPEAK_BUDGET_MS  = 15000;   // both attempts together
export const ENGINE_RETRY_MIN_MS     = 2000;    // not worth a retry with less than this left

/**
 * One request to the engine, with a time limit over the whole exchange.
 * Resolves { ok, status, bodyText }. Rejects with code 'engine_timeout' when
 * the limit passes, or with the network error as it was.
 */
export async function callEngine(url, init = {}, timeoutMs = ENGINE_SPEAK_TIMEOUT_MS, deps = {}) {
  const f = deps.fetch || fetch;
  const setT = deps.setTimeout || setTimeout;
  const clearT = deps.clearTimeout || clearTimeout;
  const ctl = new AbortController();
  let timedOut = false;
  let onTimeout;
  const limit = new Promise((_, reject) => { onTimeout = reject; });
  const timer = setT(() => {
    timedOut = true;
    try { ctl.abort(); } catch {}
    const err = new Error('engine_timeout');
    err.code = 'engine_timeout';
    onTimeout(err);
  }, Math.max(1, timeoutMs));
  const exchange = (async () => {
    const res = await f(url, { ...init, signal: ctl.signal });
    const bodyText = await res.text().catch(() => '');
    return { ok: Boolean(res.ok), status: res.status, bodyText };
  })();
  // If the limit wins, the abandoned exchange must not surface as an unhandled rejection.
  exchange.catch(() => {});
  try {
    return await Promise.race([exchange, limit]);
  } catch (e) {
    if (timedOut && e?.code !== 'engine_timeout') {
      const err = new Error('engine_timeout');
      err.code = 'engine_timeout';
      throw err;
    }
    throw e;
  } finally {
    clearT(timer);
  }
}

/** The hosting in front of the engine saying the engine is not there. Asking again will not help. */
export function engineIsAway(status) {
  return status === 502 || status === 503 || status === 504;
}

/** How long a second attempt may take, or 0 when it is not worth making. */
export function retryAllowanceMs(elapsedMs, budgetMs = ENGINE_SPEAK_BUDGET_MS, perCallMs = ENGINE_SPEAK_TIMEOUT_MS) {
  const left = Math.min(perCallMs, budgetMs - Math.max(0, elapsedMs));
  return left >= ENGINE_RETRY_MIN_MS ? left : 0;
}

export function parseJsonOrNull(text) {
  try { return JSON.parse(text); } catch { return null; }
}
