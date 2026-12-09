// tests/engine-down.test.mjs - R25 (7 Dec 2026): the Aaria voice server is down.
// The app must fall back to the phone's own recogniser and voice at once,
// with nothing to say twice and no silent wait. Plain node, no network.
import { readFileSync } from 'node:fs';
import {
  startListenStream, prewarmVoicePath, _resetPrewarmForTests,
  noteEngineDown, noteEngineUp, noteEngineHealth, engineLikelyDown, engineIsSuspect,
  _resetEngineDownForTests, ENGINE_DOWN_HOLD_MS, ENGINE_WAKING_HOLD_MS,
  READY_TIMEOUT_MS, RETRY_DELAY_MS, FRAME_SAMPLES, VOICE_FN_WARM_URL,
} from '../src/lib/listen-stream.js';
import {
  callEngine, engineIsAway, retryAllowanceMs, parseJsonOrNull,
  ENGINE_SPEAK_TIMEOUT_MS, ENGINE_SPEAK_BUDGET_MS, ENGINE_RETRY_MIN_MS,
} from '../src/lib/tts-request.js';

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const tick = async () => { await new Promise((r) => setTimeout(r, 3)); await flush(); };
const outcome = (p) => p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }));

// ── a hand-driven clock and a fake phone ─────────────────────────────────────
function makeClock() {
  let t = 0, id = 0; const q = new Map();
  return {
    now: () => t,
    setTimeout: (fn, ms) => { q.set(++id, { at: t + ms, fn }); return id; },
    clearTimeout: (h) => q.delete(h),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [h, e] of q) if (e.at <= end && (!next || e.at < next[1].at)) next = [h, e];
        if (!next) break;
        q.delete(next[0]); t = next[1].at; next[1].fn();
      }
      t = end;
    },
  };
}

// engine: 'refuses' = every socket errors (hosting switched off, 503)
//         'silent'  = the socket opens and never says "ready" (asleep)
//         'ready'   = says "ready" as soon as it is asked
function makeWorld({ engine = 'refuses', phoneCanListen = true, micFails = false, wall } = {}) {
  const clock = makeClock();
  const sockets = [];
  let micOpened = 0, proc = null;
  class FakeWS {
    constructor(url) {
      this.url = url; this.readyState = 0; sockets.push(this);
      setTimeout(() => {
        if (engine === 'refuses') { this.readyState = 3; this.onerror?.(); return; }
        this.readyState = 1; this.onopen?.();
        if (engine === 'ready') this.onmessage?.({ data: JSON.stringify({ event: 'ready' }) });
      }, 0);
    }
    send() {}
    close() { this.readyState = 3; }
  }
  class FakeAC {
    constructor() { this.sampleRate = 16000; this.destination = {}; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { proc = { connect() {}, disconnect() {}, onaudioprocess: null }; return proc; }
    close() {}
  }
  const deps = {
    WebSocket: FakeWS, AudioContext: FakeAC, url: 'wss://test', phoneCanListen,
    getUserMedia: async () => {
      micOpened++;
      if (micFails) { const e = new Error('no'); e.name = 'NotAllowedError'; throw e; }
      return { getTracks: () => [{ stop() {} }] };
    },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, now: clock.now,
    wallNow: wall || clock.now,
    fetch: () => Promise.resolve({ ok: true }),
  };
  return {
    clock, deps, sockets,
    micOpened: () => micOpened,
    speak: () => proc?.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(FRAME_SAMPLES).fill(0.3) } }),
  };
}

// Run one turn against an engine that refuses, through its retries, to the end.
async function refusedTurn(w) {
  const s = startListenStream({ lang: 'te-IN', silenceMs: 1200, deps: w.deps });
  const res = outcome(s.result);
  for (let i = 0; i < 4; i++) { await tick(); w.clock.advance(RETRY_DELAY_MS + 1); }
  await tick();
  return res;
}

// ── 1. what the voice function says about the engine ─────────────────────────
{
  _resetEngineDownForTests();
  noteEngineHealth('http_503', 1000);
  check('1: "http_503" (hosting switched off) is remembered as down', engineLikelyDown(1001) && engineIsSuspect());
  noteEngineHealth('up', 2000);
  check('1: "up" forgets it at once', !engineLikelyDown(2001) && !engineIsSuspect());
  noteEngineHealth('http_502', 3000);
  noteEngineHealth('http_404', 3500);
  check('1: "http_404" came from a live (older) engine: alive', !engineLikelyDown(3501));
  noteEngineHealth('http_504', 4000);
  noteEngineHealth('waking', 4500);
  check('1: "waking" changes nothing', engineLikelyDown(4501));
  noteEngineHealth(undefined, 4600); noteEngineHealth('', 4600); noteEngineHealth('banana', 4600);
  check('1: an unreadable answer changes nothing', engineLikelyDown(4601));
  _resetEngineDownForTests();
  noteEngineHealth(null, 1); noteEngineHealth('waking', 1);
  check('1: and never marks a healthy engine down', !engineLikelyDown(2) && !engineIsSuspect());
}

