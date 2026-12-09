// src/lib/biometric-proof.js - server-checked fingerprint proof (item 3.6).
//
// WHY THIS EXISTS
// Until 3 Dec 2026 /api/voice/capture believed the phone when it said
// "fingerprint passed" (body.proof.biometric = true, or confirmed_by =
// 'biometric'). Anyone holding a sign-in token could send that flag from a
// script and pass the fingerprint level: money leaving an account, calling an
// unknown number, sharing location. A flag is not a proof.
//
// THE PROOF NOW
//   1. Enrolment, once per phone. The app makes a signing key inside the
//      phone's secure hardware (Android Keystore). The key can only be used
//      right after a successful fingerprint/face check, and Android destroys it
//      if a new fingerprint is added. Only the PUBLIC half leaves the phone; it
//      is stored against the account (server-only app_metadata).
//   2. Each risky action. When the gate answers "needs fingerprint", the
//      server also sends a challenge: a short-lived (2 minute) token, signed by
//      the server, naming this user and this exact sentence, with a random
//      nonce. The phone shows the fingerprint prompt; only on success can the
//      Keystore key sign the challenge.
//   3. The phone sends the sentence again with { challenge, signature, key_id }.
//      The server checks: its own signature on the challenge, the user, the
//      sentence, the expiry, that the nonce was never used before, and the
//      phone's signature against a public key enrolled on this account.
//      Only then does the gate see proof.biometric = true.
//
// Missing or wrong proof = the risky action is refused, exactly as if the
// fingerprint had been cancelled. Nothing here ever turns a refusal into a yes.
//
// Pure functions except where noted; tests: tests/biometric-proof.test.mjs.

import crypto from 'node:crypto';

export const CHALLENGE_TTL_MS = 2 * 60 * 1000;
export const MAX_KEYS_PER_USER = 3;
// Adding a key when the account already has one needs a sign-in this recent.
export const FRESH_SIGN_IN_MS = 15 * 60 * 1000;
const VERSION = 'v1';

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/**
 * The server's challenge-signing secret. A dedicated BIOMETRIC_CHALLENGE_SECRET
 * when set; otherwise derived from the service-role key (server-only, already
 * set on Vercel), under its own label so it is never the key itself. Null when
 * neither exists: then no challenge is issued and risky actions are refused.
 */
export function challengeSecret(env = process.env) {
  if (env.BIOMETRIC_CHALLENGE_SECRET && String(env.BIOMETRIC_CHALLENGE_SECRET).length >= 32) {
    return Buffer.from(String(env.BIOMETRIC_CHALLENGE_SECRET), 'utf8');
  }
  if (env.SUPABASE_SERVICE_ROLE_KEY) {
    return crypto.createHmac('sha256', String(env.SUPABASE_SERVICE_ROLE_KEY)).update('qk-biometric-challenge-v1').digest();
  }
  return null;
}

/** The sentence the challenge is bound to: trimmed, spaces collapsed, lower case. */
export function normalizeSentence(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function sentenceHash(s) {
  return b64url(crypto.createHash('sha256').update(normalizeSentence(s), 'utf8').digest());
}

/**
 * The same sentence hash the challenge carries, for a question that must be
 * answered by the fingerprint for the SAME sentence (a voice delete records
 * it with its read-back). A hash, so no extra words of the person's are kept.
 */
export function sentenceKey(s) {
  return sentenceHash(s);
}

function mac(secret, data) {
  return b64url(crypto.createHmac('sha256', secret).update(data, 'utf8').digest());
}

/** A challenge for this user and this sentence. Returns null without a secret. */
export function issueChallenge({ userId, sentence, secret, now = Date.now(), ttlMs = CHALLENGE_TTL_MS }) {
  if (!secret || !userId) return null;
  const payload = b64url(JSON.stringify({
    u: String(userId),
    h: sentenceHash(sentence),
    n: b64url(crypto.randomBytes(16)),
    e: now + ttlMs,
  }));
  const body = VERSION + '.' + payload;
  return body + '.' + mac(secret, body);
}

/** Check the server's own challenge. { ok, reason, nonce }. */
export function readChallenge(token, { userId, sentence, secret, now = Date.now() }) {
  if (!secret) return { ok: false, reason: 'no_secret' };
  if (typeof token !== 'string' || token.length > 1024) return { ok: false, reason: 'malformed' };
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== VERSION) return { ok: false, reason: 'malformed' };
  const expect = mac(secret, parts[0] + '.' + parts[1]);
  const a = Buffer.from(expect), b = Buffer.from(parts[2]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'bad_challenge' };
  let p;
  try { p = JSON.parse(fromB64url(parts[1]).toString('utf8')); } catch { return { ok: false, reason: 'malformed' }; }
  if (!p || p.u !== String(userId)) return { ok: false, reason: 'other_user' };
  if (typeof p.e !== 'number' || now > p.e) return { ok: false, reason: 'expired' };
  if (p.h !== sentenceHash(sentence)) return { ok: false, reason: 'other_sentence' };
  if (typeof p.n !== 'string' || p.n.length < 16) return { ok: false, reason: 'malformed' };
  return { ok: true, nonce: p.n };
}

