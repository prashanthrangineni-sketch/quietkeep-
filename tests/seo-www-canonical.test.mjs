// tests/seo-www-canonical.test.mjs
// The site opens on www.quietkeep.com, so everything search engines read
// (sitemap, robots.txt, llms.txt, the page settings and canonical links)
// names www.quietkeep.com, never the bare quietkeep.com.
import fs from 'node:fs';

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const BARE = /https:\/\/quietkeep\.com/;
const files = ['public/sitemap.xml', 'public/robots.txt', 'public/llms.txt', 'src/app/layout.jsx', 'src/app/page.jsx',
  'src/app/privacy/page.jsx', 'src/app/terms/page.jsx', 'src/app/refunds/page.jsx', 'src/app/pricing/layout.jsx',
  'src/app/delete-account/page.jsx', 'src/app/contact/page.jsx', 'src/app/about/page.jsx', 'src/lib/seo/guides.js'];
for (const f of files) check(`${f} names www.quietkeep.com only`, !BARE.test(read(f)) && /https:\/\/www\.quietkeep\.com/.test(read(f)));
check('robots.txt points to the www sitemap', /Sitemap: https:\/\/www\.quietkeep\.com\/sitemap\.xml/.test(read('public/robots.txt')));
check('the page settings use www as the base address', /BASE_URL = 'https:\/\/www\.quietkeep\.com'/.test(read('src/app/layout.jsx')) && /metadataBase: new URL\(BASE_URL\)/.test(read('src/app/layout.jsx')));
const locs = [...read('public/sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
check('every sitemap address is on www', locs.length > 5 && locs.every((u) => u.startsWith('https://www.quietkeep.com/') || u === 'https://www.quietkeep.com'), locs.filter((u) => !u.startsWith('https://www.')).join(','));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
