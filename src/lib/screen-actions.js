// src/lib/screen-actions.js
// Voice actions for every screen (master plan H1 wave 1 and H2 wave 2).
//
// WHAT THIS IS
// "Open health" already worked by voice (src/lib/aaria-router.js). This file
// adds the MAIN ACTIONS of each screen: "log 3 glasses of water", "I'm feeling
// good", "which bills are due", "turn on kids mode", "read the news",
// "take a photo". It is the same kind of on-phone reflex as navigation: it
// runs before the brain, answers in under a millisecond, and returns null for
// anything it does not fully recognise, so the utterance goes to the brain
// untouched.
//
// HOW AN ACTION RUNS
// The dock (src/lib/context/aaria.jsx) asks matchScreenAction(). On a match it
// queues the action, opens the screen if needed, and the screen's own code
// carries it out through useScreenVoiceAction (src/lib/hooks/). The screen
// reports back a sentence, which Aaria says. The screen uses the SAME function
// its buttons use, so a voice action can never do more than a tap could.
//
// SAFETY - THE ONE TABLE STILL DECIDES (src/lib/action-levels.js)
// Every action names an action-levels type. Its level fixes what the reflex
// may do with it:
//   read_back  -> mode 'do'       done at once and said back
//   read_back  -> mode 'prefill'  the screen's form opens filled in; Save is a tap
//   spoken_yes -> mode 'confirm'  the screen shows "Yes / No"; nothing is
//                                 written until the person taps Yes
//             -> mode 'prefill'  as above (the Save tap is the yes)
//   pin        -> mode 'gate'     only the screen's OWN PIN/fingerprint prompt
//                                 is opened; the reflex never gets past it
//   never      -> not allowed here at all
// Money moving, sharing location and calling unknown numbers are NOT in this
// table: those phrases return null and go to the brain, where the fingerprint
// gate lives (master plan rule: a spoken yes is never enough for those).
// ALLOWED_MODES below is checked at load time and by tests/screen-actions.test.mjs.

import { levelFor, LEVEL } from './action-levels.js';

export const SCREEN_ACTION_EVENT = 'qk:screen-action';
export const SCREEN_ACTION_DONE_EVENT = 'qk:screen-action-done';
export const PENDING_KEY = 'qk_pending_screen_action';
export const PENDING_TTL_MS = 15000;

export const ALLOWED_MODES = Object.freeze({
  [LEVEL.READ_BACK]:  ['do', 'prefill'],
  [LEVEL.SPOKEN_YES]: ['confirm', 'prefill'],
  [LEVEL.PIN]:        ['gate'],
  [LEVEL.NEVER]:      [],
  [LEVEL.NO_ACTION]:  [],
});

// ── reading what was said ────────────────────────────────────────────────────
const WAKE = /^\s*(hey\s+|ok\s+|okay\s+)?(aaria|aria)\s*[,:;.!-]*\s*/i;
const POLITE = /\b(please|kindly|can you|could you|would you|for me|now|aaria)\b/g;

