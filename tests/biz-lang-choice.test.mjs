// tests/biz-lang-choice.test.mjs
// ─────────────────────────────────────────────────────────────────────────────
// The two language choices in QuietKeep Business (7 Dec 2026).
//
//   A. The APP language, picked by the person using it. It must stick:
//      on this phone, and on their account so it follows them to a new phone.
//   B. The CUSTOMER languages, picked by the shop: what the public shop page
//      offers and what bills and reminders are written in.
//
// And the promise made about the database step: until the customer_languages
// column exists, everything still works and customers simply see English.
// ─────────────────────────────────────────────────────────────────────────────

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BIZ_LANGS, BIZ_LANG_NAMES, BIZ_LANG_KEY, BIZ_LANG_SYNC_KEY, BIZ_LANG_SETTINGS_FIELD,
  normalizeBizLang, deviceBizLang, pickBizLang,
  readStoredBizLang, storeBizLang, hasPendingBizLang,
  saveBizLangToAccount, readBizLangFromAccount, syncBizLang,
  normalizeCustomerLangs, billLang, pickCustomerLang, toggleCustomerLang, setBillLang,
  isMissingCustomerLangsColumn, readCustomerLangs, saveCustomerLangs, customerLangsColumnExists,
} from '../src/lib/biz-lang.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

/** A phone's storage. */
function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
  };
}

/** A storage that refuses everything (private mode, blocked storage). */
const brokenStorage = {
  getItem() { throw new Error('blocked'); },
  setItem() { throw new Error('blocked'); },
};

/**
 * A tiny stand-in for the database: one user_settings row per user and one
 * business_workspaces row per shop. `hasColumn: false` behaves like a database
 * where the customer_languages migration has not been applied.
 */
function fakeDb({ settingsRows = {}, shops = {}, hasColumn = true, failWrites = false } = {}) {
  const log = [];
  const missing = { code: '42703', message: 'column business_workspaces.customer_languages does not exist' };
  return {
    log, settingsRows, shops,
    from(table) {
      const q = { table, filters: {}, action: 'select', cols: '*', payload: null };
      const run = async () => {
        log.push({ table: q.table, action: q.action, cols: q.cols, payload: q.payload, filters: { ...q.filters } });
        if (q.table === 'user_settings') {
          if (q.action === 'select') return { data: settingsRows[q.filters.user_id] || null, error: null };
          if (failWrites) return { data: null, error: { message: 'offline' } };
          const prev = settingsRows[q.payload.user_id] || {};
          settingsRows[q.payload.user_id] = { ...prev, ...q.payload };
          return { data: null, error: null };
        }
        if (q.table === 'business_workspaces') {
          const touches = q.action === 'select' ? q.cols.includes('customer_languages')
            : Object.keys(q.payload || {}).includes('customer_languages');
          if (touches && !hasColumn) return { data: null, error: missing };
          if (q.action === 'select') return { data: q.filters.id ? (shops[q.filters.id] || null) : [], error: null };
          if (failWrites) return { data: null, error: { message: 'offline' } };
          shops[q.filters.id] = { ...(shops[q.filters.id] || {}), ...q.payload };
          return { data: null, error: null };
        }
        return { data: null, error: null };
      };
      const api = {
        select(cols = '*') { q.cols = cols; return api; },
        update(payload) { q.action = 'update'; q.payload = payload; return api; },
        upsert(payload) { q.action = 'upsert'; q.payload = payload; return run(); },
        eq(col, val) { q.filters[col] = val; return api; },
        limit() { return run(); },
        maybeSingle() { return run(); },
        then(res, rej) { return run().then(res, rej); },
      };
      return api;
    },
  };
}

