// src/lib/follow-up-answer.js
//
// WHY THIS EXISTS
// ---------------
// Aaria asks questions and then forgets it asked them.
//
// On 30 September 2026 the founder said "5 నిమిషాల్లో సూర్య కిరణ్‌కి కాల్
// చెయ్యి". The recogniser lost the time, so Aaria correctly asked "When should
// I remind you to call Surya Kiran? It is eleven oh four now." He tapped
// speak, said "five minutes" — and that became a BRAND NEW instruction,
// parsed from nothing, with no idea a question was outstanding. His words:
//
//   "i need to click tap where it would be new instruction not the
//    continuation of its context... like if its a wake word then it would be
//    continuos and meaning ful"
//
// He is right, and this is the smaller half of that. Continuous listening is a
// separate piece of work. Remembering the question you asked thirty seconds
// ago is not — it is a lookup and a guard, and without it every clarifying
// question Aaria asks is a dead end.
//
// WHAT THIS FILE IS AND IS NOT
// -----------------------------
// It is a pure decision: given the keep that carries an unanswered question
// and the words just spoken, is this an ANSWER or a new instruction? No
// database, no network, no side effects, so it can be tested exhaustively.
//
// It is deliberately narrow. The guards below exist because the failure mode
// of getting this wrong is far worse than the failure it fixes: a new
// instruction swallowed as an answer to an old question is a note the user
// never gets, and they will not know why.

// Relative, not '@/lib/...', on purpose. The node test suite loads these files
// directly and the bundler alias does not exist there - which is why
// contacts-flatten.js was written dependency-free for the same reason.
import { relativeMinutesFromText, computeReminderAt } from './intent-executor.js'
import { pickContactFromAnswer } from './contact-match.js'
import { isSpokenYes } from './action-levels.js'

// "Which Venu?" - answered with a name, or "the first one". Unlike the time
// questions, this one is asked about a keep that ALREADY has its time, so the
// "already has a usable time" guard below must not close it.
const CONTACT_HINTS = new Set(['disambiguate_contact'])

// ONE CLOCK.
//
// isUsableInstant() in intent-executor.js is the right check in the right
// place, and it reads the real wall clock. Every decision in THIS file is made
// against an injected `nowMs` so it can be tested at a fixed moment.
//
// Mixing the two is not a testing inconvenience, it is a defect: a keep that
// already carried a time was judged against a different instant than the
// question's age was, so the "do not re-open an answered question" guard
// silently stopped firing once real time moved past the keep's reminder. CI
// caught it on the first run.
//
// Same one-minute slack as isUsableInstant, for the same reason: the write and
// the check are never simultaneous.
const SLACK_MS = 60_000

function isFutureInstant(value, nowMs) {
  if (!value) return false
  const t = value instanceof Date ? value.getTime() : Date.parse(String(value))
  return Number.isFinite(t) && t > nowMs - SLACK_MS
}

// How long a question stays open.
//
// Long enough to fumble with the phone, short enough that "five minutes" said
// ten minutes later is obviously a new thought. The founder's own sequence on
// 30 September ran 11:03, 11:04, 11:04 — three attempts inside ninety seconds.
export const FOLLOW_UP_WINDOW_MS = 5 * 60 * 1000

// How far the database's clock may run ahead of the server's.
const CLOCK_SKEW_MS = 5_000

// An answer is SHORT. This is the main guard and it is worth stating plainly:
// "five minutes" is an answer, "remind me to call Ramesh about the invoice
// tomorrow" is not, even if a question happens to be open.
//
// Eight words, because "in about five minutes from now please" is seven and is
// still plainly an answer.
export const MAX_ANSWER_WORDS = 8

// Hints we know how to answer. Anything else falls through untouched, which is
// the correct behaviour for a question this file has never heard of.
const TIME_HINTS = new Set(['time_needed', 'call_or_remind', 'confirm_call', 'when_is_meeting'])

// "Now" in the three languages QuietKeep actually gets spoken to in, plus the
// romanised forms the recogniser returns rather than the native script - which
// is the whole lesson of 30 September.
const NOW_WORDS = /^(now|right now|call now|call him now|call her now|immediately|ippudu|ipudu|abhi|abhee|ఇప్పుడు|अभी)\b/i

// An explicit refusal. Without this, "no" and "later" would fall through to the
// time parser, find nothing, and be saved as a note reading "no".
const NOT_NOW_WORDS = /^(no|not now|later|cancel|skip|vaddu|వద్దు|nahi|नहीं)\b/i

