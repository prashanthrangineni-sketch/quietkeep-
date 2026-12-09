// tests/fingerprint-money-location-delete.test.mjs
//
// FOUNDER DECISION, 9 Dec 2026 (21:34 IST): QuietKeep asks for the fingerprint
// (the server-checked proof of #301, src/lib/biometric-proof.js) before it acts
// on a spoken command that
//   A. pays, sends money, or completes a purchase / payment
//   B. shares the person's live location
//   D. deletes the person's notes, reminders or documents
// Calling a number that is not a saved contact (C) was NOT chosen: unchanged.
//
// What this proves:
//   1. every A / B / D action is refused without a valid proof and allowed with one
//   2. kinds of action that do not exist yet are gated by their category
//   3. calls, navigation, trips and every other type keep the level they had
//   4. the voice delete, end to end through /api/voice/capture with real
//      crypto: read back -> refused without the proof (website, old flags,
//      spoken yes, wrong key, other sentence, replay) -> done with it
//   5. a website user is told plainly and nothing runs
//
// Real crypto throughout: a P-256 key pair stands in for the phone's Keystore
// key, signing exactly as Android's SHA256withECDSA does.
import { register } from 'node:module';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';

register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test_anon_key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test_service_role_key';
process.env.SARVAM_API_KEY = 'test_sarvam_key_not_real';
process.env.SARVAM_STREAM = '0';
process.env.AARIA_REMOTE_NLU = '1';