/**
 * Parse a phone's public key (base64 X.509 SubjectPublicKeyInfo, what
 * Android's PublicKey.getEncoded() gives). Only EC P-256 is accepted.
 * Returns { ok, keyId, spki } or { ok: false, reason }.
 */
export function parsePublicKey(spkiB64) {
  if (typeof spkiB64 !== 'string' || spkiB64.length < 40 || spkiB64.length > 1024) return { ok: false, reason: 'malformed' };
  try {
    const der = Buffer.from(spkiB64, 'base64');
    const key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ec') return { ok: false, reason: 'not_ec' };
    const curve = key.asymmetricKeyDetails && key.asymmetricKeyDetails.namedCurve;
    if (curve !== 'prime256v1') return { ok: false, reason: 'wrong_curve' };
    const spki = key.export({ format: 'der', type: 'spki' }).toString('base64');
    return { ok: true, spki, keyId: keyIdFor(spki) };
  } catch {
    return { ok: false, reason: 'malformed' };
  }
}

export function keyIdFor(spkiB64) {
  return crypto.createHash('sha256').update(Buffer.from(spkiB64, 'base64')).digest('hex').slice(0, 16);
}

/** ECDSA P-256 / SHA-256 signature (DER, as Android's SHA256withECDSA gives) over the challenge text. */
export function verifySignature({ spki, challenge, signatureB64 }) {
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' });
    const sig = Buffer.from(String(signatureB64 || ''), 'base64');
    if (sig.length < 8 || sig.length > 80) return false;
    return crypto.verify('sha256', Buffer.from(String(challenge), 'utf8'), key, sig);
  } catch {
    return false;
  }
}

/** The keys enrolled on this account (server-only app_metadata). Always an array. */
export function enrolledKeys(user) {
  const list = user && user.app_metadata && user.app_metadata.qk_biometric_keys;
  if (!Array.isArray(list)) return [];
  return list.filter((k) => k && typeof k.key_id === 'string' && typeof k.spki === 'string');
}

/**
 * The whole check. `seen(nonce)` must say whether this nonce was already
 * used (async, may hit the database). Returns { ok, reason, nonce?, keyId? }.
 */
export async function verifyBiometricProof({ proof, user, sentence, secret, now = Date.now(), seen }) {
  if (!proof || typeof proof !== 'object') return { ok: false, reason: 'missing' };
  const { challenge, signature, key_id: keyId } = proof;
  if (!challenge || !signature || !keyId) return { ok: false, reason: 'missing' };
  const c = readChallenge(challenge, { userId: user && user.id, sentence, secret, now });
  if (!c.ok) return c;
  const key = enrolledKeys(user).find((k) => k.key_id === keyId);
  if (!key) return { ok: false, reason: 'unknown_key' };
  if (!verifySignature({ spki: key.spki, challenge, signatureB64: signature })) return { ok: false, reason: 'bad_signature' };
  if (typeof seen === 'function') {
    let used;
    try { used = await seen(c.nonce); } catch { used = true; } // cannot check = treat as used
    if (used) return { ok: false, reason: 'replayed' };
  }
  return { ok: true, nonce: c.nonce, keyId };
}

/**
 * When the session's own sign-in happened, from the access token's `amr`
 * claim (Supabase puts one timestamp per sign-in method, in seconds). The
 * token was already verified by auth.getUser(); this only reads it. Null when
 * the token carries no such time.
 */
export function signInTimeMs(accessToken) {
  try {
    const part = String(accessToken || '').split('.')[1];
    if (!part) return null;
    const claims = JSON.parse(fromB64url(part).toString('utf8'));
    const amr = Array.isArray(claims.amr) ? claims.amr : [];
    const times = amr.map((a) => Number(a && a.timestamp)).filter((t) => Number.isFinite(t) && t > 0);
    if (!times.length) return null;
    return Math.max(...times) * 1000;
  } catch {
    return null;
  }
}

/**
 * May this session add `keyId` to the account?
 *   - already enrolled: yes (nothing changes)
 *   - the account has no key yet: yes (first phone)
 *   - otherwise: only with a sign-in in the last 15 minutes, so a stolen
 *     session token cannot quietly add its own key next to the owner's.
 */
export function enrolDecision({ existing, keyId, signInAtMs, now = Date.now() }) {
  const list = Array.isArray(existing) ? existing : [];
  if (list.some((k) => k.key_id === keyId)) return { allowed: true, reason: 'already_enrolled' };
  if (list.length === 0) return { allowed: true, reason: 'first_key' };
  if (signInAtMs != null && now - signInAtMs <= FRESH_SIGN_IN_MS && signInAtMs <= now + 60_000) {
    return { allowed: true, reason: 'fresh_sign_in' };
  }
  return { allowed: false, reason: 'needs_fresh_sign_in' };
}

/** The new list: this key added, newest last, at most MAX_KEYS_PER_USER (oldest dropped). */
export function withKey(existing, { keyId, spki, label, now = Date.now() }) {
  const list = (Array.isArray(existing) ? existing : []).filter((k) => k.key_id !== keyId);
  list.push({ key_id: keyId, spki, label: String(label || 'Android phone').slice(0, 60), added_at: new Date(now).toISOString() });
  return list.slice(-MAX_KEYS_PER_USER);
}
