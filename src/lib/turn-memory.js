// src/lib/turn-memory.js
// T32 (30 Nov 2026): conversation memory, part 1 - "him / her / ఆయనకి / उसे".
//
// Aaria remembers the last person a reply was about, on THIS phone and for five minutes.
// "Call Ravi Kumar" ... "remind me to call him at 6" -> "remind me to call Ravi Kumar at 6".
// The changed sentence is what is sent and what the person sees, so nothing happens
// behind their back; calling still follows every existing rule (asking, fingerprint).
//
// Only when the sentence is about contacting someone (call / message / tell ...), so
// "buy her a gift" is never touched. Kept in memory only: no storage, no server.
// Pure functions, no model, no network, no new spend.

export const PERSON_TTL_MS = 5 * 60 * 1000;

/** The memory after a reply that was about `name` (or unchanged when there is no name). */
export function rememberPerson(memory, name, now = Date.now()) {
  const n = String(name || '').trim();
  if (!n) return memory || null;
  return { name: n, at: now };
}

const CONTACT_VERB = /\b(call|ring|dial|phone|message|text|whatsapp|sms|tell|ask|remind)\b|కాల్|ఫోన్|మెసేజ్|చెప్పు|చెప్పండి|कॉल|फोन|फ़ोन|मैसेज|बोलो|बोल दो|बताओ|\b(karo|kar do|cheyyi|cheyi|chey)\b/i;

// The pronoun, with what comes after the name in that language kept outside the match.
const SWAPS = [
  { re: /\b(him|her|them)\b/i, to: (n) => n },
  { re: /(ఆయనకి|ఆయనకు|ఆమెకి|ఆమెకు|అతనికి|అతనికు|తనకి|తనకు|వాళ్ళకి|వాళ్లకి)/, to: (n) => `${n}కి` },
  { re: /\b(aayanaki|ayanaki|aameki|ameki|athaniki|thanaki|valllaki|vallaki)\b/i, to: (n) => `${n}ki` },
  { re: /(उसे|उसको|उनको|उन्हें|इसे|इनको)/, to: (n) => `${n} को` },
  { re: /\b(usko|unko|unhe|unhen)\b/i, to: (n) => `${n} ko` },
];

/**
 * { text, person } - the sentence with "him/her/..." replaced by the remembered person,
 * or the sentence unchanged (person null) when there is nothing safe to replace.
 */
export function resolvePronouns(text, memory, now = Date.now()) {
  const t = String(text || '');
  if (!memory?.name || now - memory.at > PERSON_TTL_MS) return { text: t, person: null };
  if (!CONTACT_VERB.test(t)) return { text: t, person: null };
  for (const { re, to } of SWAPS) {
    if (re.test(t)) return { text: t.replace(re, to(memory.name)), person: memory.name };
  }
  return { text: t, person: null };
}
