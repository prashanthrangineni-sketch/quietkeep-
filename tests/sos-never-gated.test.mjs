// tests/sos-never-gated.test.mjs
// SAFETY RULE (10 Dec 2026): SOS never waits for a fingerprint, so help is
// never delayed. Every path that can start an SOS is checked here.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { decideVoiceGate } from '../src/lib/voice-gate.js'
import { levelFor, fingerprintCategory } from '../src/lib/action-levels.js'

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')

test('spoken SOS: allowed with no proof at all, phone locked or not', () => {
  for (const text of ['SOS', 'help me', 'bachao', 'సహాయం కావాలి', 'मदद करो']) {
    for (const phoneLocked of [true, false]) {
      const g = decideVoiceGate({ text, phoneLocked, proof: {} })
      assert.equal(g.allowed, true, text)
      assert.equal(g.needsBiometric, false, text)
      assert.equal(g.needsUnlock, false, text)
    }
  }
})

test('the dock checks SOS first: before the reflex, the brain (server) and any fingerprint step', () => {
  const dock = read('src/lib/context/aaria.jsx')
  const sos = dock.indexOf('if (isSosUtterance(text))')
  const reflex = dock.indexOf('LAYER 1', sos)
  assert.ok(sos > 0 && reflex > sos)
  const branch = dock.slice(sos, reflex)
  assert.ok(branch.includes('triggerSOS('))
  assert.ok(!/confirmWithDeviceKey|needs_biometric|api\/voice\/capture/.test(branch))
})

test('no SOS action type is at the fingerprint level', () => {
  for (const type of ['sos', 'sos_trigger', 'emergency', 'emergency_sms', 'sos_share_location']) {
    // 'sos_share_location' would be caught by the location floor; there must be no such type
    if (type === 'sos_share_location') { assert.equal(fingerprintCategory(type), 'location'); continue }
    assert.notEqual(levelFor({ type }), 'pin', type)
  }
  const dock = read('src/lib/context/aaria.jsx') + read('src/lib/sos.js')
  assert.ok(!/sos_share_location/.test(dock), 'SOS does not go through a location-sharing action')
})

test('the native SOS (countdown + SMS) asks for no fingerprint', () => {
  for (const f of [
    'android/app/src/main/java/com/pranix/quietkeep/activities/SosCountdownActivity.java',
    'android/app/src/main/java/com/pranix/quietkeep/plugins/SOSPlugin.java',
  ]) {
    assert.ok(!/Biometric|KeyguardManager\.requestDismissKeyguard|fingerprint/i.test(read(f)), f)
  }
})

test('the app lock screen carries its own SOS (it replaces the whole app)', () => {
  const gate = read('src/components/BiometricGate.jsx')
  assert.equal((gate.match(/<SosOnLock \/>/g) || []).length, 2, 'on the Verifying… screen and the Locked screen')
  const fn = gate.slice(gate.indexOf('function SosOnLock'), gate.indexOf('export default function BiometricGate'))
  assert.ok(fn.includes("triggerSOS('lock_screen')"))
  assert.ok(fn.includes('tel:112'), 'a build without native SOS can still call 112')
  assert.ok(!/checkBiometricGate|Biometric|runGate/.test(fn), 'the SOS button asks for nothing')
})

// Independent check, 10 Dec: further paths.
test('Drive Mode SOS starts at once and never reloads the page (a reload re-runs the app lock)', () => {
  const drive = read('src/app/drive/page.jsx')
  assert.ok(!/window\.location\.href\s*=\s*'\/emergency'/.test(drive))
  assert.equal((drive.match(/(?<!function )startDriveSos\(\)/g) || []).length, 2, 'the mic check and the SOS tile')
  assert.ok(drive.includes('if (isSosUtterance(cmd)) { startDriveSos(); return; }'), 'Drive uses the same SOS list as the dock')
  assert.ok(drive.includes("triggerSOS('drive'"))
})

