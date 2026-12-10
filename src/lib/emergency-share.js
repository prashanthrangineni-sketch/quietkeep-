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
 * this same Emergency screen in the QuietKeep app. Android opens the app
 * directly for this link even before quietkeep.com's app-link check has passed
 * (it names the app), and Chrome goes to the Play Store if the app is not
 * installed. Only ?sos=1 is passed on.
 */
export function openInAppLink(search) {
  const q = openedForSos(search) ? '?sos=1' : '';
  return `intent://quietkeep.com/emergency${q}#Intent;scheme=https;package=com.pranix.quietkeep;end`;
}

/** True in an Android browser, false inside the app and on other systems. */
export function showOpenInApp(userAgent, isNativeApp) {
  return !isNativeApp && /Android/i.test(String(userAgent || ''));
}
