// tests/payment-alerts.test.mjs
// D10-B: a waiting UPI order shows "Money seen in PhonePe" only when the
// phone's own payment alert is for that order and no other.

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { creditsFromAlerts, mergeCredits, matchCredits, paymentAlertWords, appName, KEEP_MS, useUpPaymentFor, payerOf, namesAgree } from '../src/lib/payment-alerts.js'
import { parseUpiSms } from '../src/lib/upi-sms.js'

const T0 = Date.parse('2026-12-10T10:00:00Z')
const min = 60 * 1000
const alert = (app, text, at) => ({ app, text, at })
const order = (id, total, at, customerName = 'Ramesh') => ({ id, total, createdAt: new Date(at).toISOString(), customerName })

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
  const m = matchCredits([order('o1', 450, T0), order('o2', 120, T0, 'Anil')], credits)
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

test('ONE payment raising two alerts never marks two orders (independent check, 10 Dec)', () => {
  // PhonePe + HDFC for the same ₹450; a second ₹450 order 14 minutes later
  const credits = creditsFromAlerts([
    alert('com.phonepe.app', 'Received ₹450 from Ramesh Kumar', T0 + 2 * min),
    alert('com.snapwork.hdfc', 'Rs.450.00 credited to HDFC Bank A/c XX12 from VPA ramesh@ybl', T0 + 5 * min),
  ])
  const m = matchCredits([order('A', 450, T0), order('B', 450, T0 + 14 * min)], credits)
  assert.ok(!m.has('B'), 'B must not be shown as paid')
  // PhonePe posting the same alert twice
  const twice = creditsFromAlerts([
    alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0 + min),
    alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0 + 3 * min),
  ])
  assert.ok(!matchCredits([order('A', 450, T0), order('B', 450, T0 + 12 * min)], twice).has('B'))
  // An order that already has an alert is still a candidate: no guess by elimination
  const late = creditsFromAlerts([
    alert('com.phonepe.app', 'Received ₹450 from X', T0 - 8 * min),
    alert('com.phonepe.app', 'Received ₹450 from Y', T0 + 30 * min),
  ])
  const m2 = matchCredits([order('A', 450, T0), order('B', 450, T0 + 5 * min)], late)
  assert.ok(!m2.has('B'))
})

test('requests, failures, bills, refunds, cashback and offers are not payments', () => {
  const c = creditsFromAlerts([
    alert('com.google.android.apps.nbu.paisa.user', 'Ramesh Kumar sent you a request for ₹450', T0),
    alert('com.google.android.apps.nbu.paisa.user', 'Ramesh sent you a payment request of ₹450', T0),
    alert('com.csam.icici.bank.imobile', 'Transaction of Rs 450.00 from RAMESH KUMAR failed. Amount will not be credited', T0),
    alert('net.one97.paytm', 'Your credit card bill of ₹450 is due tomorrow', T0),
    alert('com.phonepe.app', '₹450 refund for your failed payment to Airtel has been credited', T0),
    alert('com.phonepe.app', '₹25 cashback credited to your PhonePe wallet', T0),
    alert('net.one97.paytm', 'Pre-approved credit line of ₹60,000', T0),
    alert('com.google.android.apps.nbu.paisa.user', 'Get a personal loan up to ₹5,00,000, instant credit', T0),
  ])
  assert.deepEqual(c, [])
})

test('the balance is not the payment', () => {
  const c = creditsFromAlerts([alert('com.snapwork.hdfc', 'Avl bal INR 12,345.00. INR 450.00 deposited to A/c XX12 from VPA ramesh@ybl', T0)])
  assert.equal(c[0]?.amount, 450)
  assert.equal(creditsFromAlerts([alert('x', '₹450 sent to you by Ramesh Kumar', T0)])[0]?.amount, 450)
})

