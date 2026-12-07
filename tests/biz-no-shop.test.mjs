// tests/biz-no-shop.test.mjs
// ─────────────────────────────────────────────────────────────────────────────
// An account with no shop must never be left looking at a loading circle.
//
// The pattern, on Counter until PR #311 and on nine more screens until
// 7 Dec 2026:
//
//     const ws = await resolveWorkspace(...);
//     if (ws) { ...; loadData(ws.id); }      // loading only ends in here
//
// so for a signed-in account that owns no shop and belongs to none, "loading"
// was never switched off and the screen span forever. Every Business screen
// that looks up the shop must now deal with "there is none": send the person
// to shop set-up, or at the very least stop loading.
// ─────────────────────────────────────────────────────────────────────────────

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function pages(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...pages(p));
    else if (name === 'page.jsx') out.push(p);
  }
  return out;
}

const SENT_TO_SETUP = [
  'attendance', 'closing', 'customers', 'geo', 'inventory', 'invoices', 'ledger', 'payroll', 'tasks',
  'counter', 'dashboard', 'collections', 'reports/gstr-3b',
];

test('every Business screen that looks up the shop handles "no shop"', () => {
  const files = pages(resolve(root, 'src/app/b'));
  let checked = 0;
  for (const file of files) {
    const code = readFileSync(file, 'utf8');
    const at = code.indexOf('await resolveWorkspace(');
    if (at === -1) continue;
    checked += 1;
    const after = code.slice(at, at + 1100);
    assert.match(
      after,
      /router\.replace\('\/b\/onboarding'\)|setLoading\(false\)/,
      `${relative(root, file)}: nothing happens when the account has no shop (loading never ends)`,
    );
  }
  assert.ok(checked >= 15, `expected to check at least 15 screens, checked ${checked}`);
});

for (const name of SENT_TO_SETUP) {
  test(`${name}: an account with no shop is sent to shop set-up`, () => {
    const code = readFileSync(resolve(root, `src/app/b/${name}/page.jsx`), 'utf8');
    const at = code.indexOf('await resolveWorkspace(');
    assert.ok(at > -1, 'the screen looks up the shop');
    assert.match(code.slice(at, at + 1100), /router\.replace\('\/b\/onboarding'\)/);
  });
}
