// src/lib/nearby-intent.js
// Nearby shops, step 3 (30 Nov 2026): "where can I get Dolo 650 near me?" by voice.
//
// Aaria opens the "Shops near me" map with the item already typed in. She does not
// search by herself: the person still taps "Use my location" (or types a pincode) on the
// map, so location is only ever asked on that screen, once, rough (Thread 3 rules, 25 Nov).
//
// Switched off with the rest of Nearby: the caller only uses this when /api/nearby/status
// says enabled. Rule-based, no model, no network, no new spend.
//
// THE GUARD: a sentence that is about keeping something ("remind me to buy Dolo near the
// office", "note: pharmacy near me closes at 9") is never taken. A miss costs a few seconds
// (the brain answers instead); a wrong grab loses the person's reminder.

const VETO = /\b(remind|reminder|note|save|keep|add|call|message|whatsapp|navigate|directions?|take me|yaad|gurthu|gurtu|note cheyy?i?|tomorrow|today|tonight|at \d|\d\s*(am|pm|baje|gantalaku))\b|గుర్తు|నోట్|రేపు|याद|नोट|कल |बजे/i;

const EN_NEAR = '(?:near me|nearby|near by|close by|around me|near here|in my area)';
const EN_PATTERNS = [
  // where can I get / buy / find X near me
  new RegExp(`^(?:aa?r(?:i|y)a,?\\s+)?(?:where|which shops?)\\s+(?:can|do|could)?\\s*(?:i|we)?\\s*(?:get|buy|find)\\s+(.+?)\\s+${EN_NEAR}\\s*\\??$`, 'i'),
  // shops near me that have / with / selling X
  new RegExp(`^(?:aa?r(?:i|y)a,?\\s+)?(?:any\\s+)?(?:shops?|stores?)\\s+${EN_NEAR}\\s+(?:that\\s+)?(?:have|has|with|selling|sell)\\s+(.+?)\\s*\\??$`, 'i'),
  // (find|show|search for) X near me
  new RegExp(`^(?:aa?r(?:i|y)a,?\\s+)?(?:find|show(?: me)?|search(?: for)?|look for|any)?\\s*(.+?)\\s+${EN_NEAR}\\s*\\??$`, 'i'),
  // nearby X (shops)
  new RegExp(`^(?:aa?r(?:i|y)a,?\\s+)?(?:show(?: me)?\\s+)?(?:nearby|near by)\\s+(.+?)\\s*\\??$`, 'i'),
];

const TE_PATTERNS = [
  // (నా) దగ్గర(లో/్లో) X ఎక్కడ దొరుకుతుంది / ఎక్కడ ఉంది
  /^(?:నా\s+)?దగ్గర(?:లో|్లో)?\s+(.+?)\s+ఎక్కడ\s+(?:దొరుకుతుంది|దొరుకుతాయి|దొరుకుతుందు|ఉంది|ఉన్నాయి)\s*\??$/,
  // X ఎక్కడ దొరుకుతుంది
  /^(.+?)\s+ఎక్కడ\s+(?:దొరుకుతుంది|దొరుకుతాయి)\s*\??$/,
  // roman: (naa) daggara X ekkada dorukutundi
  /^(?:naa\s+)?(?:daggara|daggaralo|dhaggara)\s+(.+?)\s+ekkada\s+(?:dorukutundi|dorukutayi|undi)\s*\??$/i,
  /^(.+?)\s+ekkada\s+(?:dorukutundi|dorukutayi)\s*\??$/i,
];

const HI_PATTERNS = [
  // पास में X कहाँ मिलेगा / मिलेगी / मिलेंगे
  /^(?:आर्या,?\s+)?(?:मेरे\s+)?पास\s+(?:में\s+)?(.+?)\s+(?:कहाँ|कहां)\s+(?:मिलेगा|मिलेगी|मिलेंगे|मिलता है|मिलती है)\s*\??$/,
  /^(.+?)\s+(?:कहाँ|कहां)\s+(?:मिलेगा|मिलेगी|मिलेंगे)\s*\??$/,
  // roman: paas mein X kahan milega
  /^(?:mere\s+)?paas\s+(?:mein|me)\s+(.+?)\s+(?:kahan|kaha)\s+(?:milega|milegi|milenge)\s*\??$/i,
  /^(.+?)\s+(?:kahan|kaha)\s+(?:milega|milegi|milenge)\s*\??$/i,
];

// Words that are about "a shop", not the item: dropped from the search words.
const SHOP_WORDS = /\b(shops?|stores?|outlets?|the|a|an|some|any|me)\b|షాపులు|షాపు|షాప్|దుకాణం|दुकानें|दुकान/gi;

// Things that are not shop items, or that Drive Mode / maps already answer: left alone.
const NOT_ITEM = /^(is|are|was|what|what's|how|why|who|when|there|it|traffic|weather|rain|police|accident|petrol|diesel|fuel|cng|ev charging|charging|parking|hospital|atm|toilet|washroom|bus|metro|train|restaurant|hotel)\b/i;

function cleanQuery(q) {
  const s = String(q || '').replace(SHOP_WORDS, ' ').replace(/[?.!,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (NOT_ITEM.test(s)) return null;
  return s.length >= 2 && s.length <= 80 ? s : null;
}

/** The language the words were spoken in, from the script (else the app language). */
export function spokenLang(text, fallback = 'en') {
  const t = String(text || '');
  if (/[ఀ-౿]/.test(t)) return 'te';
  if (/[ऀ-ॿ]/.test(t)) return 'hi';
  if (/\b(ekkada|dorukutundi|daggara)\b/i.test(t)) return 'te';
  if (/\b(kahan|kaha|milega|milegi|paas)\b/i.test(t)) return 'hi';
  return String(fallback || 'en').toLowerCase().split(/[-_]/)[0] || 'en';
}

/**
 * { query, lang } when the WHOLE sentence asks which shops nearby have something; else null.
 * Example: "where can I get Dolo 650 near me" -> { query: 'Dolo 650', lang: 'en' }.
 */
export function detectNearby(text, appLang = 'en') {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length < 4 || t.length > 120) return null;
  if (VETO.test(t)) return null;
  for (const re of [...TE_PATTERNS, ...HI_PATTERNS, ...EN_PATTERNS]) {
    const m = t.match(re);
    if (m) {
      const query = cleanQuery(m[1]);
      if (query) return { query, lang: spokenLang(t, appLang) };
    }
  }
  return null;
}
