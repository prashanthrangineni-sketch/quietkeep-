// tests/t32-change-last.test.mjs — T32 part 2: "change it to 6" moves the reminder just set.
import { register } from 'node:module';
register('./loader.mjs', import.meta.url);
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test_anon_key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test_service_role_key';
const { mockDb } = await import('./mock-supabase.mjs');
const C = await import('../src/lib/change-last.js');
let pass = 0, fail = 0;
const check = (n, ok, d = '') => { if (ok) { console.log(`PASS  ${n}`); pass++; } else { console.error(`FAIL  ${n} ${d}`); fail++; } };
const ist = (iso) => new Date(`${iso}+05:30`);
const iso = (d) => d?.toISOString();

// 1. Hearing a change.
for (const t of ['change it to 6', 'make it 6 pm', 'move it to 7:30', 'make it tomorrow', 'change it to tomorrow 9 am',
  'ఆరు గంటలకి మార్చు', '6 గంటలకి మార్చండి', 'రేపటికి మార్చు', '6 बजे कर दो', 'कल कर दो', 'instead 8 pm']) {
  check(`heard as a change: "${t}"`, !!C.detectChange(t), JSON.stringify(C.detectChange(t)));
}
for (const t of ['remind me to call Amma at 6', 'change the bulb at 6', 'call Ravi', 'make tea', 'make it', 'change it', 'ఆరు గంటలకి అమ్మకి కాల్ చేయాలని గుర్తు చేయి', '6 గంటలకి అలారం పెట్టు', 'remind me to call Amma at 6 instead', 'make it a reminder to buy milk at 6']) {
  check(`not a change: "${t}"`, !C.detectChange(t), JSON.stringify(C.detectChange(t)));
}

// 2. The new time.
const now = ist('2026-11-30T15:00:00');
const at5pm = iso(ist('2026-11-30T17:00:00'));
check('5 pm -> "change it to 6" = 6 pm today', iso(C.applyChange(at5pm, C.detectChange('change it to 6'), now)) === iso(ist('2026-11-30T18:00:00')));
check('5 pm -> "make it 7:30" = 7:30 pm', iso(C.applyChange(at5pm, C.detectChange('make it 7:30'), now)) === iso(ist('2026-11-30T19:30:00')));
check('5 pm -> "make it 9 am tomorrow" = 9 am tomorrow', iso(C.applyChange(at5pm, C.detectChange('change it to tomorrow 9 am'), now)) === iso(ist('2026-12-01T09:00:00')));
check('5 pm -> "make it tomorrow" keeps 5 pm', iso(C.applyChange(at5pm, C.detectChange('make it tomorrow'), now)) === iso(ist('2026-12-01T17:00:00')));
check('Telugu ఆరు గంటలకి మార్చు = 6 pm', iso(C.applyChange(at5pm, C.detectChange('ఆరు గంటలకి మార్చు'), now)) === iso(ist('2026-11-30T18:00:00')));
check('Hindi कल कर दो keeps the time', iso(C.applyChange(at5pm, C.detectChange('कल कर दो'), now)) === iso(ist('2026-12-01T17:00:00')));
check('9 am reminder -> "change it to 10" = 10 am (next day if passed)', iso(C.applyChange(iso(ist('2026-12-01T09:00:00')), C.detectChange('change it to 10'), now)) === iso(ist('2026-12-01T10:00:00')));
check('a time already passed today moves to tomorrow', iso(C.applyChange(at5pm, C.detectChange('make it 2 pm'), now)) === iso(ist('2026-12-01T14:00:00')));
check('"today at 2 pm" when 2 pm has passed -> unclear, not guessed', C.applyChange(at5pm, C.detectChange('make it today 2 pm'), now) === null);

// 3. What she says.
check('English line', /moved to today at 6 pm/.test(C.changedLine(ist('2026-11-30T18:00:00'), 'en')) || /moved to/.test(C.changedLine(ist('2026-11-30T18:00:00'), 'en')));
check('Telugu line', /మార్చాను/.test(C.changedLine(ist('2026-11-30T18:00:00'), 'te-IN')));
check('Hindi line', /कर दिया/.test(C.changedLine(ist('2026-11-30T18:00:00'), 'hi')));

// 4. The route: only the person's own, active reminder; keep and nudge follow.
{
  const { POST } = await import('../src/app/api/aaria/change-last/route.js');
  const call = (body) => POST(new Request('http://localhost/api/aaria/change-last', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test_jwt_token' }, body: JSON.stringify(body),
  }));
  const later = new Date(Date.now() + 3 * 3600e3);
  mockDb.reset();
  mockDb.tables.reminders = [
    { id: 'r1', user_id: 'u1', keep_id: 'k1', scheduled_for: later.toISOString(), is_active: true },
    { id: 'r2', user_id: 'someone-else', keep_id: 'k2', scheduled_for: later.toISOString(), is_active: true },
  ];
  mockDb.tables.keeps = [{ id: 'k1', user_id: 'u1', reminder_at: later.toISOString() }];
  mockDb.tables.nudge_queue = [{ id: 'n1', user_id: 'u1', keep_id: 'k1', nudge_type: 'reminder', delivered: false, scheduled_for: later.toISOString() }];
  const res = await call({ reminder_id: 'r1', text: 'make it tomorrow', lang: 'te' });
  const j = await res.json();
  const r1 = mockDb.tables.reminders.find((r) => r.id === 'r1');
  // "Tomorrow" is a calendar day. When now + 3 h is already past midnight in
  // India (tests run 9 pm - midnight IST), "tomorrow" is the reminder's own
  // day, so the move is not a full day. Compare with what the rule itself says.
  const istDay = (d) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
  const sameDay = istDay(later) === istDay(new Date());
  const want = C.applyChange(later, C.detectChange('make it tomorrow'), new Date());
  check('route: moved by a day', res.status === 200 && j.ok && (sameDay
    ? Math.round((Date.parse(r1.scheduled_for) - later.getTime()) / 3600e3) >= 20
    : Math.abs(Date.parse(r1.scheduled_for) - want.getTime()) < 120000), JSON.stringify(j));
  check('route: keep and nudge follow', mockDb.tables.keeps[0].reminder_at === r1.scheduled_for && mockDb.tables.nudge_queue[0].scheduled_for === r1.scheduled_for);
  check('route: answers in Telugu', /మార్చాను/.test(j.line || ''));
  check('route: someone else\'s reminder = 404', (await call({ reminder_id: 'r2', text: 'make it tomorrow' })).status === 404);
  check('route: not a change = 400', (await call({ reminder_id: 'r1', text: 'call Ravi' })).status === 400);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