// ── 2. how long a failure is remembered ──────────────────────────────────────
{
  _resetEngineDownForTests();
  noteEngineDown(10_000);
  check('2: remembered for two minutes', engineLikelyDown(10_000 + ENGINE_DOWN_HOLD_MS - 1) && ENGINE_DOWN_HOLD_MS === 120_000);
  check('2: then the engine is tried again', !engineLikelyDown(10_000 + ENGINE_DOWN_HOLD_MS));
  check('2: but it is still under suspicion until seen alive', engineIsSuspect());
  _resetEngineDownForTests();
  noteEngineDown(10_000, ENGINE_DOWN_HOLD_MS);
  noteEngineDown(11_000, ENGINE_WAKING_HOLD_MS);
  check('2: a shorter memory never cuts a longer one short', engineLikelyDown(10_000 + ENGINE_DOWN_HOLD_MS - 1));
  check('2: a slow wake is remembered for less than a refusal', ENGINE_WAKING_HOLD_MS < ENGINE_DOWN_HOLD_MS);
}

// ── 3. engine switched off: the first turn finds out, the next ones do not wait ──
{
  _resetEngineDownForTests();
  const w = makeWorld({ engine: 'refuses' });
  const r1 = await refusedTurn(w);
  check('3: first turn: three tries, then the phone listener', !r1.ok && r1.e.fallback === true && w.sockets.length === 3, `sockets=${w.sockets.length} ${JSON.stringify(r1.e)}`);
  check('3: and the failure is remembered', engineLikelyDown(w.clock.now()) && engineIsSuspect());

  const socketsBefore = w.sockets.length, micBefore = w.micOpened();
  const s2 = startListenStream({ lang: 'te-IN', deps: w.deps });
  const r2 = await outcome(s2.result);
  check('3: second turn goes straight to the phone listener', !r2.ok && r2.e.fallback === true && r2.e.reason === 'engine down', JSON.stringify(r2.e));
  check('3: with nothing lost, so nothing to say again', r2.e.lostSpeech === false);
  check('3: no socket was opened', w.sockets.length === socketsBefore);
  check('3: and this path never opened the microphone (the phone listener does)', w.micOpened() === micBefore);
  let threw = false;
  try { s2.stop(); s2.abort(); } catch { threw = true; }
  check('3: stop and abort on that turn are harmless', threw === false);
}

// ── 4. after the two minutes: one quick try, not three ───────────────────────
{
  _resetEngineDownForTests();
  const w = makeWorld({ engine: 'refuses' });
  await refusedTurn(w);
  w.clock.advance(ENGINE_DOWN_HOLD_MS + 1);
  const before = w.sockets.length;
  const s = startListenStream({ lang: 'te-IN', deps: w.deps });
  const res = outcome(s.result);
  await tick();
  const r = await res;
  check('4: the engine is tried again once the memory runs out', w.sockets.length === before + 1, `opened ${w.sockets.length - before}`);
  check('4: a single try, no retries, then the phone listener', !r.ok && r.e.fallback === true && r.e.reason === 'socket error', JSON.stringify(r.e));
  check('4: and it is remembered again', engineLikelyDown(w.clock.now()));
}

// ── 5. the engine comes back ────────────────────────────────────────────────
{
  _resetEngineDownForTests();
  const down = makeWorld({ engine: 'refuses' });
  await refusedTurn(down);
  // The voice function reports the engine up before the next turn.
  noteEngineHealth('up');
  const w = makeWorld({ engine: 'ready' });
  const s = startListenStream({ lang: 'te-IN', deps: w.deps });
  await tick();
  check('5: told the engine is up, the next turn uses it again', w.sockets.length === 1 && w.micOpened() === 1);
  check('5: "ready" clears the suspicion', !engineIsSuspect() && !engineLikelyDown(w.clock.now()));
  s.abort(); await outcome(s.result);

  // Without that report: the try after the memory runs out succeeds and clears it too.
  _resetEngineDownForTests();
  noteEngineDown(0, 1000);
  const w2 = makeWorld({ engine: 'ready', wall: () => 5000 });
  const s2 = startListenStream({ lang: 'en', deps: w2.deps });
  await tick();
  check('5: a successful try after the wait also clears it', !engineIsSuspect());
  s2.abort(); await outcome(s2.result);
}

