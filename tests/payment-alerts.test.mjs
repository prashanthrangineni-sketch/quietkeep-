// tests/payment-alerts.test.mjs
// D10-B: a waiting UPI order shows "Money seen in PhonePe" only when the
// phone's own payment alert is for that order and no other.

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { creditsFromAlerts, mergeCredits, matchCredits, paymentAlertWords, appName, KEEP_MS } from '../src/lib/payment-alerts.js'
import { parseUpiSms } from '../src/lib/upi-sms.js'

const T0 = Date.parse('2026-12-10T10:00:00Z')
const min = 60 * 1000
const alert = (app, text, at) => ({ app, text, at })
const order = (id, total, at) => ({ id, total, createdAt: new Date(at).toISOString() })

test('only money IN becomes a credit', () => {
  const c = creditsFromAlerts([
    alert('com.phonepe.app', 'Received ₹450 from RAMESH KUMAR', T0),
    alert('com.google.android.apps.nbu.paisa.user', 'Ramesh Kumar paid you ₹450.00', T0),
    alert('net.one97.paytm', 'Paid ₹200 to Swiggy', T0),
    alert('com.phonepe.app', 'Your PhonePe wallet offer ends today', T0),
    alert('com.phonepe.app', '', T0),
    { app: 'x', text: 'Received ₹5 from A' },  // no time
  ])
  assert.equal(c.length, 2)
  assert.deepEqual(c.map((x) => x.amount), [450, 450])
  assert.equal(c[0].appName, 'PhonePe')
  assert.equal(c[1].appName, 'Google Pay')
  assert.equal(c[1].party, 'Ramesh Kumar')
})

test('Google Pay "paid you" is money in, "you paid" is money out', () => {
  assert.equal(parseUpiSms('Ramesh Kumar paid you ₹450.00').direction, 'credit')
  assert.equal(parseUpiSms('Suresh sent you ₹1,200').direction, 'credit')
  assert.equal(parseUpiSms('You paid ₹200 to Swiggy').direction, 'debit')
  assert.equal(parseUpiSms('Rs.500 debited from a/c XX12 to RAMESH via UPI').direction, 'debit')
})

test('one order, one alert of the same amount: matched', () => {
  const credits = creditsFromAlerts([alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0 + 2 * min)])
  const m = matchCredits([order('o1', 450, T0)], credits)
  assert.equal(m.get('o1')?.appName, 'PhonePe')
})

test('different amount: not matched', () => {
  const credits = creditsFromAlerts([alert('com.phonepe.app', 'Received ₹460 from Ramesh', T0 + min)])
  assert.equal(matchCredits([order('o1', 450, T0)], credits).size, 0)
})

test('two waiting orders of the same amount: no guess', () => {
  const credits = creditsFromAlerts([alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0 + min)])
  const m = matchCredits([order('o1', 450, T0), order('o2', 450, T0 + min)], credits)
  assert.equal(m.size, 0)
})

test('two orders of different amounts, two alerts: each to its own', () => {
  const credits = creditsFromAlerts([
    alert('com.phonepe.app', 'Received ₹120 from Anil', T0 + min),
    alert('net.one97.paytm', 'Received ₹450 from Ramesh', T0 + 3 * min),
  ])
  const m = matchCredits([order('o1', 450, T0), order('o2', 120, T0)], credits)
  assert.equal(m.get('o1')?.appName, 'Paytm')
  assert.equal(m.get('o2')?.appName, 'PhonePe')
})

test('one alert never vouches for two orders', () => {
  const credits = creditsFromAlerts([alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0 + min)])
  // o1 is waiting from earlier; o2 is placed 7 hours later (outside o1's window)
  const m = matchCredits([order('o1', 450, T0), order('o2', 450, T0 + 7 * 60 * min)], credits)
  assert.equal(m.size, 1)
})

test('time window: an alert long before the order does not count', () => {
  const credits = creditsFromAlerts([alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0 - 30 * min)])
  assert.equal(matchCredits([order('o1', 450, T0)], credits).size, 0)
  const late = creditsFromAlerts([alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0 + 7 * 60 * min)])
  assert.equal(matchCredits([order('o1', 450, T0)], late).size, 0)
})

test('kept credits: no repeats, nothing older than two days', () => {
  const a = creditsFromAlerts([alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0)])
  const b = creditsFromAlerts([
    alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0),          // same alert again
    alert('com.phonepe.app', 'Received ₹90 from Old', T0 - KEEP_MS - min), // too old
  ])
  const all = mergeCredits(a, b, T0 + min)
  assert.equal(all.length, 1)
})

test('words in en, hi, te', () => {
  for (const l of ['en', 'hi', 'te']) {
    const w = paymentAlertWords(l)
    assert.ok(w.seen('PhonePe', T0, l).includes('PhonePe'))
    assert.ok(w.turnOnText.length > 20 && w.turnOn.length > 1)
  }
  assert.equal(paymentAlertWords('xx'), paymentAlertWords('en'))
  assert.equal(appName('unknown.pkg'), 'bank app')
})

test('the phone no longer sends alerts without a sign-in', () => {
  const java = readFileSync(new URL('../android/app/src/main/java/com/pranix/quietkeep/services/PaymentNotificationListener.java', import.meta.url), 'utf8')
  assert.ok(!/HttpURLConnection|sms-expense/.test(java.replace(/\/\/.*$/gm, '')), 'no network call left in the listener')
  assert.ok(java.includes('com.google.android.apps.nbu.paisa.user'), 'Google Pay India is listened to')
  const plugin = readFileSync(new URL('../android/app/src/main/java/com/pranix/quietkeep/plugins/PerceptionPlugin.java', import.meta.url), 'utf8')
  assert.ok(plugin.includes('public void takePaymentAlerts(PluginCall call)'))
})

test('the shop card uses it', () => {
  const jsx = readFileSync(new URL('../src/components/biz/PendingUpiOrders.jsx', import.meta.url), 'utf8')
  assert.ok(jsx.includes('matchCredits(orders, credits)'))
  assert.ok(jsx.includes('takePaymentAlerts'))
})
