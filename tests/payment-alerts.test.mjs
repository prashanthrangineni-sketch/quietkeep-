// tests/payment-alerts.test.mjs
// D10-B: the waiting-orders card lists the money the phone's payment apps say
// came in (last 6 hours). It never says which order a payment was for.

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { creditsFromAlerts, mergeCredits, recentMoney, onePerPayment, paymentAlertWords, appName, KEEP_MS, RECENT_MS, payerOf } from '../src/lib/payment-alerts.js'
import { parseUpiSms } from '../src/lib/upi-sms.js'

const T0 = Date.parse('2026-12-10T10:00:00Z')
const min = 60 * 1000
const alert = (app, text, at) => ({ app, text, at })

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

test('kept credits: no repeats, nothing older than two days', () => {
  const a = creditsFromAlerts([alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0)])
  const b = creditsFromAlerts([
    alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0),          // same alert again
    alert('com.phonepe.app', 'Received ₹90 from Old', T0 - KEEP_MS - min), // too old
  ])
  const all = mergeCredits(a, b, T0 + min)
  assert.equal(all.length, 1)
})

test('the phone no longer sends alerts without a sign-in', () => {
  const java = readFileSync(new URL('../android/app/src/main/java/com/pranix/quietkeep/services/PaymentNotificationListener.java', import.meta.url), 'utf8')
  assert.ok(!/HttpURLConnection|sms-expense/.test(java.replace(/\/\/.*$/gm, '')), 'no network call left in the listener')
  assert.ok(java.includes('com.google.android.apps.nbu.paisa.user'), 'Google Pay India is listened to')
  const plugin = readFileSync(new URL('../android/app/src/main/java/com/pranix/quietkeep/plugins/PerceptionPlugin.java', import.meta.url), 'utf8')
  assert.ok(plugin.includes('public void takePaymentAlerts(PluginCall call)'))
})

test('bank alert names the payer in UPI/P2M/ref/NAME', () => {
  const credits = creditsFromAlerts([alert('com.axis.mobile', 'INR 450.00 credited to A/c no. XX1234 on 09-12-26. Info- UPI/P2M/634512345678/RAMESH KUMAR - Axis Bank', T0 + min)])
  assert.equal(credits.length, 1)
  assert.equal(credits[0].party, 'RAMESH KUMAR')
})

// Third independent check: each wrong "seen" it found, kept as a test.

test('payer names', () => {
  assert.equal(payerOf('Received ₹450 from RAMESH KUMAR'), 'RAMESH KUMAR')
  assert.equal(payerOf('Ramesh Kumar paid you ₹450'), 'Ramesh Kumar')
  assert.equal(payerOf('₹450 credited to your wallet from your HDFC Bank account'), '')
})

test('one payment, several alerts: listed once; two people paying the same: both listed', () => {
  const one = creditsFromAlerts([
    alert('com.phonepe.app', 'Received ₹450 from Ramesh Kumar', T0),
    alert('com.snapwork.hdfc', 'Rs.450.00 credited to HDFC Bank A/c XX12 from VPA ramesh@ybl', T0 + 3 * min),
    alert('com.phonepe.app', 'Received ₹450 from Ramesh Kumar', T0 + 4 * min),
  ])
  assert.equal(onePerPayment(one).length, 1)
  const two = creditsFromAlerts([
    alert('com.phonepe.app', 'Received ₹450 from Ramesh Kumar', T0),
    alert('com.phonepe.app', 'Received ₹450 from Suresh Patel', T0 + 2 * min),
  ])
  assert.equal(onePerPayment(two).length, 2)
})

test('recent money: last 6 hours, newest first, at most 8', () => {
  const c = creditsFromAlerts([
    alert('com.phonepe.app', 'Received ₹100 from Anil', T0 - RECENT_MS - min),   // too old
    alert('com.phonepe.app', 'Received ₹450 from Ramesh', T0 - 60 * min),
    alert('net.one97.paytm', 'Received ₹120 from Sita', T0 - 5 * min),
  ])
  assert.deepEqual(recentMoney(c, T0).map((x) => [x.amount, x.party]), [[120, 'Sita'], [450, 'Ramesh']])
  const many = creditsFromAlerts(Array.from({ length: 12 }, (_, i) => alert('com.phonepe.app', `Received ₹${10 + i} from Payer${i}`, T0 - i * min)))
  assert.equal(recentMoney(many, T0).length, 8)
})

