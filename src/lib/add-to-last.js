// src/lib/add-to-last.js
// T32 part 3 (30 Nov 2026): "add eggs too / గుడ్లు కూడా / अंडे भी" adds to what was JUST saved.
//
// Within five minutes of a list, note, task or reminder being saved, a short sentence that
// only adds one more thing goes into THAT keep ("Buy milk, bread" -> "Buy milk, bread, eggs")
// instead of becoming a second, separate keep.
// Pure functions, no model, no network, no new spend.

export const ADD_TTL_MS = 5 * 60 * 1000;
export const ADDABLE_TYPES = new Set(['purchase', 'note', 'task', 'reminder', 'shopping', 'list', 'todo']);

// Something new (a call, a time, money) is a new request, never an addition.
const NEW_THING = /\b(remind|reminder|call|ring|alarm|meeting|pay|paid|spent|rupees?|rs\.?|navigate|tomorrow|today|at \d|\d\s*(am|pm))\b|₹|గుర్తు|కాల్|అలారం|రూపాయ|రేపు|याद|कॉल|अलार्म|रुपये|कल |बजे/i;

// "me too", "I love you too", "thank you too", "मैं भी", "నేను కూడా": talk, not a list item.
const NOT_AN_ITEM = /^(i|i'm|im|me|you|we|he|she|they|it|that|this|him|her|them|thank|thanks|same|ok|okay|yes|no|so|there)\b|^(मैं|मुझे|हम|तुम|आप|वो|वह|यह|ठीक)|^(నేను|నాకు|మేము|నువ్వు|మీరు|అతను|ఆమె|అది|ఇది|సరే)/i;

const PATTERNS = [
  /^(?:also\s+|and\s+)?add\s+(.+?)(?:\s+(?:too|also|as well))?(?:\s+to\s+(?:it|that|the list|my list))?\s*$/i,
  /^(?:and\s+)?(.+?)\s+(?:too|also|as well)\s*$/i,
  /^(?:also|and also)\s+(.+?)\s*$/i,
  /^(.+?)\s+కూడా(?:\s+(?:యాడ్ చేయి|యాడ్ చెయ్|చేర్చు|చేర్చండి|కలుపు|రాయి|రాయండి|add cheyyi))?\s*$/,
  /^(.+?)\s+(?:kuda|kooda)(?:\s+(?:add cheyyi|add chey|cherchu|kalupu|rayi))?\s*$/i,
  /^(.+?)\s+भी(?:\s+(?:जोड़ दो|जोड़ो|डाल दो|लिख दो|add कर दो|ऐड कर दो))?\s*$/,
  /^(.+?)\s+bhi(?:\s+(?:jod do|daal do|likh do|add kar do))?\s*$/i,
];

/** The thing to add ("eggs"), or null when the sentence is not just "one more thing". */
export function detectAddition(text) {
  const t = String(text || '').replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!t || t.split(' ').length > 7 || NEW_THING.test(t)) return null;
  for (const re of PATTERNS) {
    const m = t.match(re);
    if (m) {
      const item = m[1].replace(/^(add|also|and)\s+/i, '').trim();
      if (item.length < 2 || item.length > 60 || item.split(' ').length > 4) continue;
      if (NOT_AN_ITEM.test(item)) continue;
      return item;
    }
  }
  return null;
}

/** "Buy milk, bread" + "eggs" -> "Buy milk, bread, eggs" (no duplicate if already there). */
export function appendItem(content, item) {
  const c = String(content || '').trim();
  const i = String(item || '').trim();
  if (!i) return c;
  if (c.toLowerCase().includes(i.toLowerCase())) return c;
  return c ? `${c.replace(/[.\s]+$/, '')}, ${i}` : i;
}

/** What Aaria says after adding. */
export function addedLine(item, lang = 'en') {
  const L = String(lang || 'en').toLowerCase().split(/[-_]/)[0];
  if (L === 'te') return `సరే, ${item} కూడా చేర్చాను.`;
  if (L === 'hi') return `ठीक है, ${item} भी जोड़ दिया।`;
  return `Added ${item}.`;
}
