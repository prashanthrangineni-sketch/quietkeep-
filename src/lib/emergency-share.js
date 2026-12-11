// The help message and share links of the Emergency screen. They need no
// sign-in and no internet beyond what the chosen app needs: help must never
// sit behind a login.

export const EMERGENCY_NUMBER = '112';

/** The SOS text, with the location when there is one. */
export function sosMessage(location) {
  if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)) {
    return 'EMERGENCY — I need help! (my location could not be found) — Sent from QuietKeep';
  }
  const maps = `https://maps.google.com/?q=${location.lat},${location.lng}`;
  const acc = Number.isFinite(location.acc) ? ` (accuracy ~${location.acc}m)` : '';
  return `EMERGENCY — I need help! My location: ${maps}${acc} — Sent from QuietKeep`;
}

/**
 * Links that open WhatsApp or the SMS app with the message filled in. With
 * no phone number the person picks who to send it to in that app.
 */
export function shareLinks(location, phone = '') {
  const text = encodeURIComponent(sosMessage(location));
  const digits = String(phone || '').replace(/\D/g, '');
  return {
    whatsapp: digits ? `https://wa.me/${digits}?text=${text}` : `https://wa.me/?text=${text}`,
    sms: `sms:${String(phone || '').trim()}?body=${text}`,
    call: `tel:${EMERGENCY_NUMBER}`,
  };
}

/** Did this page open from an SOS (…/emergency?sos=1)? */
export function openedForSos(search) {
  try { return new URLSearchParams(search || '').get('sos') === '1'; } catch { return false; }
}

/**
 * In an Android browser (the QuietKeep app is not open), the link that opens
 * this same Emergency screen in the QuietKeep app. It names the app, so
 * Android hands it to the app directly whenever the app is installed and
 * claims this address (AndroidManifest.xml), even before the site's app-link
 * check has passed. It uses the site's main address (SITE_HOST), the host
 * that serves pages without a redirect; the App Link in AndroidManifest.xml
 * names the same host (tests/sos-app-links.test.mjs keeps them in step).
 *
 * When the app is not on the phone (or is an older build that does not claim
 * the address yet), Chrome opens the fallback instead: this same page with
 * ?noapp=1, which says so and keeps every SOS button working in the browser.
 * Only ?sos=1 is passed on.
 */
// Today www.quietkeep.com redirects to quietkeep.com (Vercel domain
// setting), so the bare host is the main one. If that setting is ever
// flipped, change this AND the host in AndroidManifest.xml together.
export const SITE_HOST = 'quietkeep.com';

export function openInAppLink(search) {
  const sos = openedForSos(search);
  const q = sos ? '?sos=1' : '';
  const fallback = `https://${SITE_HOST}/emergency?${sos ? 'sos=1&' : ''}noapp=1`;
  return `intent://${SITE_HOST}/emergency${q}#Intent;scheme=https;package=com.pranix.quietkeep;S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
}

/** Did the "Open in app" link come back to the browser (?noapp=1)? */
export function appDidNotOpen(search) {
  try { return new URLSearchParams(search || '').get('noapp') === '1'; } catch { return false; }
}

/** True in an Android browser, false inside the app and on other systems. */
export function showOpenInApp(userAgent, isNativeApp) {
  return !isNativeApp && /Android/i.test(String(userAgent || ''));
}
