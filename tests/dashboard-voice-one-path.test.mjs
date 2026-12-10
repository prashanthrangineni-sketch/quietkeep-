// The dashboard's "🎙 Voice" button starts Aaria's tap-to-talk (one voice
// path), and a "Remind at" time the person picked by hand is used when
// saving (it used to be ignored).
import { register } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

register('./loader.mjs', import.meta.url);
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test_anon_key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test_service_role_key';
delete process.env.SARVAM_API_KEY;

const { chosenReminderAt } = await import('../src/lib/chosen-time.js');
const { mockDb } = await import('./mock-supabase.mjs');
const { POST } = await import('../src/app/api/voice/capture/route.js');

test('chosen time: a real near-future date is used; junk, past and far-future are not', () => {
  const now = Date.parse('2026-12-10T04:00:00Z');
  assert.equal(chosenReminderAt('2026-12-11T03:30:00.000Z', now).toISOString(), '2026-12-11T03:30:00.000Z');
  assert.equal(chosenReminderAt('2026-12-10T03:59:30Z', now)?.toISOString(), '2026-12-10T03:59:30.000Z'); // within a minute
  assert.equal(chosenReminderAt('2026-12-09T04:00:00Z', now), null);   // yesterday
  assert.equal(chosenReminderAt('2030-01-01T00:00:00Z', now), null);   // years away
  assert.equal(chosenReminderAt('not a date', now), null);
  assert.equal(chosenReminderAt('', now), null);
  assert.equal(chosenReminderAt(null, now), null);
});

async function save(transcript, extra = {}) {
  mockDb.reset(); mockDb.tables.keeps = []; mockDb.tables.reminders = [];
  const res = await POST(new Request('http://localhost/api/voice/capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test_jwt_token' },
    body: JSON.stringify({ transcript, source: 'text', language: 'en-IN', ...extra }),
  }));
  return { status: res.status, json: await res.json().catch(() => null) };
}
const inHours = (h) => new Date(Math.ceil((Date.now() + h * 3600e3) / 60e3) * 60e3).toISOString();

test('a typed note with a hand-picked time becomes a reminder at that time', async () => {
  const at = inHours(26);
  const { status, json } = await save('Pay the rent', { chosen_remind_at: at });
  assert.ok([200, 201].includes(status));
  assert.equal(mockDb.tables.keeps.length, 1);
  assert.equal(new Date(mockDb.tables.keeps[0].reminder_at).toISOString(), at);
  assert.equal(mockDb.tables.reminders.length, 1);
  assert.equal(new Date(mockDb.tables.reminders[0].scheduled_for).toISOString(), at);
  assert.equal(json.time_ambiguous, false);
});

test('a hand-picked time wins over a time in the words', async () => {
  const at = inHours(30);
  await save('Remind me to call Ravi tomorrow at 5 pm', { chosen_remind_at: at });
  assert.equal(new Date(mockDb.tables.reminders[0].scheduled_for).toISOString(), at);
});

test('a bad hand-picked time is ignored; the time in the words is used', async () => {
  const { status } = await save('Remind me to call Ravi tomorrow at 5 pm', { chosen_remind_at: '2001-01-01T00:00:00Z' });
  assert.ok([200, 201].includes(status));
  const t = new Date(mockDb.tables.reminders[0].scheduled_for);
  const ist = new Date(t.getTime() + 5.5 * 3600e3);
  assert.equal(ist.getUTCHours(), 17);
});

test('no hand-picked time: unchanged (a plain note stays a note, no reminder row)', async () => {
  await save('The wifi password is on the router');
  assert.equal(mockDb.tables.reminders.length, 0);
  assert.equal(mockDb.tables.keeps[0].reminder_at ?? null, null);
});

test('dashboard: Voice starts Aaria; only a hand-set "Remind at" is sent', () => {
  const d = readFileSync(new URL('../src/app/dashboard/page.jsx', import.meta.url), 'utf8');
  assert.match(d, /import \{ useAaria \} from '@\/lib\/context\/aaria';/);
  assert.match(d, /data-testid="dashboard-voice" onClick=\{listening \? stopVoice : \(\) => aaria\.toggleListening\(\)\}/);
  assert.match(d, /onChange=\{e => \{ setRemindAt\(e\.target\.value\); setRemindAtTouched\(!!e\.target\.value\); \}\}/);
  assert.match(d, /if \(!remindAtTouched \|\| !remindAt\) return \{\};/);
  assert.equal((d.match(/\.\.\.chosenTimeField\(\)/g) || []).length, 2);   // the save and the fingerprint re-send
  // the words' guessed time (parseDateTime) only fills the box; it never marks it as
  // hand-set, and never replaces a time picked by hand
  assert.equal((d.match(/if \(detectedDate && !remindAtTouchedRef\.current\) \{ setRemindAt\(detectedDate\);/g) || []).length, 2);
  assert.equal((d.match(/if \(detectedDate\) \{ setRemindAt/g) || []).length, 0);
  assert.doesNotMatch(d, /setRemindAt\(detectedDate\);[^\n]*setRemindAtTouched\(true\)/);
});