describe('A. the app language', () => {
  test('1. three languages, each named in its own script', () => {
    assert.deepEqual(BIZ_LANGS, ['en', 'te', 'hi']);
    assert.equal(BIZ_LANG_NAMES.en, 'English');
    assert.equal(BIZ_LANG_NAMES.te, 'తెలుగు');
    assert.equal(BIZ_LANG_NAMES.hi, 'हिन्दी');
  });

  test('2. language codes from phones and accounts are understood', () => {
    assert.equal(normalizeBizLang('te-IN'), 'te');
    assert.equal(normalizeBizLang('hi_IN'), 'hi');
    assert.equal(normalizeBizLang('EN-in'), 'en');
    assert.equal(normalizeBizLang('ta-IN'), null);
    assert.equal(normalizeBizLang(''), null);
    assert.equal(normalizeBizLang(undefined), null);
  });

  test('3. a Telugu or Hindi phone starts in that language; any other phone starts in English', () => {
    assert.equal(pickBizLang({ device: 'te-IN' }), 'te');
    assert.equal(pickBizLang({ device: 'hi-IN' }), 'hi');
    assert.equal(pickBizLang({ device: 'en-IN' }), 'en');
    assert.equal(pickBizLang({ device: 'ta-IN' }), 'en');
    assert.equal(pickBizLang({}), 'en');
    assert.equal(pickBizLang(), 'en');
    assert.equal(deviceBizLang('en-IN'), null, 'an English phone is not a reason to choose anything');
  });

  test('4. what the person picked beats the phone language; their account beats this phone', () => {
    assert.equal(pickBizLang({ stored: 'hi', device: 'te-IN' }), 'hi');
    assert.equal(pickBizLang({ stored: 'en', device: 'te-IN' }), 'en', 'choosing English on a Telugu phone sticks');
    assert.equal(pickBizLang({ account: 'te', stored: 'hi', device: 'en-IN' }), 'te');
    assert.equal(pickBizLang({ voice: 'te-IN', device: 'en-IN' }), 'te', 'a Telugu Aaria voice is a fair first guess');
    assert.equal(pickBizLang({ stored: 'en', voice: 'te-IN' }), 'en');
  });

  test('5. the choice persists on the phone', () => {
    const phone = fakeStorage();
    assert.equal(readStoredBizLang(phone), null, 'nothing picked yet');
    assert.equal(storeBizLang(phone, 'te'), 'te');
    assert.equal(phone.data[BIZ_LANG_KEY], 'te');
    assert.equal(readStoredBizLang(phone), 'te', 'read back after "closing the app"');
    assert.equal(pickBizLang({ stored: readStoredBizLang(phone), device: 'en-IN' }), 'te');
    storeBizLang(phone, 'hi');
    assert.equal(readStoredBizLang(phone), 'hi', 'changing it again sticks too');
    assert.equal(storeBizLang(phone, 'fr'), null, 'a language we do not have is refused');
    assert.equal(readStoredBizLang(phone), 'hi');
  });

  test('6. blocked phone storage never crashes; the app shows English', () => {
    assert.equal(readStoredBizLang(brokenStorage), null);
    assert.equal(storeBizLang(brokenStorage, 'te'), 'te');
    assert.equal(hasPendingBizLang(brokenStorage), false);
    assert.equal(readStoredBizLang(null), null);
  });

  test('7. the choice is saved on the account without wiping other settings', async () => {
    const db = fakeDb({ settingsRows: { u1: { user_id: 'u1', settings: { wake_name: 'Aaria', keep_listening: true } } } });
    const res = await saveBizLangToAccount(db, 'u1', 'te-IN');
    assert.equal(res.ok, true);
    assert.equal(db.settingsRows.u1.settings[BIZ_LANG_SETTINGS_FIELD], 'te');
    assert.equal(db.settingsRows.u1.settings.wake_name, 'Aaria', 'earlier settings survive');
    assert.equal(db.settingsRows.u1.settings.keep_listening, true);
    assert.equal(await readBizLangFromAccount(db, 'u1'), 'te');
    assert.equal(await readBizLangFromAccount(db, 'someone-else'), null, 'per user, not shared');
    const write = db.log.find((l) => l.action === 'upsert');
    assert.equal(write.payload.user_id, 'u1', 'the write names its own row');
  });

  test('8. a first-time user with no settings row still gets the choice saved', async () => {
    const db = fakeDb();
    assert.equal((await saveBizLangToAccount(db, 'new-user', 'hi')).ok, true);
    assert.equal(await readBizLangFromAccount(db, 'new-user'), 'hi');
    assert.equal((await saveBizLangToAccount(db, null, 'hi')).ok, false, 'signed out: nothing to save to');
    assert.equal((await saveBizLangToAccount(db, 'new-user', 'xx')).ok, false);
  });

  test('9. a new phone adopts the language saved on the account', async () => {
    const db = fakeDb({ settingsRows: { u1: { user_id: 'u1', settings: { [BIZ_LANG_SETTINGS_FIELD]: 'te' } } } });
    const newPhone = fakeStorage();
    const lang = await syncBizLang({ storage: newPhone, client: db, userId: 'u1' });
    assert.equal(lang, 'te');
    assert.equal(readStoredBizLang(newPhone), 'te', 'now remembered on the new phone as well');
    assert.equal(hasPendingBizLang(newPhone), false);
  });

  test('10. a choice made before sign-in (or offline) is sent to the account, not overwritten by it', async () => {
    const db = fakeDb({ settingsRows: { u1: { user_id: 'u1', settings: { [BIZ_LANG_SETTINGS_FIELD]: 'en' } } } });
    const phone = fakeStorage();
    storeBizLang(phone, 'hi');                       // picked on the sign-in screen
    assert.equal(hasPendingBizLang(phone), true);
    const lang = await syncBizLang({ storage: phone, client: db, userId: 'u1' });
    assert.equal(lang, 'hi', 'the newer choice stands');
    assert.equal(db.settingsRows.u1.settings[BIZ_LANG_SETTINGS_FIELD], 'hi', 'and reaches the account');
    assert.equal(phone.data[BIZ_LANG_SYNC_KEY], 'saved');
  });

  test('11. if the account cannot be reached the choice still stands on the phone and is retried', async () => {
    const db = fakeDb({ failWrites: true });
    const phone = fakeStorage();
    storeBizLang(phone, 'te');
    assert.equal(await syncBizLang({ storage: phone, client: db, userId: 'u1' }), 'te');
    assert.equal(hasPendingBizLang(phone), true, 'still waiting to be sent');
    assert.equal(readStoredBizLang(phone), 'te');
  });

  test('12. the picker is in shop set-up, in More (settings) and on the sign-in screen', () => {
    const card = read('src/components/biz/BizLanguageSettings.jsx');
    assert.match(card, /BIZ_LANGS\.map/);
    assert.match(card, /setLang\(l\)/);
    assert.match(read('src/app/b/onboarding/page.jsx'), /<BizLanguageSettings/);
    assert.match(read('src/app/b/more/page.jsx'), /<BizLanguageSettings/);
    assert.match(read('src/app/biz-login/page.jsx'), /setLang\(l\)/);
    const hook = read('src/lib/hooks/useBizLang.js');
    assert.match(hook, /storeBizLang\(storage\(\), l, \{ pending: true \}\)/, 'a tap is remembered on the phone');
    assert.match(hook, /saveBizLangToAccount\(supabase, userId, l\)/, 'and on the account');
    assert.match(hook, /syncBizLang\(/, 'and read back from the account after sign-in');
    assert.match(read('src/app/b/layout.jsx'), /BizLangRoot/, 'every Business screen sits inside the language wrapper');
  });
});

describe('B. the languages a shop shows its customers', () => {
  test('13. stored values are cleaned; nothing usable means English only', () => {
    assert.deepEqual(normalizeCustomerLangs(['te', 'en']), ['te', 'en']);
    assert.deepEqual(normalizeCustomerLangs(['te-IN', 'te', 'xx', 'hi']), ['te', 'hi']);
    assert.deepEqual(normalizeCustomerLangs('{te,hi}'), ['te', 'hi'], 'the database array text form');
    assert.deepEqual(normalizeCustomerLangs(null), ['en']);
    assert.deepEqual(normalizeCustomerLangs(undefined), ['en']);
    assert.deepEqual(normalizeCustomerLangs([]), ['en']);
    assert.deepEqual(normalizeCustomerLangs(['fr']), ['en']);
  });

  test('14. the shop can switch languages on and off, but never all off', () => {
    assert.deepEqual(toggleCustomerLang(['en'], 'te'), ['en', 'te']);
    assert.deepEqual(toggleCustomerLang(['en', 'te'], 'en'), ['te']);
    assert.deepEqual(toggleCustomerLang(['te'], 'te'), ['te'], 'the last language cannot be switched off');
    assert.deepEqual(toggleCustomerLang(['en'], 'xx'), ['en']);
  });

  test('15. the first language is the one bills and messages are written in', () => {
    assert.equal(billLang(['te', 'en']), 'te');
    assert.equal(billLang(null), 'en');
    assert.deepEqual(setBillLang(['en', 'te', 'hi'], 'hi'), ['hi', 'en', 'te']);
    assert.deepEqual(setBillLang(['en'], 'te'), ['te', 'en']);
  });

  test('16. a customer only ever gets a language the shop switched on', () => {
    assert.equal(pickCustomerLang({ enabled: ['en', 'te'], device: 'te-IN' }), 'te', 'a Telugu phone gets Telugu');
    assert.equal(pickCustomerLang({ enabled: ['en'], device: 'te-IN' }), 'en', 'not offered, so English');
    assert.equal(pickCustomerLang({ enabled: ['te', 'hi'], device: 'en-IN' }), 'te', 'English not offered: the shop\'s first language');
    assert.equal(pickCustomerLang({ enabled: ['en', 'te', 'hi'], stored: 'hi', device: 'te-IN' }), 'hi', 'the customer\'s own earlier pick wins');
    assert.equal(pickCustomerLang({ enabled: ['en', 'te'], stored: 'hi' }), 'en', 'an earlier pick the shop no longer offers is dropped');
    assert.equal(pickCustomerLang({}), 'en');
  });

  test('17. saving and reading the shop\'s languages', async () => {
    const db = fakeDb({ shops: { s1: { id: 's1', name: 'Ramu Kirana' } } });
    assert.deepEqual(await saveCustomerLangs(db, 's1', ['te', 'en', 'te']), { ok: true, missingColumn: false, langs: ['te', 'en'] });
    assert.deepEqual(await readCustomerLangs(db, 's1'), { langs: ['te', 'en'], available: true });
    assert.equal(await customerLangsColumnExists(db), true);
  });
});

describe('The database step is not applied yet: nothing breaks', () => {
  const missing = { code: '42703', message: 'column business_workspaces.customer_languages does not exist' };

  test('18. the missing column is recognised, whichever way the database says it', () => {
    assert.equal(isMissingCustomerLangsColumn(missing), true);
    assert.equal(isMissingCustomerLangsColumn({ code: 'PGRST204', message: "Could not find the 'customer_languages' column of 'business_workspaces' in the schema cache" }), true);
    assert.equal(isMissingCustomerLangsColumn({ code: '42501', message: 'permission denied for table business_workspaces' }), false);
    assert.equal(isMissingCustomerLangsColumn(null), false);
  });

  test('19. reading falls back to English and says the setting is not available', async () => {
    const db = fakeDb({ shops: { s1: { id: 's1' } }, hasColumn: false });
    assert.deepEqual(await readCustomerLangs(db, 's1'), { langs: ['en'], available: false });
    assert.equal(await customerLangsColumnExists(db), false);
    assert.deepEqual(await readCustomerLangs(null, 's1'), { langs: ['en'], available: false });
  });

  test('20. saving reports the missing column instead of throwing', async () => {
    const db = fakeDb({ shops: { s1: { id: 's1' } }, hasColumn: false });
    assert.deepEqual(await saveCustomerLangs(db, 's1', ['te']), { ok: false, missingColumn: true });
    assert.equal(db.shops.s1.customer_languages, undefined);
  });

  test('21. no screen or route names the new column in an ordinary query', () => {
    // The column is only ever reached through readCustomerLangs / saveCustomerLangs,
    // which survive it being absent. A plain .select('…, customer_languages')
    // would make the whole query fail on a database without it.
    const dirs = ['src/app/b', 'src/app/s/[shop]', 'src/app/api/shop/[shop]', 'src/app/api/business/invoices/pdf', 'src/app/api/business/dunning', 'src/components/biz'];
    const walk = (d) => readdirSync(resolve(root, d), { withFileTypes: true }).flatMap((e) =>
      (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
    for (const file of dirs.flatMap(walk)) {
      const code = read(file);
      assert.doesNotMatch(code, /\.select\([^)]*customer_languages/, `${file} selects customer_languages directly`);
      assert.doesNotMatch(code, /\.(update|insert|upsert)\(\{[^}]*customer_languages/, `${file} writes customer_languages directly`);
    }
  });

  test('22. the customer page gets its languages from the shop, and only shows a switch for more than one', () => {
    const api = read('src/app/api/shop/[shop]/route.js');
    assert.match(api, /readCustomerLangs\(db, ws\.id\)/);
    assert.match(api, /languages,/);
    const page = read('src/app/s/[shop]/page.jsx');
    assert.match(page, /normalizeCustomerLangs\(shop\?\.languages\)/);
    assert.match(page, /offeredLangs\.length > 1/);
    assert.match(page, /pickCustomerLang\(\{ enabled: shop \? shop\.languages : BIZ_LANGS, stored, device \}\)/);
    assert.match(page, /localStorage\.setItem\(SHOP_LANG_KEY, l\)/, 'the customer\'s pick is remembered');
  });

  test('23. the customer-language setting is drawn only when the column exists, and only for the owner', () => {
    const card = read('src/components/biz/BizLanguageSettings.jsx');
    assert.match(card, /customerLangsAvailable && canEditCustomer &&/);
    assert.match(read('src/app/b/more/page.jsx'), /'customer_languages' in workspace/);
    assert.match(read('src/app/b/more/page.jsx'), /workspace\.owner_user_id === user\?\.id/);
  });

  test('24. the migration is in the pull request, flagged, and safe to run twice', () => {
    const file = readdirSync(resolve(root, 'supabase/migrations')).find((f) => f.includes('business_customer_languages'));
    assert.ok(file, 'the migration file exists');
    const sql = read(`supabase/migrations/${file}`);
    assert.match(sql, /DATABASE STEP NEEDED/);
    assert.match(sql, /add column if not exists customer_languages text\[\] not null default array\['en'\]::text\[\]/);
    assert.match(sql, /customer_languages <@ array\['en', 'te', 'hi'\]::text\[\]/);
    assert.match(sql, /Undo:/);
  });
});