// Wording the independent checks found read as money in. Kept as tests.
test('not money in: reminders, summaries, gifts, money still to come, totals, sent', () => {
  const texts = [
    'Total collection today ₹450 Received ₹50 from Ramesh Kumar',
    'Reminder: Ramesh Kumar paid you ₹450 last month. Send ₹450 back?',
    'Payment successful Ramesh Kumar received ₹450 from you',
    'Ramesh Kumar paid you ₹450 yesterday',
    'Monthly summary: You received ₹450 from Ramesh Kumar this month',
    'Credit of Rs.450 from Ramesh Kumar on 01-12-26 reflected in passbook',
    '₹450 will be received from Ramesh Kumar tomorrow',
    'Awaiting confirmation: ₹450 received from Ramesh Kumar',
    'Ramesh Kumar sent you a ₹450 gift card',
    'Ramesh Kumar sent you ₹450 of Digital Gold',
    'Rs.450 debited from A/c X1234 UPI paid to you ramesh@ybl',
    // fourth independent check
    'You have received ₹5,000 from Google Pay rewards',
    "You've received ₹25 from PhonePe",
    '₹50 received from Google Pay for referring Ramesh',
    'Received ₹100 bonus from Paytm',
    'Refunds: Received ₹299 from Flipkart',
    'Cashbacks: ₹15 received from PhonePe',
    "Today's collection: ₹4,950 received from customers",
    'Received ₹450 from Ramesh and 10 others today',
    'You received ₹450 from Ramesh Kumar 2 days back',
    'Rs.450 credited to a/c XX1234 from RAMESH KUMAR - chargeback',
    'Received ₹450 cred cash from CRED',
    'Paytm Postpaid: ₹450 received from Ramesh. Repay by 5 Jan',
    'Ramesh Kumar paid you ₹450. Payment is under review',
    'INR 45,000.00 credited to A/c no. XX1234 on 01-12-26 by NEFT from ACME PVT LTD salary',
    'Rs 6,000.00 credited to your A/C X1234 from PM KISAN DBT',
    'INR 25,000.00 credited to A/c no. XX1234 on 09-12-26 from FD maturity proceeds',
    'Ramesh Kumar paid you ₹450 • Expires in 10 min',
  ]
  for (const t of texts) assert.deepEqual(creditsFromAlerts([alert('com.phonepe.app', t, T0)]), [], t)
})

test('words in en, hi, te', () => {
  for (const l of ['en', 'hi', 'te']) {
    const w = paymentAlertWords(l)
    assert.ok(w.line('PhonePe', T0, l).includes('PhonePe'))
    for (const k of ['heading', 'note', 'none', 'turnOnText', 'turnOn']) assert.ok(w[k].length > 1, l + ' ' + k)
  }
  assert.equal(paymentAlertWords('xx'), paymentAlertWords('en'))
  assert.equal(appName('unknown.pkg'), 'bank app')
})

test('the shop card lists the money and never ties it to an order', () => {
  const jsx = readFileSync(new URL('../src/components/biz/PendingUpiOrders.jsx', import.meta.url), 'utf8')
  assert.ok(jsx.includes('recentMoney(credits)'))
  assert.ok(jsx.includes('takePaymentAlerts'))
  assert.ok(!/matchCredits|payment-seen|useUpPaymentFor/.test(jsx))
})

test('fourth check: payer names come out clean', () => {
  const party = (t, app = 'com.phonepe.app') => creditsFromAlerts([alert(app, t, T0)])[0]?.party
  assert.equal(party('Dear UPI user A/C X1234 credited by Rs450.00 on date 09Dec26 trf from RAMESH KUMAR Refno 634512345678. If not u? call 1800111109. -SBI', 'com.sbi.lotusintouch'), 'RAMESH KUMAR')
  assert.equal(party('Priya Reddy Priya Reddy paid you ₹320.00'), 'Priya Reddy')
  assert.equal(party('Payment received Vikram Singh paid you ₹99'), 'Vikram Singh')
  assert.equal(party('Received ₹450 from Ramesh Kumar - money is on the way to your bank'), 'Ramesh Kumar')
  assert.equal(party('₹450 received from Paytm user Ramesh'), 'Ramesh')
  assert.equal(party('Rs.400 Credited to A/c ...1234 thru UPI/634512345678 by meena.r@okicici. Total Bal:Rs.12000.00CR. Avlbl Amt:Rs.12000.00 - Bank of Baroda', 'com.bankofbaroda.mconnect'), 'meena.r@okicici')
})

