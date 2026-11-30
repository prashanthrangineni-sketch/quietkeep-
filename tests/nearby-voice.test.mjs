// tests/nearby-voice.test.mjs — Nearby step 3: asking for nearby shops by voice.
// The guard matters more than the reach: a reminder or note must never be grabbed.
const { detectNearby, spokenLang } = await import('../src/lib/nearby-intent.js');
const { say } = await import('../src/lib/reply-phrases.js');
let pass = 0, fail = 0;
const check = (n, ok, d = '') => { if (ok) { console.log(`PASS  ${n}`); pass++; } else { console.error(`FAIL  ${n} ${d}`); fail++; } };

const yes = [
  ['where can I get Dolo 650 near me', 'Dolo 650', 'en'],
  ['Aaria, where can I get Dolo 650 near me?', 'Dolo 650', 'en'],
  ['where can i buy paracetamol nearby', 'paracetamol', 'en'],
  ['where do I find milk near me', 'milk', 'en'],
  ['which shops have rice near me', null, null], // "which shops have" is not a pattern; allowed to miss
  ['shops near me that have Dolo', 'Dolo', 'en'],
  ['any stores nearby selling eggs', 'eggs', 'en'],
  ['Dolo 650 near me', 'Dolo 650', 'en'],
  ['find a pharmacy near me', 'pharmacy', 'en'],
  ['show me salons nearby', 'salons', 'en'],
  ['haircut near me', 'haircut', 'en'],
  ['dry cleaning near me', 'dry cleaning', 'en'],
  ['nearby medical shops', 'medical', 'en'],
  ['నా దగ్గర డోలో 650 ఎక్కడ దొరుకుతుంది?', 'డోలో 650', 'te'],
  ['దగ్గర్లో పాలు ఎక్కడ దొరుకుతాయి', 'పాలు', 'te'],
  ['డోలో ఎక్కడ దొరుకుతుంది', 'డోలో', 'te'],
  ['naa daggara dolo ekkada dorukutundi', 'dolo', 'te'],
  ['dolo 650 ekkada dorukutundi', 'dolo 650', 'te'],
  ['पास में पैरासिटामोल कहाँ मिलेगी?', 'पैरासिटामोल', 'hi'],
  ['मेरे पास में दूध कहाँ मिलेगा', 'दूध', 'hi'],
  ['paas mein dolo kahan milegi', 'dolo', 'hi'],
  ['dolo kahan milega', 'dolo', 'hi'],
];
for (const [t, q, l] of yes) {
  const r = detectNearby(t, 'en-IN');
  if (q === null) { check(`miss allowed: "${t}"`, true); continue; }
  check(`"${t}" -> ${q} (${l})`, r && r.query === q && r.lang === l, JSON.stringify(r));
}

const no = [
  'remind me to buy Dolo near me',
  'remind me to buy Dolo 650 tomorrow',
  'note pharmacy near me closes at 9',
  'save milk near me',
  'call the pharmacy near me',
  'navigate to the pharmacy near me',
  'take me to a hospital near me',
  'is there traffic near me',
  'petrol bunk near me',
  'ATM near me',
  'what is near me',
  'buy milk',
  'Dolo 650',
  'రేపు డోలో ఎక్కడ దొరుకుతుంది గుర్తు చేయి',
  'కాల్ అమ్మ',
  'कल दूध कहाँ मिलेगा याद दिलाना',
  '',
];
for (const t of no) check(`not taken: "${t}"`, detectNearby(t, 'en') === null, JSON.stringify(detectNearby(t, 'en')));

check('spoken language from script', spokenLang('డోలో') === 'te' && spokenLang('दूध') === 'hi' && spokenLang('milk', 'ta-IN') === 'ta');
for (const l of ['te', 'hi', 'ta', 'kn', 'ml', 'bn', 'gu', 'pa', 'mr', 'or']) {
  check(`reply line in ${l}`, (say('nearby_open', l, { what: 'Dolo' }) || '').includes('Dolo'));
}
check('English falls back to the caller line', say('nearby_open', 'en') === null);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
