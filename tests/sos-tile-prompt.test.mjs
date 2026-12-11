// SOS bug 3 (A50 re-test): the quick-settings SOS tile is not added by
// itself. The app now offers it: Android 13+ shows Android's own "Add tile?"
// prompt; older phones (and a "no") get clear steps in English, Hindi and
// Telugu. The card goes away once the tile is in the panel.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tileWords, TILE_LANGS } from '../src/lib/sos-tile-words.js'

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const J = 'android/app/src/main/java/com/pranix/quietkeep/'

function fakePhone(answers) {
  const calls = []
  globalThis.window = { Capacitor: { Plugins: { SOSPlugin: {
    trigger: async () => ({}),
    tileStatus: async () => { calls.push('tileStatus'); return answers.status },
    addTile: async () => { calls.push('addTile'); if (answers.addThrows) throw new Error('boom'); return answers.add },
  } } } }
  return calls
}

test('words: the same four steps in English, Hindi and Telugu; unknown language gets English', () => {
  assert.deepEqual(TILE_LANGS, ['en', 'hi', 'te'])
  const keys = Object.keys(tileWords('en')).sort()
  for (const l of ['en-IN', 'hi-IN', 'te-IN']) {
    const w = tileWords(l)
    assert.deepEqual(Object.keys(w).sort(), keys, l)
    assert.equal(w.steps.length, 4, l)
    for (const s of w.steps) assert.ok(s.length > 10, l)
    assert.ok(w.steps.some((s) => s.includes('Samsung')), l + ' mentions Samsung')
    assert.ok(w.steps.some((s) => s.includes('SOS')), l)
  }
  assert.match(tileWords('hi-IN').title, /क्विक/)
  assert.match(tileWords('te-IN').title, /క్విక్/)
  assert.equal(tileWords('ta-IN'), tileWords('en'))
  assert.equal(tileWords(undefined), tileWords('en'))
})

test('Android 13+: asks Android to add the tile and reports the answer', async () => {
  const { sosTileStatus, requestSosTile } = await import('../src/lib/sos.js')
  let calls = fakePhone({ status: { supported: true, added: false }, add: { supported: true, result: 'added', added: true } })
  assert.deepEqual(await sosTileStatus(), { supported: true, added: false })
  assert.deepEqual(await requestSosTile(), { supported: true, result: 'added', added: true })
  assert.deepEqual(calls, ['tileStatus', 'addTile'])
  fakePhone({ status: {}, add: { supported: true, result: 'not_added', added: false } })
  assert.deepEqual(await requestSosTile(), { supported: true, result: 'not_added', added: false })
  fakePhone({ status: {}, addThrows: true })
  const r = await requestSosTile()
  assert.equal(r.result, 'failed'); assert.equal(r.added, false)
})

test('older phone, older app, or the web: no prompt, never throws', async () => {
  const { sosTileStatus, requestSosTile } = await import('../src/lib/sos.js')
  fakePhone({ status: { supported: false, added: false }, add: { supported: false, result: 'unsupported', added: false } })
  assert.deepEqual(await sosTileStatus(), { supported: false, added: false })
  // an app build without the new methods
  globalThis.window = { Capacitor: { Plugins: { SOSPlugin: { trigger: async () => ({}) } } } }
  assert.equal(await sosTileStatus(), null)
  assert.deepEqual(await requestSosTile(), { supported: false, result: 'unsupported', added: false })
  delete globalThis.window
  assert.equal(await sosTileStatus(), null)
})

test('the card: in the app only, below the SOS button, gone once added, steps when not supported or refused', () => {
  const card = read('src/components/SosTileCard.jsx')
  assert.match(card, /sosTileStatus\(\)\.then\(\(s\) => \{ if \(live && s && !s\.added\) setState\(s\); \}\)/)
  assert.match(card, /if \(!state && answer !== 'added'\) return null;/)
  assert.match(card, /state\.supported \? \(/)
  assert.match(card, /data-testid="sos-tile-steps"/)
  assert.match(card, /setAnswer\('not_added'\);\s*setState\(\(s\) => \(\{ \.\.\.\(s \|\| \{\}\), supported: false \}\)\);/)
  assert.match(card, /var\(--text\)/) // readable in light and dark
  const page = read('src/app/emergency/page.jsx')
  const tile = page.indexOf('<SosTileCard />')
  assert.ok(tile > 0)
  assert.ok(tile > page.indexOf('data-testid="call-112"'), 'never above the SOS buttons')
  assert.ok(tile < page.indexOf('{/* CONTACTS LIST */}'))
})

test('phone side: Android 13+ only, Android\'s own prompt, remembers when the tile is in the panel', () => {
  const plugin = read(J + 'plugins/SOSPlugin.java')
  assert.match(plugin, /public void addTile\(PluginCall call\)/)
  assert.match(plugin, /public void tileStatus\(PluginCall call\)/)
  const add = plugin.slice(plugin.indexOf('public void addTile('), plugin.indexOf('private SharedPreferences tilePrefs()'))
  assert.ok(add.indexOf('Build.VERSION.SDK_INT < 33') < add.indexOf('requestAddTileService'))
  assert.match(add, /new ComponentName\(ctx, SosTileService\.class\)/)
  assert.match(add, /R\.drawable\.ic_sos_tile/)
  const svc = read(J + 'services/SosTileService.java')
  assert.match(svc, /public void onTileAdded\(\)[\s\S]*?markAdded\(true\)/)
  assert.match(svc, /public void onTileRemoved\(\)[\s\S]*?markAdded\(false\)/)
  // the tile's SOS itself is unchanged: no sign-in, no fingerprint
  assert.match(svc, /SosLauncher\.launch\(this, "quick_tile_locked"\)/)
  assert.doesNotMatch(svc, /Biometric|login|signIn/i)
  assert.match(read('android/app/src/test/java/com/pranix/quietkeep/services/SosTileAddTest.java'), /resultWord\(2\)/)
})
