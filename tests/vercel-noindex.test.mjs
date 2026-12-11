// tests/vercel-noindex.test.mjs
// quietkeep.vercel.app (and every preview address on vercel.app) must tell
// search engines not to index it, so only www.quietkeep.com is listed.
// No redirect and no "Disallow: /": the vercel.app address keeps working.
import fs from 'node:fs';

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const cfg = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const rule = (cfg.headers || []).find((h) => h.source === '/(.*)' && (h.has || []).some((c) => c.type === 'host'));
const host = rule?.has.find((c) => c.type === 'host')?.value || '';
const re = new RegExp(`^${host}$`);
check('every page on a vercel.app address carries a noindex header',
  !!rule && rule.headers.some((x) => x.key === 'X-Robots-Tag' && /noindex/.test(x.value) && /nofollow/.test(x.value)), JSON.stringify(rule));
check('the rule matches quietkeep.vercel.app and preview addresses', re.test('quietkeep.vercel.app') && re.test('quietkeep-git-x-pranix.vercel.app'), host);
check('the rule never matches the real site', !re.test('www.quietkeep.com') && !re.test('quietkeep.com'), host);
check('no redirect away from vercel.app was added', !(cfg.redirects || []).some((r) => JSON.stringify(r).includes('vercel')));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
