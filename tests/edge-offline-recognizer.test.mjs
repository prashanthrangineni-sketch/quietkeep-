// tests/edge-offline-recognizer.test.mjs — offline Telugu recogniser (Koyal te-120M), app side.
// Port of PranixQuick/aaria-edge PR #23: the switch is OFF by default, the credit line is shown,
// turning it on hands the plugin the signed model list first (so the download can start, Wi-Fi only),
// and the phone's own transcript reaches QuietKeep through the one-breath wake door.
import fs from 'node:fs';
const m = await import('../src/lib/edge-offline-recognizer.js');
let pass = 0, fail = 0;
const check = (n, ok, d = '') => { if (ok) { console.log(`PASS  ${n}`); pass++; } else { console.error(`FAIL  ${n} ${d}`); fail++; } };

check('credit line is exact', m.KOYAL_CREDIT === 'Koyal te-120M by Adalat AI, CC-BY-4.0');

// Same signed model list as the set-up screen.
const consent = fs.readFileSync('src/app/aaria-consent/page.jsx', 'utf8');
check('manifest URL matches set-up screen', consent.includes(m.MODELS_MANIFEST_URL));
check('manifest key matches set-up screen', consent.includes(m.MODELS_MANIFEST_PUBLIC_KEY));

// No plugin (web, iPhone, older engine) -> nothing happens, nothing throws.
check('no plugin -> not available', m.offlineRecognizerAvailable({}) === false);
check('older engine without the method -> not available',
  m.offlineRecognizerAvailable({ Capacitor: { Plugins: { AariaEdge: { start() {} } } } }) === false);
check('get with no plugin -> null', (await m.getOfflineRecognizer({})) === null);
check('set with no plugin -> null', (await m.setOfflineRecognizer(true, {})) === null);

// A fake engine that starts OFF, like a fresh install.
function fakeWin({ failSet = false, failSync = false } = {}) {
  const calls = [];
  let on = false;
  const listeners = {};
  const edge = {
    async getOfflineRecognizer() { return { on, ready: false, reason: on ? 'model_missing' : 'off' }; },
    async configureSync(o) { calls.push(['configureSync', o]); if (failSync) throw new Error('aaria_unavailable'); },
    async setOfflineRecognizer(o) { calls.push(['set', o]); if (failSet) throw new Error('x'); on = !!o.on; return { on, ready: false, reason: on ? 'model_missing' : 'off', downloading: on }; },
    async addListener(name, fn) { listeners[name] = fn; return { remove() {} }; },
  };
  const woke = [];
  const win = { Capacitor: { Plugins: { AariaEdge: edge } }, __qkOnWake: (src, d) => woke.push([src, d]) };
  return { win, calls, listeners, woke };
}

{
  const f = fakeWin();
  const s = await m.getOfflineRecognizer(f.win);
  check('fresh install reads OFF', s && s.on === false);
  const r = await m.setOfflineRecognizer(true, f.win);
  check('turning on: model list handed over first', f.calls[0]?.[0] === 'configureSync' && f.calls[1]?.[0] === 'set');
  check('turning on: never asks for mobile data', f.calls[1]?.[1]?.allowMobileData === undefined);
  check('turning on: result says on + downloading', r && r.on === true && r.downloading === true);
  f.calls.length = 0;
  await m.setOfflineRecognizer(false, f.win);
  check('turning off: no model list, just off', f.calls.length === 1 && f.calls[0][0] === 'set' && f.calls[0][1].on === false);
}
{
  const f = fakeWin({ failSync: true });
  const r = await m.setOfflineRecognizer(true, f.win);
  check('model list refused (not set up yet) -> switch still stored', r && r.on === true);
}
{
  const f = fakeWin({ failSet: true });
  check('engine refuses -> null, never throws', (await m.setOfflineRecognizer(true, f.win)) === null);
}

// Plain-words reasons.
check('off -> no line', m.offlineReasonText({ on: false }) === '');
check('ready -> ready line', /Ready/.test(m.offlineReasonText({ on: true, ready: true })));
check('not telugu -> explains', /Telugu/.test(m.offlineReasonText({ on: true, ready: false, reason: 'not_telugu' })));
check('unknown reason -> cloud as usual', /cloud/.test(m.offlineReasonText({ on: true, ready: false, reason: 'weird' })));

// Transcript event -> words.
check('event text cleaned', m.offlineTranscriptText({ text: '  రేపు   ఉదయం  ', onDevice: true }) === 'రేపు ఉదయం');
check('not on device -> ignored', m.offlineTranscriptText({ text: 'x', onDevice: false }) === '');
check('punctuation only -> ignored', m.offlineTranscriptText({ text: ' ... ', onDevice: true }) === '');
check('long text capped at 300', m.offlineTranscriptText({ text: 'a'.repeat(400), onDevice: true }).length === 300);

{
  m._resetForTests();
  const f = fakeWin();
  check('attach -> listening', m.attachOfflineTranscript(f.win) === true);
  check('attach twice -> one listener', m.attachOfflineTranscript(f.win) === true);
  await new Promise((r) => setTimeout(r, 0));
  f.listeners.offlineTranscript({ text: 'అమ్మకు ఫోన్ చెయ్యి', lang: 'te', onDevice: true, engine: 'koyal-te-120m' });
  check('transcript reaches the wake door with its words',
    f.woke.length === 1 && f.woke[0][0] === 'aaria_edge_offline' && f.woke[0][1].text === 'అమ్మకు ఫోన్ చెయ్యి');
  f.listeners.offlineTranscript({ text: '', onDevice: true });
  check('empty transcript -> nothing', f.woke.length === 1);
  check('attach with no plugin -> false', (m._resetForTests(), m.attachOfflineTranscript({})) === false);
}

// The vendored engine really is aaria-edge main after PR #23, and the model is never packed into the app.
const plugin = fs.readFileSync('android/aaria-edge/src/main/java/com/pranix/aariaedge/AariaEdgePlugin.java', 'utf8');
check('engine has setOfflineRecognizer', plugin.includes('public void setOfflineRecognizer(PluginCall call)'));
check('engine sends offlineTranscript', plugin.includes('"offlineTranscript"'));
const guard = fs.readFileSync('android/aaria-edge/src/main/java/com/pranix/aariaedge/OfflineRecognizerGuard.java', 'utf8');
check('base Koyal fingerprint pinned', guard.includes('8bbb11bd7cfe543148c49d24dba845395a8a683f82a63841ad6b90589e562781'));
const packed = fs.readdirSync('android/aaria-edge/src/main/assets', { recursive: true }).map(String);
check('no Koyal model packed into the app', !packed.some((p) => /koyal|model\.int8\.onnx/i.test(p)));
check('VENDORED_FROM names the PR #23 merge',
  fs.readFileSync('android/aaria-edge/VENDORED_FROM.txt', 'utf8').includes('ae8d57a041014af4e4edd587cae2fd2bb4318d01'));

// Settings -> Voice shows the switch, off unless the phone says on, with the credit line.
const page = fs.readFileSync('src/app/settings/voice/page.jsx', 'utf8');
check('settings page shows the switch', page.includes('Understand Telugu on this phone (offline)'));
check('settings page shows the credit line', page.includes('{KOYAL_CREDIT}'));
check('switch reads the phone, never defaults on', page.includes('checked={!!offlineTe.on}') && page.includes('useState(null)'));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
