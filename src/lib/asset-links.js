// src/lib/asset-links.js — the Digital Asset Links statement for quietkeep.com.
//
// WHY: Android opens https://quietkeep.com/emergency straight in the QuietKeep
// app (the SOS screen, signed in or not) only when quietkeep.com says, in
// /.well-known/assetlinks.json, which signing keys the app is signed with.
// Without it the link opens the website in the browser.
//
// The fingerprints are not secret, but they must be the real ones: the Google
// Play app-signing key and the upload key (Play Console -> Test and release ->
// App integrity -> App signing). They come from the environment variable
// ANDROID_APP_CERT_SHA256 (comma-separated "AB:CD:..." SHA-256 values). With
// none set the route answers 404 instead of publishing made-up keys.

export const APP_PACKAGES = ['com.pranix.quietkeep', 'com.pranix.quietkeep.business'];

const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/** The valid fingerprints in the variable, upper case, without repeats. */
export function parseFingerprints(raw) {
  if (typeof raw !== 'string') return [];
  const out = [];
  for (const part of raw.split(/[,\s]+/)) {
    const f = part.trim().toUpperCase();
    if (FINGERPRINT.test(f) && !out.includes(f)) out.push(f);
  }
  return out;
}

/** The assetlinks.json body, or null when no valid fingerprint is set. */
export function assetLinks(raw) {
  const fingerprints = parseFingerprints(raw);
  if (!fingerprints.length) return null;
  return APP_PACKAGES.map((pkg) => ({
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fingerprints },
  }));
}
