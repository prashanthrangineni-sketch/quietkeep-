// tests/own-visitor-counter.test.mjs - Pranix's own free, cookieless visitor counter
// replaces Vercel Web Analytics (founder decision, 2 Dec 2026).
// Run: node tests/own-visitor-counter.test.mjs
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}

const layout = readFileSync(new URL('../src/app/layout.jsx', import.meta.url), 'utf8');
check('layout loads v.js for quietkeep', /src="https:\/\/www\.pranixailabs\.com\/v\.js"\s+data-site="quietkeep"/.test(layout));
check('loads after the page is interactive', layout.includes('strategy="afterInteractive"'));
check('signed-in app pages are excluded', /data-exclude="\/admin,\/dashboard,[^"]*\/reminders/.test(layout));
check('Vercel Analytics removed from layout', !layout.includes('@vercel/analytics') && !layout.includes('<Analytics'));
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
check('Vercel Analytics removed from package.json', pkg.dependencies['@vercel/analytics'] === undefined);
const privacy = readFileSync(new URL('../src/app/privacy/page.jsx', import.meta.url), 'utf8');
check('privacy policy says how visits are counted', privacy.includes('We count page visits without cookies; no personal details are stored.'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