export function plainText(raw) {
  return String(raw || '')
    .replace(WAKE, '')
    .toLowerCase()
    .replace(/[,!?;:—–]+/g, ' ')
    .replace(/\.(?=\s|$)/g, ' ')            // a full stop, not the dot in 6.5 or an email
    .replace(POLITE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Anything that says WHEN, or a reminder verb, belongs to the brain: "log my
// mood tomorrow at 9" is a reminder, not a mood entry. Same rule as the
// navigation reflex: a missed shortcut costs seconds, a lost reminder costs trust.
const LATER = /\b(remind|remember|tomorrow|tonight|yesterday|next week|next month|every day|daily at|at \d|\d\s*(am|pm)|o'?clock|later|after \d)\b|कल|రేపు/i;

const NUM_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, half: 0.5 };
function num(s) {
  if (s == null) return null;
  const t = String(s).trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  return Object.prototype.hasOwnProperty.call(NUM_WORDS, t) ? NUM_WORDS[t] : null;
}
const N = '(\\d+(?:\\.\\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';

// ── moods, said the way people say them ──────────────────────────────────────
const MOOD_WORDS = [
  { value: 5, words: ['great', 'amazing', 'awesome', 'fantastic', 'excellent', 'very happy', 'bahut accha', 'chala bagundi'] },
  { value: 4, words: ['good', 'happy', 'fine', 'nice', 'accha', 'bagundi', 'खुश'] },
  { value: 3, words: ['okay', 'ok', 'alright', 'so so', 'normal', 'theek', 'theek hai', 'average'] },
  { value: 2, words: ['low', 'sad', 'down', 'tired', 'stressed', 'upset', 'not good', 'udaas', 'उदास'] },
  { value: 1, words: ['bad', 'terrible', 'awful', 'very sad', 'very bad', 'depressed', 'horrible', 'bura'] },
];
function moodValue(word) {
  const w = String(word || '').trim();
  // longest phrases first, so "very happy" is not read as "happy"
  const all = MOOD_WORDS.flatMap((m) => m.words.map((x) => ({ x, v: m.value }))).sort((a, b) => b.x.length - a.x.length);
  const hit = all.find((e) => e.x === w);
  return hit ? hit.v : null;
}

const BILL_TYPES = ['electricity', 'power', 'water', 'gas', 'internet', 'wifi', 'broadband', 'mobile', 'phone', 'dth', 'rent', 'credit card', 'insurance', 'loan', 'emi', 'maintenance', 'school fees', 'fees', 'ott', 'netflix'];
const BILL_RE = BILL_TYPES.map((b) => b.replace(/ /g, '\\s+')).join('|');

const NEWS_CATS = { india: 'India', indian: 'India', business: 'Business', technology: 'Tech', tech: 'Tech', health: 'Health' };
const DOC_CATS = { passport: 'Passport', aadhaar: 'Aadhar', aadhar: 'Aadhar', pan: 'PAN', insurance: 'Insurance', license: 'License', licence: 'License', 'driving licence': 'License', 'driving license': 'License', property: 'Property', financial: 'Financial', bank: 'Financial', medical: 'Medical', health: 'Medical', vaccination: 'Vaccination', vaccine: 'Vaccination', vehicle: 'Vehicle', car: 'Vehicle', bike: 'Vehicle' };
const DEVICES = { alexa: 'Smart Speaker', 'amazon alexa': 'Smart Speaker', 'google home': 'Smart Speaker', 'smart speaker': 'Smart Speaker', speaker: 'Smart Speaker', 'smart lights': 'Smart Lights', lights: 'Smart Lights', 'smart bulb': 'Smart Lights', bulb: 'Smart Lights', 'smart plug': 'Smart Plugs', plug: 'Smart Plugs', thermostat: 'Smart Thermostat', 'smart lock': 'Smart Lock', 'door lock': 'Smart Lock', 'security camera': 'Security Camera', cctv: 'Security Camera' };

/**
 * THE TABLE. One entry per screen action.
 *   id      stable name (the screen registers a handler under it)
 *   path    the screen that carries it out
 *   wave    1 or 2 (master plan H1 / H2)
 *   type    the action-levels type that decides its safety level
 *   mode    see the header
 *   match   (text) -> params object, or null. Whole-utterance patterns only.
 *   say     what Aaria says while the screen opens (the screen says the result)
 */
export const SCREEN_ACTIONS = [
  // ── WAVE 1: health ─────────────────────────────────────────────────────────
  {
    id: 'health_log_water', path: '/health', wave: 1, type: 'health_log', mode: 'do',
    match: (t) => {
      const m = t.match(new RegExp(`^(?:log|add|i (?:drank|had)|i've had|drank|had)\\s+${N}\\s+(?:glass|glasses)(?: of water)?(?: today)?$`));
      return m && num(m[1]) ? { water: num(m[1]) } : null;
    },
    say: () => 'Logging water.',
  },
  {
    id: 'health_log_sleep', path: '/health', wave: 1, type: 'health_log', mode: 'do',
    match: (t) => {
      const m = t.match(new RegExp(`^(?:i slept|slept|log|log sleep|sleep)\\s+${N}\\s+(?:hours?|hrs?)(?: of sleep| sleep)?(?: last night)?$`));
      return m && num(m[1]) != null && num(m[1]) <= 24 ? { sleep: num(m[1]) } : null;
    },
    say: () => 'Logging sleep.',
  },
  {
    id: 'health_log_exercise', path: '/health', wave: 1, type: 'health_log', mode: 'do',
    match: (t) => {
      const m = t.match(new RegExp(`^(?:i (?:exercised|walked|worked out|ran|did yoga)(?: for)?|log|log exercise|exercise(?:d)?(?: for)?)\\s+${N}\\s+(?:minutes?|mins?)(?: of exercise| exercise| walk| workout)?(?: today)?$`));
      return m && num(m[1]) ? { exercise: num(m[1]) } : null;
    },
    say: () => 'Logging exercise.',
  },
  {
    id: 'health_read', path: '/health', wave: 1, type: 'health_read', mode: 'do',
    match: (t) => (/^(?:how(?:'s| is) my health|read my health(?: summary)?|my health (?:summary|today)|health summary|how much water (?:did i drink|have i had)(?: today)?|what is my (?:health )?streak)$/.test(t) ? {} : null),
    say: () => 'Checking your health log.',
  },

  // ── WAVE 1: mood ───────────────────────────────────────────────────────────
  {
    id: 'mood_log', path: '/mood', wave: 1, type: 'mood_log', mode: 'do',
    match: (t) => {
      const m = t.match(/^(?:i(?: am|'m)? feeling|i feel|i am|i'm|feeling|log (?:my )?mood(?: as)?|my mood is|mood)\s+(?:really |so |a bit |quite )?(.+?)(?: today)?$/);
      if (!m) return null;
      const v = moodValue(m[1]) ?? moodValue(m[1].replace(/^very\s+/, ''));
      const strong = /^(?:i(?: am|'m)? feeling|i feel|feeling|log (?:my )?mood|my mood is|mood)\b/.test(t);
      // "I am good" alone is small talk unless the person is clearly logging.
      return v && strong ? { mood: v } : null;
    },
    say: () => 'Noting your mood.',
  },
  {
    id: 'mood_read', path: '/mood', wave: 1, type: 'mood_read', mode: 'do',
    match: (t) => (/^(?:how(?:'s| has| is) my mood(?: been)?(?: this week| lately)?|read my mood(?: log| history)?|my mood (?:history|this week))$/.test(t) ? {} : null),
    say: () => 'Looking at your mood log.',
  },

  // ── WAVE 1: bills ──────────────────────────────────────────────────────────
  {
    id: 'bills_read', path: '/bills', wave: 1, type: 'bills_read', mode: 'do',
    match: (t) => (/^(?:which|what) bills (?:are )?(?:due|pending|coming up)(?: this month| soon)?$|^(?:any|my) (?:bills )?(?:due|pending) bills?$|^read my bills$|^bills due$/.test(t) ? {} : null),
    say: () => 'Checking your bills.',
  },
  {
    id: 'bill_add', path: '/bills', wave: 1, type: 'bill_add', mode: 'prefill',
    match: (t) => {
      const m = t.match(new RegExp(`^(?:add|new|save)\\s+(?:a\\s+|an\\s+|my\\s+)?(${BILL_RE})\\s+bill(?:\\s+(?:of|for)\\s+(?:rs\\.?\\s*|₹\\s*)?(\\d+)(?:\\s*(?:rupees|rs))?)?(?:\\s+due\\s+(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?)?$`));
      if (!m) return null;
      const day = m[3] ? Number(m[3]) : null;
      return { bill_type: m[1].replace(/\s+/g, ' '), amount: m[2] ? Number(m[2]) : null, due_day: day && day >= 1 && day <= 31 ? day : null };
    },
    say: (p) => `Opening a new ${p.bill_type} bill. Check it and tap Save.`,
  },
  {
    id: 'bill_mark_paid', path: '/bills', wave: 1, type: 'bill_mark_paid', mode: 'confirm',
    match: (t) => {
      const m = t.match(new RegExp(`^(?:mark|set)\\s+(?:the\\s+|my\\s+)?(${BILL_RE})\\s+bill\\s+(?:as\\s+)?paid$|^(?:i\\s+)?paid\\s+(?:the\\s+|my\\s+)?(${BILL_RE})\\s+bill$`));
      return m ? { bill_type: (m[1] || m[2]).replace(/\s+/g, ' ') } : null;
    },
    say: (p) => `Mark the ${p.bill_type} bill paid? Tap Yes on the screen.`,
  },

  // ── WAVE 1: family ─────────────────────────────────────────────────────────
  {
    id: 'family_read', path: '/family', wave: 1, type: 'family_read', mode: 'do',
    match: (t) => (/^(?:who(?:'s| is) in my family|read my family(?: members)?|my family members|list (?:my )?family(?: members)?)$/.test(t) ? {} : null),
    say: () => 'Checking your family.',
  },
  {
    id: 'family_invite', path: '/family', wave: 1, type: 'family_invite', mode: 'prefill',
    match: (t) => {
      const m = t.match(/^(?:invite|add)\s+(\S+@\S+\.\S+)\s+(?:to|in|into)\s+(?:my\s+)?family$/);
      return m ? { email: m[1] } : null;
    },
    say: (p) => `Opening an invite for ${p.email}. Tap Send to invite them.`,
  },

  // ── WAVE 1: kids ───────────────────────────────────────────────────────────
  {
    id: 'kids_mode_on', path: '/kids', wave: 1, type: 'kids_mode_on', mode: 'do',
    match: (t) => (/^(?:turn on|switch on|start|enable) kids? mode$|^kids? mode on$/.test(t) ? {} : null),
    say: () => 'Turning on Kids mode.',
  },
  {
    id: 'kids_mode_off', path: '/kids', wave: 1, type: 'kids_mode_off', mode: 'gate',
    match: (t) => (/^(?:turn off|switch off|stop|disable|exit) kids? mode$|^kids? mode off$/.test(t) ? {} : null),
    say: () => 'Kids mode needs your PIN on the screen to turn off.',
  },
  {
    id: 'kid_add', path: '/kids', wave: 1, type: 'kid_add', mode: 'prefill',
    match: (t) => {
      const m = t.match(/^add (?:a |my )?(?:kid|child|son|daughter)(?: named| called)? ([a-z][a-z .'-]{0,40})$/);
      return m ? { name: m[1].trim().replace(/\b\w/g, (c) => c.toUpperCase()) } : null;
    },
    say: (p) => `Opening a profile for ${p.name}. Tap Save to keep it.`,
  },

  // ── WAVE 2: messages ───────────────────────────────────────────────────────
  {
    id: 'messages_read', path: '/messages', wave: 2, type: 'messages_read', mode: 'do',
    match: (t) => (/^(?:read|check) my (?:messages|chats)$|^(?:any|do i have any) (?:new |unread )?messages$|^(?:new|unread) messages$/.test(t) ? {} : null),
    say: () => 'Checking your messages.',
  },
  {
    id: 'message_requests_open', path: '/messages', wave: 2, type: 'message_requests_open', mode: 'do',
    match: (t) => (/^(?:show|open|check) (?:my )?(?:message |connection )?requests$|^(?:any )?(?:connection|message) requests$/.test(t) ? {} : null),
    say: () => 'Opening your requests.',
  },

  // ── WAVE 2: smart home ─────────────────────────────────────────────────────
  {
    id: 'smart_home_guide', path: '/smart-home', wave: 2, type: 'smart_home_guide', mode: 'do',
    match: (t) => {
      const keys = Object.keys(DEVICES).sort((a, b) => b.length - a.length).map((k) => k.replace(/ /g, '\\s+')).join('|');
      const m = t.match(new RegExp(`^(?:how (?:do|can) i (?:connect|set up|setup|link)|(?:connect|set up|setup|link)|help me (?:connect|set up))\\s+(?:my\\s+|the\\s+|a\\s+)?(${keys})(?: to quietkeep| with quietkeep)?$`));
      return m ? { device: DEVICES[m[1].replace(/\s+/g, ' ')] } : null;
    },
    say: (p) => `Opening the ${p.device} guide.`,
  },

  // ── WAVE 2: news ───────────────────────────────────────────────────────────
  {
    id: 'news_read', path: '/news', wave: 2, type: 'news_read', mode: 'do',
    match: (t) => {
      const cats = Object.keys(NEWS_CATS).join('|');
      const m = t.match(new RegExp(`^(?:read|tell me|what(?:'s| is)(?: in)?|give me)(?: me)?(?: the)?(?: latest| top)?(?: (${cats}))? (?:news|headlines)$|^(?:latest|top) (?:(${cats}) )?(?:news|headlines)$`));
      if (!m) return null;
      const c = m[1] || m[2];
      return { category: c ? NEWS_CATS[c] : null };
    },
    say: () => 'Getting the headlines.',
  },

  // ── WAVE 2: documents ──────────────────────────────────────────────────────
  {
    id: 'documents_read', path: '/documents', wave: 2, type: 'documents_read', mode: 'do',
    match: (t) => (/^(?:which|what|any) documents? (?:are )?(?:expiring|expire|due)(?: soon)?$|^(?:documents|papers) expiring(?: soon)?$|^read my documents$/.test(t) ? {} : null),
    say: () => 'Checking your documents.',
  },
  {
    id: 'documents_filter', path: '/documents', wave: 2, type: 'documents_filter', mode: 'do',
    match: (t) => {
      const keys = Object.keys(DOC_CATS).sort((a, b) => b.length - a.length).map((k) => k.replace(/ /g, '\\s+')).join('|');
      const m = t.match(new RegExp(`^(?:show|open|find)(?: me)? (?:my )?(${keys}) (?:documents|papers|docs)$`));
      return m ? { category: DOC_CATS[m[1].replace(/\s+/g, ' ')] } : null;
    },
    say: (p) => `Showing your ${p.category} documents.`,
  },
  {
    id: 'document_add_open', path: '/documents', wave: 2, type: 'document_add_open', mode: 'prefill',
    match: (t) => (/^(?:add|upload|save) (?:a )?(?:new )?document$/.test(t) ? {} : null),
    say: () => 'Opening a new document. Pick the file and tap Save.',
  },

  // ── WAVE 2: camera ─────────────────────────────────────────────────────────
  {
    id: 'camera_open', path: '/camera', wave: 2, type: 'camera_open', mode: 'do',
    match: (t) => (/^(?:take|click|capture) (?:a )?(?:photo|picture|pic|selfie)$|^open the camera and take a photo$/.test(t) ? {} : null),
    say: () => 'Opening the camera.',
  },
  {
    id: 'gallery_open', path: '/camera', wave: 2, type: 'gallery_open', mode: 'do',
    match: (t) => (/^(?:show|open) (?:my )?(?:photos|pictures|gallery|photo gallery|captures)$/.test(t) ? {} : null),
    say: () => 'Opening your photos.',
  },
];

// Fail loudly at load time if a table entry breaks the safety rule.
for (const a of SCREEN_ACTIONS) {
  const level = levelFor({ type: a.type });
  if (!(ALLOWED_MODES[level] || []).includes(a.mode)) {
    throw new Error(`screen-actions: ${a.id} has mode '${a.mode}' but level '${level}'`);
  }
}

/**
 * Is this utterance one of a screen's main actions?
 * @returns {null | { id, path, wave, type, level, mode, params, spoken }}
 */
export function matchScreenAction(raw) {
  const t = plainText(raw);
  if (!t || t.length > 120) return null;
  if (LATER.test(t)) return null;
  for (const a of SCREEN_ACTIONS) {
    let params = null;
    try { params = a.match(t); } catch { params = null; }
    if (!params) continue;
    return { id: a.id, path: a.path, wave: a.wave, type: a.type, level: levelFor({ type: a.type }), mode: a.mode, params, spoken: a.say(params) };
  }
  return null;
}

/** Hand an action to the screen (now, or once it has opened). Browser only. */
export function queueScreenAction(action) {
  if (typeof window === 'undefined' || !action) return;
  const item = { ...action, at: Date.now() };
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify(item)); } catch { /* private mode */ }
  try { window.dispatchEvent(new CustomEvent(SCREEN_ACTION_EVENT, { detail: item })); } catch { /* never block */ }
}

/** Take the queued action for this screen, once. */
export function takePendingScreenAction(path, now = Date.now()) {
  if (typeof window === 'undefined') return null;
  let item = null;
  try { item = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null'); } catch { item = null; }
  if (!item || item.path !== path) return null;
  try { sessionStorage.removeItem(PENDING_KEY); } catch { /* ignore */ }
  if (!item.at || now - item.at > PENDING_TTL_MS) return null;
  return item;
}

export default matchScreenAction;
