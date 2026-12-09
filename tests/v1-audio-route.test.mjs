// tests/v1-audio-route.test.mjs
// V1 (3 Dec 2026): with Bluetooth earbuds, Aaria's replies play as media, not as
// a phone call. The Android decision is unit-tested in
// android/app/src/test/.../ReplyAudioRouteTest.java; this checks the page side:
// nothing changes on the web, and in the app the route is set before the reply
// starts, never late, and focus is given back.
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
function check(name, ok, details = '') {
  if (ok) { console.log(`PASS  ${name}`); pass++; }
  else { console.error(`FAIL  ${name} ${details ? '- ' + details : ''}`); fail++; }
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const made = [];
class FakeAudio {
  constructor(url) { this.url = url; this.duration = 1; this.ended = false; this.h = {}; this.played = 0; made.push(this); }
  addEventListener(type, fn) { (this.h[type] ||= []).push(fn); }
  fire(type) { (this.h[type] || []).forEach((fn) => fn()); if (type === 'ended') this.onended?.(); }
  play() { this.played++; return Promise.resolve(); }
  pause() { }
}
globalThis.window = {};
globalThis.Audio = FakeAudio;
const R = await import('../src/lib/audio-route.js');
const { playAudioUrl, interruptTTS } = await import('../src/lib/tts.js');

// 1. On the web (no plugin): nothing happens and playback starts at once.
{
  check('1: no plugin -> hasAudioRoute is false', R.hasAudioRoute() === false);
  R.prepareReplyAudio(); R.replyAudioDone(); await R.replyAudioStarting();
  check('1: every call is a harmless no-op', true);
  playAudioUrl('blob:web');
  check('1: the reply starts synchronously, exactly as before', made[0].played === 1);
  made[0].fire('ended');
}

// 2. In the app: forReply first, then play; done at the end.
const calls = [];
let forReplyDelay = 10;
window.Capacitor = { Plugins: { AudioRoute: {
  prepare: async () => { calls.push('prepare'); return { changed: true }; },
  forReply: async () => { calls.push('forReply'); await tick(forReplyDelay); return { changed: true }; },
  done: async () => { calls.push('done'); },
} } };
{
  check('2: plugin found', R.hasAudioRoute() === true);
  R.prepareReplyAudio();
  check('2: prepare() reaches the plugin', calls.includes('prepare'));
  const p = playAudioUrl('blob:app');
  const a = made[made.length - 1];
  check('2: the reply waits for the route (not played yet)', a.played === 0 && calls.includes('forReply'));
  await tick(30);
  check('2: then it plays', a.played === 1);
  a.ended = true; a.fire('ended'); await p;
  check('2: focus is given back when it ends', calls[calls.length - 1] === 'done');
}

// 3. A slow plugin never holds the reply more than ~120 ms.
{
  forReplyDelay = 2000;
  const t0 = Date.now();
  playAudioUrl('blob:slow');
  const a = made[made.length - 1];
  await tick(R.ROUTE_WAIT_MS + 40);
  check('3: plays after at most ~120 ms even if the plugin hangs', a.played === 1, `${Date.now() - t0} ms`);
  a.fire('ended');
  forReplyDelay = 10;
}

// 4. Interrupted while the route was being set: it never starts late.
{
  const p = playAudioUrl('blob:interrupted');
  const a = made[made.length - 1];
  interruptTTS();
  await tick(40);
  check('4: an interrupted reply is never played', a.played === 0);
  await p;
  check('4: and its promise still settles', true);
}

// 5. Wiring that cannot be imported under node (JSX / Java), read as text.
{
  const aaria = readFileSync(new URL('../src/lib/context/aaria.jsx', import.meta.url), 'utf8');
  const think = aaria.indexOf("setStatus('thinking');");
  check('5: the route is prepared as soon as thinking starts', aaria.indexOf('prepareReplyAudio();', think) - think < 300);
  const main = readFileSync(new URL('../android/app/src/main/java/com/pranix/quietkeep/MainActivity.java', import.meta.url), 'utf8');
  check('5: the plugin is registered', /registerPlugin\(com\.pranix\.quietkeep\.plugins\.AudioRoutePlugin\.class\)/.test(main));
  const plug = readFileSync(new URL('../android/app/src/main/java/com/pranix/quietkeep/plugins/AudioRoutePlugin.java', import.meta.url), 'utf8');
  check('5: focus uses USAGE_MEDIA + CONTENT_TYPE_SPEECH', /USAGE_MEDIA/.test(plug) && /CONTENT_TYPE_SPEECH/.test(plug));
  check('5: the plugin never starts SCO', !/startBluetoothSco|setBluetoothScoOn\(true\)|setCommunicationDevice\(/.test(plug));
  const tts = readFileSync(new URL('../android/app/src/main/java/com/pranix/quietkeep/TTSManager.java', import.meta.url), 'utf8');
  check('5: the phone\'s own voice also plays as media', /USAGE_MEDIA/.test(tts) && /CONTENT_TYPE_SPEECH/.test(tts));
  const edge = readFileSync(new URL('../android/aaria-edge/src/main/java/com/pranix/aariaedge/AudioPlayer.java', import.meta.url), 'utf8');
  check('5: the wake listener\'s sounds play as media', !/USAGE_ASSISTANT/.test(edge) && (edge.match(/USAGE_MEDIA/g) || []).length === 2);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
