// tests/t33-usual-contact.test.mjs — T33: the usual person first when a name matches several.
import { register } from 'node:module';
register('./loader.mjs', import.meta.url);
const H = await import('../src/lib/habit-context.js');
let pass = 0, fail = 0;
const check = (n, ok, d = '') => { if (ok) { console.log(`PASS  ${n}`); pass++; } else { console.error(`FAIL  ${n} ${d}`); fail++; } };
const ist = (iso) => new Date(`${iso}+05:30`);

const ravis = [{ id: 'a', name: 'Ravi Teja', phone: '1' }, { id: 'b', name: 'Ravi Kumar', phone: '2' }, { id: 'c', name: 'Ravi Office', phone: '3' }];
const habit = (o) => ({ id: 'call:x', kind: 'call', name: 'Ravi Kumar', hour: 20, confidence: 0.7, status: 'learned', ...o });

check('evening: usual Ravi Kumar found', H.usualContact([habit()], ravis, ist('2026-11-30T19:30:00'))?.id === 'b');
check('put first, others keep their order', H.usualFirst(ravis, ravis[1]).map((c) => c.id).join('') === 'bac');
check('not sure (0.4) and not approved -> nobody', H.usualContact([habit({ confidence: 0.4 })], ravis) === null);
check('approved habit counts even if less sure', H.usualContact([habit({ confidence: 0.3, status: 'confirmed' })], ravis)?.id === 'b');
check('"no" is never used', H.usualContact([habit({ status: 'declined' })], ravis) === null);
check('"forget" is never used', H.usualContact([habit({ status: 'forgotten' })], ravis) === null);
check('habit name matching none -> nobody', H.usualContact([habit({ name: 'Sita' })], ravis) === null);
check('two contacts with the same exact name -> cannot tell, nobody', H.usualContact([habit()], [...ravis, { id: 'd', name: 'Ravi Kumar', phone: '4' }]) === null);
check('only one candidate -> nothing to choose', H.usualContact([habit()], [ravis[1]]) === null);
{
  const morning = habit({ id: 'call:m', name: 'Ravi Office', hour: 9, confidence: 0.7 });
  const evening = habit();
  check('morning call -> the morning habit wins', H.usualContact([evening, morning], ravis, ist('2026-11-30T09:15:00'))?.id === 'c');
  check('evening call -> the evening habit wins', H.usualContact([evening, morning], ravis, ist('2026-11-30T20:10:00'))?.id === 'b');
}
check('Telugu line', H.usualLine('Ravi Kumar', 'te-IN') === 'సాధారణంగా Ravi Kumarకి చేస్తారు.');
check('Hindi line', /अक्सर Ravi Kumar को/.test(H.usualLine('Ravi Kumar', 'hi')));
check('English line', H.usualLine('Ravi Kumar', 'en') === "Usually it's Ravi Kumar.");
check('no habits at all -> nobody', H.usualContact(undefined, ravis) === null && H.usualContact([], ravis) === null);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
