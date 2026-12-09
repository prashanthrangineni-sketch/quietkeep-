// tests/biz-words-parity.test.mjs
// ─────────────────────────────────────────────────────────────────────────────
// QuietKeep Business in English, Telugu and Hindi (7 Dec 2026).
//
// Founder decision: "Telugu and Hindi are needed on the Business screens,
// depending on the customers the shop serves locally."
//
// This suite fails when:
//   1. a word exists in one language file and not in another (key parity)
//   2. a Telugu or Hindi entry is empty, is still the English sentence, or
//      lost a {placeholder}
//   3. a Business screen asks for a word that no language file has
//   4. a Business screen has new English text typed straight into it
//      instead of going through the language files
//   5. rupees, numbers and dates stop being formatted the Indian way
// ─────────────────────────────────────────────────────────────────────────────

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BIZ_WORDS, BIZ_LANGS, bizT, inr, inNumber, bizDate, bizTime } from '../src/lib/biz-lang.js';
import { buildInvoiceHTML, buildInvoiceWhatsApp } from '../src/lib/biz-bill.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const TELUGU = /[ఀ-౿]/;
const DEVANAGARI = /[ऀ-ॿ]/;
const SCRIPT = { te: TELUGU, hi: DEVANAGARI };
const placeholders = (s) => [...new Set(String(s).match(/\{\w+\}/g) || [])].sort();

