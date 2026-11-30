// src/lib/reopen-timing.js
// T37 (30 Nov 2026): the microphone reopens when Aaria actually stops speaking.
//
// Before: after a question ("ఎప్పుడు గుర్తు చేయమంటారు?") the microphone waited a FIXED time
// worked out from the length of the sentence (1.2 s + 75 ms per letter). A long Telugu
// sentence that finished in 4 s still kept the microphone shut for 8-10 s, and people
// started answering into a closed microphone.
// Now: when the real end of her voice is known (Aaria's own voice reports it), the
// microphone opens 300 ms after that end - the short gap stops it hearing her last word.
// Only the phone's system voice, whose end cannot be seen, still uses the estimate.

export const ECHO_GAP_MS = 300;

/** The old floor, kept for voices whose end cannot be observed. */
export function estimatedFloorMs(spoken) {
  return Math.min(20000, 1200 + String(spoken || '').length * 75);
}

/**
 * May the microphone open now?
 *  waited     ms since the reply was handed to the voice
 *  floorMs    estimatedFloorMs(spoken)
 *  realEndAt  time (ms) of the last OBSERVED end of her voice, or 0
 *  startedAt  time (ms) the reply was handed to the voice
 *  now        current time (ms)
 */
export function readyToReopen({ waited, floorMs, realEndAt = 0, startedAt = 0, now = Date.now() }) {
  const heardEnd = realEndAt > startedAt && now - realEndAt >= ECHO_GAP_MS;
  return heardEnd || waited >= floorMs;
}