/**
 * Is this keep carrying a question we are still waiting on an answer to?
 *
 * Three conditions, all of them necessary:
 *   - it has a follow_up with an action_hint we understand
 *   - it does not already have a usable time (a question answered by the
 *     keep's own later correction must not be re-opened)
 *   - it is recent
 */
export function isPendingQuestion(keep, nowMs = Date.now()) {
  if (!keep || !keep.follow_up) return false

  const hint = keep.follow_up.action_hint
  if (!TIME_HINTS.has(hint) && !CONTACT_HINTS.has(hint)) return false

  if (TIME_HINTS.has(hint) && isFutureInstant(keep.reminder_at, nowMs)) return false

  const createdMs = Date.parse(keep.created_at || '')
  if (!Number.isFinite(createdMs)) return false

  // The row's created_at comes from the database's clock and nowMs from the
  // server's; the two can differ by a little either way. A question stamped a
  // few seconds "in the future" is still the question just asked. Only a few
  // seconds: a row a minute or more ahead is skew we do not trust. (A real
  // "yes" was being ignored when the database clock ran a little ahead; the
  // t14 test showed it as an occasional failure.)
  const age = nowMs - createdMs
  return age >= -CLOCK_SKEW_MS && age <= FOLLOW_UP_WINDOW_MS
}

/**
 * Does what was just said answer that question?
 *
 * Returns one of:
 *   { kind: 'time',    reminderAt: Date }  - a moment was given
 *   { kind: 'now' }                        - do it now, do not schedule
 *   { kind: 'declined' }                   - explicitly not now
 *   null                                   - not an answer; treat as new
 *
 * `null` is the safe answer and is returned for anything at all doubtful.
 */
// ── A NEW INSTRUCTION IS NOT AN ANSWER, HOWEVER SHORT ───────────────────────
//
// 3 October 2026, 3:45 pm. "Call Akhilesh" was mis-heard as "Surya Exactly",
// and Aaria asked when to remind him about it. He did what anyone would: said
// the whole thing again, properly - "Call Akhilesh in one minute." Five words,
// with a time in them, while a "when?" was open. So it was read as the ANSWER:
// the mis-heard note got the one minute, and a minute later the phone said
// "Reminder - Surya Exactly". Akhilesh was never called.
//
// The length guard cannot catch this; the sentence is short. What gives it
// away is that it opens with a command AND brings something new - a name or a
// thing the open question never mentioned. "Call him in five minutes" brings
// nothing new and is an answer. "Call Akhilesh in one minute" brings Akhilesh.
const COMMAND_START = /^(please\s+)?(call|phone|ring|dial|remind|message|text|whatsapp|sms|send|navigate|take me|directions|drive|open|play|show|search|note|remember|buy|pay|book|schedule|add|set)\b/i

// Words an answer to "when?" is made of, plus the little words around them.
// Anything else of three letters or more is content.
const ANSWER_WORDS = new Set(`
  him her them his their that this the and for you your please back again just only
  call phone ring dial remind reminder message text send set add alarm time
  minute minutes min mins hour hours hrs second seconds sec secs half quarter past
  oclock clock today tomorrow tonight morning afternoon evening night noon midnight
  now later next after before around about sharp from then day days week weeks
  monday tuesday wednesday thursday friday saturday sunday
  one two three four five six seven eight nine ten eleven twelve thirteen fourteen
  fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty ninety
  baad mein baje kal aaj subah shaam raat dopahar ghante ghanta aadha
  nimisham nimishalu nimishallo nimishala ganta gantalo gantaki gantalu repu ivala
  eeroju tarvata taruvata udayam sayantram ratri madhyahnam okka oka rendu moodu
  nalugu aidu padi
`.split(/\s+/).filter(Boolean))

function contentWords(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !ANSWER_WORDS.has(w))
}

/**
 * True when the words open with a command and name something the open
 * question's own keep never mentioned. Pure.
 */
export function startsNewInstruction(keep, rawText) {
  const text = String(rawText || '').trim()
  if (!COMMAND_START.test(text)) return false
  const known = new Set(contentWords(`${keep?.content || ''} ${keep?.voice_text || ''} ${keep?.contact_name || ''}`))
  return contentWords(text).some((w) => !known.has(w))
}