const {
  LEVEL, DECISION, levelFor, decide, fingerprintCategory, fingerprintTypes, FINGERPRINT_CATEGORY, mayActUnasked,
} = await import('../src/lib/action-levels.js');
const { decideVoiceGate, formatBiometricPromptReason } = await import('../src/lib/voice-gate.js');
const { parsePublicKey } = await import('../src/lib/biometric-proof.js');
const { confirmWithDeviceKey, proofFailureLine } = await import('../src/lib/biometric-proof-client.js');
const { mockDb } = await import('./mock-supabase.mjs');
const { POST } = await import('../src/app/api/voice/capture/route.js');
const { aariaAssist } = await import('../src/lib/aaria-act.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}

const NO_PROOF = { spokenYes: false, unlocked: true, pin: false, biometric: false, ownerVoice: null };
const SPOKEN_YES = { spokenYes: true, unlocked: true, pin: false, biometric: false, ownerVoice: null };
const VERIFIED = { spokenYes: false, unlocked: true, pin: true, biometric: true, ownerVoice: null };
const gate = (action, proof, extra = {}) => decideVoiceGate({ action, text: 'x', phoneLocked: false, proof, context: { doneThisHour: 0, language: 'en' }, ...extra });

// ── 1. A, B, D: refused without the proof, allowed with it ───────────────────
const GATED = [
  ['A', 'money_transfer'], ['A', 'salary_payment'],
  ['B', 'share_location'],
  ['D', 'delete_note'],
];
for (const [cat, type] of GATED) {
  check(`${cat} ${type}: fingerprint (PIN) level`, levelFor({ type }) === LEVEL.PIN);
  const none = gate({ type }, NO_PROOF);
  check(`${cat} ${type}: no proof -> asks for the fingerprint, not done`, none.allowed === false && none.decision === DECISION.ASK_PIN && none.needsBiometric === true && !!none.promptReason);
  const yes = gate({ type }, SPOKEN_YES);
  check(`${cat} ${type}: a spoken yes alone is never enough`, yes.allowed === false && yes.decision === DECISION.ASK_PIN);
  const locked = gate({ type }, VERIFIED, { phoneLocked: true });
  check(`${cat} ${type}: locked phone -> not done (unlock first)`, locked.allowed === false && locked.needsBiometric === true);
  const ok = gate({ type }, VERIFIED);
  check(`${cat} ${type}: verified fingerprint -> done`, ok.allowed === true && ok.decision === DECISION.DO && ok.confirmed_by === 'biometric');
  check(`${cat} ${type}: never happens unasked`, !mayActUnasked(type));
  const moving = decide({ type }, VERIFIED, { doneThisHour: 0, speedKmh: 40 });
  check(`${cat} ${type}: never while driving (the fingerprint is on the screen)`, moving.decision === DECISION.REFUSE && moving.reason === 'wait_until_stopped');
}
{
  const rows = fingerprintTypes();
  const bad = rows.filter((r) => r.level !== LEVEL.PIN && r.level !== LEVEL.NEVER);
  check('every type in the table that pays / shares location / deletes is fingerprint or never', bad.length === 0, JSON.stringify(bad));
  check('the categories found in the table today', ['money_transfer', 'salary_payment', 'share_location', 'delete_note', 'delete_all'].every((t) => rows.some((r) => r.type === t)), JSON.stringify(rows));
  check('never-by-voice stays never (delete everything, business payments)', ['delete_all', 'business_payment', 'business_refund', 'business_payout'].every((t) => levelFor({ type: t }) === LEVEL.NEVER));
}

// ── 2. kinds that do not exist yet are gated by category ─────────────────────
for (const [type, cat] of [
  ['upi_payment', 'money'], ['pay_bill', 'money'], ['send_money', 'money'], ['purchase_checkout', 'money'], ['bill_payment', 'money'], ['refund_order', 'money'],
  ['share_live_location', 'location'], ['send_location', 'location'], ['live_location_share', 'location'],
  ['delete_reminder', 'delete'], ['delete_document', 'delete'], ['remove_note', 'delete'], ['archive_keep', 'delete'], ['erase_documents', 'delete'],
]) {
  check(`future type ${type} -> ${cat} category`, fingerprintCategory(type) === cat);
}
for (const type of ['payroll', 'bill_mark_paid', 'bill_add', 'purchase', 'expense', 'ledger_debit', 'sale', 'invoice', 'contact', 'call_unknown', 'navigation', 'trip', 'reminder', 'note', 'document', 'documents_read', 'drive_share_record', 'location_reminder', 'save_location']) {
  check(`${type} is not a fingerprint category`, fingerprintCategory(type) === null);
}
check('an action flagged movesMoney needs the fingerprint', levelFor({ type: 'expense', movesMoney: true }) === LEVEL.PIN);
check('an action flagged sharesLocation needs the fingerprint', levelFor({ type: 'note', sharesLocation: true }) === LEVEL.PIN && fingerprintCategory({ type: 'note', sharesLocation: true }) === FINGERPRINT_CATEGORY.LOCATION);
check('an action flagged deletes needs the fingerprint', levelFor({ type: 'task', deletes: true }) === LEVEL.PIN && fingerprintCategory({ type: 'task', deletes: true }) === FINGERPRINT_CATEGORY.DELETE);
check('a flagged read-back still asks: no proof -> not done', gate({ type: 'reminder', deletes: true }, NO_PROOF).allowed === false);
check('a future type not yet in the table is still refused outright (unknown is never)', levelFor({ type: 'delete_reminder' }) === LEVEL.NEVER && levelFor({ type: 'upi_payment' }) === LEVEL.NEVER && levelFor({ type: 'share_live_location' }) === LEVEL.NEVER);
check('the flags never loosen never-by-voice', levelFor({ type: 'delete_all', deletes: true }) === LEVEL.NEVER && levelFor({ type: 'business_payment', movesMoney: true }) === LEVEL.NEVER);
check('none / confirm stay nothing-to-do', levelFor({ type: 'none', deletes: true }) === LEVEL.NO_ACTION);

// ── 3. everything else keeps the level it had (snapshot of main, 9 Dec 2026) ─
const BEFORE = {"reminder":"read_back","task":"read_back","note":"read_back","navigation":"read_back","trip":"read_back","compliance":"read_back","meeting":"read_back","document":"read_back","list_reminders":"read_back","proactive_nudge":"read_back","payroll":"read_back","stock_check":"read_back","drive_save_record":"read_back","drive_read_health":"read_back","drive_read_faults":"read_back","drive_hazard_ahead":"read_back","drive_stay_awake":"read_back","health_log":"read_back","health_read":"read_back","mood_log":"read_back","mood_read":"read_back","bills_read":"read_back","family_read":"read_back","kids_mode_on":"read_back","kid_add":"read_back","messages_read":"read_back","message_requests_open":"read_back","smart_home_guide":"read_back","news_read":"read_back","documents_read":"read_back","documents_filter":"read_back","document_add_open":"read_back","camera_open":"read_back","gallery_open":"read_back","bill_add":"spoken_yes","bill_mark_paid":"spoken_yes","family_invite":"spoken_yes","contact":"pin","whatsapp":"spoken_yes","purchase":"spoken_yes","expense":"spoken_yes","invoice":"spoken_yes","ledger_credit":"spoken_yes","ledger_debit":"spoken_yes","sale":"spoken_yes","delete_note":"spoken_yes","attendance":"spoken_yes","stock":"spoken_yes","drive_share_record":"spoken_yes","call_unknown":"pin","money_transfer":"pin","salary_payment":"pin","share_location":"pin","voice_clone":"pin","kids_mode_off":"pin","delete_all":"never","account_change":"never","unknown":"never","business_order_confirm":"pin","business_booking_confirm":"pin","business_payment":"never","business_refund":"never","business_payout":"never","business_legal_advice":"never","none":"no_action","confirm":"no_action"};
{
  const changed = Object.entries(BEFORE).filter(([t, l]) => t !== 'delete_note' && levelFor({ type: t }) !== l);
  check('every other type keeps its level (only delete_note moved)', changed.length === 0, JSON.stringify(changed));
  check('delete_note moved from spoken yes to fingerprint', BEFORE.delete_note === LEVEL.SPOKEN_YES && levelFor({ type: 'delete_note' }) === LEVEL.PIN);
}
// C was not chosen: calls are exactly as before.
check('call a SAVED contact: spoken yes + unlocked, no fingerprint', levelFor({ type: 'contact', contactSaved: true }) === LEVEL.SPOKEN_YES && gate({ type: 'contact', contactSaved: true }, SPOKEN_YES).allowed === true);
check('call a SAVED contact: no fingerprint asked', gate({ type: 'contact', contactSaved: true }, SPOKEN_YES).needsBiometric === false);
check('call an unknown number: as before (fingerprint level, unchanged by this change)', levelFor({ type: 'contact', contactSaved: false }) === LEVEL.PIN && levelFor({ type: 'call_unknown' }) === LEVEL.PIN);
check('navigation: done at once, no proof, no fingerprint', gate({ type: 'navigation' }, NO_PROOF).allowed === true && gate({ type: 'navigation' }, NO_PROOF).needsBiometric === false);
check('trip: done at once, no proof, no fingerprint', gate({ type: 'trip' }, NO_PROOF).allowed === true && gate({ type: 'trip' }, NO_PROOF).needsBiometric === false);
check('a reminder on a locked phone is still hands-free', decideVoiceGate({ action: { type: 'reminder' }, text: 'remind me', phoneLocked: true, proof: NO_PROOF }).allowed === true);
check('SOS is never gated (its own ten-second cancel screen)', decideVoiceGate({ action: { type: 'share_location' }, text: 'help me', phoneLocked: true, proof: NO_PROOF }).allowed === true);

// ── the fingerprint prompt names the action in English, Hindi and Telugu ─────
{
  const en = formatBiometricPromptReason({ type: 'delete_note', title: 'Go to the gym at 6' }, 'en');
  const hi = formatBiometricPromptReason({ type: 'delete_note', title: 'Go to the gym at 6' }, 'hi');
  const te = formatBiometricPromptReason({ type: 'delete_note', title: 'Go to the gym at 6' }, 'te');
  check('delete prompt (en) names the item', en === "Confirm with fingerprint: delete 'Go to the gym at 6'", en);
  check('delete prompt (hi) names the item', /हटाएँ/.test(hi) && hi.includes('Go to the gym at 6'), hi);
  check('delete prompt (te) names the item', /తొలగించండి/.test(te) && te.includes('Go to the gym at 6'), te);
  check('a later money type gets a money line, not its code name', formatBiometricPromptReason({ type: 'upi_payment' }, 'en') === 'Confirm with fingerprint: payment' && /భుగతాన|చెల్లింపు/.test(formatBiometricPromptReason({ type: 'upi_payment' }, 'te')) && /भुगतान/.test(formatBiometricPromptReason({ type: 'upi_payment' }, 'hi')));
  check('a later location type gets the location line', formatBiometricPromptReason({ type: 'share_live_location' }, 'en') === 'Confirm with fingerprint: share your location');
  check('a later delete type gets the delete line', formatBiometricPromptReason({ type: 'delete_document' }, 'en') === 'Confirm with fingerprint: delete');
  check('money transfer prompt unchanged', formatBiometricPromptReason({ type: 'money_transfer', amount: 500, recipient: 'Ravi' }, 'en') === 'Confirm with fingerprint: send ₹500 to Ravi');
}

// ── the automatic Aaria engine path never acts on these ─────────────────────
{
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    calls.push(String(url));
    if (String(url).endsWith('/api/voice/understand')) {
      const body = JSON.parse(o.body);
      const intent = body.text.startsWith('delete') ? 'delete' : body.text.startsWith('pay') ? 'pay' : body.text.startsWith('share') ? 'share_location' : 'reminder';
      return new Response(JSON.stringify({ intent, entities: {}, confidence: 0.95, engine_used: 'test' }), { status: 200 });
    }
    return new Response(JSON.stringify({ success: true, action_taken: 'done' }), { status: 200 });
  };
  for (const t of ['delete my notes', 'pay 500 to Ravi', 'share my location']) {
    calls.length = 0;
    const r = await aariaAssist(t, { userId: 'u1', scope: 'write' });
    check(`Aaria engine: "${t}" is never acted on without the fingerprint`, r && r.handled === false && r.reason === 'needs_fingerprint' && !calls.some((c) => c.endsWith('/api/voice/act')), JSON.stringify(r));
  }
  calls.length = 0;
  const other = await aariaAssist('remind me at 6', { userId: 'u1' });
  check('Aaria engine: anything else behaves as before (asked to act)', other?.handled === true && calls.some((c) => c.endsWith('/api/voice/act')));
  globalThis.fetch = realFetch;
}

