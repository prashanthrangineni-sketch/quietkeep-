// tests/seo-bare-canonical.test.mjs
// The main address is the bare quietkeep.com, and www.quietkeep.com
// redirects to it (Vercel domain setting, decided 11 Dec 2026). So
// everything search engines read (sitemap, robots.txt, llms.txt, the page
// settings and canonical links) names https://quietkeep.com, never www: a
// canonical that points at an address which redirects away confuses search
// engines.
import fs from 'node:fs';

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const WWW = /https:\/\/www\.quietkeep\.com/;
const files = ['public/sitemap.xml', 'public/robots.txt', 'public/llms.txt', 'src/app/layout.jsx', 'src/app/page.jsx',
  'src/app/privacy/page.jsx', 'src/app/terms/page.jsx', 'src/app/refunds/page.jsx', 'src/app/pricing/layout.jsx',
  'src/app/delete-account/page.jsx', 'src/app/contact/page.jsx', 'src/app/about/page.jsx', 'src/lib/seo/guides.js'];
for (const f of files) check(`${f} names quietkeep.com only (no www)`, !WWW.test(read(f)) && /https:\/\/quietkeep\.com/.test(read(f)));
check('robots.txt points to the quietkeep.com sitemap', /Sitemap: https:\/\/quietkeep\.com\/sitemap\.xml/.test(read('public/robots.txt')));
check('the page settings use quietkeep.com as the base address', /BASE_URL = 'https:\/\/quietkeep\.com'/.test(read('src/app/layout.jsx')) && /metadataBase: new URL\(BASE_URL\)/.test(read('src/app/layout.jsx')));
const locs = [...read('public/sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
check('every sitemap address is on quietkeep.com', locs.length > 5 && locs.every((u) => u.startsWith('https://quietkeep.com/') || u === 'https://quietkeep.com'), locs.filter((u) => !u.startsWith('https://quietkeep.com')).join(','));
check('the SOS app link and sitemap agree on one host', /SITE_HOST = 'quietkeep\.com'/.test(read('src/lib/emergency-share.js')));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
