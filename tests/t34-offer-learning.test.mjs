// tests/t34-offer-learning.test.mjs
// T34 (3 Dec 2026): Aaria offers help whenever she is sure (habits, bills due,
// documents expiring) and learns from yes / no per kind of offer: acceptance
// rate, backing off after repeated no's, ignores, quiet hours, a gap between offers.
import { register } from 'node:module';
register('./loader.mjs', import.meta.url);
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test_anon_key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test_service_role_key';
const { mockDb } = await import('./mock-supabase.mjs');
const L = await import('../src/lib/offer-learning.js');
const S = await import('../src/lib/offer-sources.js');

let pass = 0, fail = 0;
function check(name, ok, details = '') {
  if (ok) { console.log(`PASS  ${name}`); pass++; }
  else { console.error(`FAIL  ${name} ${details ? '- ' + details : ''}`); fail++; }
}
const ist = (s) => new Date(`${s}+05:30`);
const DAY = 864e5;

// 1. Acceptance rate and score.
{
  const fresh = L.offerState({});
  check('1: no answers yet -> rate 0.5 (neutral)', L.acceptanceRate(fresh.types.bill_due) === 0.5);
  check('1: neutral rate leaves the confidence as it is', L.scoreOffer({ confidence: 0.7 }, fresh.types.bill_due) === 0.7);
  let st = fresh;
  for (let i = 0; i < 4; i++) st = L.recordAnswer(st, 'bill_due', 'yes', new Date());
  check('1: four yes -> rate 5/6', Math.abs(L.acceptanceRate(st.types.bill_due) - 5 / 6) < 1e-9);
  check('1: someone who says yes gets offers she is less sure of (0.55 -> above 0.6)', L.scoreOffer({ confidence: 0.55 }, st.types.bill_due) >= L.OFFER_FLOOR);
  let no = L.recordAnswer(fresh, 'doc_expiry', 'no', new Date());
  check('1: one no lowers the score (0.7 -> ~0.61)', L.scoreOffer({ confidence: 0.7 }, no.types.doc_expiry) < 0.62, String(L.scoreOffer({ confidence: 0.7 }, no.types.doc_expiry)));
  check('1: one no puts a 0.65 offer below the bar', L.scoreOffer({ confidence: 0.65 }, no.types.doc_expiry) < L.OFFER_FLOOR);
  check('1: rates are per kind (bills unaffected by a document no)', L.acceptanceRate(no.types.bill_due) === 0.5);
}

// 2. Backing off after repeated no's; yes resets.
{
  const now = new Date('2026-12-03T06:00:00Z');
  let st = L.offerState({});
  st = L.recordAnswer(st, 'bill_due', 'no', now);
  check('2: one no -> still on', L.typeStatus(st.types.bill_due, now).state === 'on');
  st = L.recordAnswer(st, 'bill_due', 'no', now);
  const s2 = L.typeStatus(st.types.bill_due, now);
  check('2: two no in a row -> rests 7 days', s2.state === 'resting' && Math.round((Date.parse(s2.until) - now.getTime()) / DAY) === 7);
  st = L.recordAnswer(st, 'bill_due', 'no', now);
  check('2: three -> 14 days', Math.round((Date.parse(st.types.bill_due.rest_until) - now.getTime()) / DAY) === 14);
  st = L.recordAnswer(st, 'bill_due', 'no', now);
  st = L.recordAnswer(st, 'bill_due', 'no', now);
  check('2: five in a row -> switched off', L.typeStatus(st.types.bill_due, now).state === 'off' && st.types.bill_due.off_reason === 'said_no');
  check('2: after resting ends she offers again', L.typeStatus({ rest_until: '2026-12-01T00:00:00Z' }, now).state === 'on');
  let y = L.recordAnswer(L.offerState({}), 'habit_call', 'no', now);
  y = L.recordAnswer(y, 'habit_call', 'yes', now);
  y = L.recordAnswer(y, 'habit_call', 'no', now);
  check('2: a yes in between resets the run of no\'s', L.typeStatus(y.types.habit_call, now).state === 'on' && y.types.habit_call.no_streak === 1);
  const on = L.setTypeOn(st, 'bill_due', true);
  check('2: turning a kind back on is a fresh start', L.typeStatus(on.types.bill_due, now).state === 'on' && on.types.bill_due.no_streak === 0 && on.types.bill_due.no === 5);
  check('2: the person can switch a kind off', L.typeStatus(L.setTypeOn(L.offerState({}), 'doc_expiry', false).types.doc_expiry, now).reason === 'person');
}

