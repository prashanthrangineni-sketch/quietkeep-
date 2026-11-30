// tests/t32-turn-memory.test.mjs — T32 part 1: "him / her / ఆయనకి / उसे" means the last person.
const M = await import('../src/lib/turn-memory.js');
let pass = 0, fail = 0;
const check = (n, ok, d = '') => { if (ok) { console.log(`PASS  ${n}`); pass++; } else { console.error(`FAIL  ${n} ${d}`); fail++; } };
const now = 1_800_000_000_000;
const mem = M.rememberPerson(null, 'Ravi Kumar', now);
const r = (t, m = mem, at = now + 60000) => M.resolvePronouns(t, m, at).text;

check('call him', r('call him') === 'call Ravi Kumar');
check('remind me to call her at 6', r('remind me to call her at 6') === 'remind me to call Ravi Kumar at 6');
check('message them', r('message them on WhatsApp') === 'message Ravi Kumar on WhatsApp');
check('Telugu ఆయనకి', r('ఆయనకి కాల్ చేయి') === 'Ravi Kumarకి కాల్ చేయి');
check('Telugu ఆమెకు', r('ఆమెకు ఫోన్ చేయండి') === 'Ravi Kumarకి ఫోన్ చేయండి');
check('Telugu roman', r('aayanaki call cheyyi') === 'Ravi Kumarki call cheyyi');
check('Hindi उसे', r('उसे कॉल करो') === 'Ravi Kumar को कॉल करो');
check('Hindi roman', r('usko call karo') === 'Ravi Kumar ko call karo');

check('no contact verb: "buy her a gift" untouched', r('buy her a gift') === 'buy her a gift');
check('no pronoun: unchanged', r('call Sita') === 'call Sita');
check('older than 5 minutes: unchanged', r('call him', mem, now + 6 * 60000) === 'call him');
check('nothing remembered: unchanged', r('call him', null) === 'call him');
check('person reported only when replaced', M.resolvePronouns('call him', mem, now).person === 'Ravi Kumar' && M.resolvePronouns('call Sita', mem, now).person === null);
check('"use" (English) is not a Hindi pronoun', r('call me to use the car') === 'call me to use the car');
check('a reply without a name keeps the memory', M.rememberPerson(mem, '', now + 1) === mem);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
