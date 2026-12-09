// src/lib/plan-gate.js
// The plan rule every feature switch uses, as plain functions so it can be
// tested without a browser (master plan A4: paid Aaria looks open after an
// upgrade and lock again after a downgrade).
//
// Two things this fixes (4 Dec 2026):
//   1. A plan whose end date has passed counted as paid until the hourly
//      database job (expire_ended_plans) reset it - up to an hour of paid
//      features after the plan ended. Now an ended plan counts as Free at once.
//   2. The face on Aaria's panel stays on screen across pages, so it never
//      re-checked the plan: after paying, the extra looks stayed locked until
//      the app was closed and reopened. The plans page now announces a plan
//      change and every open switch checks again.

export const PLAN_CHANGED_EVENT = 'qk:plan-changed';

// The plan that counts right now.
export function effectiveTier(profile, now = Date.now()) {
  const tier = profile?.subscription_tier || 'free';
  if (tier === 'free') return 'free';
  const ends = profile?.subscription_expires_at ? Date.parse(profile.subscription_expires_at) : NaN;
  if (Number.isFinite(ends) && ends <= now) return 'free';
  return tier;
}

// OPEN or LOCKED for one feature. flags: Map(feature -> allowed plans), or
// null when the switch list could not be read (fail open, as before).
export function gateStatus(flags, featureName, profile, now = Date.now()) {
  if (!flags) return 'OPEN';
  if (!flags.has(featureName)) return 'OPEN';
  const allowed = flags.get(featureName) || [];
  return allowed.includes(effectiveTier(profile, now)) ? 'OPEN' : 'LOCKED';
}

// Called by the plans page after a payment or a code changes the plan.
export function announcePlanChange() {
  try { if (typeof window !== 'undefined') window.dispatchEvent(new Event(PLAN_CHANGED_EVENT)); } catch { /* never block */ }
}
