// src/lib/unsent-words.js
// RV-QK-2, "tap-to-talk never fails": what Aaria says when spoken words could
// not be acted on, and when a tap heard nothing. The rule: words the person
// said are never thrown away in silence. If they could not be saved, they go
// back into the dock's text box, so one tap on Send tries again with exactly
// the same words (no need to speak again).
//
// Retrying by hand, not automatically: when the network drops after the
// server already saved, an automatic resend would save the reminder twice.

export const UNSENT = {
  // The server answered with an error, or with nothing readable.
  save_failed: 'I could not save that. Your words are in the box below — tap Send to try again.',
  // The request never got an answer (no network, or it was cut).
  network: 'Network problem. Your words are in the box below — tap Send to try again.',
  // A second sentence arrived while the first was still being saved.
  busy: 'Still saving the last one. Your new words are in the box below — tap Send when it is done.',
  // A tap turn ended with nothing heard (the phone's own recogniser).
  nothing_heard: 'I did not hear anything. Tap the mic and try again.',
};

// A turn the person started by tapping (not one Aaria opened herself, not
// hands-free conversation) that ended with no words and no other error
// shown must say so, instead of ending in silence.
export function shouldSayNothingHeard({ auto = false, conversation = false, errored = false } = {}) {
  return !auto && !conversation && !errored;
}

// What to put back in the text box: the words, trimmed; never an empty box
// over something the person is already typing.
export function refillBox(current, unsent) {
  const words = String(unsent || '').trim();
  if (!words) return current;
  return String(current || '').trim() ? current : words;
}