// ── 4. the voice delete, end to end through /api/voice/capture ──────────────
const phone = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const spki = phone.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const key = parsePublicKey(spki);
const sign = (text, k = phone.privateKey) => crypto.sign('sha256', Buffer.from(text, 'utf8'), k).toString('base64');
const USER = { id: 'u1', email: 'owner@example.com', app_metadata: { qk_biometric_keys: [{ key_id: key.keyId, spki: key.spki }] } };

// The brain (Sarvam) answers "delete" for these sentences; nothing else is reached.
let brainAnswer = null;
globalThis.fetch = async (url) => {
  if (String(url).includes('sarvam.ai') && brainAnswer) {
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(brainAnswer) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } });
};

function seed() {
  mockDb.reset();
  mockDb.mockUser = USER;
  const at = (m) => new Date(Date.now() - m * 60_000).toISOString();
  mockDb.tables.keeps = [
    { id: 'k-gym', user_id: 'u1', content: 'Go to the gym at 6', voice_text: 'remind me to go to the gym at 6', intent_type: 'reminder', status: 'open', archived_at: null, workspace_id: null, created_at: at(30) },
    { id: 'k-milk', user_id: 'u1', content: 'Buy milk', voice_text: 'note buy milk', intent_type: 'note', status: 'open', archived_at: null, workspace_id: null, created_at: at(20) },
  ];
  mockDb.tables.reminders = [{ id: 'r-gym', user_id: 'u1', keep_id: 'k-gym', is_active: true }];
  mockDb.tables.audit_log = [];
}
// Audit rows are written without waiting; give them a moment, and keep
// created_at strictly increasing so "the newest row" is well defined.
const settle = () => new Promise((r) => setTimeout(r, 15));
async function capture(body) {
  await settle();
  const res = await POST(new Request('http://localhost/api/voice/capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test_jwt_token' },
    body: JSON.stringify({ source: 'voice', language: 'en-IN', ...body }),
  }));
  const data = await res.json().catch(() => null);
  await settle();
  return data;
}
const keep = (id) => mockDb.tables.keeps.find((k) => k.id === id);
const rows = (action) => (mockDb.tables.audit_log || []).filter((r) => r.action === action);
const GYM = 'delete the gym reminder';
brainAnswer = { intent: 'delete', confidence: 0.95, entities: { item: 'gym' }, reply: 'Okay' };