test('re-locking keeps the app mounted: the app is always the same <div> in the same place', async () => {
  // React keeps a component mounted only while it stays the same element type
  // in the same position. (Also run with a real renderer during the PR: the
  // app mounts once and is never unmounted across lock / unlock.)
  const { lockLayout } = await import('../src/lib/lock-layout.js')
  const kids = 'APP'
  // The same element shape React.createElement makes (type, props.children).
  const createElement = (type, props, ...children) => ({ type, props: { ...(props || {}), children: children.length > 1 ? children : children[0] } })
  const Fragment = 'FRAGMENT'
  const at = (o) => lockLayout({ createElement, Fragment }, { children: kids, ...o }).props.children
  const states = [
    at({ screen: null, shownOnce: true }),          // unlocked
    at({ screen: 'VERIFYING', shownOnce: true }),   // re-lock: checking
    at({ screen: 'LOCKED', shownOnce: true }),      // locked
  ]
  for (const [app, screen] of states) {
    assert.equal(app.type, 'div')
    assert.equal(app.props.children, kids)
    assert.ok(screen === null || typeof screen === 'string')
  }
  assert.equal(states[0][0].props.hidden, false)
  assert.equal(states[1][0].props.hidden, true)
  assert.equal(states[1][0].props.inert, '')
  // Cold start, locked: the app is not mounted at all behind the lock.
  assert.equal(at({ screen: 'LOCKED', shownOnce: false })[0], null)
  const gate = read('src/components/BiometricGate.jsx')
  assert.ok(gate.includes('return lockLayout({ createElement, Fragment }, { children, screen, shownOnce: shownOnce.current })'))
  assert.ok(!/\n  return children;/.test(gate), 'no second shape when unlocked')
  assert.ok(gate.includes("zIndex: 99990"), 'lock screen above app toasts, below the crash alert')
})

test('Drive mic: SOS and emergency numbers come before maps and contacts', () => {
  const drive = read('src/app/drive/page.jsx')
  const h = drive.indexOf('function handleVoiceCommand(cmd) {')
  const sos = drive.indexOf('startDriveSos(); return;', h)
  const call = drive.indexOf('emergencyCallNumber(cmd)', h)
  const maps = drive.indexOf('isNavigationRequest(cmd)', h)
  assert.ok(h > 0 && sos > h && call > h && sos < maps && call < maps)
})

test('a failed SOS start offers 112, it is not reported as "already running"', () => {
  const gate = read('src/components/BiometricGate.jsx')
  assert.ok(gate.includes("r.reason === 'already_running'"))
  assert.ok(gate.includes('setOffer112(true)'))
  const dock = read('src/lib/context/aaria.jsx')
  assert.ok(dock.includes("r.reason === 'already_running') say('SOS is already running.')"))
})

test('"call 112", "call ambulance": the dialler, before the server, with no fingerprint', async () => {
  const { emergencyCallNumber, isSosUtterance } = await import('../src/lib/sos.js')
  assert.equal(emergencyCallNumber('Call 112'), '112')
  assert.equal(emergencyCallNumber('call an ambulance'), '108')
  assert.equal(emergencyCallNumber('call the police'), '112')
  assert.equal(emergencyCallNumber('ambulance bulao'), '108')
  assert.equal(emergencyCallNumber('remind me to call the police station'), null)
  assert.equal(emergencyCallNumber('call 112 tomorrow about the bill'), null)
  for (const t of ['S.O.S.', 'sos please', 'please help me', 'someone help me', 'bachao bachao']) assert.ok(isSosUtterance(t), t)
  const dock = read('src/lib/context/aaria.jsx')
  const call = dock.indexOf('emergencyCallNumber(text)')
  assert.ok(call > dock.indexOf('if (isSosUtterance(text))') && call < dock.indexOf('LAYER 1'))
  assert.ok(dock.slice(call, call + 400).includes('tel:${emergencyNumber}'))
})

test('SOS commands start it; questions and "cancel sos" do not', async () => {
  const { isSosUtterance } = await import('../src/lib/sos.js')
  for (const t of ['sos', 'send sos', 'sos now', 'start sos', 'call sos', 'trigger sos', 'help me', 'bachao', 'కాపాడండి', 'sos bhejo', 'hey aaria sos now', 'aaria bachao', 'aaria send sos alert'])
    assert.ok(isSosUtterance(t), t)
  for (const t of ['what is sos', "what's sos?", 'is sos on', 'cancel sos', 'turn off sos', 'test sos', 'sos settings', 'sos meaning', 'sos kya hai', 'what does sos mean', 'help me find my phone'])
    assert.ok(!isSosUtterance(t), t)
})