// 3. Ignored offers.
{
  const now = new Date('2026-12-03T06:00:00Z');
  let st = L.offerState({});
  for (let i = 0; i < 2; i++) st = L.recordAnswer(st, 'habit_action', 'ignored', now);
  check('3: two ignores -> still on', L.typeStatus(st.types.habit_action, now).state === 'on');
  st = L.recordAnswer(st, 'habit_action', 'ignored', now);
  const s = L.typeStatus(st.types.habit_action, now);
  check('3: three ignores in a row -> rests 3 days', s.state === 'resting' && Math.round((Date.parse(s.until) - now.getTime()) / DAY) === 3);
  check('3: ignores count half against the rate', Math.abs(L.acceptanceRate(st.types.habit_action) - 1 / 3.5) < 1e-9);
}

// 4. Quiet hours and the gap between offers.
{
  const q = L.DEFAULT_QUIET;
  check('4: 11 pm India time is quiet', L.inQuietHours(q, ist('2026-12-03T23:00:00')));
  check('4: 6:30 am is quiet', L.inQuietHours(q, ist('2026-12-03T06:30:00')));
  check('4: 7 am is not', !L.inQuietHours(q, ist('2026-12-03T07:00:00')));
  check('4: 2 pm is not', !L.inQuietHours(q, ist('2026-12-03T14:00:00')));
  check('4: a daytime window (13-15) works too', L.inQuietHours({ on: true, start: 13, end: 15 }, ist('2026-12-03T14:10:00')));
  check('4: switched off -> never quiet', !L.inQuietHours({ on: false, start: 22, end: 7 }, ist('2026-12-03T23:00:00')));
  const c = [{ id: 'bill:1:x', key: 'bill:1:x', type: 'bill_due', confidence: 0.9 }];
  check('4: nothing is offered in quiet hours', L.chooseOffer(c, L.offerState({}), ist('2026-12-03T23:30:00')).reason === 'quiet_hours');
  const shown = L.markShown(L.offerState({}), c[0], ist('2026-12-03T10:00:00'));
  const c2 = [{ id: 'doc:1:x', key: 'doc:1:x', type: 'doc_expiry', confidence: 0.9 }];
  check('4: 45-minute gap after an offer', L.chooseOffer(c2, shown, ist('2026-12-03T10:30:00')).reason === 'too_soon');
  check('4: after the gap the next offer is fine', L.chooseOffer(c2, shown, ist('2026-12-03T10:50:00')).pick?.id === 'doc:1:x');
  check('4: the same bill is never asked twice', L.chooseOffer(c, shown, ist('2026-12-03T12:00:00')).pick === null);
  check('4: habits keep their own weekly rule (not remembered forever)', L.markShown(L.offerState({}), { ...c[0], key: 'habit:x', once: false }, new Date()).asked['habit:x'] === undefined);
  const both = L.chooseOffer([{ id: 'a', key: 'a', type: 'doc_expiry', confidence: 0.7 }, { id: 'b', key: 'b', type: 'bill_due', confidence: 0.9 }], L.offerState({}), ist('2026-12-03T10:00:00'));
  check('4: the surest offer wins', both.pick?.id === 'b');
  check('4: stored state survives a round trip', JSON.stringify(L.offerState({ aaria_offers: L.toStored(shown) })) === JSON.stringify(shown));
  check('4: bad quiet hours are refused', L.setQuiet(L.offerState({}), { start: 25 }) === null && L.setQuiet(L.offerState({}), { on: 'yes' }) === null);
}

