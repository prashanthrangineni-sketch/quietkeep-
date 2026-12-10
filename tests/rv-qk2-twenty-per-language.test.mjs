// RV-QK-2 proof, the QuietKeep half: 20 spoken reminders per language
// (Telugu, Hindi, English), exactly as the recogniser writes them, go through
// the real save route (src/app/api/voice/capture/route.js) and each one lands:
// a keep AND a reminder row, at the right day and hour (India time), with a
// clean title.
//
// Run with the AI brain switched off (no SARVAM_API_KEY): this is the worst
// day, when the brain is down or slow, and the reminders must still land.
// The other half - the words being heard right on a real phone - is the
// Aaria Voice thread's and the phone lab's (see the PR's HANDOFFS line).
import { register } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

register('./loader.mjs', import.meta.url);
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test_anon_key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test_service_role_key';
delete process.env.SARVAM_API_KEY;

const { mockDb } = await import('./mock-supabase.mjs');
const { POST } = await import('../src/app/api/voice/capture/route.js');
const cases = JSON.parse(readFileSync(new URL('./fixtures/rv-qk2-spoken-reminders.json', import.meta.url), 'utf8'));

const IST = 5.5 * 3600e3;
const istParts = (ms) => { const d = new Date(ms + IST); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes() }; };
const dayIndex = (ms) => Math.floor((ms + IST) / 86400e3);

async function say(text, lang) {
  mockDb.reset();
  for (const t of ['keeps', 'reminders']) mockDb.tables[t] = [];
  const res = await POST(new Request('http://localhost/api/voice/capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test_jwt_token' },
    body: JSON.stringify({ transcript: text, source: 'voice', language: lang }),
  }));
  return { status: res.status, json: await res.json().catch(() => null) };
}

const LANG = { te: 'te-IN', hi: 'hi-IN', en: 'en-IN' };

for (const code of ['te', 'hi', 'en']) {
  test(`${code}: 20 of 20 spoken reminders land, at the right time`, async () => {
    assert.equal(cases[code].length, 20);
    const misses = [];
    for (const c of cases[code]) {
      const before = Date.now();
      const { status, json } = await say(c.say, LANG[code]);
      const why = [];
      if (![200, 201].includes(status)) why.push(`status ${status}`);
      const keeps = mockDb.tables.keeps || [];
      const rems = mockDb.tables.reminders || [];
      if (keeps.length !== 1) why.push(`${keeps.length} keeps`);
      if (rems.length !== 1) why.push(`${rems.length} reminder rows`);
      const at = rems[0]?.scheduled_for ? Date.parse(rems[0].scheduled_for) : NaN;
      if (Number.isNaN(at)) why.push('no time');
      else {
        const p = istParts(at);
        const dd = dayIndex(at) - dayIndex(before);
        if (dd !== c.day) why.push(`day +${dd}, want +${c.day}`);
        if (p.h !== c.hour || p.min !== c.minute) why.push(`time ${p.h}:${String(p.min).padStart(2, '0')}, want ${c.hour}:${String(c.minute).padStart(2, '0')}`);
      }
      const title = rems[0]?.reminder_text || '';
      if (!title.trim()) why.push('empty title');
      if (json && json.not_saved) why.push('not_saved');
      if (why.length) misses.push(`"${c.say}" -> ${why.join(', ')}`);
    }
    assert.deepEqual(misses, [], `${20 - misses.length}/20 landed:\n  ${misses.join('\n  ')}`);
  });
}
