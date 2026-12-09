// src/lib/reminder-title.js
// RV-QK-1 (10 Dec 2026): a reminder's title is what to do, not what was said.
//
// WHY
// A spoken reminder was saved word for word, so the reminders list, the home
// screen and the alarm itself all read back the whole sentence:
//   "Aaria remind me to call mom tomorrow at 5 pm"
//   "రేపు ఉదయం 9 గంటలకు మందులు వేసుకోమని గుర్తు చేయి"
//   "मुझे कल सुबह 9 बजे दवाई लेने की याद दिलाना"
// The time is already in its own field and shown beside the title. Saying it
// again in the title, along with "remind me", is noise. This takes out the
// wake word, the "remind me" words and the time words, and keeps the task:
//   "Call mom" / "మందులు వేసుకోమని" / "दवाई लेना"
//
// Rules: no model, no network, the same answer every time. If cleaning would
// leave almost nothing, the original sentence is returned, so a title can get
// shorter but never empty or wrong.

// Indic scripts have no \b in JS regex: these mark a word edge by spacing.
const L = '(?<=^|[\\s,.!?;:()"\'])';
const R = '(?=$|[\\s,.!?;:()"\'])';
const NUM = '(?:\\d{1,2}(?:[:.]\\d{2})?)';

function wordRe(words, flags = 'giu') {
  return new RegExp(`${L}(?:${words.join('|')})${R}`, flags);
}

// ── Wake word, anywhere at the start ────────────────────────────────────────
const WAKE = /^\s*(?:(?:hi|hey|hello|ok|okay)\s+)?(?:aaria|aariya|aria|ariaa|arya|ఆరియా|ఆర్యా|आरिया|आर्या)[\s,.!:]*/iu;