export function readAnswer(keep, rawText, nowMs = Date.now(), opts = {}) {
  // A TAP on one of the offered names. Exact, so it is checked before anything
  // that reads words: two contacts both called "Venu Nz" can only be told
  // apart this way.
  if (opts.contactId && isPendingQuestion(keep, nowMs) && CONTACT_HINTS.has(keep.follow_up.action_hint)) {
    const tapped = (keep.follow_up.contacts || []).find((c) => c && c.id === opts.contactId)
    if (tapped) return { kind: 'contact', contact: tapped }
  }
  if (!isPendingQuestion(keep, nowMs)) return null

  const text = String(rawText || '').trim()
  if (!text) return null

  // THE GUARD THAT MATTERS.
  //
  // A long sentence is a new instruction, full stop, even when a question is
  // open. Swallowing one as an answer loses a note the user believed they
  // saved, and nothing in the product would show them why.
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length > MAX_ANSWER_WORDS) return null

  if (NOT_NOW_WORDS.test(text)) return { kind: 'declined' }

  // "Which Venu?" -> "Venu Reddy" / "the second one".
  if (CONTACT_HINTS.has(keep.follow_up.action_hint)) {
    const contact = pickContactFromAnswer(text, keep.follow_up.contacts)
    return contact ? { kind: 'contact', contact } : null
  }

  // "Now" / "Yes" only means anything for a question that offered it.
  if (['call_or_remind', 'confirm_call'].includes(keep.follow_up?.action_hint) && (NOW_WORDS.test(text) || isSpokenYes(text))) {
    return { kind: 'now' }
  }

  // "Call Akhilesh in one minute" while a "when?" is open about something
  // else: a new instruction that happens to contain a time.
  if (startsNewInstruction(keep, text)) return null

  // A relative offset - "five minutes", "ఐదు నిమిషాల్లో", "paanch minute".
  // Checked before the full parse because it is the commonest answer by far
  // and resolves without touching entities.
  const mins = relativeMinutesFromText(text)
  if (mins !== null) {
    return { kind: 'time', reminderAt: new Date(nowMs + mins * 60000) }
  }

  // A clock time - "at six", "6:30 pm", "tomorrow at ten".
  const at = computeReminderAt({ dates: [], times: [text] }, undefined, text)
  if (isFutureInstant(at, nowMs)) return { kind: 'time', reminderAt: new Date(at) }

  return null
}

// A short sentence that is plainly a NEW instruction even though it names a
// place. "Navigate to Mansoorabad" while a "when?" is open must navigate.
const NEW_INSTRUCTION_START = /^(navigate|take me|directions|drive|call|phone|open|play|show|search|note|remember that)\b/i

/**
 * "When should I remind you?" - "When I reach Mansoorabad."
 *
 * A "when?" can be answered with a place as well as a time (2 October 2026:
 * the founder's own answer to Aaria's question). readAnswer() above only
 * knows clocks; the place itself is found later, by the understanding step,
 * so this is asked separately once a place name is in hand.
 *
 * True only when ALL of these hold - the same caution as readAnswer():
 *   - a "when?" question is genuinely open on this keep
 *   - the answer is short
 *   - it gave no clock time (a time is readAnswer's business)
 *   - it does not open with a verb that makes it a different instruction
 */
export function isPlaceAnswer(keep, rawText, place, { hasTime = false, nowMs = Date.now() } = {}) {
  if (!place || hasTime) return false
  if (!isPendingQuestion(keep, nowMs)) return false
  if (!TIME_HINTS.has(keep.follow_up.action_hint)) return false
  const text = String(rawText || '').trim()
  if (!text) return false
  if (text.split(/\s+/).length > MAX_ANSWER_WORDS) return false
  if (NEW_INSTRUCTION_START.test(text)) return false
  return true
}

/** What Aaria says once a place has answered the question. */
export function placeConfirmation(place, canAlert) {
  return canAlert
    ? `Right — I'll remind you when you reach ${place}.`
    : `Saved for ${place}, but I could not find it on the map, so I cannot alert you there yet.`
}

/**
 * Aaria opened the microphone to hear the answer to her own question, and
 * what came back is short and is not an answer ("Which Vinay?" - "Surya
 * Exactly."). That is a mis-hearing, not a new instruction: ask again, save
 * nothing. A long sentence is still a new instruction, always. Pure.
 */
export function isUnmatchedAnswer(keep, rawText, { answering = false, nowMs = Date.now() } = {}) {
  if (!answering) return false
  if (!isPendingQuestion(keep, nowMs)) return false
  // A command that names something new is the person moving on, not a
  // mis-heard answer. It is theirs to save.
  if (startsNewInstruction(keep, rawText)) return false
  const words = String(rawText || '').trim().split(/\s+/).filter(Boolean)
  return words.length > 0 && words.length <= MAX_ANSWER_WORDS
}

/** What Aaria says when she could not use the answer. Pure. */
export function askAgain(keep) {
  const hint = keep?.follow_up?.action_hint
  if (CONTACT_HINTS.has(hint)) return 'Sorry, I did not catch which one. Say the name again, or tap it.'
  return 'Sorry, I did not catch that. When should I remind you?'
}