test('a paid order\'s alert never moves to the next order (second independent check)', () => {
  const credits = creditsFromAlerts([
    alert('com.phonepe.app', 'Received ₹450 from Ramesh Kumar', T0 + 2 * min),
    alert('com.snapwork.hdfc', 'Rs.450.00 credited to A/c XX12 from VPA ramesh@ybl', T0 + 4 * min),
    alert('com.sbi.lotusintouch', 'Rs 450 credited from RAMESH KUMAR', T0 + 40 * min),  // late bank copy
  ])
  const A = order('A', 450, T0)
  const used = useUpPaymentFor(A, credits)           // owner tapped Received on A
  // B placed at 10:07 and at 10:35, unpaid: nothing may be shown
  assert.equal(matchCredits([order('B', 450, T0 + 7 * min)], credits, used).size, 0)
  assert.equal(matchCredits([order('B', 450, T0 + 35 * min)], credits, used).size, 0)
  // a NEW payment for B still shows
  const more = [...credits, ...creditsFromAlerts([alert('com.phonepe.app', 'Received ₹450 from Suresh', T0 + 120 * min)])]
  assert.equal(matchCredits([order('B', 450, T0 + 118 * min, 'Suresh')], more, used).get('B')?.party, 'Suresh')
})

test('money that names no payer, or the shop itself, is not a payment', () => {
  const c = creditsFromAlerts([
    alert('com.phonepe.app', 'Wallet top-up successful | ₹450 credited to your PhonePe Wallet from your HDFC Bank account', T0),
    alert('com.mobikwik_new', 'Rs.450 has been credited to your MobiKwik wallet via Add Money', T0),
    alert('com.msf.kbank.mobile', 'Rs.450.00 credited to a/c XX12 by self transfer from A/c XX9876 (own account)', T0),
    alert('com.axis.mobile', 'Rs 450.00 credited back to your a/c XX12 (reversal)', T0),
    alert('x', 'Rs.450 credited to your account by mistake. Kindly return to 98XXXXXX12', T0),
    alert('com.phonepe.app', 'Get ₹450 credited instantly on your first UPI payment to any merchant!', T0),
    alert('net.one97.paytm', 'Scratch & win up to ₹450 - credited straight to your bank a/c', T0),
    alert('com.canarabank.mobility', 'Interest of Rs 450.00 credited to your SB A/c', T0),
    alert('com.sbi.lotusintouch', 'ur A/c X1234 credited by Rs450 on 10Dec (UPI Ref no 1234)', T0),  // no payer: missed, safely
  ])
  assert.deepEqual(c, [])
})

test('real payments that were wrongly dropped before', () => {
  const c = creditsFromAlerts([
    alert('com.google.android.apps.nbu.paisa.user', 'Bill Kumar paid you ₹450', T0),
    alert('com.msf.kbank.mobile', 'Received Rs.450.00 from ramesh@okaxis. Daily UPI limit left Rs 99,550', T0 + 30 * min),
  ])
  assert.deepEqual(c.map((x) => x.party), ['Bill Kumar', 'ramesh@okaxis'])
})

test('a customer name that disagrees with the payer shows nothing', () => {
  assert.equal(payerOf('Received ₹450 from RAMESH KUMAR'), 'RAMESH KUMAR')
  assert.equal(payerOf('Ramesh Kumar paid you ₹450'), 'Ramesh Kumar')
  assert.equal(payerOf('₹450 credited to your wallet from your HDFC Bank account'), '')
  assert.equal(namesAgree('Suresh', 'RAMESH KUMAR'), false)
  assert.equal(namesAgree('Ramesh', 'RAMESH KUMAR'), true)
  assert.equal(namesAgree('', 'RAMESH KUMAR'), false)          // no name typed: never "seen"
  assert.equal(namesAgree('Ramesh', '9876543210@ybl'), false)   // phone-number UPI ID: no name to compare
  assert.equal(namesAgree('Ramesh', 'rameshkumar@ybl'), true)
  assert.equal(namesAgree('Ram', 'RAMESH KUMAR'), false)        // too short to be sure
  assert.equal(namesAgree('Ramesh', 'you'), false)
  const credits = creditsFromAlerts([alert('com.phonepe.app', 'Received ₹450 from RAMESH KUMAR', T0 + min)])
  const o = { ...order('A', 450, T0), customerName: 'Suresh' }
  assert.equal(matchCredits([o], credits).size, 0)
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
  assert.ok(jsx.includes('matchCredits(orders, credits, readUsed(), readDone())'))
  assert.ok(jsx.includes('useUpPaymentFor('))
  assert.ok(jsx.includes('takePaymentAlerts'))
})

