// tests/emergency-readable.test.mjs
// The emergency page must be readable in the light theme (the default) as
// well as dark: on 10 Dec "Get my location" was white text on a white
// button on a Samsung A50. No text on the page may use a fixed white-ish
// colour over a theme background; accent colours come from light/dark pairs.
import fs from 'node:fs';

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const src = fs.readFileSync(new URL('../src/app/emergency/page.jsx', import.meta.url), 'utf8');
const btn = src.slice(src.lastIndexOf('<button', src.indexOf('Get my location')), src.indexOf('Get my location'));
check('"Get my location" uses the theme text colour', /color: 'var\(--text\)'/.test(btn) && !/rgba\(255,\s*255,\s*255/.test(btn), btn);
check('no text on the page is a fixed see-through white', !/color: 'rgba\(255,\s*255,\s*255/.test(src) && !/color: form\.relation[^\n]*rgba\(255/.test(src));
check('the heading follows the theme', /color: 'var\(--text\)', letterSpacing: '-0\.3px' }}>Emergency Contacts/.test(src));
check('accent colours have a light and a dark version', /:root \{ --sos-warn: #[0-9a-f]{6}; --sos-ok: #[0-9a-f]{6}; --sos-link: #[0-9a-f]{6}; --sos-err: #[0-9a-f]{6}; --sos-muted: #[0-9a-f]{6}; \}/.test(src)
  && /\[data-theme="dark"\], \[data-theme="amoled"\] \{ --sos-warn/.test(src));
check('small captions on the SOS card use the darker muted colour in light', (src.match(/color: 'var\(--sos-muted\)'/g) || []).length === 3
  && /--sos-muted: var\(--text-muted\)/.test(src));
check('no light-only accent is written in directly', !/'#(ffb347|4ade80|60a5fa|ff8080)'/.test(src));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