// Words that are the same in every language on purpose: brand names and
// plan names. Anything else that has English words in it must be translated.
const SAME_IN_EVERY_LANGUAGE = new Set([
  'common.whatsapp', 'more.plansSub', 'more.starter',
  'invoices.whatsapp', 'payroll.whatsapp', 'team.whatsapp',
]);

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(jsx|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

/** Every QuietKeep Business screen and the pieces they are built from. */
function businessScreens() {
  return [
    ...walk(resolve(root, 'src/app/b')),
    ...walk(resolve(root, 'src/components/biz')),
    resolve(root, 'src/app/biz-login/page.jsx'),
    resolve(root, 'src/app/s/[shop]/page.jsx'),
  ].map((p) => relative(root, p)).sort();
}

describe('Business words: English, Telugu, Hindi', () => {
  test('1. the three language files have exactly the same screens and keys', () => {
    assert.deepEqual(BIZ_LANGS, ['en', 'te', 'hi']);
    const screens = Object.keys(BIZ_WORDS.en).sort();
    assert.ok(screens.length >= 25, `expected every Business screen to have words, found ${screens.length}`);
    for (const lang of ['te', 'hi']) {
      assert.deepEqual(Object.keys(BIZ_WORDS[lang]).sort(), screens, `${lang}: same list of screens as English`);
      for (const ns of screens) {
        const enKeys = Object.keys(BIZ_WORDS.en[ns]).sort();
        const keys = Object.keys(BIZ_WORDS[lang][ns]).sort();
        const missing = enKeys.filter((k) => !keys.includes(k));
        const extra = keys.filter((k) => !enKeys.includes(k));
        assert.deepEqual(missing, [], `${lang}.${ns} is missing: ${missing.join(', ')}`);
        assert.deepEqual(extra, [], `${lang}.${ns} has words English does not: ${extra.join(', ')}`);
      }
    }
  });

  test('2. every Telugu and Hindi entry is really translated and keeps its {placeholders}', () => {
    const problems = [];
    let count = 0;
    for (const ns of Object.keys(BIZ_WORDS.en)) {
      for (const [key, en] of Object.entries(BIZ_WORDS.en[ns])) {
        count += 1;
        assert.equal(typeof en, 'string', `en.${ns}.${key} is text`);
        assert.ok(en.trim().length > 0, `en.${ns}.${key} is not empty`);
        for (const lang of ['te', 'hi']) {
          const v = BIZ_WORDS[lang][ns]?.[key];
          const where = `${lang}.${ns}.${key}`;
          if (typeof v !== 'string' || !v.trim()) { problems.push(`${where}: empty`); continue; }
          if (placeholders(v).join() !== placeholders(en).join()) {
            problems.push(`${where}: placeholders ${placeholders(v).join(' ')} differ from English ${placeholders(en).join(' ')}`);
          }
          if (SCRIPT[lang].test(v)) continue;
          // No Telugu / Hindi letters: allowed only for text that has no
          // ordinary English words in it (UPI, GST %, ½, ₹ …) or a brand name.
          const bare = en.replace(/\{\w+\}/g, '');
          const hasEnglishWords = /[a-z]{2,}/.test(bare);
          if (hasEnglishWords && !SAME_IN_EVERY_LANGUAGE.has(`${ns}.${key}`)) {
            problems.push(`${where}: still English ("${v}")`);
          }
        }
      }
    }
    assert.deepEqual(problems, [], `\n${problems.join('\n')}`);
    assert.ok(count >= 900, `expected the whole Business app to be covered, found ${count} words`);
  });

  test('3. a missing word falls back to English, never to a blank', () => {
    assert.equal(bizT('te', 'counter')('cancel'), BIZ_WORDS.te.common.cancel, 'shared words come from "common"');
    assert.equal(bizT('ta', 'counter')('title'), BIZ_WORDS.en.counter.title, 'an unknown language shows English');
    assert.equal(bizT('te', 'counter')('no_such_word'), 'no_such_word');
    assert.equal(bizT('hi', 'counter')('left', { n: 4 }), '4 बचे');
    assert.equal(bizT('te', 'counter')('left', { n: 4 }), '4 ఉన్నాయి');
  });
});

describe('Business screens use the language files', () => {
  const screens = businessScreens();

  test('4. every Business screen reads its words from the language files', () => {
    assert.ok(screens.length >= 28, `expected at least 28 Business screen files, found ${screens.length}`);
    const plainWrappers = new Set(['src/app/b/layout.jsx']);
    for (const file of screens) {
      if (plainWrappers.has(file)) continue;
      const code = read(file);
      assert.match(
        code,
        /useBizLang\(|bizT\(/,
        `${file} does not use the Business language files (useBizLang / bizT)`,
      );
    }
  });

  test('5. every word a Business screen asks for exists in all three languages', () => {
    const problems = [];
    for (const file of screens) {
      const code = read(file);
      // const { t } = useBizLang('counter')   |   const { t: tr, lang } = useBizLang('team')
      // const t = useMemo(() => bizT(custLang, 'shop'), …)   |   const tCust = bizT(x, 'custmsg')
      const translators = [];
      for (const m of code.matchAll(/const\s*\{([^}]*)\}\s*=\s*useBizLang\(\s*'(\w+)'\s*\)/g)) {
        const alias = m[1].match(/\bt\s*:\s*(\w+)/);
        const plain = /(^|,)\s*t\s*(,|$)/.test(m[1]);
        if (alias) translators.push([alias[1], m[2]]);
        else if (plain) translators.push(['t', m[2]]);
      }
      for (const m of code.matchAll(/const\s+(\w+)\s*=\s*(?:useMemo\(\s*\(\)\s*=>\s*)?bizT\([^,]+,\s*'(\w+)'\s*\)/g)) {
        translators.push([m[1], m[2]]);
      }
      for (const [fn, ns] of translators) {
        assert.ok(BIZ_WORDS.en[ns], `${file}: there are no words for the screen "${ns}"`);
        const calls = new RegExp(`(?<![\\w.])${fn}\\(\\s*'([A-Za-z0-9_]+)'`, 'g');
        for (const m of code.matchAll(calls)) {
          const key = m[1];
          for (const lang of BIZ_LANGS) {
            const has = BIZ_WORDS[lang][ns]?.[key] !== undefined || BIZ_WORDS[lang].common?.[key] !== undefined;
            if (!has) problems.push(`${file}: ${fn}('${key}') is missing in ${lang}.${ns}`);
          }
        }
      }
    }
    assert.deepEqual(problems, [], `\n${problems.join('\n')}`);
  });

  test('6. no English sentence is typed straight into a Business screen', () => {
    // Text between tags, text-only lines, pop-up messages and the usual text
    // attributes. Brand names and GST's own terms are the same in every language.
    const fine = new Set(['QuietKeep Business', 'QuietKeep', 'Business', 'QB', 'GSTR-3B', 'CGST', 'SGST', 'IGST', 'WhatsApp']);
    const checks = [
      />\s*([^<>{}]*[A-Za-z]{3,}[^<>{}]*)\s*</g,
      /\b(?:placeholder|title|aria-label|subtitle|body|hint)="([^"]*[a-z]{3,}[^"]*)"/g,
      /\b(?:alert|confirm|prompt)\(\s*['"`]([^'"`]*[a-z]{3,}[^'"`]*)/g,
      /^\s+((?:[A-Z←✓+→⚠️][\w’'&/,.-]*)(?: [\w’'&/,.()₹%-]+)+[.!?…]?)\s*$/g,
    ];
    const problems = [];
    for (const file of screens) {
      const lines = read(file).split(/\r?\n/);
      lines.forEach((line, i) => {
        const trimmed = line.trim();
        if (/^(\/\/|\*|\/\*|\{\/\*)/.test(trimmed)) return;             // comments
        if (/=>|\bconst\b|\breturn\b|\bimport\b|console\.|\bawait\b|[;=]\s*$/.test(line) && !/[>"]\s*[A-Z][a-z]+ [a-z]+.*</.test(line)) return;
        for (const re of checks) {
          re.lastIndex = 0;
          for (const m of line.matchAll(re)) {
            const text = m[1].trim();
            if (fine.has(text)) continue;
            if (!/[A-Za-z]{3,} [A-Za-z]{2,}|^[A-Z][a-z]{3,}[.!…]?$/.test(text)) continue;   // not words
            if (/[=;(){}[\]]|\?\.|&&|\|\|/.test(text)) continue;                               // code, not words
            if (/@|\.com\b/.test(text)) continue;                                              // example address
            if (text === 'OSM Preview') continue;                                              // map frame label
            problems.push(`${file}:${i + 1}: "${text}"`);
          }
        }
      });
    }
    assert.deepEqual(problems, [], `\nEnglish text typed into a Business screen. Add it to src/lib/biz-words/{en,te,hi}.js and use t('…'):\n${problems.join('\n')}`);
  });
});

describe('Numbers, rupees and dates for India', () => {
  test('7. lakh grouping and the rupee sign, with ordinary digits in every language', () => {
    assert.equal(inNumber(123456.5), '1,23,456.5');
    assert.equal(inr(123456), '₹1,23,456');
    assert.equal(inr(1234567.5, { decimals: 2 }), '₹12,34,567.50');
    assert.equal(inr(-250), '-₹250');
    assert.equal(inr('abc'), '₹0');
    assert.equal(inr(null), '₹0');
  });

  test('8. dates are day-month-year with the month named in the chosen language', () => {
    const d = new Date(2026, 11, 7, 18, 5);
    assert.match(bizDate(d, 'en'), /^7 Dec 2026$/);
    assert.match(bizDate(d, 'te'), /7/);
    assert.match(bizDate(d, 'te'), TELUGU);
    assert.match(bizDate(d, 'te'), /2026/, 'ordinary digits, not Telugu digits');
    assert.match(bizDate(d, 'hi'), DEVANAGARI);
    assert.match(bizDate(d, 'hi'), /2026/, 'ordinary digits, not Devanagari digits');
    assert.equal(bizDate('', 'te'), '');
    assert.equal(bizDate('not a date', 'te'), '');
    assert.match(bizTime(d, 'en'), /6:05/);
  });
});

describe('Bills and messages to customers', () => {
  const inv = {
    invoice_number: 'INV-1', status: 'sent', invoice_date: '2026-12-07', due_date: '2026-12-14',
    customer_name: 'Raju <b>', customer_phone: '9876543210',
    line_items: [{ name: 'Sugar', qty: 2, unit: 'kg', rate: 45, gst_rate: 5, total: 94.5 }],
    subtotal: 90, cgst: 2.25, sgst: 2.25, igst: 0, total_gst: 4.5, total_amount: 123456.5,
  };
  const ws = { name: 'Ramu Kirana', gstin: '36AAAAA0000A1Z5' };

  test('9. the printed bill is written in the shop\'s customer language', () => {
    const en = buildInvoiceHTML(inv, ws, 'en');
    const te = buildInvoiceHTML(inv, ws, 'te');
    const hi = buildInvoiceHTML(inv, ws, 'hi');
    assert.match(en, /Bill to/);
    assert.match(te, new RegExp(BIZ_WORDS.te.bill.billTo));
    assert.match(hi, new RegExp(BIZ_WORDS.hi.bill.billTo));
    assert.match(te, /lang="te"/);
    assert.match(te, /Noto\+Sans\+Telugu/, 'the bill loads a Telugu font');
    assert.match(hi, /Noto\+Sans\+Devanagari/, 'the bill loads a Hindi font');
    for (const html of [en, te, hi]) {
      assert.match(html, /₹1,23,456\.50/, 'rupees in lakh grouping');
      assert.match(html, /GSTIN: 36AAAAA0000A1Z5/);
      assert.ok(!html.includes('Raju <b>'), 'customer text is escaped');
      assert.match(html, /Raju &lt;b&gt;/);
    }
    assert.match(buildInvoiceHTML(inv, ws, 'xx'), /Bill to/, 'an unknown language prints English');
    assert.match(buildInvoiceHTML(inv, ws), /Bill to/, 'no language given prints English');
  });

  test('10. the WhatsApp message with a bill is written in the customer language', () => {
    const te = buildInvoiceWhatsApp(inv, ws, 'te', { url: 'https://x.test/b' });
    assert.match(te, TELUGU);
    assert.match(te, /https:\/\/x\.test\/b/);
    assert.match(te, /₹1,23,456\.50/);
    const hi = buildInvoiceWhatsApp(inv, ws, 'hi');
    assert.match(hi, DEVANAGARI);
    assert.match(hi, /Sugar ×2/);
    assert.match(buildInvoiceWhatsApp(inv, ws, 'en'), /Dear Raju <b>,|Raju <b>/);
  });

  test('11. the bill link and payment reminders ask for the shop\'s customer language', () => {
    assert.match(read('src/app/api/business/invoices/pdf/route.js'), /buildInvoiceHTML\(inv, ws, billLang\(langs\)\)/);
    assert.match(read('src/app/api/business/dunning/route.js'), /bizT\(billLang\(customerLangs\), 'custmsg'\)/);
    assert.match(read('src/app/b/invoices/page.jsx'), /buildInvoiceWhatsApp\(inv, workspace, custLang/);
  });
});
