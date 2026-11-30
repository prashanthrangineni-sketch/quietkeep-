// tests/t32-add-to-last.test.mjs — T32 part 3: "add eggs too" goes into the keep just saved.
import { register } from 'node:module';
register('./loader.mjs', import.meta.url);
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test_anon_key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test_service_role_key';
const { mockDb } = await import('./mock-supabase.mjs');
const A = await import('../src/lib/add-to-last.js');
let pass = 0, fail = 0;
const check = (n, ok, d = '') => { if (ok) { console.log(`PASS  ${n}`); pass++; } else { console.error(`FAIL  ${n} ${d}`); fail++; } };

for (const [t, want] of [['add eggs too', 'eggs'], ['also add bread', 'bread'], ['add sugar to the list', 'sugar'], ['eggs too', 'eggs'],
  ['and onions as well', 'onions'], ['also curd', 'curd'], ['గుడ్లు కూడా', 'గుడ్లు'], ['పెరుగు కూడా చేర్చు', 'పెరుగు'], ['guddu kuda', 'guddu'],
  ['अंडे भी', 'अंडे'], ['दही भी जोड़ दो', 'दही'], ['ande bhi', 'ande']]) {
  check(`"${t}" -> ${want}`, A.detectAddition(t) === want, String(A.detectAddition(t)));
}
for (const t of ['me too', 'I love you too', 'thank you too', 'मैं भी', 'నేను కూడా', 'add 500 rupees too', 'call Amma too',
  'remind me tomorrow too', 'add it too', 'buy milk', 'eggs', 'add a reminder at 6 pm too', 'this is a very long sentence that keeps going too', 'okay too']) {
  check(`not an addition: "${t}"`, A.detectAddition(t) === null, String(A.detectAddition(t)));
}
check('appended with a comma', A.appendItem('Buy milk, bread', 'eggs') === 'Buy milk, bread, eggs');
check('no duplicate', A.appendItem('Buy milk, eggs', 'Eggs') === 'Buy milk, eggs');
check('lines in te/hi/en', /కూడా చేర్చాను/.test(A.addedLine('గుడ్లు', 'te')) && /भी जोड़ दिया/.test(A.addedLine('अंडे', 'hi')) && A.addedLine('eggs') === 'Added eggs.');

{
  const { POST } = await import('../src/app/api/aaria/add-to-last/route.js');
  const call = (body) => POST(new Request('http://localhost/api/aaria/add-to-last', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test_jwt_token' }, body: JSON.stringify(body),
  }));
  mockDb.reset();
  mockDb.tables.keeps = [
    { id: 'k1', user_id: 'u1', content: 'Buy milk, bread', intent_type: 'purchase' },
    { id: 'k2', user_id: 'u1', content: 'Call Ravi', intent_type: 'contact' },
    { id: 'k3', user_id: 'other', content: 'Buy rice', intent_type: 'purchase' },
  ];
  mockDb.tables.reminders = [{ id: 'r1', user_id: 'u1', keep_id: 'k1', reminder_text: 'Buy milk, bread', is_active: true }];
  const res = await call({ keep_id: 'k1', text: 'గుడ్లు కూడా', lang: 'te' });
  const j = await res.json();
  check('route: added to the list', res.status === 200 && mockDb.tables.keeps[0].content === 'Buy milk, bread, గుడ్లు', JSON.stringify(j));
  check('route: its reminder reads the new list', mockDb.tables.reminders[0].reminder_text === 'Buy milk, bread, గుడ్లు');
  check('route: Telugu line', /కూడా చేర్చాను/.test(j.line || ''));
  check('route: a call keep is not a list = 422', (await call({ keep_id: 'k2', text: 'eggs too' })).status === 422);
  check('route: someone else\'s keep = 404', (await call({ keep_id: 'k3', text: 'eggs too' })).status === 404);
  check('route: not an addition = 400', (await call({ keep_id: 'k1', text: 'call Ravi' })).status === 400);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
