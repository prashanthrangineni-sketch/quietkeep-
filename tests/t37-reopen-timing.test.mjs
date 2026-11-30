// tests/t37-reopen-timing.test.mjs — T37: the microphone opens when she really stops.
import { readFileSync } from 'node:fs';
const R = await import('../src/lib/reopen-timing.js');
let pass = 0, fail = 0;
const check = (n, ok, d = '') => { if (ok) { console.log(`PASS  ${n}`); pass++; } else { console.error(`FAIL  ${n} ${d}`); fail++; } };

const longTelugu = 'మీకు ఎప్పుడు గుర్తు చేయమంటారు? ఉదయమా, సాయంత్రమా, లేక రేపు ఈ సమయానికేనా? చెప్పండి.';
const floor = R.estimatedFloorMs(longTelugu);
check('old estimate for a long Telugu question is long', floor > 6000, String(floor));
const t0 = 1_000_000;
check('voice ended at 4 s -> opens at 4.3 s, not at the estimate',
  !R.readyToReopen({ waited: 4100, floorMs: floor, realEndAt: t0 + 4000, startedAt: t0, now: t0 + 4100 })
  && R.readyToReopen({ waited: 4300, floorMs: floor, realEndAt: t0 + 4000, startedAt: t0, now: t0 + 4300 }));
check('an end from BEFORE this reply is ignored', !R.readyToReopen({ waited: 2000, floorMs: floor, realEndAt: t0 - 500, startedAt: t0, now: t0 + 2000 }));
check('system voice (no observed end) -> the estimate still applies',
  !R.readyToReopen({ waited: floor - 1, floorMs: floor, realEndAt: 0, startedAt: t0, now: t0 + floor - 1 })
  && R.readyToReopen({ waited: floor, floorMs: floor, realEndAt: 0, startedAt: t0, now: t0 + floor }));
check('estimate unchanged from before (1.2 s + 75 ms per letter, max 20 s)', R.estimatedFloorMs('abcd') === 1500 && R.estimatedFloorMs('x'.repeat(1000)) === 20000);

const src = readFileSync(new URL('../src/lib/context/aaria.jsx', import.meta.url), 'utf8');
check('both reopen paths use readyToReopen', (src.match(/readyToReopen\(\{ waited, floorMs: atLeast, realEndAt: realSpeechEndRef\.current, startedAt \}\)/g) || []).length === 2);
check('only an observed (not estimated) end counts', /e\.type === 'end' && !e\.estimated && e\.reason === 'ended'/.test(src));
check('still never opens while she is speaking', (src.match(/if \(isSpeaking\(\)\) return;/g) || []).length >= 2);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
