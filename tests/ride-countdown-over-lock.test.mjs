// The crash countdown ("Are you okay?") can always be tapped, also when the
// app lock comes up: it is drawn above the lock screen, and the lock does not
// put the fingerprint prompt over it.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { setEmergencyCountdown, isEmergencyCountdownActive, EMERGENCY_Z } from '../src/lib/emergency-active.js'

const src = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const ride = src('src/app/ride/page.jsx')
const guard = src('src/lib/ride-guard.js')
const gate = src('src/components/BiometricGate.jsx')

test('the countdown flag: on while any countdown is up, off when all are gone', () => {
  assert.equal(isEmergencyCountdownActive(), false)
  setEmergencyCountdown('ride', true)
  setEmergencyCountdown('ride-guard', true)
  assert.equal(isEmergencyCountdownActive(), true)
  setEmergencyCountdown('ride', false)
  assert.equal(isEmergencyCountdownActive(), true)
  setEmergencyCountdown('ride-guard', false)
  assert.equal(isEmergencyCountdownActive(), false)
})

test('both crash countdowns sit above the lock screens', () => {
  const lockZ = [...gate.matchAll(/zIndex: (\d+), \/\/ over app toasts/g)].map((m) => Number(m[1]))
  assert.equal(lockZ.length, 2)                                 // "Verifying…" and "Locked"
  for (const z of lockZ) assert.ok(EMERGENCY_Z > z, `${EMERGENCY_Z} > ${z}`)
  // Ride page: drawn on the page body (outside the app the lock hides), at EMERGENCY_Z
  assert.match(ride, /countdown !== null && typeof document !== 'undefined' && createPortal\(/)
  assert.match(ride, /data-testid="ride-countdown" style=\{\{\s*position: 'fixed', inset: 0, zIndex: EMERGENCY_Z,/)
  assert.match(ride, /<\/div>,\s*document\.body\s*\)\}/)
  // Drive's ride guard: its own element on the page body, at 99999
  assert.match(guard, /'position:fixed', 'inset:0', 'z-index:99999'/)
  assert.match(guard, /document\.body\.appendChild\(ui\.wrap\);\s*overlayShown = true;\s*setEmergencyCountdown\('ride-guard', true\);/)
})

test('both countdowns tell the lock while they are up, and stop telling it after', () => {
  assert.match(ride, /setEmergencyCountdown\('ride', countdownUp\);\s*return \(\) => setEmergencyCountdown\('ride', false\);/)
  assert.match(guard, /ui\.wrap\.remove\(\); overlayShown = false; setEmergencyCountdown\('ride-guard', false\);/)
})

test('the lock does not put the fingerprint prompt over a running countdown', () => {
  // both ways the app comes back (Capacitor appStateChange, and visibilitychange)
  const hits = gate.match(/if \(isEmergencyCountdownActive\(\)\) \{ setStatus\('locked'\); return; \}/g) || []
  assert.equal(hits.length, 2)
  for (const m of gate.matchAll(/if \(isEmergencyCountdownActive\(\)\) \{ setStatus\('locked'\); return; \}\s*\n\s*(\S[^\n]*)/g)) {
    assert.match(m[1], /setStatus\('checking'\);|runGate\(\);/)   // the prompt only comes after the check
  }
  // locked, not unlocked: the app stays hidden under the lock screen
  assert.doesNotMatch(gate, /isEmergencyCountdownActive\(\)\) \{ setStatus\('unlocked'\)/)
})