// 5. Sources: bills and documents.
{
  const now = ist('2026-12-03T10:00:00');
  const bills = [
    { id: 'b1', name: 'Netflix', amount: 649, next_due: '2026-12-04', is_active: true },
    { id: 'b2', name: 'QuietKeep Pro', amount: 99, next_due: '2026-12-04', is_active: true, razorpay_subscription_id: 'sub_x', plan_id: 'pro' },
    { id: 'b3', name: 'Gym', amount: 1500, next_due: '2026-12-20', is_active: true },
    { id: 'b4', name: 'Airtel', amount: 399, next_due: '2026-12-05', is_active: true },
    { id: 'b5', name: 'Old', amount: 10, next_due: '2026-12-02', is_active: true },
  ];
  const bc = S.billCandidates(bills, ['Pay Airtel bill'], now);
  check('5: only the person\'s own bills due in 3 days, without a reminder already', bc.length === 1 && bc[0].id === 'bill:b1:2026-12-04', JSON.stringify(bc.map((c) => c.id)));
  check('5: QuietKeep\'s own plan payment is never offered', !bc.some((c) => c.id.includes('b2')));
  check('5: English question names the bill, amount and day', /Netflix payment of ₹649 is due tomorrow\. Shall I remind you tomorrow at 9 am\?/.test(bc[0].question('en')), bc[0].question('en'));
  check('5: Telugu and Hindi questions', /గుర్తు చేయనా/.test(bc[0].question('te')) && /याद दिलाऊँ/.test(bc[0].question('hi')));
  check('5: yes plan = 9 am India time on the due day', bc[0].plan.at === '2026-12-04T03:30:00.000Z' && bc[0].plan.text === 'Pay Netflix (₹649)', JSON.stringify(bc[0].plan));
  const today = S.billCandidates([{ id: 'b6', name: 'Rent', amount: 0, next_due: '2026-12-03', is_active: true }], [], ist('2026-12-03T15:00:00'));
  check('5: due today after 9 am -> remind in an hour', /in an hour/.test(today[0].question('en')) && Date.parse(today[0].plan.at) - ist('2026-12-03T15:00:00').getTime() <= 65 * 60000);
  const docs = [
    { id: 'd1', title: 'Car insurance', expiry_date: '2026-12-20' },
    { id: 'd2', title: 'Passport', expiry_date: '2027-06-01' },
    { id: 'd3', title: 'Licence', expiry_date: '2026-12-05' },
  ];
  const dc = S.docCandidates(docs, now);
  check('5: documents expiring within 30 days', dc.map((c) => c.id).join() === 'doc:d1:2026-12-20,doc:d3:2026-12-05');
  check('5: a far expiry is reminded a week before', dc[0].plan.at === '2026-12-13T03:30:00.000Z', dc[0].plan.at);
  check('5: a near expiry is reminded tomorrow', dc[1].plan.at === '2026-12-04T03:30:00.000Z', dc[1].plan.at);
  check('5: closer expiry is surer', dc[1].confidence > dc[0].confidence);
  check('5: offer ids map back to their kind', S.typeOfOfferId('bill:b1:2026-12-04') === 'bill_due' && S.typeOfOfferId('doc:d1:x') === 'doc_expiry'
    && S.typeOfOfferId('call:amma:evening', [{ id: 'call:amma:evening', kind: 'call' }]) === 'habit_call' && S.typeOfOfferId('zzz') === null);
}