// ── 6. asleep, not switched off: a shorter memory ───────────────────────────
{
  _resetEngineDownForTests();
  const w = makeWorld({ engine: 'silent' });
  const s = startListenStream({ lang: 'en', deps: w.deps });
  const res = outcome(s.result);
  await tick();
  w.clock.advance(READY_TIMEOUT_MS + 1);
  const r = await res;
  const t = w.clock.now();
  check('6: no "ready" in time still falls back', !r.ok && r.e.fallback === true && r.e.reason === 'engine not ready in time');
  check('6: remembered for 45 seconds, not two minutes', engineLikelyDown(t + ENGINE_WAKING_HOLD_MS - 1000) && !engineLikelyDown(t + ENGINE_WAKING_HOLD_MS + 1));
}

// ── 7. a phone with no recogniser of its own keeps trying the engine ─────────
{
  _resetEngineDownForTests();
  noteEngineDown(0);
  const w = makeWorld({ engine: 'ready', phoneCanListen: false, wall: () => 1000 });
  const s = startListenStream({ lang: 'te-IN', deps: w.deps });
  await tick();
  check('7: nowhere to fall back to: the engine is tried anyway', w.sockets.length === 1);
  s.abort(); await outcome(s.result);
}

// ── 8. things that are NOT the engine's fault are not remembered ─────────────
{
  _resetEngineDownForTests();
  const w = makeWorld({ engine: 'ready', micFails: true });
  const s = startListenStream({ lang: 'en', deps: w.deps });
  const r = await outcome(s.result);
  check('8: a blocked microphone does not mark the engine down', !r.ok && r.e.reason === 'microphone blocked' && !engineLikelyDown(w.clock.now()) && !engineIsSuspect(), JSON.stringify(r.e));

  _resetEngineDownForTests();
  const w2 = makeWorld({ engine: 'ready' });
  const s2 = startListenStream({ lang: 'en', deps: w2.deps });
  const res2 = outcome(s2.result);
  await tick();
  s2.stop();
  const r2 = await res2;
  check('8: tapping stop without speaking does not either', !r2.ok && r2.e.fallback === false && !engineIsSuspect());
}

// ── 9. the warm-up call tells the app the engine's state ─────────────────────
{
  _resetEngineDownForTests(); _resetPrewarmForTests();
  const answer = (engine) => (url) => Promise.resolve(
    url === VOICE_FN_WARM_URL ? { ok: true, json: async () => ({ ok: true, engine }) } : { ok: true },
  );
  prewarmVoicePath({ fetchImpl: answer('http_503'), now: () => 1_000_000 });
  await tick();
  check('9: the voice function says 503: the next turn skips the engine', engineLikelyDown(Date.now()));
  _resetPrewarmForTests();
  prewarmVoicePath({ fetchImpl: answer('up'), now: () => 2_000_000 });
  await tick();
  check('9: it says up: the engine is used again', !engineLikelyDown(Date.now()) && !engineIsSuspect());
  _resetPrewarmForTests();
  let threw = false;
  try {
    prewarmVoicePath({ fetchImpl: () => Promise.resolve({ ok: true }), now: () => 3_000_000 });            // no body
    await tick(); _resetPrewarmForTests();
    prewarmVoicePath({ fetchImpl: () => Promise.reject(new Error('offline')), now: () => 4_000_000 });   // offline
    await tick(); _resetPrewarmForTests();
    prewarmVoicePath({ fetchImpl: () => Promise.resolve({ ok: true, json: async () => { throw new Error('html'); } }), now: () => 5_000_000 });
    await tick(); _resetPrewarmForTests();
    prewarmVoicePath({ fetchImpl: () => undefined, now: () => 6_000_000 });
    await tick();
  } catch { threw = true; }
  check('9: an empty, broken or missing answer never throws and changes nothing', threw === false && !engineLikelyDown(Date.now()));
  _resetPrewarmForTests();
}

