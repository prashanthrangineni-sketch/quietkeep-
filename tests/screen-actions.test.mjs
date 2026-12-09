// tests/screen-actions.test.mjs - voice actions for every screen (master plan
// H1 wave 1 and H2 wave 2). Per intent: what it hears, what it does not take,
// its safety level, and that the screen really carries it out. Plain node.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const {
  matchScreenAction, SCREEN_ACTIONS, ALLOWED_MODES, queueScreenAction, takePendingScreenAction,
  PENDING_KEY, PENDING_TTL_MS, SCREEN_ACTION_EVENT,
} = await import('../src/lib/screen-actions.js');
const { levelFor, LEVEL } = await import('../src/lib/action-levels.js');
const { routeUtterance } = await import('../src/lib/aaria-router.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

// ── per intent: what each action hears ───────────────────────────────────────
const HEARS = {
  health_log_water: [['log 3 glasses of water', { water: 3 }], ['I drank two glasses of water', { water: 2 }], ['Aaria, I had 1 glass of water today', { water: 1 }]],
  health_log_sleep: [['I slept 7 hours', { sleep: 7 }], ['log 6.5 hours of sleep', { sleep: 6.5 }], ['slept eight hours last night', { sleep: 8 }]],
  health_log_exercise: [['I walked for 30 minutes', { exercise: 30 }], ['log 45 minutes of exercise', { exercise: 45 }], ['I did yoga for 20 mins', { exercise: 20 }]],
  health_read: [['how is my health', {}], ['read my health summary', {}], ['how much water did I drink today', {}]],
  mood_log: [['I am feeling great', { mood: 5 }], ["I'm feeling sad", { mood: 2 }], ['log my mood as okay', { mood: 3 }], ['my mood is very happy', { mood: 5 }], ['feeling terrible', { mood: 1 }]],
  mood_read: [['how has my mood been this week', {}], ['read my mood history', {}]],
  bills_read: [['which bills are due', {}], ['Hey Aaria, what bills are due this month', {}], ['read my bills', {}]],
  bill_add: [['add electricity bill of 1200 due on 5th', { bill_type: 'electricity', amount: 1200, due_day: 5 }], ['add my internet bill', { bill_type: 'internet', amount: null, due_day: null }], ['add a rent bill for ₹15000', { bill_type: 'rent', amount: 15000, due_day: null }]],
  bill_mark_paid: [['mark electricity bill paid', { bill_type: 'electricity' }], ['I paid the water bill', { bill_type: 'water' }], ['mark my credit card bill as paid', { bill_type: 'credit card' }]],
  family_read: [["who's in my family", {}], ['list my family members', {}]],
  family_invite: [['invite amma@example.com to my family', { email: 'amma@example.com' }]],
  kids_mode_on: [['turn on kids mode', {}], ['kids mode on', {}], ['enable kid mode', {}]],
  kids_mode_off: [['turn off kids mode', {}], ['exit kids mode', {}]],
  kid_add: [['add a kid named aarav', { name: 'Aarav' }], ['add my daughter called siri', { name: 'Siri' }]],
  messages_read: [['read my messages', {}], ['any new messages', {}], ['check my chats', {}]],
  message_requests_open: [['show my requests', {}], ['any connection requests', {}]],
  smart_home_guide: [['how do I connect alexa', { device: 'Smart Speaker' }], ['set up my smart plug', { device: 'Smart Plugs' }], ['connect the security camera', { device: 'Security Camera' }]],
  news_read: [['read the news', { category: null }], ['read business news', { category: 'Business' }], ['top tech headlines', { category: 'Tech' }], ["what's the news", { category: null }]],
  documents_read: [['which documents are expiring soon', {}], ['documents expiring', {}]],
  documents_filter: [['show my insurance documents', { category: 'Insurance' }], ['find my driving licence papers', { category: 'License' }], ['show my passport documents', { category: 'Passport' }]],
  document_add_open: [['add a document', {}], ['upload a new document', {}]],
  camera_open: [['take a photo', {}], ['click a picture', {}], ['take a selfie', {}]],
  gallery_open: [['show my photos', {}], ['open my gallery', {}]],
};
for (const a of SCREEN_ACTIONS) {
  check(`${a.id}: has test phrases`, Array.isArray(HEARS[a.id]) && HEARS[a.id].length >= 1);
}
for (const [id, cases] of Object.entries(HEARS)) {
  for (const [said, params] of cases) {
    const r = matchScreenAction(said);
    check(`${id}: hears "${said}"`, r?.id === id && JSON.stringify(r.params) === JSON.stringify(params), JSON.stringify(r));
    // The navigation reflex runs first; it must not swallow any of these.
    check(`${id}: "${said}" is not taken as plain navigation`, routeUtterance(said) === null, JSON.stringify(routeUtterance(said)));
  }
}

// ── what must NOT be taken here (goes to the brain, or is something else) ───
const NOT_HERE = [
  'share my location with family',          // fingerprint: the brain's gate
  'send 500 rupees to Ravi',                // money: fingerprint
  'pay the electricity bill',               // money moving: fingerprint, not "mark paid"
  'call 9876543210',                        // unknown number: fingerprint
  'remind me to log my mood tomorrow',      // a reminder
  'remind me to pay the water bill on the 5th',
  'log 3 glasses of water at 5 pm',         // has a time: the brain decides
  'add electricity bill tomorrow',
  'I am good',                              // small talk, not a mood log
  'I am feeling like going out',            // not a mood word
  'open health',                            // navigation, already handled
  'read my messages from Ravi out loud tomorrow',
  'delete all my documents',
  'take a photo of the bill and send it to Ravi',
  'turn off kids mode and delete the pin',
  'invite everyone to my family',            // no address: nothing to fill in
  '',
];
for (const said of NOT_HERE) {
  check(`not a screen action: "${said}"`, matchScreenAction(said) === null, JSON.stringify(matchScreenAction(said)));
}

// ── safety: the one table decides ────────────────────────────────────────────
const RISKY = ['share_location', 'money_transfer', 'call_unknown', 'salary_payment', 'voice_clone', 'delete_all', 'account_change', 'business_payment'];
for (const a of SCREEN_ACTIONS) {
  const level = levelFor({ type: a.type });
  check(`${a.id}: type '${a.type}' is in the safety table`, level !== LEVEL.NEVER, level);
  check(`${a.id}: mode '${a.mode}' is allowed at level '${level}'`, (ALLOWED_MODES[level] || []).includes(a.mode));
  check(`${a.id}: is not a fingerprint-only type`, !RISKY.includes(a.type));
}
check('only "do" actions are read-back (nothing risky runs at once)',
  SCREEN_ACTIONS.filter((a) => a.mode === 'do').every((a) => levelFor({ type: a.type }) === LEVEL.READ_BACK));
check('spoken-yes actions always wait for a tap', SCREEN_ACTIONS.filter((a) => levelFor({ type: a.type }) === LEVEL.SPOKEN_YES).every((a) => ['confirm', 'prefill'].includes(a.mode)));
check('PIN-level actions only open the screen\'s own PIN prompt', SCREEN_ACTIONS.filter((a) => levelFor({ type: a.type }) === LEVEL.PIN).every((a) => a.mode === 'gate'));
check('marking a bill paid is spoken-yes (writes a money line)', levelFor({ type: 'bill_mark_paid' }) === LEVEL.SPOKEN_YES);
check('turning kids mode off needs the PIN', levelFor({ type: 'kids_mode_off' }) === LEVEL.PIN);
check('a match reports its level', matchScreenAction('mark electricity bill paid')?.level === LEVEL.SPOKEN_YES);

// ── waves: every screen in H1 and H2 has its actions, and carries them out ──
const WAVE1 = ['/health', '/mood', '/bills', '/family', '/kids'];
const WAVE2 = ['/messages', '/smart-home', '/news', '/documents', '/camera'];
for (const [wave, paths] of [[1, WAVE1], [2, WAVE2]]) {
  for (const path of paths) {
    const actions = SCREEN_ACTIONS.filter((a) => a.path === path);
    check(`wave ${wave}: ${path} has voice actions`, actions.length > 0 && actions.every((a) => a.wave === wave));
    const src = read(`src/app${path}/page.jsx`);
    check(`${path}: registers with useScreenVoiceAction('${path}')`, src.includes(`useScreenVoiceAction('${path}'`));
    for (const a of actions) {
      check(`${path}: has a handler for ${a.id}`, new RegExp(`\\b${a.id}:\\s*async`).test(src));
    }
  }
}
check('bills shows the on-screen Yes / No', /<VoiceConfirmBar confirm=\{voice\.confirm\} \/>/.test(read('src/app/bills/page.jsx')));
check('bills: mark paid goes through confirm(), never straight to markPaid', /bill_mark_paid: async \([^)]*\{ confirm \}\)[\s\S]*?confirm\(/.test(read('src/app/bills/page.jsx')));
check('kids: voice never turns kids mode off by itself', !/kids_mode_off: async[\s\S]{0,300}disableKidsMode\(\)|kids_mode_off: async[\s\S]{0,300}setKidsMode\(false\)/.test(read('src/app/kids/page.jsx')));
check('family: no location sharing by voice on this screen', !/shareLocation\(\)/.test(read('src/app/family/page.jsx').split("useScreenVoiceAction('/family'")[1].split('}, {')[0]));

// ── the dock: screen actions run after navigation, before the brain ─────────
const dock = read('src/lib/context/aaria.jsx');
const iNav = dock.indexOf("action?.kind === 'navigate'");
const iScreen = dock.indexOf('matchScreenAction(text)');
const iBrain = dock.indexOf('await askBrain(text, auto ?');
check('dock: SOS and navigation first, then screen actions, then the brain', iNav > 0 && iScreen > iNav && iBrain > iScreen);
check('dock: never in Drive Mode', /const onRoad = .*drive\|driving\|ride/.test(dock) && /onRoad \? null : matchScreenAction/.test(dock));
check('dock: says what the screen did', /addEventListener\(SCREEN_ACTION_DONE_EVENT, onDone\)/.test(dock));

// ── hand-over to the screen: once, to the right screen, not stale ───────────
{
  const store = {};
  const events = [];
  globalThis.sessionStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
  globalThis.window = { dispatchEvent: (e) => events.push(e) };
  globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
  const a = matchScreenAction('log 2 glasses of water');
  queueScreenAction(a);
  check('queued action is announced to an open screen', events.length === 1 && events[0].type === SCREEN_ACTION_EVENT && events[0].detail.id === 'health_log_water');
  check('another screen does not take it', takePendingScreenAction('/mood') === null && store[PENDING_KEY]);
  const got = takePendingScreenAction('/health');
  check('the right screen takes it once', got?.id === 'health_log_water' && takePendingScreenAction('/health') === null);
  queueScreenAction(a);
  check('a stale action is dropped', takePendingScreenAction('/health', Date.now() + PENDING_TTL_MS + 1) === null);
  delete globalThis.window; delete globalThis.sessionStorage;
}

// ── inventory: every screen in the app is listed with how voice reaches it ──
const inv = read('docs/voice-actions-inventory.md');
function pages(dir, base = '') {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== 'api') out.push(...pages(p, `${base}/${name}`)); }
    else if (/^page\.(jsx|tsx|js)$/.test(name)) out.push(base || '/');
  }
  return out;
}
const routes = pages(new URL('src/app', root).pathname);
const missing = routes.filter((r) => !inv.includes(`\`${r}\``));
check(`inventory lists all ${routes.length} screens`, missing.length === 0, missing.join(', '));
for (const a of SCREEN_ACTIONS) check(`inventory names ${a.id}`, inv.includes(a.id));

console.log(`\nscreen-actions: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
