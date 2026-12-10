// tests/biz-access.test.mjs — readiness item 8: hybrid access to the
// Business screens (free trial, free-period code, or paid plan), a friendly
// upgrade screen when none is on, and nothing ever deleted.
import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test_secret';

const { mockDb } = await import('./mock-supabase.mjs');
const A = await import('../src/lib/biz-access.js');
const ROUTE = await import('../src/app/api/business/access/route.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const NOW = Date.parse('2026-12-10T10:00:00Z');
const D = 24 * 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString();

// ── The rule ────────────────────────────────────────────────────────────────
{
  const trial = A.bizAccess({ trialEndsAt: iso(NOW + 10 * D) }, NOW);
  check('(a) a shop in its free trial gets the screens, with the days left', trial.allowed && trial.via === 'trial' && trial.daysLeft === 10);
  const code = A.bizAccess({ trialEndsAt: iso(NOW - D), ownerTier: 'business', ownerExpiresAt: iso(NOW + 20 * D), ownerCodeUntil: iso(NOW + 20 * D) }, NOW);
  check('(b) a free-period code gets the screens after the trial', code.allowed && code.via === 'code' && code.plan === 'business' && code.daysLeft === 20);
  const paid = A.bizAccess({ trialEndsAt: iso(NOW - D), ownerTier: 'business', ownerExpiresAt: iso(NOW + 25 * D) }, NOW);
  const team = A.bizAccess({ trialEndsAt: iso(NOW - D), ownerTier: 'growth', ownerExpiresAt: iso(NOW + 25 * D) }, NOW);
  check('(c) a paid Business (Rs 299) or Business Team (Rs 999) plan gets the screens', paid.allowed && paid.via === 'paid' && paid.plan === 'business'
    && team.allowed && team.via === 'paid' && team.plan === 'growth');
  const endless = A.bizAccess({ ownerTier: 'growth', ownerExpiresAt: null }, NOW);
  check('a plan with no end date counts', endless.allowed && endless.via === 'paid' && endless.endsAt === null);

  const ended = A.bizAccess({ trialEndsAt: iso(NOW - D) }, NOW);
  check('trial over and nothing else: the upgrade screen, saying the trial ended', !ended.allowed && ended.ended === 'trial');
  const codeEnded = A.bizAccess({ trialEndsAt: iso(NOW - 40 * D), ownerTier: 'business', ownerExpiresAt: iso(NOW - D), ownerCodeUntil: iso(NOW - D) }, NOW);
  check('code over: the upgrade screen says the free period ended', !codeEnded.allowed && codeEnded.ended === 'code');
  const paidEnded = A.bizAccess({ trialEndsAt: iso(NOW - 40 * D), ownerTier: 'business', ownerExpiresAt: iso(NOW - D) }, NOW);
  check('paid plan over: the upgrade screen says the plan ended', !paidEnded.allowed && paidEnded.ended === 'paid');
  const personal = A.bizAccess({ trialEndsAt: iso(NOW - D), ownerTier: 'plus', ownerExpiresAt: iso(NOW + 9 * D) }, NOW);
  const fam = A.bizAccess({ trialEndsAt: iso(NOW - D), ownerTier: 'family', ownerExpiresAt: null }, NOW);
  check('a Personal plan (Plus, Family) does not open the Business screens', !personal.allowed && !fam.allowed);
  const notYet = A.bizAccess({ trialKnown: false }, NOW);
  check('before the database update nobody is locked out', notYet.allowed && notYet.via === 'not_set_up');
  check('the trial is 30 days', A.TRIAL_DAYS === 30);

  check('staff, attendance, payroll and fleet screens ask for Business Team on the paid Rs 299 plan only',
    A.needsTeamPlan(paid, '/b/team') && A.needsTeamPlan(paid, '/b/payroll') && A.needsTeamPlan(paid, '/b/geo/live')
    && !A.needsTeamPlan(paid, '/b/inventory') && !A.needsTeamPlan(team, '/b/team') && !A.needsTeamPlan(trial, '/b/team')
    && !A.needsTeamPlan(code, '/b/team'));
  check('making a shop and joining one never wait on access', A.accessFree('/b/onboarding') && A.accessFree('/b/join') && A.accessFree('/b/join/x') && !A.accessFree('/b/dashboard'));
}

// ── The route ───────────────────────────────────────────────────────────────
const get = () => ROUTE.GET(new Request('http://localhost/api/business/access', { headers: { Authorization: 'Bearer t' } }));
function shop(extra = {}) {
  mockDb.reset();
  mockDb.tables.business_workspaces.push({ id: 'ws1', owner_user_id: 'u1', name: 'Sri Ram Kirana', created_at: '2026-01-01T00:00:00Z', ...extra });
  mockDb.tables.profiles = mockDb.tables.profiles || [];
}
{
  shop({ trial_ends_at: iso(Date.now() + 5 * D) });
  const r = await get(); const j = await r.json();
  check('the owner in a trial: allowed, trial, days left, is owner', r.status === 200 && j.allowed && j.via === 'trial' && j.daysLeft === 5 && j.is_owner === true, JSON.stringify(j));

  shop({ trial_ends_at: iso(Date.now() - D) });
  const e = await get(); const ej = await e.json();
  check('trial over: not allowed, and the shop and its data are untouched', e.status === 200 && !ej.allowed && ej.ended === 'trial'
    && mockDb.tables.business_workspaces.length === 1 && mockDb.tables.business_workspaces[0].name === 'Sri Ram Kirana', JSON.stringify(ej));

  shop({ trial_ends_at: iso(Date.now() - D) });
  mockDb.tables.profiles.push({ user_id: 'u1', subscription_tier: 'business', subscription_expires_at: iso(Date.now() + 30 * D), referral_premium_until: null });
  const p = await get(); const pj = await p.json();
  check('trial over but paid plan on: allowed', p.status === 200 && pj.allowed && pj.via === 'paid' && pj.plan === 'business', JSON.stringify(pj));

  shop(); // no trial column yet (migration not applied)
  const n = await get(); const nj = await n.json();
  check('before the database update: allowed (nobody locked out)', n.status === 200 && nj.allowed && nj.via === 'not_set_up', JSON.stringify(nj));

  // Staff follow the owner's plan.
  shop({ trial_ends_at: iso(Date.now() - D) });
  mockDb.tables.business_members.push({ id: 'm1', workspace_id: 'ws1', user_id: 'u2', status: 'active' });
  mockDb.mockUser = { id: 'u2', email: 'staff@example.com' };
  const s = await get(); const sj = await s.json();
  check('a staff member sees the shop\'s access (owner\'s trial ended), and is not the owner', s.status === 200 && !sj.allowed && sj.is_owner === false, JSON.stringify(sj));
  mockDb.mockUser = null;
  const u = await get();
  check('not signed in: 401', u.status === 401);
  mockDb.mockUser = { id: 'u1', email: 'owner@example.com' };
  shop({ trial_ends_at: iso(Date.now() + D) });
  mockDb.failQueries.add('profiles');
  const f = await get();
  mockDb.failQueries.clear();
  check('when the plan cannot be read the route says so (503), it does not guess', f.status === 503);
}

// ── The screens ─────────────────────────────────────────────────────────────
{
  const gate = fs.readFileSync('src/components/biz/BizAccessGate.jsx', 'utf8');
  const layout = fs.readFileSync('src/app/b/layout.jsx', 'utf8');
  check('every Business screen sits inside the access gate', /<BizAccessGate>\{children\}<\/BizAccessGate>/.test(layout));
  check('the gate only hides a screen on a clear "not allowed" from the server; an outage shows the screen',
    gate.includes("const next = json && typeof json.allowed === 'boolean' ? json : null;") && gate.includes('setAccess(next);')
    && gate.includes('if (free || !access) return <>{null}{children}</>;'));
  check('the upgrade screen says the data is safe, offers the plans and a code, in the shop language',
    gate.includes("t('safe')") && gate.includes("t('planSmall')") && gate.includes("t('planTeam')") && gate.includes("JSON.stringify({ code: c, app: 'business' })")
    && gate.includes("href=\"/subscription?app=business\""));
  check('staff are told to ask the owner (they cannot pay for the shop)', gate.includes("t('staffEnded')") && gate.includes("t('teamStaff')"));
  check('after a code or payment the screens open again without a restart', gate.includes('PLAN_CHANGED_EVENT') && gate.includes('announcePlanChange()'));
  check('the gate deletes and writes nothing', !/\.delete\(|\.update\(|\.insert\(|supabase\.from/.test(gate));
  for (const l of ['en', 'te', 'hi']) {
    const w = (await import(`../src/lib/biz-words/${l}.js`)).default.access;
    check(`the upgrade words exist in ${l}`, !!w && ['endedTrialTitle', 'endedCodeTitle', 'endedPaidTitle', 'safe', 'planSmall', 'planTeam', 'staffEnded', 'trialLeft'].every((k) => typeof w[k] === 'string' && w[k].length > 5)
      && w.trialLeft.includes('{n}'));
  }
  const mig = fs.readFileSync('supabase/migrations/20261210160000_business_access_trial.sql', 'utf8');
  check('the migration gives existing shops 30 days from go-live and new shops 30 days, and deletes nothing',
    /set trial_ends_at = greatest\(created_at, now\(\)\) \+ interval '30 days'/.test(mig) && /set default \(now\(\) \+ interval '30 days'\)/.test(mig)
    && !/\bdelete\b|\bdrop (table|column)\b|\btruncate\b/i.test(mig.replace(/--.*$/gm, ''))
    && !/\bdrop\b(?! trigger if exists business_workspaces_guard_trial)/i.test(mig.replace(/--.*$/gm, '')));
  check('nobody sets their own trial: the phone\'s date is replaced on a new shop and put back on a change',
    /current_user in \('authenticated', 'anon'\) or new\.trial_ends_at is null then\s+new\.trial_ends_at := now\(\) \+ interval '30 days'/.test(mig)
    && /elsif current_user in \('authenticated', 'anon'\) then\s+new\.trial_ends_at := old\.trial_ends_at/.test(mig)
    && /before insert or update on public\.business_workspaces/.test(mig));
  // The shop settings route takes only the listed shop details (src/lib/shop-details.js),
  // so a trial date sent by the phone is dropped.
  const { cleanShopDetails } = await import('../src/lib/shop-details.js');
  const sent = cleanShopDetails({ name: 'Sri Sai', trial_ends_at: '2099-01-01T00:00:00Z', plan: 'business' });
  const wsRoute = fs.readFileSync('src/app/api/business/workspace/route.js', 'utf8');
  check('...and the shop settings route drops a trial date sent by the phone', !sent.error && sent.fields && !('trial_ends_at' in sent.fields) && !('plan' in sent.fields) && /cleanShopDetails\(body\)/.test(wsRoute), JSON.stringify(sent));
  check('the access answer never rebuilds the screen (nothing typed is lost, nothing loads twice)',
    /if \(free \|\| !access\) return <>\{null\}\{children\}<\/>;/.test(gate) && /\{showNote && \([\s\S]*\)\}\s*\{children\}\s*<\/>/.test(gate));
  check('a code that is accepted but does not open the shop says so', /if \(!now \|\| !now\.allowed\) setMsg\(t\('codeNoEffect'\)\)/.test(gate));
  check('an owner on a personal plan gets a note instead of a code box that would not work', /access\.personal_plan \?/.test(gate));
  check('the upgrade screen has a way out (sign out)', /data-testid="access-sign-out"/.test(gate));
  for (const l of ['en', 'te', 'hi']) {
    const w = (await import(`../src/lib/biz-words/${l}.js`)).default.access;
    check(`the new upgrade words exist in ${l}`, ['codeLastDay', 'codeNoEffect', 'codePersonal', 'signOut'].every((k) => typeof w[k] === 'string' && w[k].length > 3));
  }
}

// ── Fixes from the independent check ───────────────────────────────────────
{
  // The hourly job sets an ended plan back to 'free' and keeps its end date.
  const jobbed = A.bizAccess({ trialEndsAt: iso(NOW - 40 * D), ownerTier: 'free', ownerExpiresAt: iso(NOW - 2 * D) }, NOW);
  check('a paid plan that ended (after the hourly job) says the plan ended, not the trial', !jobbed.allowed && jobbed.ended === 'paid', JSON.stringify(jobbed));
  const jobbedCode = A.bizAccess({ trialEndsAt: iso(NOW - 40 * D), ownerTier: 'free', ownerExpiresAt: iso(NOW - 2 * D), ownerCodeUntil: iso(NOW - 2 * D) }, NOW);
  check('...and an ended code still says the free period ended', jobbedCode.ended === 'code');
  const oldPlan = A.bizAccess({ trialEndsAt: iso(NOW - 1 * D), ownerTier: 'free', ownerExpiresAt: iso(NOW - 90 * D) }, NOW);
  check('a plan that ended before the trial: the trial is what ended last', oldPlan.ended === 'trial');
  check('a personal plan that is on blocks the Business code box; ended or free does not',
    A.personalPlanOn('plus', iso(NOW + D), NOW) && A.personalPlanOn('family', null, NOW) && !A.personalPlanOn('plus', iso(NOW - D), NOW)
    && !A.personalPlanOn('free', null, NOW) && !A.personalPlanOn('business', null, NOW));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