test('a payment 8 minutes before the order (a walk-in) is not tied to it', () => {
  const credits = creditsFromAlerts([alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0 - 8 * min)])
  const m = matchCredits([order('o1', 450, T0)], credits)
  assert.equal(m.o1, undefined)
})

test('bank alert names the payer in UPI/P2M/ref/NAME', () => {
  const credits = creditsFromAlerts([alert('com.axis.mobile', 'INR 450.00 credited to A/c no. XX1234 on 09-12-26. Info- UPI/P2M/634512345678/RAMESH KUMAR - Axis Bank', T0 + min)])
  assert.equal(credits.length, 1)
  assert.equal(credits[0].party, 'RAMESH KUMAR')
})

// Third independent check: each wrong "seen" it found, kept as a test.
test('third check: no order shows seen when its customer did not pay', () => {
  const at = (m) => T0 + m * min
  const seen = (orders, alerts, used, done) => matchCredits(orders, creditsFromAlerts(alerts), used, done)
  // #42 two figures in one alert
  assert.equal(seen([order('A', 450, T0)], [alert('net.one97.paytm', 'Total collection today ₹450 Received ₹50 from Ramesh Kumar', at(-1))]).size, 0)
  // #48 a reminder about an old payment
  assert.equal(seen([order('A', 450, T0)], [alert('com.google.android.apps.nbu.paisa.user', 'Reminder: Ramesh Kumar paid you ₹450 last month. Send ₹450 back?', at(-1))]).size, 0)
  // #80 a sent confirmation
  assert.equal(seen([order('A', 450, T0, '')], [alert('com.phonepe.app', 'Payment successful Ramesh Kumar received ₹450 from you', at(-1))]).size, 0)
  assert.equal(seen([order('A', 450, T0)], [alert('com.phonepe.app', 'Payment successful Ramesh Kumar received ₹450 from you', at(-1))]).size, 0)
  // #62 / #65 walk-in, no name typed on the order
  assert.equal(seen([order('A', 450, T0, '')], [alert('com.phonepe.app', 'Received ₹450 from Mahesh', at(-3))]).size, 0)
  assert.equal(seen([order('A', 450, T0, '')], [alert('com.phonepe.app', 'Received ₹450 from Mahesh', at(120))]).size, 0)
  // #67 phone-number UPI ID
  assert.equal(seen([order('A', 450, T0)], [alert('com.phonepe.app', 'Received ₹450 from 9876543210@ybl', at(20))]).size, 0)
  // #72 another customer paid, order A has no name
  assert.equal(seen([order('A', 450, at(-60), '')], [alert('com.phonepe.app', 'Received ₹450 from Suresh', T0)]).size, 0)
  // #58 A Received at 10:05; A's bank alert only arrives at 10:40; B (same name, unpaid) at 10:35
  const lateSbi = alert('com.sbi.lotusintouch', 'Dear UPI user A/C X1234 credited by Rs450.00 on date 09Dec26 trf from RAMESH KUMAR Refno 434567891234. -SBI', at(40))
  const doneA = [{ total: 450, createdAt: new Date(T0).toISOString(), customerName: 'Ramesh' }]
  assert.equal(seen([order('B', 450, at(35))], [lateSbi], new Set(), doneA).size, 0)
  // ...and the real thing still works
  assert.equal(seen([order('A', 450, T0)], [alert('com.phonepe.app', 'Received ₹450 from Ramesh Kumar', at(-1))]).size, 1)
  assert.equal(seen([order('A', 450, T0)], [alert('com.sbi.lotusintouch', 'Dear UPI user A/C X1234 credited by Rs450.00 on date 09Dec26 trf from RAMESH KUMAR Refno 434567891234. Avl Bal Rs 12,000.00 -SBI', at(2))]).size, 1)
})
