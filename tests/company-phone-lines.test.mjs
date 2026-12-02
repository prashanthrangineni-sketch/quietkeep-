// tests/company-phone-lines.test.mjs - B6 (founder decision 1 Dec 2026): 8143619595 is the
// Pranix business line for Cart2Save, InsureUPI, QuickScanZ, QuietKeep and EasyVenuez.
// The founder's own number (9515479595) is no longer published as the support phone.
// Run: node tests/company-phone-lines.test.mjs
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}

const contact = readFileSync(new URL('../src/app/contact/page.jsx', import.meta.url), 'utf8');
check('contact page support phone is the business line', contact.includes('<a href="tel:+918143619595">+91 81436 19595</a>'));
check('contact page no longer shows the founder number', !/9515479595|95154 79595/.test(contact));

// Remaining mentions are code comments that use the founder's own sign-in as an example.
const left = execSync("git grep -lIE '9515479595|95154 79595' -- src supabase public || true", { encoding: 'utf8' })
  .split('\n').filter(Boolean).sort();
check('only founder-sign-in code comments still mention it',
  JSON.stringify(left) === JSON.stringify(['src/components/VoiceTalkback.jsx', 'supabase/functions/send-reminders/index.ts']), left.join(','));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
