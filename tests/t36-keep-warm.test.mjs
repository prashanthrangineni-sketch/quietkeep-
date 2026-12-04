// tests/t36-keep-warm.test.mjs
// T36 part 2 (3 Dec 2026): first words under 1 s needs a warm path. The app
// warms the engine (its cheapest endpoint, which also opens the engine's
// provider connection) and QuietKeep's own voice function the moment a turn is
// coming: wake word, mic button, hotword. The engine keeps itself awake during
// the day (PranixQuick/pranix-aaria src/keep_warm.py).
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
register('./loader.mjs', import.meta.url);
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test_anon_key';

let pass = 0, fail = 0;
function check(name, ok, details = '') {
  if (ok) { console.log(`PASS  ${name}`); pass++; }
  else { console.error(`FAIL  ${name} ${details ? '- ' + details : ''}`); fail++; }
}

const LS = await import('../src/lib/listen-stream.js');

// 1. The warm URL is the engine's cheap ping, with the provider warm-up.
check('1: warm URL is /api/ping?warm=1 (not the heavy /api/health)', LS.ENGINE_WARM_URL === 'https://pranix-aaria.onrender.com/api/ping?warm=1');

// 2. prewarmVoicePath: engine + voice function, at most every 20 s.
{
  LS._resetPrewarmForTests();
  const calls = [];
  const fetchImpl = (url, opts) => { calls.push([url, opts?.method || 'GET']); return Promise.resolve({ ok: true }); };
  let t = 1_000_000;
  const now = () => t;
  check('2: first prewarm runs', LS.prewarmVoicePath({ fetchImpl, now }) === true);
  check('2: it wakes the engine and the voice function', calls.length === 2 && calls[0][0] === LS.ENGINE_WARM_URL && calls[1][0] === '/api/voice/tts' && calls[1][1] === 'GET', JSON.stringify(calls));
  t += 5000;
  check('2: a second turn 5 s later sends nothing', LS.prewarmVoicePath({ fetchImpl, now }) === false && calls.length === 2);
  t += LS.PREWARM_MIN_GAP_MS;
  check('2: after 20 s it warms again', LS.prewarmVoicePath({ fetchImpl, now }) === true && calls.length === 4);
  LS._resetPrewarmForTests();
  check('2: offline never throws', LS.prewarmVoicePath({ fetchImpl: () => { throw new Error('offline'); }, now }) !== undefined);
}

// 3. GET /api/voice/tts: pings the engine, answers fast even when it is asleep.
{
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => { seen.push(String(url)); return { ok: true, status: 200 }; };
  const { GET } = await import('../src/app/api/voice/tts/route.js');
  const r = await GET(new Request('http://localhost/api/voice/tts'));
  const j = await r.json();
  check('3: GET pings the engine\'s warm endpoint', seen.length === 1 && /\/api\/ping\?warm=1$/.test(seen[0]), JSON.stringify(seen));
  check('3: and says it is up', r.status === 200 && j.ok === true && j.engine === 'up');
  globalThis.fetch = async () => { throw new Error('asleep'); };
  const r2 = await (await GET(new Request('http://localhost/api/voice/tts'))).json();
  check('3: an asleep engine is "waking", never an error', r2.ok === true && r2.engine === 'waking');
  globalThis.fetch = realFetch;
}

// 4. Wiring in the dock (JSX, read as text).
{
  const aaria = readFileSync(new URL('../src/lib/context/aaria.jsx', import.meta.url), 'utf8');
  const sl = aaria.indexOf('const startListening = useCallback(');
  check('4: every listen (wake word, mic, hotword) prewarms first', aaria.indexOf('prewarmVoicePath();', sl) - sl < 400);
  const wake = aaria.indexOf('const off = onWake((wake) => {');
  check('4: a wake that already carries the command prewarms too', aaria.indexOf('prewarmVoicePath();', wake) - wake < 250);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