seed();
// Turn 1: the read-back. Nothing is deleted; the phone is asked for the fingerprint.
const t1 = await capture({ transcript: GYM });
check('delete, turn 1: read back the item, nothing deleted', t1?.reason === 'delete' && t1?.delete_target?.id === 'k-gym' && keep('k-gym').archived_at == null, JSON.stringify(t1));
check('delete, turn 1: asks for the fingerprint (challenge for this sentence)', t1?.needs_biometric === true && typeof t1?.biometric_challenge === 'string' && t1?.biometric_key_ids?.includes(key.keyId));
check('delete, turn 1: names the kind (delete)', t1?.fingerprint_category === 'delete');
check('delete, turn 1: says so in words', /fingerprint/i.test(t1?.tts_response || '') && /gym/i.test(t1?.tts_response || ''), t1?.tts_response);
check('delete, turn 1: prompt names the item', /delete 'Go to the gym at 6'/.test(t1?.prompt_reason || ''), t1?.prompt_reason);
check('delete, turn 1: the question remembers its sentence', typeof rows('voice.delete_asked')[0]?.details?.sentence_key === 'string');

// The website / a phone with no fingerprint: the same sentence again, no proof.
const web = await capture({ transcript: GYM });
check('no proof (website): sentence again -> not deleted', web?.deleted !== true && keep('k-gym').archived_at == null && web?.needs_biometric === true);

