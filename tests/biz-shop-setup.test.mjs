// tests/biz-shop-setup.test.mjs
// Shop set-up through the server, readiness item 7 (10 Dec 2026).
// Before: the Shop details screen wrote business_workspaces straight from the
// phone (any column, plan included), and a new shop's owner row could fail
// silently. Runs the real routes against tests/mock-supabase.mjs.

import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test_secret';

const { mockDb } = await import('./mock-supabase.mjs');
const { cleanShopDetails } = await import('../src/lib/shop-details.js');
const WS = await import('../src/app/api/business/workspace/route.js');
const CREATE = await import('../src/app/api/business/workspace/create/route.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const req = (url, body) => new Request(`http://localhost${url}`, {
  method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const shop = (id = 'ws1') => mockDb.tables.business_workspaces.find(w => w.id === id);
function fresh() {
  mockDb.reset();
  mockDb.tables.business_workspaces.push(
    { id: 'ws1', owner_user_id: 'u1', name: 'Sri Ram Stores', plan: 'free', accuracy_score: 80, lat: 17.4, lng: 78.5, location_set_at: '2026-11-01T00:00:00Z', show_on_cart2save: false, created_at: '2026-01-01T00:00:00Z' },
    { id: 'ws2', owner_user_id: 'u9', name: 'Other Shop', plan: 'free', created_at: '2026-01-02T00:00:00Z' },
  );
}

// ── The allowed details ─────────────────────────────────────────────────────
{
  const ok = cleanShopDetails({ name: '  Sri  Ram ', gstin: '36abcde1234f1z5', upi_id: ' SriRam@OKAXIS ', lat: '17.5', lng: 78.4, plan: 'pro', owner_user_id: 'x', accuracy_score: 100, id: 'ws2', slug: 'x' });
  check('details are cleaned (spaces, GSTIN in capitals, UPI ID in small letters)', ok.fields?.name === 'Sri Ram'
    && ok.fields.gstin === '36ABCDE1234F1Z5' && ok.fields.upi_id === 'sriram@okaxis' && ok.fields.lat === 17.5, JSON.stringify(ok));
  check('plan, owner, id, accuracy score and slug are never taken from the phone',
    !['plan', 'owner_user_id', 'accuracy_score', 'id', 'slug'].some(k => k in ok.fields), JSON.stringify(ok.fields));
  check('a new shop needs a name', !!cleanShopDetails({ phone: '9' }, { creating: true }).error && !!cleanShopDetails({ name: '  ' }).error);
  check('a wrong GSTIN is refused', !!cleanShopDetails({ gstin: '1234' }).error);
  check('a wrong UPI ID is refused', !!cleanShopDetails({ upi_id: 'no at sign' }).error);
  check('a location off the map, or only half of one, is refused', !!cleanShopDetails({ lat: 95, lng: 1 }).error
    && !!cleanShopDetails({ lat: 17, lng: null }).error && !!cleanShopDetails({ lat: '0x10', lng: 1 }).error);
  check('a name that is not text is refused', !!cleanShopDetails({ name: { a: 1 } }).error);
  check('empty GSTIN / UPI ID clear them', cleanShopDetails({ gstin: '', upi_id: '' }).fields?.gstin === null
    && cleanShopDetails({ upi_id: null }).fields?.upi_id === null);
}

// ── Editing goes through the checked server path ────────────────────────────
{
  fresh();
  const r = await WS.POST(req('/api/business/workspace', { name: 'Sri Ram Kirana', upi_id: 'SriRam@okaxis', plan: 'pro', accuracy_score: 100, owner_user_id: 'u9', id: 'ws2', lat: 17.4, lng: 78.5 }));
  const s = shop();
  check('the owner can change the shop details', r.status === 200 && s.name === 'Sri Ram Kirana' && s.upi_id === 'sriram@okaxis', `${r.status} ${JSON.stringify(s)}`);
  check('...but not the plan, the owner or the accuracy score', s.plan === 'free' && s.owner_user_id === 'u1' && s.accuracy_score === 80);
  check('...and never another shop', shop('ws2').name === 'Other Shop' && mockDb.tables.business_workspaces.length === 2);
  check('the location time stays when the place did not change', s.location_set_at === '2026-11-01T00:00:00Z', s.location_set_at);
  await WS.POST(req('/api/business/workspace', { lat: 17.41, lng: 78.5 }));
  check('...and is renewed when the place changed', shop().location_set_at !== '2026-11-01T00:00:00Z');
  const bad = await WS.POST(req('/api/business/workspace', { upi_id: 'bad id' }));
  check('a wrong UPI ID is refused (400) and nothing changes', bad.status === 400 && shop().upi_id === 'sriram@okaxis', `${bad.status}`);
  const empty = await WS.POST(req('/api/business/workspace', { name: '' }));
  check('the shop name cannot be wiped', empty.status === 400 && shop().name === 'Sri Ram Kirana');
  mockDb.rpcHandlers.check_biz_permission = () => ({ data: false, error: null });
  const denied = await WS.POST(req('/api/business/workspace', { name: 'X' }));
  check('without "settings edit" permission it is refused', denied.status === 403 && shop().name === 'Sri Ram Kirana', `${denied.status}`);
  mockDb.rpcHandlers = {};
  mockDb.failQueries.add('business_workspaces');
  const broken = await WS.POST(req('/api/business/workspace', { name: 'Y' }));
  mockDb.failQueries.clear();
  check('a database failure is reported, not "saved"', broken.status >= 400, `${broken.status}`);
  const langs = await WS.POST(req('/api/business/workspace', { customer_languages: ['te', 'en', 'TE'] }));
  check('customer languages are saved through the same path, cleaned', langs.status === 200
    && JSON.stringify(shop().customer_languages) === '["te","en"]', JSON.stringify(shop().customer_languages));
  const unknown = await WS.POST(req('/api/business/workspace', { customer_languages: ['te', 'xx'] }));
  check('an unknown language code is refused with 400 and nothing changes', unknown.status === 400
    && JSON.stringify(shop().customer_languages) === '["te","en"]', `${unknown.status}`);
}

// ── Creating a shop ─────────────────────────────────────────────────────────
{
  mockDb.reset();
  const r = await CREATE.POST(req('/api/business/workspace/create', { name: 'Lakshmi Tiffins', business_type: 'restaurant', upi_id: 'lt@ybl', plan: 'pro', owner_user_id: 'u9' }));
  const j = await r.json();
  const ws = mockDb.tables.business_workspaces[0];
  check('a new shop is made with the signed-in person as owner', r.status === 200 && j.created && ws?.owner_user_id === 'u1'
    && ws.name === 'Lakshmi Tiffins' && !('plan' in ws), `${r.status} ${JSON.stringify(ws)}`);
  const m = mockDb.tables.business_members[0];
  check('...with its owner staff row (active owner)', m?.workspace_id === ws.id && m.user_id === 'u1' && m.role === 'owner'
    && m.access_role === 'owner' && m.status === 'active', JSON.stringify(m));
  const again = await CREATE.POST(req('/api/business/workspace/create', { name: 'Lakshmi Tiffins' }));
  const aj = await again.json();
  check('asking again (double tap) gives the same shop, not a second one', again.status === 200 && aj.existing
    && aj.data.id === ws.id && mockDb.tables.business_workspaces.length === 1 && mockDb.tables.business_members.length === 1);

  mockDb.reset();
  mockDb.failInserts.add('business_members');
  const f = await CREATE.POST(req('/api/business/workspace/create', { name: 'Shop Two' }));
  mockDb.failInserts.clear();
  check('if the owner row cannot be made, the shop is removed again and it says so', f.status === 500
    && mockDb.tables.business_workspaces.length === 0, `${f.status} ${mockDb.tables.business_workspaces.length}`);

  mockDb.reset();
  const noName = await CREATE.POST(req('/api/business/workspace/create', { phone: '98' }));
  check('a shop without a name is refused', noName.status === 400 && mockDb.tables.business_workspaces.length === 0);

  mockDb.reset();
  mockDb.mockUser = null;
  const anon = await CREATE.POST(req('/api/business/workspace/create', { name: 'X' }));
  check('without signing in it is refused (401)', anon.status === 401 && mockDb.tables.business_workspaces.length === 0, `${anon.status}`);
  mockDb.reset();
}

// ── The screens no longer write the shop themselves ─────────────────────────
{
  const page = fs.readFileSync('src/app/b/onboarding/page.jsx', 'utf8');
  check('Shop details no longer writes business_workspaces from the phone',
    !/from\('business_workspaces'\)\s*\.(insert|update|upsert)/.test(page));
  check('Shop details no longer makes the owner staff row from the phone', !/from\('business_members'\)\s*\.insert/.test(page));
  check('editing and creating go to the server, and a failure is shown',
    page.includes("saveShop('/api/business/workspace', updateBody)") && page.includes("saveShop('/api/business/workspace/create'")
    && page.includes("t('failedWhy'") && /if \(res\.ok && json\?\.data\) return json;/.test(page));
  check('a new-shop save that finds the person already has a shop says so (not "ready")',
    page.includes("if (made.existing) {") && page.includes("t('alreadyHaveShop'"));
  const nav = fs.readFileSync('src/components/biz/BizNavbar.jsx', 'utf8');
  check('the navbar no longer writes staff rows from the phone; the server makes a missing owner row',
    !/from\('business_members'\)\s*\.insert/.test(nav) && nav.includes("fetch('/api/business/workspace/owner-row'"));
  const lang = fs.readFileSync('src/components/biz/BizLanguageSettings.jsx', 'utf8');
  check('the customer-language switch saves through the server', lang.includes('saveCustomerLangsViaServer(accessToken, next)'));
  const sql = fs.readFileSync('supabase/migrations/20261210140000_business_shop_details_server_only.sql', 'utf8');
  check('the database step takes away direct shop writes from signed-in users',
    /revoke insert, update on public\.business_workspaces from anon, authenticated;/.test(sql));
}


// ── Second round: fixes from the independent check ─────────────────────────
{
  const { tenDigitPhone } = await import('../src/lib/shop-details.js');
  check('half a location is refused, even when only one side is sent', !!cleanShopDetails({ lat: null }).error
    && !!cleanShopDetails({ lng: '' }).error && !!cleanShopDetails({ lat: 17 }).error && !cleanShopDetails({ lat: null, lng: null }).error);
  check('phone numbers starting with 91 keep their digits', tenDigitPhone('9123456789') === '9123456789'
    && tenDigitPhone('+91 98765 43210') === '9876543210' && tenDigitPhone('919876543210') === '9876543210' && tenDigitPhone('') === null);
  check('PAN is checked, logo must be an https link, GSTIN must be text',
    !!cleanShopDetails({ pan: '123' }).error && cleanShopDetails({ pan: 'abcde1234f' }).fields?.pan === 'ABCDE1234F'
    && !!cleanShopDetails({ logo_url: 'javascript:alert(1)' }).error && !!cleanShopDetails({ gstin: 123456789012345 }).error);
  check('garbage customer languages are refused, not saved as English', !!cleanShopDetails({ customer_languages: 'te' }).error
    && !!cleanShopDetails({ customer_languages: null }).error && !!cleanShopDetails({ customer_languages: [5] }).error);

  fresh();
  const shopBefore = { ...shop() };
  const half = await WS.POST(req('/api/business/workspace', { lat: null }));
  check('the edit route refuses half a location and changes nothing', half.status === 400 && shop().lat === shopBefore.lat && shop().lng === shopBefore.lng);

  mockDb.reset();
  const r = await CREATE.POST(req('/api/business/workspace/create', { name: 'S', phone: '9123456789' }));
  check('a new owner\'s staff phone starting with 91 is kept whole', r.status === 200 && mockDb.tables.business_members[0].phone === '9123456789', mockDb.tables.business_members[0]?.phone);

  // Two taps at once while the owner row fails: nobody is told "created".
  mockDb.reset();
  mockDb.failInserts.add('business_members');
  const [x, y] = await Promise.all([
    CREATE.POST(req('/api/business/workspace/create', { name: 'Twin' })),
    CREATE.POST(req('/api/business/workspace/create', { name: 'Twin' })),
  ]);
  mockDb.failInserts.clear();
  check('two taps at once when the shop cannot be set up: neither says it worked', x.status === 500 && y.status === 500
    && mockDb.tables.business_workspaces.length === 0, `${x.status} ${y.status} ${mockDb.tables.business_workspaces.length}`);
  check('...and no owner rows were left behind', mockDb.tables.business_members.length === 0);

  // Owner-row repair through the server.
  const OWN = await import('../src/app/api/business/workspace/owner-row/route.js');
  mockDb.reset();
  mockDb.tables.business_workspaces.push({ id: 'old', owner_user_id: 'u1', name: 'Old Shop', created_at: '2026-03-23T00:00:00Z' });
  const o1 = await OWN.POST(req('/api/business/workspace/owner-row', {}));
  const o2 = await OWN.POST(req('/api/business/workspace/owner-row', {}));
  check('an old shop without an owner row gets one from the server, once', o1.status === 200 && o2.status === 200
    && mockDb.tables.business_members.length === 1 && mockDb.tables.business_members[0].role === 'owner'
    && mockDb.tables.business_members[0].workspace_id === 'old');
  mockDb.reset();
  const none = await OWN.POST(req('/api/business/workspace/owner-row', {}));
  check('someone with no shop gets 404 and nothing is written', none.status === 404 && mockDb.tables.business_members.length === 0);
  // An older shop found by a repeat create gets its owner row repaired.
  mockDb.reset();
  mockDb.tables.business_workspaces.push({ id: 'old', owner_user_id: 'u1', name: 'Old Shop', created_at: '2026-03-23T00:00:00Z' });
  const rep = await CREATE.POST(req('/api/business/workspace/create', { name: 'Old Shop' }));
  check('a repeat create for an old shop answers "existing" and repairs its owner row', rep.status === 200
    && (await rep.json()).existing && mockDb.tables.business_members.length === 1);
}

// ── Third round: fixes from the independent re-check ───────────────────────
{
  const { ensureOwnerRow } = await import('../src/lib/shop-details.js');
  check('unknown customer languages are refused, not dropped or turned into English',
    !!cleanShopDetails({ customer_languages: ['xx'] }).error && !!cleanShopDetails({ customer_languages: ['fr', 'de'] }).error
    && !!cleanShopDetails({ customer_languages: ['te', 'klingon'] }).error
    && JSON.stringify(cleanShopDetails({ customer_languages: ['te', 'hi', 'en'] }).fields?.customer_languages) === '["te","hi","en"]');
  check('a PAN typed with a space is accepted once the space is removed',
    cleanShopDetails({ pan: 'abcde 1234f' }).fields?.pan === 'ABCDE1234F' && !!cleanShopDetails({ pan: 'abcde 1234' }).error);
  // Two calls at once: the database's one-row-per-person rule refuses the
  // second insert (23505). That means the row is there: success, not an error.
  const raced = {
    from: () => ({
      select() { return this; }, eq() { return this; }, limit: async () => ({ data: [], error: null }),
      insert: async () => ({ error: { code: '23505', message: 'duplicate key value violates unique constraint "business_members_workspace_user_key"' } }),
    }),
  };
  const r = await ensureOwnerRow(raced, { id: 'ws1', name: 'S' }, { id: 'u1' });
  check('an owner row already made by a parallel call counts as there', r.ok === true && r.created === false, JSON.stringify(r));
  const broken = { from: () => ({ select() { return this; }, eq() { return this; }, limit: async () => ({ data: [], error: null }), insert: async () => ({ error: { code: '42501', message: 'denied' } }) }) };
  check('...while any other failure is still reported', (await ensureOwnerRow(broken, { id: 'ws1' }, { id: 'u1' })).ok === false);
  const mig = fs.readFileSync(new URL('../supabase/migrations/20261210140000_business_shop_details_server_only.sql', import.meta.url), 'utf8');
  check('the migration allows one staff row per person per shop', /create unique index if not exists business_members_workspace_user_key\s+on public\.business_members \(workspace_id, user_id\)\s+where user_id is not null;/.test(mig));
}

// ── Staff sign-in claiming under the one-row-per-shop rule ─────────────────
{
  const CLAIM = await import('../src/app/api/business/claim-membership/route.js');
  mockDb.reset();
  mockDb.mockUser = { id: 'u9', phone: '919876543210', email: null };
  const M = mockDb.tables.business_members;
  M.push({ id: 'm1', workspace_id: 'W', user_id: null, phone: '9876543210', name: 'Asha' });
  M.push({ id: 'm2', workspace_id: 'W', user_id: null, phone: '+91 98765 43210', name: 'Asha again' });
  M.push({ id: 'm3', workspace_id: 'W3', user_id: null, phone: '09876543210', name: 'Asha' });
  M.push({ id: 'm4', workspace_id: 'W2', user_id: 'u9', phone: '9876543210', name: 'Asha (already in)' });
  M.push({ id: 'm5', workspace_id: 'W2', user_id: null, phone: '9876543210', name: 'Asha dup' });
  const r = await CLAIM.POST(req('/api/business/claim-membership', {}));
  const j = await r.json();
  const mineNow = M.filter(m => m.user_id === 'u9');
  const perShop = new Map(); for (const m of mineNow) perShop.set(m.workspace_id, (perShop.get(m.workspace_id) || 0) + 1);
  check('signing in claims one row in each shop, never two in one shop, and other shops are not blocked',
    r.status === 200 && j.claimed === 2 && j.skipped === 2 && perShop.get('W') === 1 && perShop.get('W3') === 1 && perShop.get('W2') === 1,
    `${r.status} ${JSON.stringify(j)} ${JSON.stringify([...perShop])}`);
  // The database refusing one claim (23505) skips that shop only.
  mockDb.reset();
  mockDb.mockUser = { id: 'u9', phone: '919876543210', email: null };
  mockDb.tables.business_members.push({ id: 'n1', workspace_id: 'A', user_id: null, phone: '9876543210' },
    { id: 'n2', workspace_id: 'B', user_id: null, phone: '9876543210' });
  const src = fs.readFileSync('src/app/api/business/claim-membership/route.js', 'utf8');
  check('a refused claim (already in that shop) is skipped, not an error for every shop',
    /if \(updErr && updErr\.code === '23505'\) \{ taken\.add\(m\.workspace_id\); skipped\+\+; continue; \}/.test(src) && !/\.in\('id', ids\)/.test(src));
  const acc = fs.readFileSync('src/app/api/business/team/accept-invite/route.js', 'utf8');
  check('accepting a second invite to the same shop answers 409 in plain words', /error\.code === '23505'[\s\S]{0,120}already_member[\s\S]{0,120}status: 409/.test(acc));
  mockDb.mockUser = { id: 'u1', email: 'owner@example.com' };
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