test('fourth check: two people paying the same amount in two UPI apps are both listed', () => {
  const c = creditsFromAlerts([
    alert('com.google.android.apps.nbu.paisa.user', 'Ramesh Kumar paid you ₹450', T0),
    alert('com.phonepe.app', 'Received ₹450 from Suresh Babu', T0 + 2 * min),
  ])
  assert.equal(recentMoney(c, T0 + 3 * min).length, 2)
})

test('fifth check: links, invoices, splits, blocked, in progress, vouchers, scams, Hindi/Telugu words', () => {
  const texts = [
    'Rs.4,950.00 credited to a/c XX1234 from RAZORPAY SOFTWARE settlement batch 1234',
    'Ramesh Kumar has sent you a payment link for ₹450',
    'Ramesh Kumar sent you an invoice for ₹450',
    'Ramesh Kumar sent you ₹450. Enter UPI PIN to receive the money',
    'Ramesh Kumar sent you a bill split of ₹450',
    'Amount ₹450 received from Ramesh Kumar has been blocked',
    'Money received from Ramesh Kumar ₹450 is being verified',
    'Received ₹450 from Ramesh Kumar - transaction timed out',
    '₹450 credit from Ramesh Kumar in progress',
    'Ramesh Kumar paid you ₹450 · Deemed approved, money may take 48 hrs',
    'Dear Customer, Rs 450.00 credited to your A/C X1234 is on lien / frozen by cyber cell from RAMESH KUMAR',
    'Rs 5,000.00 credited to your A/C X1234 from SHARMA SAVINGS (sweep)',
    'Received ₹500 voucher from Swiggy',
    'Received ₹100 incentive from Meesho',
    'Received ₹25 कैशबैक from Swiggy',
    'रिफंड: ₹299 received from Meesho',
    'Received ₹25 క్యాష్‌బ్యాక్ from Zomato',
    'Received ₹450 from Ramesh Kumar कल (कल का भुगतान)',
    'Received ₹450 from Ramesh Kumar - रिफंड',
    'Received ₹450 from Myself',
    'Received ₹450 from Unknown',
    'Received ₹1.2K from Ramesh Kumar',
    'Received ₹2L from Ramesh Kumar',
  ]
  for (const t of texts) assert.deepEqual(creditsFromAlerts([alert('com.phonepe.app', t, T0)]), [], t)
})

test('fifth check: balance written after the number is not the amount; HDFC "SMS BLOCK" footer is still a payment', () => {
  const amt = (t) => creditsFromAlerts([alert('com.bank', t, T0)])[0]?.amount
  assert.notEqual(amt('Your A/c XXXX1234 is credited with 450.00 by UPI from Ramesh Kumar. Available Balance 12,345.00 INR'), 12345)
  assert.equal(amt('Rs.450.00 credited to a/c XX12 from VPA ramesh@ybl. Not you? SMS BLOCK UPI to 7308080808'), 450)
  assert.equal(creditsFromAlerts([alert('x', 'Rs.450 credited to a/c XX1234 from RAMESH KUMAR S/O SURESH KUMAR', T0)])[0]?.party, 'RAMESH KUMAR')
})

test('each line keeps the app\'s own words for the owner to read', () => {
  const c = creditsFromAlerts([alert('com.phonepe.app', 'Received ₹450 from Ramesh Kumar', T0)])
  assert.equal(c[0].said, 'Received ₹450 from Ramesh Kumar')
  const jsx = readFileSync(new URL('../src/components/biz/PendingUpiOrders.jsx', import.meta.url), 'utf8')
  assert.ok(jsx.includes('data-testid="alert-said"'))
  assert.ok(jsx.includes("'qk_biz_payment_credits_v2'"))
})

