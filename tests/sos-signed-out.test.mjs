// SOS signed out (Samsung A50 report, 10 Dec 2026): the signed-out app showed
// only "Sign in", and https://quietkeep.com/emergency did not open the app.
// Help never sits behind a sign-in or a fingerprint.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, existsSync } from 'node:fs'
import { assetLinks, parseFingerprints, APP_PACKAGES } from '../src/lib/asset-links.js'
import { openInAppLink, showOpenInApp } from '../src/lib/emergency-share.js'

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const J = 'android/app/src/main/java/com/pranix/quietkeep/'
const manifest = read('android/app/src/main/AndroidManifest.xml')
const main = read(J + 'MainActivity.java')
const tile = read(J + 'services/SosTileService.java')
const link = read(J + 'services/SosLink.java')
const button = read('src/components/SignedOutSos.jsx')
const home = read('src/app/home-client.jsx')

test('the signed-out screens carry a visible SOS button to the Emergency screen', () => {
  assert.match(button, /href="\/emergency"/)
  assert.match(button, /position: 'fixed'/)
  assert.match(button, /SOS/)
  assert.doesNotMatch(button, /useAuth|user/)               // shown whoever is (not) signed in
  // home page: rendered unconditionally, not inside a {user && ...} or {!isNative && ...}
  assert.match(home, /import SignedOutSos from '@\/components\/SignedOutSos'/)
  const at = home.indexOf('<SignedOutSos />')
  assert.ok(at > 0)
  assert.doesNotMatch(home.slice(at - 80, at), /&&\s*\(?\s*$/)
  for (const p of ['src/app/login/layout.jsx', 'src/app/biz-login/layout.jsx']) {
    const l = read(p)
    assert.match(l, /<SignedOutSos \/>/, p)
    assert.match(l, /\{children\}/, p)
  }
})

test('www.quietkeep.com/emergency is claimed as an Android App Link, and only that path', () => {
  const block = manifest.slice(manifest.indexOf('android:name=".MainActivity"'), manifest.indexOf('</activity>'))
  const f = block.slice(block.indexOf('<intent-filter android:autoVerify="true">'))
  assert.ok(block.includes('<intent-filter android:autoVerify="true">'))
  assert.match(f, /android\.intent\.action\.VIEW/)
  assert.match(f, /android\.intent\.category\.BROWSABLE/)
  assert.match(f, /<data android:scheme="https" \/>/)
  assert.match(f.slice(0, f.indexOf('</intent-filter>')), /<data android:host="www\.quietkeep\.com" \/>/)
  assert.match(f, /<data android:path="\/emergency" \/>/)
  assert.doesNotMatch(f.slice(0, f.indexOf('</intent-filter>')), /pathPrefix|pathPattern/)
})

test('the app opens the link on the Emergency screen, cold start and already running', () => {
  const onCreate = main.slice(main.indexOf('public void onCreate('), main.indexOf('protected void onNewIntent('))
  const onNew = main.slice(main.indexOf('protected void onNewIntent('), main.indexOf('private static boolean isMicTap('))
  assert.match(onCreate, /openSosLink\(getIntent\(\)\)/)
  assert.ok(onCreate.indexOf('openSosLink(getIntent())') > onCreate.indexOf('super.onCreate('))
  assert.match(onNew, /openSosLink\(intent\)/)
  assert.match(main, /SosLink\.pageFor\(\s*intent\.getAction\(\), u\.getScheme\(\), u\.getHost\(\), u\.getPath\(\), u\.getEncodedQuery\(\)\)/)
  assert.match(main, /target\.loadUrl\(page\)/)
  // the page is always the fixed Emergency address, never taken from the link
  assert.match(link, /EMERGENCY_URL = "https:\/\/quietkeep\.com\/emergency"/)
  assert.match(link, /return askedForSos\(query\) \? EMERGENCY_URL \+ "\?sos=1" : EMERGENCY_URL;/)
})

test('lock screen: an SOS quick-settings tile, with no sign-in and no fingerprint', () => {
  assert.match(manifest, /android:name="\.services\.SosTileService"[\s\S]*?android:permission="android\.permission\.BIND_QUICK_SETTINGS_TILE"[\s\S]*?android\.service\.quicksettings\.action\.QS_TILE/)
  assert.ok(existsSync(new URL('../android/app/src/main/res/drawable/ic_sos_tile.xml', import.meta.url)))
  assert.match(tile, /extends TileService/)
  // locked: the full-screen SOS notification, which Android shows over the lock screen
  assert.match(tile, /if \(locked\) \{\s*SosLauncher\.Result r = SosLauncher\.launch\(this, "quick_tile_locked"\)/)
  // unlocked: the countdown itself; on failure, the launcher again (never nothing)
  assert.match(tile, /SosCountdownActivity\.class/)
  assert.match(tile, /catch \(Exception e\) \{[\s\S]*?SosLauncher\.launch\(this, "quick_tile"\)/)
  assert.doesNotMatch(tile, /unlockAndRun|Biometric|getSession|login/i)
  // the countdown it opens shows over the lock screen
  assert.match(manifest, /\.activities\.SosCountdownActivity"\s*android:showWhenLocked="true"/)
})

test('assetlinks.json lists both apps with the real keys only, and nothing when none is set', () => {
  const k = 'AB:'.repeat(31) + 'CD'
  assert.deepEqual(parseFingerprints(`${k.toLowerCase()}, ${k}`), [k])
  assert.deepEqual(parseFingerprints('not-a-key, AB:CD'), [])
  assert.deepEqual(parseFingerprints(undefined), [])
  assert.equal(assetLinks(''), null)
  assert.equal(assetLinks('placeholder'), null)
  const body = assetLinks(k)
  assert.deepEqual(body.map((s) => s.target.package_name), APP_PACKAGES)
  assert.deepEqual(APP_PACKAGES, ['com.pranix.quietkeep', 'com.pranix.quietkeep.business'])
  for (const s of body) {
    assert.deepEqual(s.relation, ['delegate_permission/common.handle_all_urls'])
    assert.equal(s.target.namespace, 'android_app')
    assert.deepEqual(s.target.sha256_cert_fingerprints, [k])
  }
})

test('the assetlinks route answers 404 when not set up and the JSON when it is', async () => {
  const { GET } = await import('../src/app/.well-known/assetlinks.json/route.js')
  const old = process.env.ANDROID_APP_CERT_SHA256
  delete process.env.ANDROID_APP_CERT_SHA256
  assert.equal((await GET()).status, 404)
  process.env.ANDROID_APP_CERT_SHA256 = 'AB:'.repeat(31) + 'CD'
  const r = await GET()
  assert.equal(r.status, 200)
  assert.equal((await r.json()).length, 2)
  if (old === undefined) delete process.env.ANDROID_APP_CERT_SHA256; else process.env.ANDROID_APP_CERT_SHA256 = old
})

test('in an Android browser the Emergency screen offers to open SOS in the app', () => {
  const fb = (q) => 'S.browser_fallback_url=' + encodeURIComponent('https://www.quietkeep.com/emergency?' + q)
  assert.equal(openInAppLink(''), 'intent://www.quietkeep.com/emergency#Intent;scheme=https;package=com.pranix.quietkeep;' + fb('noapp=1') + ';end')
  assert.equal(openInAppLink('?sos=1'), 'intent://www.quietkeep.com/emergency?sos=1#Intent;scheme=https;package=com.pranix.quietkeep;' + fb('sos=1&noapp=1') + ';end')
  assert.equal(openInAppLink('?sos=1&next=evil'), 'intent://www.quietkeep.com/emergency?sos=1#Intent;scheme=https;package=com.pranix.quietkeep;' + fb('sos=1&noapp=1') + ';end')
  assert.equal(showOpenInApp('Mozilla/5.0 (Linux; Android 11; SM-A505F)', false), true)
  assert.equal(showOpenInApp('Mozilla/5.0 (Linux; Android 11; SM-A505F)', true), false)
  assert.equal(showOpenInApp('Mozilla/5.0 (iPhone)', false), false)
  const page = read('src/app/emergency/page.jsx')
  assert.match(page, /data-testid="open-in-app"/)
})

// ── Fixes from the independent check ───────────────────────────────────────
const gate = read('src/components/BiometricGate.jsx')
const countdown = read(J + 'activities/SosCountdownActivity.java')

test('the Emergency screen is never covered by the fingerprint prompt', () => {
  // On /emergency the gate shows the lock screen (with its own SOS) instead of asking.
  // On /emergency the gate never prompts: unlocked recently, the Emergency
  // screen; otherwise the lock screen.
  const branch = gate.slice(gate.indexOf("if (!ask && typeof window !== 'undefined' && /^\\/emergency"), gate.indexOf('const allowed = await checkBiometricGate()'))
  assert.ok(branch.length > 0)
  assert.match(branch, /wasUnlockedRecently\(BACKGROUND_LOCK_MS\)/)
  assert.match(branch, /setStatus\(recent \? 'unlocked' : 'locked'\);\s*return;/)
  assert.doesNotMatch(branch, /checkBiometricGate|promptBiometric|authenticate/)
  assert.match(gate, /onClick=\{\(\) => runGate\(\{ ask: true \}\)\}/)   // "Try Again" still asks
  assert.match(gate, /<SosOnLock \/>/)
})

test('the sign-in pages render at once, so their SOS button is in the server HTML', () => {
  assert.match(gate, /const PUBLIC_PATHS = \[[^\]]*'\/login', '\/biz-login'\]/)
  assert.doesNotMatch(gate, /PUBLIC_PATHS = \[[^\]]*'\/emergency'/)   // saved contacts stay behind the lock
})

test('an SOS link opens the Emergency screen once, with no battery prompt over it', () => {
  assert.match(main, /if \(intent == mHandledSosIntent\) return;\s*mHandledSosIntent = intent;/)
  assert.match(main, /boolean sosLaunch = sosPageFor\(getIntent\(\)\) != null;\s*if \(!sosLaunch && Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.M\)/)
})

test('the SOS countdown always offers a call to 112 (signed out there are no contacts)', () => {
  assert.match(countdown, /call112\.setText\("Call 112 now"\)/)
  assert.match(countdown, /root\.addView\(call112\)/)
  assert.match(countdown, /new Intent\(Intent\.ACTION_DIAL, Uri\.parse\("tel:112"\)\)/)
  // Locked phone: the emergency dialler, which opens over the lock screen.
  assert.match(countdown, /if \(locked && openDialler\(new Intent\("com\.android\.phone\.EmergencyDialer\.DIAL", Uri\.parse\("tel:112"\)\)\)\) return;/)
  // The screen scrolls, so large text never pushes the buttons off it.
  assert.match(countdown, /scroll\.addView\(root,[\s\S]*setContentView\(scroll\)/)
  assert.match(countdown, /No emergency contacts saved, so no SMS was sent\. Tap \\"Call 112 now\\"\./)
})

test('a recent unlock is read back after a reload (kept on the phone)', () => {
  const lock = read('src/lib/biometricLock.ts')
  assert.match(lock, /export async function wasUnlockedRecently\(withinMs: number\)/)
  assert.match(lock, /Preferences\.get\(\{ key: PREF_LAST_AUTH_KEY \}\)/)
})

test('no stray screenshots in the repository root', () => {
  for (const f of ['sos_.png', 'sos_login.png', 'sos_biz-login.png', 'sos_emergency.png']) assert.equal(existsSync(new URL('../' + f, import.meta.url)), false, f)
})
