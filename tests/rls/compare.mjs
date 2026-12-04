// Reads the privacy test output (table|check|outcome|detail) and fails on any
// LEAK that is not on the short, reasoned list in shared-tables.json.
import { readFileSync } from 'node:fs';

const lines = readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean);
const shared = JSON.parse(readFileSync(new URL('./shared-tables.json', import.meta.url), 'utf8'));
const rows = lines.map((l) => { const [tbl, check, outcome, ...d] = l.split('|'); return { tbl, check, outcome, detail: d.join('|') }; });
const tables = new Set(rows.map((r) => r.tbl));
const leaks = [], allowed = [], skipped = [];
for (const r of rows) {
  if (r.outcome === 'skip') { skipped.push(r); continue; }
  if (r.outcome !== 'LEAK') continue;
  const why = shared[r.tbl]?.[r.check];
  if (why) allowed.push({ ...r, why }); else leaks.push(r);
}
// An entry on the shared list that no longer leaks must be taken off, so the
// list can never quietly hide a later change.
const stale = [];
for (const [tbl, checks] of Object.entries(shared)) {
  if (tbl.startsWith('_')) continue;
  for (const check of Object.keys(checks)) {
    if (!rows.some((r) => r.tbl === tbl && r.check === check && r.outcome === 'LEAK')) stale.push(`${tbl} ${check}`);
  }
}
const held = rows.filter((r) => r.outcome === 'ok').length;
console.log(`privacy test: ${tables.size} tables, ${held} checks held, ${allowed.length} shared on purpose, ${skipped.length} skipped`);
for (const r of allowed) console.log(`  SHARED  ${r.tbl} ${r.check} - ${r.why}`);
for (const r of skipped) console.log(`  SKIP    ${r.tbl} ${r.check} - ${r.detail}`);
for (const s of stale) console.log(`  STALE   ${s} is on the shared list but no longer leaks: remove it`);
for (const r of leaks) console.log(`  LEAK    ${r.tbl} ${r.check} - ${r.detail}`);
let bad = false;
if (tables.size < 100) { console.log('FAILED: fewer than 100 tables were checked - the test database did not build'); bad = true; }
if (skipped.length) { console.log('FAILED: some tables could not be checked'); bad = true; }
if (leaks.length || stale.length) { console.log(`FAILED: ${leaks.length} leak(s), ${stale.length} stale shared entr(ies)`); bad = true; }
if (bad) process.exit(1);
console.log("OK - every private table refuses other accounts' rows.");
