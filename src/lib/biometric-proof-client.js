// src/lib/biometric-proof-client.js - the app side of the fingerprint proof (item 3.6).
//
// When /api/voice/capture answers needs_biometric it sends a challenge. This
// asks the phone's BiometricProof plugin to show the fingerprint prompt and
// sign that challenge with its hardware key (enrolling the key first if this
// account does not know it yet), and returns the proof to send back. The
// server checks it (src/lib/biometric-proof.js). No proof, no action.

const LINES = {
  // The website (or any browser): there is no fingerprint reader the server
  // can trust there, and no server-checked passcode exists to fall back on,
  // so a fingerprint-level action is refused, never done (founder decision,
  // 9 Dec 2026: paying, sharing location, deleting).
  app_only: {
    en: 'This needs your fingerprint, which works only in the QuietKeep phone app. Nothing was done.',
    hi: 'इसके लिए आपका फ़िंगरप्रिंट चाहिए, जो सिर्फ़ QuietKeep फ़ोन ऐप में काम करता है। कुछ नहीं किया गया।',
    te: 'దీనికి మీ వేలిముద్ర కావాలి, అది QuietKeep ఫోన్ యాప్‌లో మాత్రమే పనిచేస్తుంది. ఏమీ చేయలేదు.',
  },
  update_app: {
    en: 'Fingerprint confirmation needs the latest QuietKeep app. Please update it from the Play Store.',
    hi: 'फ़िंगरप्रिंट से पुष्टि के लिए QuietKeep का नया ऐप चाहिए। कृपया Play Store से अपडेट करें।',
    te: 'వేలిముద్రతో నిర్ధారణకు QuietKeep కొత్త యాప్ అవసరం. దయచేసి Play Store నుండి అప్‌డేట్ చేయండి.',
  },
  no_strong_biometric: {
    en: 'This needs a fingerprint set up on this phone. Add one in your phone settings and try again.',
    hi: 'इसके लिए इस फ़ोन पर फ़िंगरप्रिंट सेट होना चाहिए। फ़ोन की सेटिंग में जोड़ें और फिर कोशिश करें।',
    te: 'దీనికి ఈ ఫోన్‌లో వేలిముద్ర సెట్ చేయాలి. ఫోన్ సెట్టింగ్స్‌లో జోడించి మళ్లీ ప్రయత్నించండి.',
  },
  sign_in_again: {
    en: 'For your safety, sign in again to use fingerprint confirmation on this phone.',
    hi: 'आपकी सुरक्षा के लिए, इस फ़ोन पर फ़िंगरप्रिंट पुष्टि के लिए फिर से साइन इन करें।',
    te: 'మీ భద్రత కోసం, ఈ ఫోన్‌లో వేలిముద్ర నిర్ధారణకు మళ్లీ సైన్ ఇన్ చేయండి.',
  },
};

/** A spoken line for a failure, or null when the plain "Cancelled" line fits. */
export function proofFailureLine(reason, lang = 'en') {
  const l = String(lang || 'en').toLowerCase().slice(0, 2);
  const set = LINES[reason];
  return set ? (set[l] || set.en) : null;
}

function plugin() {
  if (typeof window === 'undefined') return null;
  const p = window.Capacitor?.Plugins?.BiometricProof;
  return p && typeof p.sign === 'function' ? p : null;
}

/** Running inside the QuietKeep phone app (not a browser)? */
function inPhoneApp() {
  try {
    return typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

/**
 * @param {object} o
 *   challenge   from the server's needs_biometric reply
 *   keyIds      biometric_key_ids from the same reply
 *   reason      the prompt's title ("Confirm with fingerprint: ...")
 *   accessToken for enrolment
 *   fetchImpl   injectable for tests
 * @returns {Promise<{ok: true, proof: object} | {ok: false, reason: string}>}
 */
export async function confirmWithDeviceKey({ challenge, keyIds = [], reason, accessToken, fetchImpl } = {}) {
  const P = plugin();
  // No plugin: a browser has no fingerprint at all; an older app build has
  // no fingerprint proof yet. Either way nothing is done.
  if (!P) return { ok: false, reason: inPhoneApp() ? 'update_app' : 'app_only' };
  if (!challenge) return { ok: false, reason: 'no_challenge' };
  const doFetch = fetchImpl || fetch;
  try {
    const st = await P.status();
    if (!st?.available) return { ok: false, reason: 'no_strong_biometric' };

    let keyId = st.hasKey ? st.keyId : null;
    if (!keyId || !Array.isArray(keyIds) || !keyIds.includes(keyId)) {
      const en = await P.enroll();
      if (!en?.publicKey) return { ok: false, reason: 'enroll_failed' };
      const r = await doFetch('/api/voice/biometric-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken || ''}` },
        body: JSON.stringify({ public_key: en.publicKey, label: 'Android phone' }),
      });
      if (r.status === 403) return { ok: false, reason: 'sign_in_again' };
      if (!r.ok) return { ok: false, reason: 'enroll_failed' };
      keyId = en.keyId;
    }

    const s = await P.sign({ challenge, reason: reason || 'Confirm with fingerprint' });
    if (!s?.success || !s.signature) return { ok: false, reason: s?.reason || 'cancelled' };
    return { ok: true, proof: { challenge, signature: s.signature, key_id: s.keyId || keyId } };
  } catch {
    return { ok: false, reason: 'cancelled' };
  }
}
