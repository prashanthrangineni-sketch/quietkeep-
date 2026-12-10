// RV-QK-2, tap-to-talk never fails silently:
//  1. words that could not be saved go back into the dock's text box;
//  2. a tap that heard nothing says so;
//  3. a second sentence during a slow save is kept, not dropped;
//  4. a refused reminder row is noticed and tried once more, never twice saved;
//  5. "tomorrow" is counted once (it used to land the day after tomorrow
//     whenever the AI brain was down), and "day after tomorrow" is two days.
import { register } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

register('./loader.mjs', import.meta.url);
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test_anon_key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test_service_role_key';
delete process.env.SARVAM_API_KEY;

const { UNSENT, shouldSayNothingHeard, refillBox } = await import('../src/lib/unsent-words.js');
const { computeReminderAt } = await import('../src/lib/intent-executor.js');
const { parseIntent } = await import('../src/lib/intent-parser.js');
const { mockDb } = await import('./mock-supabase.mjs');
const { POST } = await import('../src/app/api/voice/capture/route.js');
const src = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('messages never claim the words are kept unless they are', () => {
  for (const k of ['save_failed', 'network', 'busy']) assert.match(UNSENT[k], /box below/);
  assert.doesNotMatch(UNSENT.network, /Nothing was lost/);
  assert.match(UNSENT.nothing_heard, /did not hear anything/);
});

test('nothing heard: said on a tap; not on Aaria\'s own turn, in conversation, or after another error', () => {
  assert.equal(shouldSayNothingHeard({}), true);
  assert.equal(shouldSayNothingHeard({ auto: true }), false);
  assert.equal(shouldSayNothingHeard({ conversation: true }), false);
  assert.equal(shouldSayNothingHeard({ errored: true }), false);
});

test('refill: puts the words back; a draft being typed stays, with the words after it', () => {
  assert.equal(refillBox('', '  call mom at 5 '), 'call mom at 5');
  assert.equal(refillBox('half typed', 'call mom at 5'), 'half typed call mom at 5');
  assert.equal(refillBox('half typed call mom at 5', 'call mom at 5'), 'half typed call mom at 5'); // not twice
  assert.equal(refillBox('half typed', ''), 'half typed');
  assert.equal(refillBox('', ''), '');
});

test('Aaria hands unsaved words back on every failure path', () => {
  const a = src('src/lib/context/aaria.jsx');
  const saveFail = a.slice(a.indexOf('if (!res.ok || !json) {'), a.indexOf('if (!res.ok || !json) {') + 200);
  assert.match(saveFail, /setUnsent\(\{ text, at: Date\.now\(\) \}\);\s*setError\(UNSENT\.save_failed\)/);
  assert.match(a, /\} catch \{\n\s*setUnsent\(\{ text, at: Date\.now\(\) \}\);\n\s*setError\(UNSENT\.network\);/);
  assert.match(a, /if \(submittingRef\.current\) \{[\s\S]{0,200}if \(!autoTurnRef\.current\) \{ setUnsent\(\{ text, at: Date\.now\(\) \}\); setError\(UNSENT\.busy\); \}/);
  assert.match(a, /submittingRef\.current = false;\n\s*\/\/[^\n]*\n\s*setError\(\(e\) => \(e === UNSENT\.busy \? UNSENT\.busy_done : e\)\);/);
  assert.match(UNSENT.busy_done, /box below/);
  assert.match(a, /shouldSayNothingHeard\(\{ auto: autoTurnRef\.current, conversation: conversationActiveRef\.current, errored \}\)/);
  assert.match(a, /let errored = false;/);
  assert.match(a, /if \(ev\.error !== 'no-speech' && ev\.error !== 'aborted'\) errored = true;/);
  assert.match(a, /setError, setReply,\n\s*unsent,/);
  const d = src('src/components/AariaDock.jsx');
  assert.match(d, /setTyped\(\(cur\) => refillBox\(cur, unsent\.text\)\)/);
});

async function capture(text) {
  const res = await POST(new Request('http://localhost/api/voice/capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test_jwt_token' },
    body: JSON.stringify({ transcript: text, source: 'voice', language: 'en-IN' }),
  }));
  return res.status;
}

test('reminder row: saved once normally; a refusal is logged and tried once more', async () => {
  mockDb.reset(); mockDb.tables.keeps = []; mockDb.tables.reminders = [];
  assert.ok([200, 201].includes(await capture('Remind me to call Ravi tomorrow at 11 am')));
  assert.equal(mockDb.tables.reminders.length, 1);

  mockDb.reset(); mockDb.tables.keeps = []; mockDb.tables.reminders = [];
  mockDb.failInserts.add('reminders');
  const logged = [];
  const orig = console.error;
  console.error = (...a) => { logged.push(a.map(String).join(' ')); };
  let status;
  try { status = await capture('Remind me to call Ravi tomorrow at 11 am'); } finally { console.error = orig; }
  assert.ok([200, 201].includes(status));
  assert.equal(mockDb.tables.keeps.length, 1);               // the keep (with its time) is still saved
  assert.ok(logged.some((l) => l.includes('reminders insert refused (try 1)')));
  assert.ok(logged.some((l) => l.includes('reminders insert refused (try 2)')));
  assert.ok(!logged.some((l) => l.includes('(try 3)')));
});

const IST = 5.5 * 3600e3;
const dayIndex = (ms) => Math.floor((ms + IST) / 86400e3);
const at = (t) => computeReminderAt(parseIntent(t).entities, undefined, t);

test('"tomorrow" is one day, "day after tomorrow" two, in English, Telugu and Hindi', () => {
  const today = dayIndex(Date.now());
  for (const [t, d] of [
    ['Remind me to call Mom tomorrow at 9 am', 1],
    ['Remind me to go to the bank day after tomorrow at 10 am', 2],
    ['రేపు ఉదయం 9 గంటలకు గుర్తు చేయి', 1],
    ['ఎల్లుండి ఉదయం 9 గంటలకు గుర్తు చేయి', 2],
    ['कल सुबह 9 बजे याद दिलाना', 1],
    ['परसों सुबह 9 बजे याद दिलाना', 2],
  ]) {
    const r = at(t);
    assert.ok(r, t);
    assert.equal(dayIndex(r.getTime()) - today, d, t);
  }
});
