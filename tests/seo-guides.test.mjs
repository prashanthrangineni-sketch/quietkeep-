// tests/seo-guides.test.mjs — B4/B5: public guides, sitemap, robots and llms.txt.
import { readFileSync } from 'node:fs';
import { GUIDES, guideJsonLd } from '../src/lib/seo/guides.js';

let pass = 0, fail = 0;
function ok(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
  cond ? pass++ : fail++;
}

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const llms = read('public/llms.txt');
const sitemap = read('public/sitemap.xml');
const robots = read('public/robots.txt');
const pricing = read('src/app/pricing/page.jsx');
const home = read('src/app/home-client.jsx');

ok('3 to 5 guides', GUIDES.length >= 3 && GUIDES.length <= 5);
ok('unique slugs', new Set(GUIDES.map((g) => g.slug)).size === GUIDES.length);
for (const g of GUIDES) {
  ok(`${g.slug}: at least 3 FAQs`, g.faqs.length >= 3);
  ok(`${g.slug}: has sections`, g.sections.length > 0);
  ok(`${g.slug}: title under 70 chars`, g.metaTitle.length <= 70);
  ok(`${g.slug}: in sitemap.xml`, sitemap.includes(`<loc>https://www.quietkeep.com/guides/${g.slug}</loc>`));
  ok(`${g.slug}: in llms.txt`, llms.includes(`https://www.quietkeep.com/guides/${g.slug}`));
}

// Every monthly price a guide quotes must be one the pricing page publishes.
const published = new Set([...pricing.matchAll(/monthlyPrice:\s*(\d+)/g)].map((m) => m[1]));
const quoted = [...JSON.stringify(GUIDES).matchAll(/₹([\d,]+)/g)].map((m) => m[1].replace(/,/g, ''));
ok('guides quote at least one price', quoted.length > 0);
for (const q of quoted) ok(`quoted price ₹${q} is published on /pricing`, published.has(q));

const [faq] = guideJsonLd(GUIDES[0]);
ok('FAQPage structured data', faq['@type'] === 'FAQPage' && faq.mainEntity.length === GUIDES[0].faqs.length);

ok('robots.txt allows /guides and /llms.txt', /Allow: \/guides/.test(robots) && /Allow: \/llms\.txt/.test(robots));
ok('home footer links the guides', home.includes('href="/guides"') && home.includes('/guides/${g.slug}'));
ok('llms.txt has the Hyderabad address, not Vijayawada', /Banjara Hills, Hyderabad, Telangana 500034/.test(llms) && !/Vijayawada/.test(llms));
ok('layout JSON-LD no longer says Vijayawada', !/Vijayawada/.test(read('src/app/layout.jsx')));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