// ── "Remind me" in each language ────────────────────────────────────────────
const EN_CUE = [
  /^\s*(?:please\s+|can\s+you\s+(?:please\s+)?|could\s+you\s+(?:please\s+)?)?(?:remind\s+me|(?:do\s+not|don'?t)\s+let\s+me\s+forget|set\s+(?:a|an|the)?\s*reminder|add\s+(?:a\s+)?reminder|create\s+(?:a\s+)?reminder|make\s+(?:a\s+)?reminder|reminder)\b\s*(?:for\s+me\s+)?/iu,
  /\s*(?:,\s*)?(?:please\s+)?remind\s+me(?:\s+about\s+it)?\s*\.?\s*$/iu,
];
// What joins "remind me" to the task: "remind me TO call", "remind me THAT ...".
const EN_LEAD = /^\s*(?:[:\-–]\s*)?(?:(?:to|that|about|of|for)\s+)+/iu;

const TE_CUE = [
  // నాకు ... గుర్తు చేయి / చేయండి / చెయ్యి / చేస్తావా / చెయ్యండి / చేయు
  new RegExp(`${L}(?:నాకు\\s+)?(?:గుర్తు\\s*(?:చేయి|చేయండి|చెయ్యి|చెయ్యండి|చేస్తావా|చేయు|చేయ్|చెయ్)|రిమైండ్\\s*(?:చేయి|చేయండి|చెయ్యి)|రిమైండర్\\s*(?:పెట్టు|పెట్టండి|సెట్\\s*చేయి))${R}`, 'giu'),
  /(?:^|\s)(?:gurthu|gurtu|guruthu)\s*chey\w*/giu,
];
const TE_LEAD = new RegExp(`^\\s*నాకు${R}`, 'iu');

const HI_CUE = [
  // ... की याद दिलाना / याद दिला देना / याद दिलाओ / रिमाइंडर लगा दो
  new RegExp(`${L}(?:मुझे\\s+)?(?:(?:की|का|के)\\s+)?याद\\s*(?:दिलाना|दिला\\s*देना|दिला\\s*दो|दिलाओ|दिलाइए|दिलाइये|दिलाना\\s*है|दिला\\s*दीजिए|दिला\\s*दीजिये|दिलाएं|दिलाएँ)${R}`, 'giu'),
  new RegExp(`${L}(?:मुझे\\s+)?भूलने\\s*(?:मत|न|नहीं)\\s*(?:देना|दो|दीजिए|दीजिये)${R}`, 'giu'),
  new RegExp(`${L}(?:रिमाइंडर|रिमाइन्डर)\\s*(?:लगा\\s*दो|लगाओ|लगा\\s*दीजिए|सेट\\s*करो|सेट\\s*कर\\s*दो)${R}`, 'giu'),
  new RegExp(`${L}(?:रिमाइंड|रिमाइन्ड)\\s*(?:करना|करो|कर\\s*देना|कर\\s*दो)${R}`, 'giu'),
  /(?:^|\s)(?:ki\s+|ka\s+)?yaad\s+dila\w*(?:\s+(?:dena|do|dijiye))?/giu,
];
// "मुझे याद दिलाना कि बैंक जाना है": once the cue is gone, मुझे and कि lead.
const HI_LEAD = new RegExp(`^\\s*(?:(?:मुझे|कि)\\s+)+`, 'iu');

// ── Time words ──────────────────────────────────────────────────────────────
const EN_MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const EN_DAY = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)';
const EN_UNIT = '(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?)';
const EN_PART = '(?:morning|afternoon|evening|night|noon|midnight)';
const EN_TIME = [
  new RegExp(`\\b(?:every|each)\\s+(?:day|morning|afternoon|evening|night|week|month|year|weekday|weekend|${EN_DAY}|\\d+\\s+${EN_UNIT})\\b`, 'giu'),
  /\b(?:daily|weekly|monthly|yearly|everyday)\b/giu,
  new RegExp(`\\b(?:in|after|within)\\s+(?:a|an|one|two|three|four|five|ten|fifteen|twenty|thirty|half\\s+an?|\\d+(?:\\.\\d+)?)\\s*(?:and\\s+a\\s+half\\s+)?${EN_UNIT}\\b`, 'giu'),
  /\b(?:in|after)\s+half\s+an?\s+hour\b/giu,
  /\b(?:the\s+)?day\s+after\s+tomorrow\b/giu,
  new RegExp(`\\b(?:(?:by|at|around|before|on|from)\\s+)?(?:tomorrow|today|tonight)(?:\\s+(?:${EN_PART}|week|month|${EN_DAY}))?\\b`, 'giu'),
  new RegExp(`\\b(?:(?:by|at|around|before|on|from)\\s+)?(?:this|next)\\s+(?:${EN_PART}|week|month)\\b`, 'giu'),
  new RegExp(`\\b(?:on\\s+)?(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+of\\s+(?:every|each|the)\\s+month\\b`, 'giu'),
  new RegExp(`\\b(?:(?:on|next|this|coming|before|by|till|until)\\s+)?${EN_DAY}(?:\\s+${EN_PART})?\\b`, 'giu'),
  new RegExp(`\\b(?:on\\s+)?(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${EN_MONTH}\\b`, 'giu'),
  new RegExp(`\\b(?:on\\s+)?${EN_MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, 'giu'),
  /\b(?:on|by|before)\s+(?:the\s+)?\d{1,2}(?:st|nd|rd|th)\b/giu,
  /\b(?:after|before)\s+(?:lunch|dinner|breakfast)\b/giu,
  new RegExp(`\\b(?:(?:at|by|around|before|after|till|until)\\s+)?${NUM}\\s*(?:a\\.?m\\.?|p\\.?m\\.?|o'?\\s*clock)(?=\\W|$)`, 'giu'),
  new RegExp(`\\b(?:at|by|around|before|till|until)\\s+${NUM}\\b`, 'giu'),
  new RegExp(`\\b(?:in\\s+the|at|by|before)\\s+(?:${EN_PART})\\b`, 'giu'),
];

const TE_TIME = [
  wordRe(['ప్రతి\\s*రోజు', 'ప్రతిరోజూ', 'ప్రతి\\s*రోజూ', 'రోజూ', 'ప్రతి\\s*వారం', 'ప్రతి\\s*నెల',
    'ప్రతి\\s*(?:సోమవారం|మంగళవారం|బుధవారం|గురువారం|శుక్రవారం|శనివారం|ఆదివారం)']),
  new RegExp(`${L}(?:ప్రతి\\s*నెల\\s*)?\\d{1,2}\\s*(?:వ|వది|వ\\s*తారీఖు)?\\s*(?:తేదీన|తేదీ|తారీఖున|తారీఖు)${R}`, 'giu'),
  wordRe(['(?:ఈ\\s*రోజు|ఈరోజు|ఇవాళ|రేపు|ఎల్లుండి)\\s*రాత్రి(?:కి)?']),
  // డిసెంబర్ 25న / 25 డిసెంబర్ న: a month only counts next to a day number.
  new RegExp(`${L}(?:(?:జనవరి|ఫిబ్రవరి|మార్చి|ఏప్రిల్|మే|జూన్|జూలై|జులై|ఆగస్టు|ఆగస్ట్|సెప్టెంబర్|అక్టోబర్|నవంబర్|డిసెంబర్)\\s*\\d{1,2}\\s*(?:న|వ\\s*తేదీన|తేదీన)?|\\d{1,2}\\s*(?:జనవరి|ఫిబ్రవరి|మార్చి|ఏప్రిల్|మే|జూన్|జూలై|జులై|ఆగస్టు|ఆగస్ట్|సెప్టెంబర్|అక్టోబర్|నవంబర్|డిసెంబర్)(?:\\s*న)?)${R}`, 'giu'),
  wordRe(['(?:నెలకు|వారానికి|రోజుకు|రోజుకి)\\s*ఒకసారి']),
  wordRe(['ఎల్లుండి', 'రేపు', 'ఈరోజు', 'ఈ\\s*రోజు', 'ఇవాళ', 'ఇవ్వాళ', 'ఈ\\s*రాత్రి', 'ఈ\\s*సాయంత్రం']),
  wordRe(['(?:సోమ|మంగళ|బుధ|గురు|శుక్ర|శని|ఆది)వారం(?:\\s*నాడు)?']),
  wordRe(['ఉదయం', 'ఉదయాన్నే', 'పొద్దున', 'పొద్దున్నే', 'మధ్యాహ్నం', 'సాయంత్రం', 'రాత్రికి']),
  // రాత్రి alone is also part of "రాత్రి భోజనం" (dinner): only as a time.
  new RegExp(`${L}రాత్రి(?=\\s*\\d)`, 'giu'),
  // 9 గంటలకు, 5:30 కి, 10 నిమిషాల్లో, 2 గంటల్లో, అర గంటలో
  new RegExp(`${L}${NUM}\\s*(?:గంటలకు|గంటలకి|గంటకు|గంటకి|గంటల\\s*కి|కి|కు)${R}`, 'giu'),
  new RegExp(`${L}(?:${NUM}|ఒక|రెండు|మూడు|అర)\\s*(?:నిమిషాల్లో|నిమిషాలలో|నిమిషంలో|నిమిషాల\\s*తర్వాత|గంటల్లో|గంటలలో|గంటలో|గంట\\s*తర్వాత|గంటల\\s*తర్వాత|రోజుల్లో|రోజుల\\s*తర్వాత)${R}`, 'giu'),
];

const HI_TIME = [
  wordRe(['हर\\s*(?:रोज़|रोज|दिन|सुबह|शाम|रात|हफ्ते|हफ़्ते|महीने|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार|रविवार)(?:\\s*को)?', 'रोज़ाना', 'रोजाना', 'रोज़', 'रोज', 'प्रतिदिन']),
  new RegExp(`${L}(?:हर\\s*महीने\\s*)?(?:की\\s*)?\\d{1,2}\\s*(?:तारीख|तारीख़)\\s*(?:को)?${R}`, 'giu'),
  wordRe(['(?:अगले|इस|आने\\s*वाले)\\s*(?:सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार|रविवार|हफ्ते|हफ़्ते|महीने)(?:\\s*को)?']),
  wordRe(['(?:आज|कल)?\\s*(?:सुबह|दोपहर|शाम|रात)\\s*तक']),
  // 25 दिसंबर को / दिसंबर 25 को: a month only counts next to a day number.
  new RegExp(`${L}(?:\\d{1,2}\\s*(?:जनवरी|फ़रवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर)|(?:जनवरी|फ़रवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर)\\s*\\d{1,2})(?:\\s*को)?${R}`, 'giu'),
  wordRe(['परसों', 'आज\\s*रात', 'कल\\s*रात', 'कल', 'आज']),
  wordRe(['(?:सोम|मंगल|बुध|गुरु|शुक्र|शनि|रवि)वार(?:\\s*को)?']),
  wordRe(['सुबह\\s*को', 'दोपहर\\s*को', 'शाम\\s*को', 'रात\\s*को', 'सुबह', 'सवेरे', 'दोपहर', 'शाम']),
  // रात alone is also part of "रात का खाना" (dinner): only as a time.
  new RegExp(`${L}रात(?=\\s*(?:\\d|साढ़े|सवा|पौने))`, 'giu'),
  // 9 बजे, साढ़े 5 बजे, 10 मिनट में, 2 घंटे बाद
  new RegExp(`${L}(?:साढ़े\\s*|सवा\\s*|पौने\\s*)?${NUM}\\s*बजे(?:\\s*(?:तक|को|से\\s*पहले))?${R}`, 'giu'),
  new RegExp(`${L}(?:${NUM}|एक|दो|तीन|आधे|आधा)\\s*(?:मिनट|मिनिट|घंटे|घंटा|दिन)\\s*(?:में|बाद|के\\s*बाद)${R}`, 'giu'),
];

// Hindi joins the task to the cue with an oblique infinitive: "लेने की याद
// दिलाना". Once the cue is gone, "लेने" reads as half a sentence; the plain
// infinitive "लेना" is how a to-do is written.
function hindiInfinitive(s) {
  return s.replace(/([ऀ-ॿ]+)ने\s*(?:की|का|के)?\s*$/u, '$1ना');
}

function tidy(s) {
  return s
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.!?])/g, '$1')
    .replace(/^[\s,.;:!?\-–]+/, '')
    .replace(/[\s,;:\-–]+$/, '')
    .replace(/\s+(?:at|on|by|in|to|for|and|of)\s*$/i, '')
    .replace(/[.!]+$/, '')
    .trim();
}