// 6. The routes, end to end on the mock database.
async function call(mod, method, body, query = '') {
  const req = new Request(`http://localhost/api/aaria/x${query}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test_jwt_token' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await mod[method](req);
  return { status: res.status, data: await res.json().catch(() => null) };
}
{
  const offerRoute = await import('../src/app/api/aaria/offer/route.js');
  const prefs = await import('../src/app/api/aaria/offer-prefs/route.js');
  const tomorrow = S.todayIST(new Date(Date.now() + DAY));
  const setup = (settings) => {
    mockDb.reset();
    mockDb.tables.tau_behaviour_profile = [{ id: 'p1', user_id: 'u1', learning_mode: 'hybrid', habits: [] }];
    mockDb.tables.subscriptions = [{ id: 'b1', user_id: 'u1', name: 'Netflix', amount: 649, next_due: tomorrow, is_active: true }];
    mockDb.tables.documents = [];
    mockDb.tables.reminders = [];
    mockDb.tables.user_settings = [{ id: 's1', user_id: 'u1', settings }];
  };
  setup({ voice_choice: 'aaria_m', contacts_sync: { count: 3 }, aaria_offers: { quiet: { on: false } } });
  const g = await call(offerRoute, 'GET', null, '?lang=en-IN');
  check('6: a bill due tomorrow is offered', g.data?.offer?.type === 'bill_due' && /Netflix/.test(g.data.offer.question), JSON.stringify(g.data));
  const s = mockDb.tables.user_settings[0].settings;
  check('6: other settings are kept (voice, contacts)', s.voice_choice === 'aaria_m' && s.contacts_sync?.count === 3);
  check('6: the offer is counted', s.aaria_offers?.types?.bill_due?.shown === 1 && !!s.aaria_offers.last_offer_at);
  const again = await call(offerRoute, 'GET', null, '?lang=en-IN');
  check('6: not asked again right away', again.data?.offer === null && again.data?.reason === 'too_soon', JSON.stringify(again.data));
  const y = await call(offerRoute, 'POST', { id: g.data.offer.id, answer: 'yes', lang: 'en' });
  const rem = mockDb.tables.reminders[0];
  check('6: yes -> one reminder "Pay Netflix (₹649)"', y.status === 200 && rem?.reminder_text === 'Pay Netflix (₹649)' && rem?.recurrence === 'none' && rem?.user_id === 'u1', JSON.stringify(rem));
  check('6: yes is learned', mockDb.tables.user_settings[0].settings.aaria_offers.types.bill_due.yes === 1);

  // Quiet hours that cover every hour of the day: nothing is offered.
  setup({ aaria_offers: { quiet: { on: true, start: 0, end: 0 } } });
  const allDay = L.offerState({ aaria_offers: { quiet: { on: true, start: 3, end: 2 } } });
  check('6: (a quiet window from 3 to 2 covers 23 of 24 hours)', allDay.quiet.start === 3);
  setup({ aaria_offers: { quiet: { on: true, start: (L.localHour() + 23) % 24, end: (L.localHour() + 1) % 24 } } });
  const q = await call(offerRoute, 'GET', null, '?lang=en-IN');
  check('6: inside quiet hours nothing is offered', q.data?.offer === null && q.data?.reason === 'quiet_hours', JSON.stringify(q.data));

  // Two no's -> she says she will ask less, and that kind rests.
  setup({ aaria_offers: { quiet: { on: false } } });
  const n1 = await call(offerRoute, 'POST', { id: `bill:b1:${tomorrow}`, answer: 'no', lang: 'en' });
  check('6: first no -> "won\'t ask again" (this bill)', /won't ask again/.test(n1.data?.line || ''), JSON.stringify(n1.data));
  const n2 = await call(offerRoute, 'POST', { id: `bill:b9:${tomorrow}`, answer: 'no', lang: 'en' });
  check('6: second no in a row -> "ask less often"', /less often/.test(n2.data?.line || ''), JSON.stringify(n2.data));
  check('6: no reminder made on no', mockDb.tables.reminders.length === 0);
  const ig = await call(offerRoute, 'POST', { id: `bill:b1:${tomorrow}`, answer: 'ignored', lang: 'en' });
  check('6: ignored is counted silently', ig.status === 200 && ig.data?.line === null && mockDb.tables.user_settings[0].settings.aaria_offers.types.bill_due.ignored === 1);
  const bad = await call(offerRoute, 'POST', { id: 'nope', answer: 'yes' });
  check('6: an unknown offer id is refused', bad.status === 404);
  const badYes = await call(offerRoute, 'POST', { id: 'bill:other-persons-bill:2026-12-04', answer: 'yes' });
  check('6: yes to a bill that is not the person\'s own makes nothing', badYes.status === 404 && mockDb.tables.reminders.length === 0);

  // The page.
  const v = await call(prefs, 'GET');
  check('6: page shows every kind with its numbers', v.data?.types?.length === 4 && v.data.types.find((t) => t.type === 'bill_due').state === 'resting', JSON.stringify(v.data?.types?.find((t) => t.type === 'bill_due')));
  const on = await call(prefs, 'POST', { type: 'bill_due', on: true });
  check('6: turning it back on works', on.data?.types?.find((t) => t.type === 'bill_due').state === 'on');
  const qh = await call(prefs, 'POST', { quiet: { on: true, start: 21, end: 8 } });
  check('6: quiet hours can be changed', qh.data?.quiet?.start === 21 && qh.data?.quiet?.end === 8 && mockDb.tables.user_settings[0].settings.aaria_offers.quiet.start === 21);
  const bq = await call(prefs, 'POST', { quiet: { start: 'late' } });
  check('6: invalid quiet hours are refused', bq.status === 400);
  const bt = await call(prefs, 'POST', { type: 'payments', on: true });
  check('6: unknown kinds are refused', bt.status === 400);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