// The old phone flags (what #301 stopped believing) still do nothing.
const flags = await capture({ transcript: GYM, confirmed_by: 'biometric', biometric: true, proof: { biometric: true, pin: true } });
check('old "fingerprint passed" flags -> not deleted', flags?.deleted !== true && keep('k-gym').archived_at == null);

// A spoken "yes" alone: asks for the fingerprint, deletes nothing, question stays open.
const answeredBefore = rows('voice.delete_answered').length;
const yes = await capture({ transcript: 'yes' });
check('spoken yes alone -> not deleted, asks for the fingerprint', yes?.deleted === false && yes?.needs_biometric === true && keep('k-gym').archived_at == null, JSON.stringify(yes));
check('spoken yes alone -> says a fingerprint is needed', /fingerprint/i.test(yes?.tts_response || ''), yes?.tts_response);
check('spoken yes alone -> the question is not closed', rows('voice.delete_answered').length === answeredBefore);

// Wrong finger / another phone's key: refused.
const t1b = await capture({ transcript: GYM });
const stranger = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
const wrong = await capture({ transcript: GYM, biometric_proof: { challenge: t1b.biometric_challenge, signature: sign(t1b.biometric_challenge, stranger), key_id: key.keyId } });
check('a signature from another key -> not deleted', wrong?.deleted !== true && keep('k-gym').archived_at == null && wrong?.biometric_refused === 'bad_signature', JSON.stringify(wrong?.biometric_refused));

// A proof for one sentence used on another: refused.
const t1c = await capture({ transcript: GYM });
const other = await capture({ transcript: 'delete the milk note', biometric_proof: { challenge: t1c.biometric_challenge, signature: sign(t1c.biometric_challenge), key_id: key.keyId } });
check('a proof for another sentence -> nothing deleted', other?.deleted !== true && keep('k-gym').archived_at == null && keep('k-milk').archived_at == null && other?.biometric_refused === 'other_sentence', JSON.stringify(other?.biometric_refused));

