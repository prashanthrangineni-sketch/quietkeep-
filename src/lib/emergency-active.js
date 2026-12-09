// Is a crash countdown ("Are you okay?") on screen right now?
//
// While one is, the app lock must not put the phone's fingerprint prompt over
// it: the rider has to be able to tap "I'm okay" (or "Send help now") at once.
// The lock screen itself is drawn UNDER the countdown (z-index 99990 vs 99999).

const active = new Set();

/** Mark a countdown as shown (on = true) or gone (on = false). */
export function setEmergencyCountdown(source, on) {
  if (on) active.add(String(source || 'countdown'));
  else active.delete(String(source || 'countdown'));
}

export function isEmergencyCountdownActive() {
  return active.size > 0;
}

/** Above the lock screens (99990) and everything else in the app. */
export const EMERGENCY_Z = 99999;
