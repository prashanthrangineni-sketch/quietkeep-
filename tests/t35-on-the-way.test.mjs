// tests/t35-on-the-way.test.mjs — T35: "on the way home" wakes ~1.5 km before, not at the door.
import { readFileSync } from 'node:fs';
const W = await import('../src/lib/on-the-way.js');
let pass = 0, fail = 0;
const check = (n, ok, d = '') => { if (ok) { console.log(`PASS  ${n}`); pass++; } else { console.error(`FAIL  ${n} ${d}`); fail++; } };

for (const t of ['pick up milk on the way home', 'remind me to buy milk on my way back home', 'get peas while going home',
  'buy fruits while driving to office', 'when I leave for home remind me to buy bread',
  'ఇంటికి వెళ్ళేటప్పుడు పాలు కొనాలని గుర్తు చేయి', 'దారిలో పాలు కొనాలి', 'office ki veltunnappudu petrol',
  'घर जाते समय दूध लेना याद दिलाना', 'रास्ते में सब्ज़ी लेनी है', 'ghar jaate hue doodh']) {
  check(`on the way: "${t}"`, W.isOnTheWay(t) && W.placeRadius(t, 300) === 1500);
}
for (const t of ['remind me to call Venu when I reach home', 'buy milk when I reach Mansurabad', 'ఇంటికి చేరుకున్నప్పుడు గుర్తు చేయి',
  'घर पहुँचकर याद दिलाना', 'remind me at 6', 'the way you said it was nice']) {
  check(`not on the way: "${t}"`, !W.isOnTheWay(t) && W.placeRadius(t, 300) === 300);
}
check('a wider saved circle is never made smaller', W.placeRadius('on the way home', 2000) === 2000);
check('no circle given -> 200 m, or 1500 on the way', W.placeRadius('reach home', undefined) === 200 && W.placeRadius('on the way home', null) === 1500);

const route = readFileSync(new URL('../src/app/api/voice/capture/route.js', import.meta.url), 'utf8');
check('capture route stores the wider circle', /radius_meters:\s+placeRadius\(text, geoData\.radius_meters\)/.test(route));
const svc = readFileSync(new URL('../android/app/src/main/java/com/pranix/quietkeep/services/LocationService.java', import.meta.url), 'utf8');
check('phone checks every minute while moving', /GEO_MOVING_INTERVAL_MS = 60 \* 1000L/.test(svc) && /postDelayed\(this, nextDelayMs\)/.test(svc));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
