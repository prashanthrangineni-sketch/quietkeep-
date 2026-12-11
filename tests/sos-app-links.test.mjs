// SOS bug 2 (A50 re-test): "Open SOS in app" stayed in Chrome. The site lives
// at www.quietkeep.com, so the App Link, the "open in app" link and the
// fallback all use that host, and the bare host is never auto-verified (one
// failing auto-verified host turns off App Links for the whole app on
// Android 11 and older).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openInAppLink, appDidNotOpen, SITE_HOST } from '../src/lib/emergency-share.js'
import { APP_PACKAGES } from '../src/lib/asset-links.js'

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const manifest = read('android/app/src/main/AndroidManifest.xml')
const filters = [...manifest.matchAll(/<intent-filter([^>]*)>([\s\S]*?)<\/intent-filter>/g)].map((m) => ({ attrs: m[1], body: m[2] }))

test('only www.quietkeep.com is auto-verified, anywhere in the app', () => {
  const verified = filters.filter((f) => /autoVerify="true"/.test(f.attrs))
  assert.equal(verified.length, 1)
  const hosts = [...verified[0].body.matchAll(/android:host="([^"]+)"/g)].map((m) => m[1])
  assert.deepEqual(hosts, ['www.quietkeep.com'])
})

test('no web filter names any other https host (Android 11 checks them all)', () => {
  const web = filters.filter((f) => /android:scheme="https"/.test(f.body))
  const hosts = web.flatMap((f) => [...f.body.matchAll(/android:host="([^"]+)"/g)].map((m) => m[1]))
  assert.deepEqual(hosts, ['www.quietkeep.com'])
})

test('inside the app, www.quietkeep.com is an allowed host, so a redirect never bounces out to Chrome', async () => {
  for (const p of ['capacitor.config.json', 'android/app/src/main/assets/capacitor.config.json', 'android/app/src/personal/assets/capacitor.config.json', 'android/app/src/business/assets/capacitor.config.json']) {
    const c = JSON.parse(read(p))
    assert.ok(c.server.allowNavigation.includes('www.quietkeep.com'), p)
    assert.ok(c.server.allowNavigation.includes('quietkeep.com'), p)
  }
})

test('the app accepts both hosts and always opens the fixed Emergency page', () => {
  const link = read('android/app/src/main/java/com/pranix/quietkeep/services/SosLink.java')
  assert.match(link, /h\.equals\(HOST\) && !h\.equals\("www\." \+ HOST\)/)
})

test('"Open in app" names the app, uses www, and falls back to this page with noapp=1', () => {
  assert.equal(SITE_HOST, 'www.quietkeep.com')
  const l = openInAppLink('?sos=1')
  assert.ok(l.startsWith('intent://www.quietkeep.com/emergency?sos=1#Intent;'))
  assert.match(l, /;package=com\.pranix\.quietkeep;/)
  const fb = decodeURIComponent(l.match(/S\.browser_fallback_url=([^;]+);/)[1])
  assert.equal(fb, 'https://www.quietkeep.com/emergency?sos=1&noapp=1')
  assert.ok(l.endsWith(';end'))
  // nothing from the address bar leaks into the link
  assert.ok(!openInAppLink('?sos=1&next=https://evil.example').includes('evil'))
})

test('back from a failed "open in app": the page says so and keeps SOS in the browser', () => {
  assert.equal(appDidNotOpen('?noapp=1'), true)
  assert.equal(appDidNotOpen('?sos=1&noapp=1'), true)
  assert.equal(appDidNotOpen(''), false)
  assert.equal(appDidNotOpen('?noapp=0'), false)
  const page = read('src/app/emergency/page.jsx')
  assert.match(page, /data-testid="app-did-not-open"/)
  assert.match(page, /if \(appDidNotOpen\(window\.location\.search\)\) \{ setNoApp\(true\); return; \}/)
  // the call-112 button never depends on the app
  assert.match(page, /data-testid="call-112"/)
})

test('assetlinks.json lists both apps and stays unauthenticated', () => {
  assert.deepEqual(APP_PACKAGES, ['com.pranix.quietkeep', 'com.pranix.quietkeep.business'])
  const mw = read('src/middleware.ts')
  // the guard only touches /dashboard and /b/ — /.well-known passes straight through
  assert.match(mw, /if \(!isPersonalRoute && !isBusinessRoute\) \{\s*return NextResponse\.next\(\);/)
})
