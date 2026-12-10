// Drive's "Calling …" 4-second countdown is cancelled when the person leaves
// the app, so a call can never fire later, unseen, behind the app lock.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { onLeaveApp } from '../src/lib/on-leave-app.js'

function fakeDoc() {
  const subs = new Set()
  return {
    visibilityState: 'visible',
    addEventListener: (t, f) => { if (t === 'visibilitychange') subs.add(f) },
    removeEventListener: (t, f) => { if (t === 'visibilitychange') subs.delete(f) },
    set(state) { this.visibilityState = state; for (const f of [...subs]) f() },
    get count() { return subs.size },
  }
}
function fakeApp() {
  const subs = new Set()
  return {
    addListener: async (t, f) => { subs.add(f); return { remove: () => subs.delete(f) } },
    fire(isActive) { for (const f of [...subs]) f({ isActive }) },
    get count() { return subs.size },
  }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

test('page hidden counts as leaving; page shown does not', async () => {
  const doc = fakeDoc(); let n = 0
  const stop = onLeaveApp(() => n++, { doc, loadApp: async () => null })
  doc.set('visible'); assert.equal(n, 0)
  doc.set('hidden'); assert.equal(n, 1)
  stop()
})

test('native app going to the background counts as leaving; coming back does not', async () => {
  const doc = fakeDoc(); const App = fakeApp(); let n = 0
  const stop = onLeaveApp(() => n++, { doc, loadApp: async () => App })
  await tick(); await tick()
  App.fire(true); assert.equal(n, 0)
  App.fire(false); assert.equal(n, 1)
  stop()
  assert.equal(App.count, 0); assert.equal(doc.count, 0)
  App.fire(false); doc.set('hidden'); assert.equal(n, 1)       // nothing after stop
})

test('stop before the native listener arrives still removes it', async () => {
  const doc = fakeDoc(); const App = fakeApp(); let n = 0
  const stop = onLeaveApp(() => n++, { doc, loadApp: async () => App })
  stop()
  await tick(); await tick(); await tick()
  assert.equal(App.count, 0)
  App.fire(false); assert.equal(n, 0)
})

test('no Capacitor (plain browser): loading fails quietly, page-hidden still works', async () => {
  const doc = fakeDoc(); let n = 0
  const stop = onLeaveApp(() => n++, { doc, loadApp: async () => { throw new Error('no module') } })
  await tick(); await tick()
  doc.set('hidden'); assert.equal(n, 1)
  stop()
})

test('Drive page: leaving the app clears the pending call timer and the overlay', () => {
  const page = readFileSync(new URL('../src/app/drive/page.jsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(page, /import \{ onLeaveApp \} from '@\/lib\/on-leave-app';/)
  const m = page.match(/useEffect\(\(\) => onLeaveApp\(\(\) => \{([\s\S]*?)\}\), \[\]\);/)
  assert.ok(m, 'onLeaveApp effect present')
  assert.match(m[1], /if \(!callTimerRef\.current\) return;/)
  assert.match(m[1], /clearInterval\(callTimerRef\.current\);/)
  assert.match(m[1], /callTimerRef\.current = null;/)
  assert.match(m[1], /setCallConfirm\(null\);/)
  assert.doesNotMatch(m[1], /tel:/)                              // never dials on leave
})

test('Drive page: leaving while "Calling … in 4 seconds" is still being spoken also cancels', () => {
  const page = readFileSync(new URL('../src/app/drive/page.jsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const leave = page.match(/useEffect\(\(\) => onLeaveApp\(\(\) => \{([\s\S]*?)\}\), \[\]\);/)[1]
  assert.match(leave, /callGenRef\.current \+= 1;/)
  // the bump comes before the "no countdown yet" early return
  assert.ok(leave.indexOf('callGenRef.current += 1') < leave.indexOf('if (!callTimerRef.current) return;'))
  const start = page.match(/const gen = callGenRef\.current;\n\s*drivespeak\(`Calling \$\{name\} in 4 seconds[^`]*`, \(\) => \{\n\s*if \(gen !== callGenRef\.current\) return;[^\n]*\n\s*initiateCallWithConfirmation\(/)
  assert.ok(start, 'the announced call checks it is still wanted before starting the countdown')
  assert.equal((page.match(/initiateCallWithConfirmation\(name/g) || []).length, 1) // the only caller
})
