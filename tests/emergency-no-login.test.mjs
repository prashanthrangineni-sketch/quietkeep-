// Help never sits behind a sign-in: the Emergency screen works signed out.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { sosMessage, shareLinks, openedForSos, EMERGENCY_NUMBER } from '../src/lib/emergency-share.js'

const page = readFileSync(new URL('../src/app/emergency/page.jsx', import.meta.url), 'utf8')

test('the Emergency screen does not send a signed-out person to the login page', () => {
  assert.doesNotMatch(page, /router\.(replace|push)\(\s*['"`]\/login/)
  assert.doesNotMatch(page, /window\.location(?:\.href)?\s*=\s*['"`]\/login/)
  // the signed-out branch ends the loading and shows the sign-in note instead
  assert.match(page, /if \(!user\) \{ setContacts\(\[\]\); setLoading\(false\); return; \}/)
  assert.match(page, /data-testid="signed-out-contacts"/)
})

test('a call to 112 is always on the screen, signed in or not', () => {
  assert.equal(EMERGENCY_NUMBER, '112')
  assert.match(page, /href=\{`tel:\$\{EMERGENCY_NUMBER\}`\}/)
  // not inside a signed-in-only block: it sits in the SOS card, before the hold button
  assert.ok(page.indexOf('data-testid="call-112"') < page.indexOf('Hold 3 seconds to trigger emergency'))
})

test('the location can be sent to anyone, with no saved contacts', () => {
  const loc = { lat: 17.385, lng: 78.4867, acc: 12 }
  const l = shareLinks(loc)
  assert.match(decodeURIComponent(l.whatsapp), /^https:\/\/wa\.me\/\?text=EMERGENCY — I need help! My location: https:\/\/maps\.google\.com\/\?q=17\.385,78\.4867 \(accuracy ~12m\)/)
  assert.match(l.sms, /^sms:\?body=/)
  assert.equal(l.call, 'tel:112')
  assert.equal(shareLinks(loc, '+91 98480 12345').whatsapp.startsWith('https://wa.me/919848012345?text='), true)
  // no location (permission refused): the message still goes, saying so
  assert.match(sosMessage(null), /could not be found/)
  assert.match(page, /data-testid="share-anyone"/)
})

test('opened from an SOS (?sos=1), it starts finding the location at once', () => {
  assert.equal(openedForSos('?sos=1'), true)
  assert.equal(openedForSos('?x=1&sos=1'), true)
  assert.equal(openedForSos(''), false)
  assert.equal(openedForSos('?sos=0'), false)
  assert.match(page, /openedForSos\(window\.location\.search\)\) \{\s*setSosTrigger\(true\);\s*getLocation\(\);/)
})

test('saving or removing a contact without an account does nothing harmful', () => {
  assert.match(page, /async function saveContact\(\) \{\s*if \(!user\) return setError/)
  assert.match(page, /async function deleteContact\(id\) \{\s*if \(!user\) return;/)
})
