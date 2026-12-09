// tests/biometric-proof.test.mjs - item 3.6: a risky action needs a fingerprint
// proof the SERVER can check, not the phone's "fingerprint passed" flag.
//
// Real crypto throughout: a P-256 key pair stands in for the phone's Keystore
// key, signing exactly as Android's SHA256withECDSA does (DER signature).
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  challengeSecret, issueChallenge, readChallenge, parsePublicKey, keyIdFor,
  verifySignature, verifyBiometricProof, enrolDecision, withKey, signInTimeMs,
  normalizeSentence, enrolledKeys, MAX_KEYS_PER_USER, CHALLENGE_TTL_MS,
} from '../src/lib/biometric-proof.js';
import { confirmWithDeviceKey, proofFailureLine } from '../src/lib/biometric-proof-client.js';
import { decideVoiceGate } from '../src/lib/voice-gate.js';

let pass = 0, fail = 0;
function check(name, ok) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); ok ? pass++ : fail++; }

const secret = challengeSecret({ SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key-not-real' });
const phone = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const spki = phone.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const parsed = parsePublicKey(spki);
const user = { id: 'user-1', app_metadata: { qk_biometric_keys: [{ key_id: parsed.keyId, spki: parsed.spki }] } };
const phoneSign = (text, key = phone.privateKey) => crypto.sign('sha256', Buffer.from(text, 'utf8'), key).toString('base64');
const sentence = 'pay 500 to Ravi';
const never = async () => false;

// ── the secret ──────────────────────────────────────────────────────────────
check('secret is derived from the service key, never the key itself', secret && secret.toString('utf8') !== 'test-service-role-key-not-real');
check('a dedicated secret shorter than 32 characters is not used', challengeSecret({ BIOMETRIC_CHALLENGE_SECRET: 'short' }) === null);
check('no secret at all -> no challenge is issued (risky action refused)', challengeSecret({}) === null && issueChallenge({ userId: 'u', sentence, secret: null }) === null);

// ── a good proof ────────────────────────────────────────────────────────────
const ch = issueChallenge({ userId: 'user-1', sentence, secret });
const good = await verifyBiometricProof({ proof: { challenge: ch, signature: phoneSign(ch), key_id: parsed.keyId }, user, sentence, secret, seen: never });
check('a challenge signed by the enrolled phone key is accepted', good.ok === true && typeof good.nonce === 'string');
check('the sentence match ignores spacing and case only', (await verifyBiometricProof({ proof: { challenge: ch, signature: phoneSign(ch), key_id: parsed.keyId }, user, sentence: '  Pay 500   to ravi ', secret, seen: never })).ok);

// ── what must be refused ────────────────────────────────────────────────────
const r = async (proof, o = {}) => (await verifyBiometricProof({ proof, user, sentence, secret, seen: never, ...o })).reason;
check('no proof at all -> refused', (await r(undefined)) === 'missing');
check('the old flag shape { biometric: true } -> refused', (await r({ biometric: true, pin: true })) === 'missing');
check('a signature from another key -> refused', (await r({ challenge: ch, signature: phoneSign(ch, crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey), key_id: parsed.keyId })) === 'bad_signature');
check('a key not enrolled on this account -> refused', (await r({ challenge: ch, signature: phoneSign(ch), key_id: 'ffffffffffffffff' })) === 'unknown_key');
check('a challenge for another person -> refused', (await r({ challenge: issueChallenge({ userId: 'user-2', sentence, secret }), signature: 'x', key_id: parsed.keyId })) === 'other_user');
const otherSentence = issueChallenge({ userId: 'user-1', sentence: 'pay 50000 to Ravi', secret });
check('a challenge for another sentence -> refused', (await r({ challenge: otherSentence, signature: phoneSign(otherSentence), key_id: parsed.keyId })) === 'other_sentence');
const old = issueChallenge({ userId: 'user-1', sentence, secret, now: Date.now() - CHALLENGE_TTL_MS - 1000 });
check('an expired challenge -> refused', (await r({ challenge: old, signature: phoneSign(old), key_id: parsed.keyId })) === 'expired');
const [v, payload] = ch.split('.');
const forgedPayload = Buffer.from(JSON.stringify({ u: 'user-1', h: 'x', n: 'aaaaaaaaaaaaaaaaaaaa', e: Date.now() + 1e9 })).toString('base64url');
const forged = v + '.' + forgedPayload + '.' + ch.split('.')[2];
check('a challenge the server did not sign -> refused', (await r({ challenge: forged, signature: phoneSign(forged), key_id: parsed.keyId })) === 'bad_challenge');
check('a challenge from a different server secret -> refused', readChallenge(ch, { userId: 'user-1', sentence, secret: crypto.randomBytes(32) }).reason === 'bad_challenge');
check('the same proof used twice -> refused', (await r({ challenge: ch, signature: phoneSign(ch), key_id: parsed.keyId }, { seen: async () => true })) === 'replayed');
check('if the replay check cannot run -> refused', (await r({ challenge: ch, signature: phoneSign(ch), key_id: parsed.keyId }, { seen: async () => { throw new Error('db down'); } })) === 'replayed');
check('garbage challenge -> refused', (await r({ challenge: 'v1.%%%.###', signature: 'AA==', key_id: parsed.keyId })) !== undefined && !(await verifyBiometricProof({ proof: { challenge: 'v1.%%%.###', signature: 'AA==', key_id: parsed.keyId }, user, sentence, secret, seen: never })).ok);
check('verifySignature never throws on junk', verifySignature({ spki: 'not-base64!', challenge: 'c', signatureB64: '###' }) === false);

// ── public keys ─────────────────────────────────────────────────────────────
check('a P-256 public key is accepted, with a stable 16-character key id', parsed.ok && parsed.keyId.length === 16 && keyIdFor(spki) === parsed.keyId);
const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
check('an RSA key is refused', parsePublicKey(rsa).ok === false);
const p384 = crypto.generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
check('a P-384 key is refused', parsePublicKey(p384).reason === 'wrong_curve');
check('junk is refused', parsePublicKey('hello').ok === false && parsePublicKey(null).ok === false);
check('keys only come from server-side app_metadata (user_metadata ignored)', enrolledKeys({ user_metadata: { qk_biometric_keys: [{ key_id: 'a', spki: 'b' }] } }).length === 0);

// ── enrolment rules ─────────────────────────────────────────────────────────
const now = Date.now();
check('first key on an account: allowed', enrolDecision({ existing: [], keyId: 'k1', signInAtMs: null, now }).allowed);
check('the same key again: allowed, nothing changes', enrolDecision({ existing: [{ key_id: 'k1' }], keyId: 'k1', signInAtMs: null, now }).reason === 'already_enrolled');
check('a second key without a recent sign-in: refused', enrolDecision({ existing: [{ key_id: 'k1' }], keyId: 'k2', signInAtMs: now - 60 * 60 * 1000, now }).reason === 'needs_fresh_sign_in');
check('a second key with no sign-in time: refused', !enrolDecision({ existing: [{ key_id: 'k1' }], keyId: 'k2', signInAtMs: null, now }).allowed);
check('a second key within 15 minutes of signing in: allowed', enrolDecision({ existing: [{ key_id: 'k1' }], keyId: 'k2', signInAtMs: now - 5 * 60 * 1000, now }).allowed);
let list = [];
for (let i = 0; i < 5; i++) list = withKey(list, { keyId: 'k' + i, spki: 's', now: now + i });
check('at most ' + MAX_KEYS_PER_USER + ' keys are kept, oldest dropped', list.length === MAX_KEYS_PER_USER && list[0].key_id === 'k2' && list[2].key_id === 'k4');
const jwt = (claims) => 'h.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.s';
check('sign-in time is read from the token amr claim', signInTimeMs(jwt({ amr: [{ method: 'otp', timestamp: 1700000000 }, { method: 'password', timestamp: 1700000100 }] })) === 1700000100000);
check('no amr claim -> unknown sign-in time', signInTimeMs(jwt({ sub: 'x' })) === null && signInTimeMs('junk') === null);
check('sentence normalising', normalizeSentence('  A  B ') === 'a b');

// ── the gate still refuses without proof ────────────────────────────────────
const gate = decideVoiceGate({ action: { type: 'money_transfer' }, text: sentence, phoneLocked: false, proof: { spokenYes: true, biometric: false, pin: false } });
check('money transfer without a verified proof -> asks for fingerprint, not done', gate.decision === 'ask_pin' && gate.allowed === false);

// ── the capture route wiring ────────────────────────────────────────────────
const route = readFileSync(new URL('../src/app/api/voice/capture/route.js', import.meta.url), 'utf8');
check('route drops the phone\'s own biometric flag', /delete proof\.biometric/.test(route) && /delete proof\.pin/.test(route));
check('route no longer turns confirmed_by/biometric into proof', !/body\.confirmed_by === 'biometric'/.test(route) && !/body\.biometric === true/.test(route));
check('route sets proof.biometric only after verifyBiometricProof', /biometricCheck = await verifyBiometricProof\([^]*?if \(biometricCheck\.ok\) \{\s*proof\.biometric = true/.test(route));
check('route records the nonce before acting, and refuses if it cannot', /action\.biometric_verified[^]*?if \(auditErr\) \{ proof\.biometric = false/.test(route));
check('route sends a challenge with needs_biometric', /biometric_challenge: needsBiometric \? issueChallenge\(/.test(route));
check('route never echoes the phone\'s confirmed_by', !/\|\| \(body\.confirmed_by \|\| null\)/.test(route));
const aaria = readFileSync(new URL('../src/lib/context/aaria.jsx', import.meta.url), 'utf8');
check('the app no longer sends proof: { biometric: true }', !/proof: \{ biometric: true/.test(aaria));
check('the app sends the signed proof and never retries a refused one', /biometric_proof: r\.proof/.test(aaria) && /if \(extra\?\.biometric_proof\) \{\s*say\(getCancelledPrompt/.test(aaria));

// ── the app side (plugin mocked) ────────────────────────────────────────────
globalThis.window = {};
check('website (no phone app) -> refused, says it works only in the phone app', (await confirmWithDeviceKey({ challenge: ch })).reason === 'app_only' && /phone app/i.test(proofFailureLine('app_only')));
check('the website line exists in English, Hindi and Telugu', ['en', 'hi', 'te'].every((l) => proofFailureLine('app_only', l)) && proofFailureLine('app_only', 'hi') !== proofFailureLine('app_only', 'en') && proofFailureLine('app_only', 'te-IN') !== proofFailureLine('app_only', 'en'));
window.Capacitor = { isNativePlatform: () => true, Plugins: {} };
check('no plugin (old app build) -> refused, tells the person to update', (await confirmWithDeviceKey({ challenge: ch })).reason === 'update_app' && /update/i.test(proofFailureLine('update_app')));
function mockPlugin({ available = true, hasKey = true, keyId = parsed.keyId, signOk = true } = {}) {
  return { status: async () => ({ available, hasKey, keyId: hasKey ? keyId : null }),
    enroll: async () => ({ publicKey: spki, keyId: parsed.keyId }),
    sign: async ({ challenge }) => signOk ? { success: true, signature: phoneSign(challenge), keyId: parsed.keyId } : { success: false, reason: 'cancelled' } };
}
window.Capacitor = { Plugins: { BiometricProof: mockPlugin({ available: false }) } };
check('no strong fingerprint on the phone -> refused', (await confirmWithDeviceKey({ challenge: ch })).reason === 'no_strong_biometric');
window.Capacitor.Plugins.BiometricProof = mockPlugin();
const ok = await confirmWithDeviceKey({ challenge: ch, keyIds: [parsed.keyId] });
check('enrolled phone: proof returned and the server accepts it', ok.ok && (await verifyBiometricProof({ proof: ok.proof, user, sentence, secret, seen: never })).ok);
window.Capacitor.Plugins.BiometricProof = mockPlugin({ hasKey: false });
let posted = null;
const viaEnrol = await confirmWithDeviceKey({ challenge: ch, keyIds: [], fetchImpl: async (url, o) => { posted = { url, body: JSON.parse(o.body) }; return { ok: true, status: 200 }; } });
check('unknown phone: enrols the public key first, then signs', viaEnrol.ok && posted?.url === '/api/voice/biometric-key' && posted.body.public_key === spki);
const refusedEnrol = await confirmWithDeviceKey({ challenge: ch, keyIds: ['other'], fetchImpl: async () => ({ ok: false, status: 403 }) });
check('server refuses a second key -> asks the person to sign in again', refusedEnrol.reason === 'sign_in_again');
window.Capacitor.Plugins.BiometricProof = mockPlugin({ signOk: false });
check('fingerprint cancelled -> refused', (await confirmWithDeviceKey({ challenge: ch, keyIds: [parsed.keyId] })).reason === 'cancelled');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