function letters(s) {
  return (String(s).match(/[\p{L}\p{M}]/gu) || []).length;
}

/**
 * The title to show (and say) for a reminder.
 * @param {string} text  what was said, or what was typed
 * @returns {string}     the task, or `text` itself when nothing better is left
 */
export function reminderTitle(text) {
  const original = String(text ?? '').trim();
  if (!original) return '';

  let s = original.replace(WAKE, '');

  for (const re of EN_CUE) s = s.replace(re, ' ');
  for (const re of TE_CUE) s = s.replace(re, ' ');
  for (const re of HI_CUE) s = s.replace(re, ' ');

  for (const re of [...EN_TIME, ...TE_TIME, ...HI_TIME]) s = s.replace(re, ' ');

  // A time said FIRST ("At 9 tonight remind me to ...") hid "remind me" from
  // the start-of-sentence rule above; with the time gone, try once more.
  s = tidy(s);
  for (const re of EN_CUE) s = s.replace(re, ' ');

  s = tidy(s);
  s = s.replace(EN_LEAD, '').replace(TE_LEAD, '').replace(HI_LEAD, '');
  s = s.replace(/\s+అని$/u, ''); // "... కాల్ చేయి అని": the quote mark of the cue
  s = tidy(s);
  if (/[ऀ-ॿ]/u.test(s)) s = tidy(hindiInfinitive(s));

  // Too little left: the sentence was mostly time words ("remind me at 5").
  if (letters(s) < 2) return original;

  // Latin script: a title starts with a capital. Indic scripts have no case.
  if (/^[a-z]/.test(s)) s = s[0].toUpperCase() + s.slice(1);
  return s;
}

export default reminderTitle;