test('returned transfers, loyalty coins, mandates and wallet loads are not money in; the balance is never shown', () => {
  for (const [app, text] of [
    ['bank', 'Rs 450.00 credited to A/C X1234 - IMPS return from RAMESH KUMAR (invalid account)'],
    ['bank', 'NEFT returned: Rs.4,500.00 credited to a/c XX1234 from RAMESH KUMAR. Reason: Beneficiary account closed'],
    ['bank', 'INR 450.00 has been CREDITED to your account XXX1234 towards RTN of IMPS from RAMESH KUMAR'],
    ['com.tatadigital.tcp', 'Tata Neu: Received 450 NeuCoins (₹450) from Croma'],
    ['com.mobikwik_new', 'MobiKwik: ₹450 SuperCash received from Ramesh Kumar'],
    ['x', 'Ramesh Kumar has paid you ₹1? Verify your account by paying ₹1 back'],
    ['com.dreamplug.androidapp', 'Received ₹450 on your RuPay card from RAMESH KUMAR'],
    ['bank', 'Rs 1,500.00 received via e-NACH from RAMESH KUMAR - SIP'],
    ['in.amazon.mShop.android.shopping', 'Amazon Pay: ₹450 received from Ramesh Kumar added to Amazon Pay balance'],
  ]) assert.equal(creditsFromAlerts([alert(app, text, T0)]).length, 0, text)
  const shop = creditsFromAlerts([alert('bank', 'Rs 450 credited to A/C X1234 from SHARMA KIRANA STORE A/c XX5678', T0)])
  assert.equal(shop[0].party, 'SHARMA KIRANA STORE')
  const bal = creditsFromAlerts([alert('bank', 'Rs.450.00 credited to A/c XX1234 by UPI from RAMESH KUMAR. Avl Bal Rs.12,345.00', T0)])
  assert.equal(bal[0].amount, 450)
  assert.ok(!/12,345/.test(bal[0].said), bal[0].said)
  const jsx = readFileSync(new URL('../src/components/biz/PendingUpiOrders.jsx', import.meta.url), 'utf8')
  assert.ok(/WebkitLineClamp: 3/.test(jsx), 'the words wrap to three lines instead of a cut-off single line')
})

test('cancelled, recalled, returned and redeemed money is not money in; ordinary words in real payments are kept', () => {
  const P = 'com.phonepe.app', G = 'com.google.android.apps.nbu.paisa.user'
  for (const [app, text] of [
    [P, 'Received ₹450 from Ramesh Kumar - cancelled'], [P, 'Received ₹450 from Ramesh Kumar - recalled by sender'],
    ['bank', 'Rs.450 credited to a/c XX1234 from RAMESH KUMAR - txn rolled back'],
    ['bank', 'Rs 4,500.00 credited to A/C X1234 by IMPS RTRN ref 634512345678 from RAMESH KUMAR'],
    ['bank', 'Rs.450 credited to a/c XX1234 from RAMESH KUMAR - UPI RET'],
    ['bank', 'Rs.250.00 credited to a/c XX1234 from HDFC SMARTBUY REDEMPTION'],
    ['bank', 'INR 500.00 credited to A/c no. XX1234 from AXIS EDGE RWD REDEMPTION'],
    ['com.tatadigital.tcp', 'Tata Neu: ₹200 NeuPass credit received from BigBasket'],
    [P, 'Received ₹450 from Ramesh Kumar - भुगतान वापस किया गया'], [P, 'Received ₹450 from Ramesh Kumar - తిరిగి ఇవ్వబడింది'],
    [P, 'Received ₹450 from Ramesh Kumar - रद्द'], [P, 'Received ₹450 from Ramesh Kumar - రద్దు'], [P, 'Received ₹99 सिक्के from Swiggy'],
  ]) assert.equal(creditsFromAlerts([alert(app, text, T0)]).length, 0, text)
  for (const [app, text] of [
    [G, 'Ramesh Kumar paid you ₹450. Earn points on every payment you receive'],
    [P, 'Received ₹450 from Ramesh Kumar. Verify payments with your SmartSpeaker'],
    [P, 'Received ₹450 from Ramesh Kumar for 2 packets coin biscuits'],
    [P, 'Received ₹450 from Ramesh Kumar. Return to app to view'],
    [G, 'Ramesh Kumar paid you ₹450 · Sip & Snack'],
    [P, 'Received ₹450 from Sipra Das'], [P, 'Received ₹450 from Retail Mart'],
  ]) assert.equal(creditsFromAlerts([alert(app, text, T0)]).length, 1, text)
})