// The real thing: the phone signs the challenge after the fingerprint and
// sends the same sentence again.
const t1d = await capture({ transcript: GYM });
const proof = { challenge: t1d.biometric_challenge, signature: sign(t1d.biometric_challenge), key_id: key.keyId };
const done = await capture({ transcript: GYM, confirmed_by: 'biometric', biometric_proof: proof });
check('valid fingerprint proof -> deleted (archived, never hard-deleted)', done?.deleted === true && done?.archived_keep_id === 'k-gym' && !!keep('k-gym').archived_at && keep('k-gym').status === 'closed', JSON.stringify(done));
check('valid proof -> the reminder no longer rings', mockDb.tables.reminders.find((r) => r.id === 'r-gym')?.is_active === false);
check('valid proof -> said back, confirmed by fingerprint', /Deleted/.test(done?.tts_response || '') && done?.confirmed_by === 'biometric');
check('valid proof -> recorded (verified + confirmed audit rows)', rows('action.biometric_verified').length >= 1 && rows('action.biometric_confirmed').some((r) => r.details?.keep_id === 'k-gym'));
check('only the item read back was touched', keep('k-milk').archived_at == null && mockDb.tables.keeps.length === 2);

// The same proof again: refused (each proof works once).
seed();
await capture({ transcript: GYM });
const t1e = await capture({ transcript: GYM });
const once = { challenge: t1e.biometric_challenge, signature: sign(t1e.biometric_challenge), key_id: key.keyId };
const first = await capture({ transcript: GYM, biometric_proof: once });
check('setup: first use of a proof deletes', first?.deleted === true);
keep('k-gym').archived_at = null; keep('k-gym').status = 'open';
await capture({ transcript: GYM });
const replay = await capture({ transcript: GYM, biometric_proof: once });
check('the same proof used twice -> refused, nothing deleted', replay?.deleted !== true && keep('k-gym').archived_at == null && replay?.biometric_refused === 'replayed', JSON.stringify(replay?.biometric_refused));

// "Yes" answered with the fingerprint (the phone signs the challenge for "yes").
seed();
await capture({ transcript: GYM });
const y1 = await capture({ transcript: 'yes' });
const yDone = await capture({ transcript: 'yes', biometric_proof: { challenge: y1.biometric_challenge, signature: sign(y1.biometric_challenge), key_id: key.keyId } });
check('"yes" + its own fingerprint proof -> deleted', yDone?.deleted === true && !!keep('k-gym').archived_at, JSON.stringify(yDone));

// "No" still keeps it.
seed();
await capture({ transcript: GYM });
const no = await capture({ transcript: 'no' });
check('"no" -> kept, nothing deleted', no?.delete_answer === 'no' && keep('k-gym').archived_at == null);

// While driving: never (the fingerprint is on the screen).
seed();
await capture({ transcript: GYM, speed_kmh: 40 });
const t1m = await capture({ transcript: GYM, speed_kmh: 40 });
check('while driving: no fingerprint asked, said it waits', t1m?.needs_biometric !== true && /when you stop/.test(t1m?.tts_response || ''), JSON.stringify(t1m?.tts_response));
const challengeAtRest = (await capture({ transcript: GYM })).biometric_challenge;
const drive = await capture({ transcript: GYM, speed_kmh: 40, biometric_proof: { challenge: challengeAtRest, signature: sign(challengeAtRest), key_id: key.keyId } });
check('while driving: even a valid proof does not delete', drive?.deleted !== true && keep('k-gym').archived_at == null);

// Hourly limit at fingerprint level (5 an hour).
seed();
for (let i = 0; i < 5; i++) mockDb.tables.audit_log.push({ id: `c${i}`, user_id: 'u1', action: 'action.biometric_confirmed', details: {}, created_at: new Date(Date.now() - 60_000).toISOString() });
await capture({ transcript: GYM });
const t1l = await capture({ transcript: GYM });
const limited = await capture({ transcript: GYM, biometric_proof: { challenge: t1l.biometric_challenge, signature: sign(t1l.biometric_challenge), key_id: key.keyId } });
check('5 fingerprint actions already this hour -> not deleted', limited?.deleted === false && keep('k-gym').archived_at == null && limited?.safety?.reason === 'hourly_limit_reached', JSON.stringify(limited?.safety));

