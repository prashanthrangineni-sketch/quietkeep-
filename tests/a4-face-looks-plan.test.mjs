// Master plan A4: paid Aaria looks open after an upgrade and lock again after
// a downgrade. Walks one person through free -> Plus -> cancelled, and
// Plus -> plan end date passed, using the same rule the app uses.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { gateStatus, effectiveTier, PLAN_CHANGED_EVENT } = await import('../src/lib/plan-gate.js');
const { allowedFace, ALL_LOOKS_FEATURE, isPaidLook } = await import('../src/lib/avatar/face-pref.js');

let n = 0; const t = (name, fn) => { fn(); n++; };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// The row the migration adds.
const mig = read('supabase/migrations/20261204121000_aaria_face_paid_looks.sql');
const tiers = mig.match(/array\[([^\]]+)\]/)[1].split(',').map((s) => s.trim().replace(/'/g, ''));
const flags = new Map([[ALL_LOOKS_FEATURE, tiers]]);
const NOW = Date.parse('2026-12-04T10:00:00Z');
const day = 86400000;
const wanted = { style: 'realistic', who: 'man', look: 'man-4' };
const shown = (profile) => allowedFace(wanted, gateStatus(flags, ALL_LOOKS_FEATURE, profile, NOW) !== 'LOCKED').look;

t('the paid look really is a paid look', () => assert.equal(isPaidLook('realistic', 'man', 'man-4'), true));
t('free plan: locked, shows Look 1', () => {
  assert.equal(gateStatus(flags, ALL_LOOKS_FEATURE, { subscription_tier: 'free' }, NOW), 'LOCKED');
  assert.equal(shown({ subscription_tier: 'free' }), 'man-1');
});
t('after upgrading to Plus: open, shows the chosen look', () => {
  const plus = { subscription_tier: 'plus', subscription_expires_at: new Date(NOW + 30 * day).toISOString() };
  assert.equal(gateStatus(flags, ALL_LOOKS_FEATURE, plus, NOW), 'OPEN');
  assert.equal(shown(plus), 'man-4');
});
t('every paid plan opens it, as the payment check names them', () => {
  const verify = read('src/app/api/razorpay/verify/route.js');
  const paid = [...new Set([...verify.matchAll(/tier: '([a-z]+)'/g)].map((m) => m[1]))];
  assert.ok(paid.length >= 4);
  for (const tier of paid) assert.equal(gateStatus(flags, ALL_LOOKS_FEATURE, { subscription_tier: tier }, NOW), 'OPEN', tier);
});
t('after cancelling (plan set back to Free): locked again, back to Look 1', () => {
  assert.equal(shown({ subscription_tier: 'free', subscription_expires_at: new Date(NOW + 10 * day).toISOString() }), 'man-1');
});
t('after the plan end date passes: locked at once, not an hour later', () => {
  const ended = { subscription_tier: 'plus', subscription_expires_at: new Date(NOW - 60000).toISOString() };
  assert.equal(effectiveTier(ended, NOW), 'free');
  assert.equal(gateStatus(flags, ALL_LOOKS_FEATURE, ended, NOW), 'LOCKED');
  assert.equal(shown(ended), 'man-1');
});
t('a plan with no end date (code or lifetime) stays open', () => {
  assert.equal(gateStatus(flags, ALL_LOOKS_FEATURE, { subscription_tier: 'family', subscription_expires_at: null }, NOW), 'OPEN');
});
t('without the row everyone gets every look - why the migration is needed', () => {
  assert.equal(gateStatus(new Map(), ALL_LOOKS_FEATURE, { subscription_tier: 'free' }, NOW), 'OPEN');
  assert.match(mig, /'aaria_face_all_looks'/);
  assert.match(mig, /on conflict \(feature_name\) do update/);
  assert.ok(!tiers.includes('free'));
});
t('switches on screen check again when the plan changes or the app comes back', () => {
  const hook = read('src/lib/hooks/useFeatureGate.js');
  assert.match(hook, /addEventListener\(PLAN_CHANGED_EVENT, bump\)/);
  assert.match(hook, /visibilitychange/);
  assert.match(hook, /\[authLoading, user, featureName, recheck\]/);
  assert.match(hook, /select\('subscription_tier, subscription_expires_at'\)/);
  assert.match(hook, /gateStatus\(flags, featureName, profile\)/);
  const sub = read('src/app/subscription/page.jsx');
  assert.match(sub, /setPlanEnds\([^)]*\);\s*setLoading\(false\);[\s\S]{0,120}announcePlanChange\(\);/);
  assert.equal(PLAN_CHANGED_EVENT, 'qk:plan-changed');
});
t('the face panel and the stage use the shared switch', () => {
  for (const f of ['src/components/avatar/AariaLiveFace.jsx', 'src/app/aaria-stage/page.jsx']) {
    assert.match(read(f), /useFeatureGate\(ALL_LOOKS_FEATURE\)/);
  }
});
console.log(`a4-face-looks-plan: ${n} passed`);