test('bank reversal codes and other-language "returned" words are not money in; a UPI PIN safety footer is not a reason to drop', () => {
  const P = 'com.phonepe.app'
  for (const text of [
    'Acct XX234 credited with Rs 450.00 on 09-Dec-26 - RFND UPI 634512345678 from RAMESH KUMAR',
    'Rs.450.00 credited to Kotak a/c XX1234 - AUTO REV UPI 634512345678 from RAMESH KUMAR',
    'INR 450.00 CREDITED to your account XXX1234 towards CR ADJ of UPI from RAMESH KUMAR - Canara Bank',
    'Rs.450 Credited to A/c ...1234 - Dispute resolved, UPI/634512345678 from RAMESH KUMAR - BOB',
    'Rs 450.00 credited to A/C X1234 by TXN REV from RAMESH KUMAR',
    'INR 450.00 credited to A/c no. XX1234 UPI/P2A/634512345678/RAMESH KUMAR/RETURN - Axis Bank',
  ]) assert.equal(creditsFromAlerts([alert('bank', text, T0)]).length, 0, text)
  for (const w of ['निरस्त', 'वापिस', 'लौटाया गया', 'रिवर्स', 'తిరస్కరించబడింది', 'రివర్స్', 'ফেরত', 'திரும்பப் பெறப்பட்டது', 'ಹಿಂತಿರುಗಿಸಲಾಗಿದೆ'])
    assert.equal(creditsFromAlerts([alert(P, `Received ₹450 from Ramesh Kumar - ${w}`, T0)]).length, 0, w)
  assert.equal(creditsFromAlerts([alert(P, 'Ramesh Kumar has sent you ₹450. Enter UPI PIN to receive', T0)]).length, 0)
  assert.equal(creditsFromAlerts([alert(P, 'Received ₹450 from Ramesh Kumar. Never share your UPI PIN to receive money', T0)]).length, 1)
  assert.equal(creditsFromAlerts([alert('bank', 'Dear UPI user A/C X1234 credited by Rs450.00 on date 09Dec26 trf from RAMESH KUMAR Refno 634512345678. Never share UPI PIN. -SBI', T0)]).length, 1)
})

test("Axis Bank's multi-line credit SMS names the payer", () => {
  const multi = 'INR 450.00 credited\nA/c no. XX1234\n09-12-26, 14:02:11 IST\nUPI/P2A/634512345678/RAMESH KUMA\nNot you? SMS BLOCKUPI Cust ID to 919951860002\nAxis Bank'
  for (const text of [multi, multi.replace(/\n/g, ' ')]) {
    const c = creditsFromAlerts([alert('bank', text, T0)])
    assert.equal(c.length, 1, text)
    assert.equal(c[0].amount, 450)
    assert.equal(c[0].party, 'RAMESH KUMA')
  }
  assert.equal(creditsFromAlerts([alert('bank', 'INR 450.00 credited to A/c no. XX1234 UPI/P2A/634512345678/RAMESH KUMAR - Axis Bank', T0)])[0].party, 'RAMESH KUMAR')
})

test('a title with a dot (Dr., Mr., Smt.) stays part of the payer name', () => {
  const party = (app, text) => creditsFromAlerts([alert(app, text, T0)])[0]?.party
  assert.equal(party('bank', 'INR 450.00 credited\nA/c no. XX1234\n09-12-26, 14:02:11 IST\nUPI/P2A/634512345678/DR. RAMESH KUMAR\nNot you? SMS BLOCKUPI Cust ID to 919951860002\nAxis Bank'), 'DR RAMESH KUMAR')
  assert.equal(party('bank', 'Rs.450 credited to a/c XX1234 from DR. RAMESH KUMAR'), 'DR RAMESH KUMAR')
  assert.equal(party('com.phonepe.app', 'Received ₹450 from Mr. Ramesh Kumar'), 'Mr Ramesh Kumar')
  assert.equal(party('com.google.android.apps.nbu.paisa.user', 'Dr. Ramesh Kumar paid you ₹450'), 'Dr Ramesh Kumar')
  assert.equal(party('bank', 'A/C X1234 credited by Rs450.00 trf from SMT. LAKSHMI DEVI Refno 634512345678 -SBI'), 'SMT LAKSHMI DEVI')
})

test('Union Bank writes "Rs:450.00"; the amount is read and the balance is not shown', () => {
  const c = creditsFromAlerts([alert('bank', 'A/c *1234 Credited for Rs:450.00 on 09-12-2026 14:02:11 by UPI ref 634512345678 from RAMESH KUMAR. Avl Bal Rs:12345.00.Never Share OTP/PIN/CVV-Union Bank of India', T0)])
  assert.equal(c.length, 1)
  assert.equal(c[0].amount, 450)
  assert.equal(c[0].party, 'RAMESH KUMAR')
  assert.ok(!/12345\.00/.test(c[0].said), c[0].said)
})

test('the payer name ends where the balance starts, even without a full stop', () => {
  const c = creditsFromAlerts([alert('bank', 'A/c *1234 Credited for Rs:450.00 on 09-12-2026 14:02:11 by Mob Bk ref no 634512345678 from RAMESH KUMAR Avl Bal Rs:12345.00.Never Share OTP/PIN-Union Bank of India', T0)])
  assert.equal(c[0].party, 'RAMESH KUMAR')
  assert.equal(creditsFromAlerts([alert('com.phonepe.app', 'Received ₹450 from Balaji Stores', T0)])[0].party, 'Balaji Stores')
})