// "Pay" by voice: refused outright - no voice payment exists to run.
seed();
brainAnswer = { intent: 'pay', confidence: 0.95, entities: { person: 'Ramesh', amount: 500 }, reply: 'Okay' };
const pay = await capture({ transcript: 'pay 500 rupees to Ramesh now on GPay' });
check('A: "pay 500 to Ramesh" -> refused, nothing saved or sent', pay?.reason === 'pay' && pay?.not_saved === true && /cannot send money/i.test(pay?.tts_response || ''), JSON.stringify(pay));
check('A: pay is not offered a fingerprint (nothing would run after it)', pay?.needs_biometric !== true);
check('A: pay is recorded as fingerprint level', pay?.safety?.level === LEVEL.PIN && pay?.safety?.decision === DECISION.ASK_PIN);

// ── 5. a website user: told plainly, nothing runs ───────────────────────────
globalThis.window = {};
const site = await confirmWithDeviceKey({ challenge: t1.biometric_challenge });
check('website: no fingerprint available -> refused with a reason', site.ok === false && site.reason === 'app_only');
for (const l of ['en', 'hi', 'te']) {
  check(`website line exists in ${l}`, typeof proofFailureLine('app_only', l) === 'string' && proofFailureLine('app_only', l).length > 20);
}
check('website line says nothing was done', /Nothing was done/.test(proofFailureLine('app_only', 'en')));
globalThis.window = { Capacitor: { isNativePlatform: () => true, Plugins: { BiometricProof: { status: async () => ({ available: false }), sign: async () => ({}) } } } };
const noFinger = await confirmWithDeviceKey({ challenge: t1.biometric_challenge });
check('phone with no fingerprint set up -> refused, told to add one', noFinger.reason === 'no_strong_biometric' && /fingerprint set up/.test(proofFailureLine('no_strong_biometric', 'en')));
globalThis.window = { Capacitor: { isNativePlatform: () => true, Plugins: { BiometricProof: { status: async () => ({ available: true, hasKey: true, keyId: key.keyId }), sign: async () => ({ success: false, reason: 'cancelled' }) } } } };
const cancelled = await confirmWithDeviceKey({ challenge: t1.biometric_challenge, keyIds: [key.keyId] });
check('fingerprint cancelled / wrong finger -> nothing, plain "Cancelled" line', cancelled.ok === false && proofFailureLine(cancelled.reason) === null);

// The two places a spoken command is sent from both run the fingerprint step.
{
  const dash = readFileSync(new URL('../src/app/dashboard/page.jsx', import.meta.url), 'utf8');
  const route = readFileSync(new URL('../src/app/api/voice/capture/route.js', import.meta.url), 'utf8');
  check('home-screen box: only money / location / delete run the fingerprint step (calls unchanged)', /if \(data\?\.needs_biometric && data\.fingerprint_category\) \{[\s\S]{0,900}confirmWithDeviceKey\(/.test(dash));
  check('route: the main reply names the kind only for the three kinds', /fingerprint_category: needsBiometric && safety\?\.needsBiometric \? fingerprintCategory\(\{ type: parsed\.type \}\) : null/.test(route));
  check('home-screen box: sends again only with a proof, once', /if \(proof\.ok\) \{[\s\S]{0,400}biometric_proof: proof\.proof[\s\S]{0,120}retries: 0/.test(dash));
  check('home-screen box: a refused or missing proof is said, never retried', /proofFailureLine\(proof\.reason, voiceLang\) \|\| getCancelledPrompt\(voiceLang\)/.test(dash) && /!again\.data\.needs_biometric/.test(dash));
  const dock = readFileSync(new URL('../src/lib/context/aaria.jsx', import.meta.url), 'utf8');
  check('Aaria dock: unchanged fingerprint step (#301)', /if \(json\.needs_biometric\)/.test(dock) && /biometric_proof: r\.proof/.test(dock));
  check('route: the delete question records which sentence it was asked for', /sentence_key: sentenceKey\(transcript\)/.test(route));
  check('route: a fingerprint-confirmed delete is counted at the fingerprint level', /action: 'action\.biometric_confirmed'/.test(route) && /\.eq\('action', 'action\.biometric_confirmed'\)/.test(route));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
