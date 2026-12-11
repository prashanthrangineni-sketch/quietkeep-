// Words for the "add the SOS tile" card on the Emergency screen, in the
// app's three languages. Picked by the app language (en-IN, hi-IN, te-IN);
// anything else gets English.

const WORDS = {
  en: {
    title: 'Put SOS in your quick settings',
    why: 'Then SOS is one swipe away, even on the lock screen, without opening the app.',
    add: 'Add SOS tile',
    adding: 'Asking your phone…',
    added: 'SOS is in your quick settings. Swipe down from the top to see it.',
    notAdded: 'The tile was not added. You can add it by hand:',
    stepsTitle: 'Add it by hand:',
    steps: [
      'Swipe down from the top of the screen twice to open quick settings.',
      'Tap the pencil (Edit). On Samsung: tap ⋮ at the top right, then "Edit buttons".',
      'Find "SOS" (QuietKeep) and drag it up into your buttons.',
      'Tap Done. SOS now works from the lock screen too.',
    ],
    hide: 'Not now',
  },
  hi: {
    title: 'SOS को क्विक सेटिंग्स में रखें',
    why: 'फिर SOS बस एक स्वाइप दूर होगा, लॉक स्क्रीन पर भी, ऐप खोले बिना।',
    add: 'SOS टाइल जोड़ें',
    adding: 'फ़ोन से पूछ रहे हैं…',
    added: 'SOS आपकी क्विक सेटिंग्स में है। देखने के लिए ऊपर से नीचे स्वाइप करें।',
    notAdded: 'टाइल नहीं जुड़ी। आप इसे खुद जोड़ सकते हैं:',
    stepsTitle: 'खुद जोड़ें:',
    steps: [
      'क्विक सेटिंग्स खोलने के लिए स्क्रीन के ऊपर से दो बार नीचे स्वाइप करें।',
      'पेंसिल (Edit) दबाएँ। Samsung पर: ऊपर दाईं ओर ⋮ दबाएँ, फिर "Edit buttons"।',
      '"SOS" (QuietKeep) ढूँढें और उसे खींचकर अपने बटनों में ऊपर रखें।',
      'Done दबाएँ। अब SOS लॉक स्क्रीन से भी चलेगा।',
    ],
    hide: 'अभी नहीं',
  },
  te: {
    title: 'SOS ని క్విక్ సెట్టింగ్స్‌లో పెట్టండి',
    why: 'అప్పుడు యాప్ తెరవకుండానే, లాక్ స్క్రీన్ నుంచి కూడా SOS ఒక్క స్వైప్ దూరంలో ఉంటుంది.',
    add: 'SOS టైల్ జోడించండి',
    adding: 'ఫోన్‌ని అడుగుతున్నాం…',
    added: 'SOS మీ క్విక్ సెట్టింగ్స్‌లో ఉంది. చూడటానికి పై నుంచి కిందికి స్వైప్ చేయండి.',
    notAdded: 'టైల్ జోడించబడలేదు. మీరే జోడించవచ్చు:',
    stepsTitle: 'మీరే జోడించండి:',
    steps: [
      'క్విక్ సెట్టింగ్స్ తెరవడానికి స్క్రీన్ పై నుంచి రెండు సార్లు కిందికి స్వైప్ చేయండి.',
      'పెన్సిల్ (Edit) నొక్కండి. Samsung లో: పై కుడివైపు ⋮ నొక్కి, "Edit buttons" ఎంచుకోండి.',
      '"SOS" (QuietKeep) ని వెతికి, మీ బటన్లలోకి పైకి లాగండి.',
      'Done నొక్కండి. ఇప్పుడు లాక్ స్క్రీన్ నుంచి కూడా SOS పనిచేస్తుంది.',
    ],
    hide: 'ఇప్పుడు కాదు',
  },
};

export function tileWords(lang) {
  const l = String(lang || '').toLowerCase().slice(0, 2);
  return WORDS[l] || WORDS.en;
}

export const TILE_LANGS = Object.keys(WORDS);
