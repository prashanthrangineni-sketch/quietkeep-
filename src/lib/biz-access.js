// src/lib/biz-access.js — who may use the Business screens (readiness item 8).
//
// FOUNDER DECISION (10 Dec 2026): HYBRID. A shop gets the Business screens
// through any ONE of:
//   (a) a self-serve free trial: every shop gets TRIAL_DAYS from the day it
//       is made (shops that already existed get TRIAL_DAYS from the day this
//       went live: migration 20261210160000);
//   (b) a free-period code from our team during onboarding (the existing,
//       founder-approved /api/referral code flow, used with app=business);
//   (c) a paid Business plan: Rs 299 (one small shop, tier 'business') or
//       Rs 999 (with staff or a fleet, tier 'growth').
// When the trial or code ends the screens show a friendly upgrade screen.
// NOTHING IS EVER DELETED: this only decides what is shown.
//
// The shop's access follows its OWNER's plan, so staff are covered by the
// owner's trial, code or plan.

export const TRIAL_DAYS = 30;
export const BUSINESS_TIERS = ['business', 'growth'];
// Screens for a business with staff or a fleet: on the Rs 299 paid plan they
// ask for Business Team (Rs 999). A trial or a code opens everything.
export const TEAM_SCREENS = ['/b/team', '/b/attendance', '/b/payroll', '/b/geo'];
const DAY = 24 * 60 * 60 * 1000;

const time = (v) => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };

/**
 * @param {{ trialEndsAt?: string|null, trialKnown?: boolean,
 *           ownerTier?: string|null, ownerExpiresAt?: string|null, ownerCodeUntil?: string|null }} s
 * trialKnown false: the trial date is not in the database yet (migration not
 * applied), so nobody is locked out.
 * @returns {{ allowed: boolean, via: 'paid'|'code'|'trial'|'not_set_up'|'ended',
 *             plan: string|null, endsAt: string|null, daysLeft: number|null,
 *             ended: null|'trial'|'code'|'paid' }}
 */
export function bizAccess(s = {}, now = Date.now()) {
  const tier = s.ownerTier || 'free';
  const planEnds = time(s.ownerExpiresAt);
  const codeUntil = time(s.ownerCodeUntil);
  const planOn = BUSINESS_TIERS.includes(tier) && (planEnds === null || planEnds > now);
  // A code writes the same end date to referral_premium_until; a payment does not.
  const byCode = planOn && planEnds !== null && codeUntil !== null && Math.abs(codeUntil - planEnds) < 60 * 1000;
  const days = (t) => (t === null ? null : Math.max(0, Math.ceil((t - now) / DAY)));

  if (planOn) {
    return { allowed: true, via: byCode ? 'code' : 'paid', plan: tier, endsAt: planEnds === null ? null : new Date(planEnds).toISOString(), daysLeft: days(planEnds), ended: null };
  }
  const trialEnds = time(s.trialEndsAt);
  if (s.trialKnown === false) {
    return { allowed: true, via: 'not_set_up', plan: null, endsAt: null, daysLeft: null, ended: null };
  }
  if (trialEnds !== null && trialEnds > now) {
    return { allowed: true, via: 'trial', plan: null, endsAt: new Date(trialEnds).toISOString(), daysLeft: days(trialEnds), ended: null };
  }
  // Nothing current. Say what ended last, so the screen can say it plainly.
  // The hourly expiry job sets an ended plan's tier back to 'free' but keeps
  // its end date, so the dates decide, not the tier.
  let ended = 'trial';
  const after = (t) => t !== null && t <= now && (trialEnds === null || t > trialEnds);
  if (planEnds !== null && codeUntil !== null && Math.abs(codeUntil - planEnds) < 60 * 1000 && after(planEnds)) ended = 'code';
  else if (after(planEnds)) ended = 'paid';
  else if (after(codeUntil)) ended = 'code';
  return { allowed: false, via: 'ended', plan: null, endsAt: null, daysLeft: 0, ended };
}

// Personal plans: a Business code cannot be added on top of one that is on
// (the code adds its days to the personal plan, and the shop stays locked).
export const PERSONAL_PAID_TIERS = ['plus', 'family', 'pro'];
export function personalPlanOn(tier, expiresAt, now = Date.now()) {
  if (!PERSONAL_PAID_TIERS.includes(tier || '')) return false;
  const ends = time(expiresAt);
  return ends === null || ends > now;
}

/** Whether a screen asks for Business Team on this access (Rs 299 paid plan only). */
export function needsTeamPlan(access, pathname) {
  if (!access || !access.allowed || access.via !== 'paid' || access.plan !== 'business') return false;
  return TEAM_SCREENS.some((p) => pathname === p || String(pathname || '').startsWith(`${p}/`));
}

/** Screens that never wait on access: making a shop and joining one. */
export function accessFree(pathname) {
  return ['/b/onboarding', '/b/join'].some((p) => pathname === p || String(pathname || '').startsWith(`${p}/`));
}
