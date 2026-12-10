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

test('quietkeep.com/emergency is claimed as an Android App Link, and only that path', () => {
  const block = manifest.slice(manifest.indexOf('android:name=".MainActivity"'), manifest.indexOf('</activity>'))
  const f = block.slice(block.indexOf('<intent-filter android:autoVerify="true">'))
  assert.ok(block.includes('<intent-filter android:autoVerify="true">'))
  assert.match(f, /android\.intent\.action\.VIEW/)
  assert.match(f, /android\.intent\.category\.BROWSABLE/)
  assert.match(f, /<data android:scheme="https" \/>/)
  assert.match(f, /<data android:host="quietkeep\.com" \/>/)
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
  assert.equal(openInAppLink(''), 'intent://quietkeep.com/emergency#Intent;scheme=https;package=com.pranix.quietkeep;end')
  assert.equal(openInAppLink('?sos=1'), 'intent://quietkeep.com/emergency?sos=1#Intent;scheme=https;package=com.pranix.quietkeep;end')
  assert.equal(openInAppLink('?sos=1&next=evil'), 'intent://quietkeep.com/emergency?sos=1#Intent;scheme=https;package=com.pranix.quietkeep;end')
  assert.equal(showOpenInApp('Mozilla/5.0 (Linux; Android 11; SM-A505F)', false), true)
  assert.equal(showOpenInApp('Mozilla/5.0 (Linux; Android 11; SM-A505F)', true), false)
  assert.equal(showOpenInApp('Mozilla/5.0 (iPhone)', false), false)
  const page = read('src/app/emergency/page.jsx')
  assert.match(page, /data-testid="open-in-app"/)
})