// ── 10. the reply's voice has a time limit ──────────────────────────────────
{
  // A stuck engine: the request never answers.
  const clock = makeClock();
  let aborted = false;
  const stuck = (url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); });
  });
  const p = outcome(callEngine('https://engine/speak', { method: 'POST' }, 12000, { fetch: stuck, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout }));
  await flush();
  clock.advance(11999); await flush();
  check('10: still waiting just before the limit', aborted === false);
  clock.advance(2); await flush();
  const r = await p;
  check('10: at the limit the request is dropped', aborted === true && !r.ok && r.e.code === 'engine_timeout', JSON.stringify(r.e?.message));

  // Headers arrive, then the body stalls: the limit covers the body too.
  const clock2 = makeClock();
  const stalledBody = async () => ({ ok: true, status: 200, text: () => new Promise(() => {}) });
  const p2 = outcome(callEngine('https://engine/speak', {}, 5000, { fetch: stalledBody, setTimeout: clock2.setTimeout, clearTimeout: clock2.clearTimeout }));
  await flush(); clock2.advance(5001); await flush();
  const r2 = await p2;
  check('10: a body that never finishes is cut off as well', !r2.ok && r2.e.code === 'engine_timeout');

  // A normal answer comes straight through and leaves no timer behind.
  const clock3 = makeClock();
  let cleared = 0;
  const r3 = await callEngine('https://engine/speak', {}, 5000, {
    fetch: async () => ({ ok: true, status: 200, text: async () => '{"audio":"AAAA"}' }),
    setTimeout: clock3.setTimeout, clearTimeout: (h) => { cleared++; clock3.clearTimeout(h); },
  });
  check('10: a normal answer is passed on whole', r3.ok === true && r3.status === 200 && parseJsonOrNull(r3.bodyText).audio === 'AAAA' && cleared === 1);

  const r4 = await callEngine('https://engine/speak', {}, 5000, { fetch: async () => ({ ok: false, status: 503, text: async () => 'Service Suspended' }) });
  check('10: a refusal is passed on with its status and text', r4.ok === false && r4.status === 503 && r4.bodyText === 'Service Suspended');

  const r5 = await outcome(callEngine('https://engine/speak', {}, 5000, { fetch: async () => { throw new Error('ECONNREFUSED'); } }));
  check('10: a network error stays a network error, not a timeout', !r5.ok && r5.e.code !== 'engine_timeout' && /ECONNREFUSED/.test(r5.e.message));

  check('10: 502, 503, 504 mean the engine is away', engineIsAway(502) && engineIsAway(503) && engineIsAway(504));
  check('10: 400, 422, 500 do not (a retry without the speaker can help)', !engineIsAway(400) && !engineIsAway(422) && !engineIsAway(500));
  check('10: a retry gets what is left of the budget', retryAllowanceMs(1000) === ENGINE_SPEAK_TIMEOUT_MS && retryAllowanceMs(10_000) === ENGINE_SPEAK_BUDGET_MS - 10_000);
  check('10: and is skipped when too little is left', retryAllowanceMs(ENGINE_SPEAK_BUDGET_MS - ENGINE_RETRY_MIN_MS + 1) === 0 && retryAllowanceMs(60_000) === 0);
  check('10: broken JSON is null, not a crash', parseJsonOrNull('<html>') === null && parseJsonOrNull('') === null);
}

// ── 11. the route really uses the limit ─────────────────────────────────────
{
  const route = readFileSync(new URL('../src/app/api/voice/tts/route.js', import.meta.url), 'utf8');
  const post = route.slice(route.indexOf('export async function POST'), route.indexOf('export async function GET'));
  check('11: both requests to the engine go through the time limit', (post.match(/await callEngine\(/g) || []).length === 2 && !/await fetch\(/.test(post));
  check('11: an engine that is away is not asked twice', /engineIsAway\(res\.status\) \? 0 : retryAllowanceMs\(/.test(post));
  check('11: a timeout is reported as aaria_timeout with no audio', /'aaria_timeout'/.test(post) && /audio: null,\s*reason: e\?\.code === 'engine_timeout'/.test(post));
  const ls = readFileSync(new URL('../src/lib/listen-stream.js', import.meta.url), 'utf8');
  check('11: a turn checks the memory before opening anything', ls.indexOf('engineLikelyDown(wallNow())') > 0 && ls.indexOf('engineLikelyDown(wallNow())') < ls.indexOf('function openSocket()'));
  const aaria = readFileSync(new URL('../src/lib/context/aaria.jsx', import.meta.url), 'utf8');
  check('11: the assistant still opens the phone listener on a fallback', /if \(err\?\.fallback\) \{[\s\S]{0,400}startBrowserListening\(\{ preserveError: true \}\)/.test(aaria));
}

_resetEngineDownForTests(); _resetPrewarmForTests();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