/**
 * The person said the SAME sentence again while its question is still open
 * (3 October 2026: "Remind me to call Venu when I reach home", twice, saved
 * twice). That is someone trying again, not a second reminder. Pure.
 */
export function isRepeatOfOpenQuestion(keep, rawText, nowMs = Date.now()) {
  if (!isPendingQuestion(keep, nowMs)) return false
  const norm = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ').replace(/\s+/g, ' ').trim()
  const said = norm(rawText)
  if (said.split(' ').length < 3) return false
  return said === norm(keep.voice_text) || said === norm(keep.content)
}

/**
 * The two things Aaria may say about a call the person asked for "now",
 * in the language they spoke (te / hi / en).
 *   started      said by the phone ONLY after it reports the dial started
 *   not_started  everything else: a question, never a claim
 * Pure.
 */
export function callLines(keep) {
  const who = keep?.contact_name || keep?.follow_up?.contact?.name || null
  const said = String(keep?.voice_text || keep?.content || '')
  if (/[ఀ-౿]/.test(said)) return {
    lang: 'te-IN',
    started: who ? `${who}కి కాల్ చేస్తున్నాను…` : 'కాల్ చేస్తున్నాను…',
    not_started: who ? `${who}కి కాల్ చేయమంటారా?` : 'కాల్ చేయమంటారా?',
  }
  if (/[ऀ-ॿ]/.test(said)) return {
    lang: 'hi-IN',
    started: who ? `${who} को कॉल कर रही हूँ…` : 'कॉल कर रही हूँ…',
    not_started: who ? `क्या ${who} को कॉल करूँ?` : 'क्या कॉल करूँ?',
  }
  return {
    lang: 'en-IN',
    started: who ? `Calling ${who}…` : 'Calling…',
    not_started: who ? `Shall I call ${who}?` : 'Shall I call them?',
  }
}

/**
 * What to say after the phone tried the action. `done` is what
 * executeClientAction returned; only executed === true counts as started.
 * Returns null when there is nothing to announce. Pure.
 */
export function execAnnouncement(execTts, done) {
  if (!execTts) return null
  return done && done.executed === true ? execTts.started || null : execTts.not_started || null
}

/**
 * What Aaria says back once the answer has been applied.
 *
 * Kept here beside the decision so the wording and the behaviour cannot drift
 * apart - which is how a confirmation came to announce a time three lines
 * above the code that had not set one.
 */
export function answerConfirmation(answer, keep, timeZone = 'Asia/Kolkata') {
  const who = keep?.contact_name || keep?.follow_up?.contact?.name || null

  if (!answer) return null

  if (answer.kind === 'declined') {
    return who ? `Fine — no reminder for ${who}.` : 'Fine — no reminder set.'
  }

  // N20: the server only DECIDES a call may go ahead; the phone dials a
  // second later, and may not dial at all. So nothing said here claims the
  // call has started. The claim ("Calling X…") is spoken by the phone, from
  // callLines().started, only after the dial has actually been started.
  if (answer.kind === 'now') return callLines(keep).not_started

  if (answer.kind === 'contact') {
    const name = answer.contact?.name || 'them'
    // A place reminder has no clock time; say the place, not a bare "Got it".
    if (!keep?.reminder_at && keep?.location_name && keep?.geo_trigger_enabled) {
      return `Got it — ${name}. I'll remind you when you reach ${keep.location_name}.`
    }
    if (!keep?.reminder_at) return `Got it — ${name}.`
    const t = new Date(keep.reminder_at)
    const timeStr = t.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone })
    return `Got it — I'll call ${name} at ${timeStr}.`
  }

  const dt = answer.reminderAt
  const timeStr = dt.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone })
  const dateStr = dt.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone })

  return who
    ? `Right — ${dateStr} at ${timeStr} I'll call ${who}.`
    : `Right — ${dateStr} at ${timeStr}.`
}


/**
 * Is a question of Aaria's still open for this person? Read-only. Used by the
 * capture route to let a short answer ("Yes.") through the fragment guard even
 * when the phone did not mark the turn as an answer (22 November 2026).
 */
export async function hasOpenQuestion(supabase, userId, nowMs = Date.now()) {
  if (!supabase || !userId) return false
  try {
    const { data } = await supabase
      .from('keeps')
      .select('id,follow_up,reminder_at,created_at')
      .eq('user_id', userId)
      .not('follow_up', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    return !!(data && isPendingQuestion(data, nowMs))
  } catch {
    return false
  }
}
