'use client';
// src/lib/context/aaria.jsx
// ─────────────────────────────────────────────────────────────────────────────
// Aaria, present everywhere.
//
// THE PROBLEM THIS SOLVES
// QuietKeep is sold as a voice-first assistant. In practice the assistant
// existed on exactly one screen: <VoiceCapture> was imported by
// src/app/dashboard/page.jsx and nowhere else. Navigate to Invoices, Documents,
// Ledger — 80-odd screens — and the microphone simply wasn't there. The
// wake-word engine was in worse shape: src/lib/wake-word-engine.js was imported
// only by the *settings page that configures it*, so choosing a wake mode wrote
// a value to localStorage that nothing ever read. The user could turn on a
// feature that had no running code behind it anywhere in the app.
//
// This provider is mounted once in the root layout, so from here on "Aaria is
// on this page" is true by construction rather than by remembering to add her.
//
// LAYERS, FASTEST FIRST
//   1. REFLEX   src/lib/aaria-router.js — navigation, theme, stop. On-device,
//               sub-millisecond, no network. Guarded so it can never swallow
//               something the user meant to keep.
//   2. BRAIN    POST /api/voice/capture — the existing understanding + action
//               pipeline. Unchanged; it already parses, saves, and replies.
//   3. VOICE    speak() from VoiceTalkback — native Android TTS when present,
//               browser speech otherwise.
//
// WHAT THIS FILE DELIBERATELY DOES NOT DO
// It does not open the microphone on load. Listening starts on an explicit user
// action, or on a wake mode the user turned on themselves. An assistant that
// silently records is not a feature, and on iOS/PWA it isn't even possible —
// so the code degrades honestly rather than claiming otherwise.
// ─────────────────────────────────────────────────────────────────────────────

import { createContext, useContext, useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { UNSENT, shouldSayNothingHeard } from '@/lib/unsent-words';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/context/auth';
import { useLanguage } from '@/lib/context/language';
import { routeUtterance, helpText, DESTINATIONS } from '@/lib/aaria-router';
import { matchScreenAction, queueScreenAction, SCREEN_ACTION_DONE_EVENT } from '@/lib/screen-actions'; // H1/H2: each screen's main actions
import { speak, cancelSpeech, setSpeechAuthToken, isVoiceTalkbackOn } from '@/components/VoiceTalkback';
import { createFillerPlayer } from '@/lib/fillers';
import { endpointSilenceMsFor, MAX_LISTEN_MS } from '@/lib/endpointing';
import {
  startListenStream, listenStreamWanted, streamingSupported, keepEngineWarm, prewarmVoicePath, recordLastListen,
  nemotronWanted, engineFor, resolveFallbackListenLang,
} from '@/lib/listen-stream';
import { onWake, initWakeEngine, getWakeWord } from '@/lib/wake-word-engine';
import { startWebHotword, isWebHotwordEnabled, isHotwordSupported, claimMic, releaseMic } from '@/lib/aaria-hotword';
import { createMicHold } from '@/lib/mic-hold';
import { nativeVoiceMayHoldMic, pauseNativeVoiceForTurn, resumeNativeVoiceSoon, keepNativeVoicePaused } from '@/lib/capacitor/voice';
import { checkForNotices } from '@/lib/aaria-watch';
import { isSpeaking, looksLikeSelfEcho } from '@/lib/barge-in';
import { lastKnownPosition } from '@/lib/geo';
import { isSosUtterance, triggerSOS, emergencyCallNumber } from '@/lib/sos';
import { getActiveRun, recordStep } from '@/lib/step-log';
import { getDriveSpeedKmh } from '@/lib/drive-speed'; // DRV-02 speed gate
import { understand as sharedBrainUnderstand, decide as sharedBrainDecide } from '@/lib/brain'; // AG-I3 shared brain v0
import { createSpeakingTracker, onSpeechSignal } from '@/lib/avatar/speech-signal'; // 4.1 real speaking state
import { readyToReopen, estimatedFloorMs } from '@/lib/reopen-timing'; // T37: reopen when she really stops
import { reportOutcome, outcomeFromCapture, outcomeFromClientAction } from '@/lib/avatar/outcome'; // 4.3 confirmed outcomes for the face
import { execAnnouncement } from '@/lib/follow-up-answer'; // N20: announce a call only after the dial started
import { handleFaceCommand } from '@/lib/avatar/face-command'; // "change your face" by voice (Thread 4)

import { offerAnswer } from '@/lib/habit-offers'; // T31: spoken yes / no to an offered habit
import { prepareReplyAudio } from '@/lib/audio-route'; // V1: replies as media on Bluetooth earbuds
import { tellEdgeLanguage } from '@/lib/edge-language'; // T17: wake check in the person's language
import { detectNearby } from '@/lib/nearby-intent'; // Nearby step 3: "Dolo 650 near me" by voice
import { say as phrase } from '@/lib/reply-phrases';
import { rememberPerson, resolvePronouns } from '@/lib/turn-memory'; // T32: "call him" = the last person
import { detectChange, CHANGE_TTL_MS } from '@/lib/change-last'; // T32 part 2: "change it to 6"
import { detectAddition, ADD_TTL_MS, ADDABLE_TYPES } from '@/lib/add-to-last'; // T32 part 3: "add eggs too"

// AG-I3: Shared brain v0 flag gate (default off: existing path unchanged byte-for-byte in behaviour)
const USE_SHARED_BRAIN = process.env.NEXT_PUBLIC_SHARED_BRAIN === '1';

const AariaContext = createContext(null);

/** Screens where an assistant must not appear. */
const SILENT_ROUTES = [
  '/onboarding', '/b/onboarding',   // first-run flow owns the screen
  '/auth', '/biz-login', '/b/join', // sign-in — no session to act with
  '/kids',                          // child lock; an assistant defeats the point
  '/share',                         // public link, viewer is not the owner
  '/driving',                       // has its own full-screen voice UI
  '/privacy', '/terms', '/pricing', '/brand', '/waitlist', '/business', // marketing
];

function isSilent(pathname) {
  if (!pathname) return true;
  if (pathname === '/') return true;         // landing page
  return SILENT_ROUTES.some((r) => pathname === r || pathname.startsWith(r + '/'));
}

/** The label Aaria uses when she refers to where you are. */
function pageLabel(pathname) {
  const exact = DESTINATIONS.find((d) => d.path === pathname);
  if (exact) return exact.label;
  const parent = DESTINATIONS
    .filter((d) => pathname.startsWith(d.path + '/'))
    .sort((a, b) => b.path.length - a.path.length)[0];
  return parent ? parent.label : null;
}

const LANG_MAP = {
  en: 'en-IN', hi: 'hi-IN', te: 'te-IN', ta: 'ta-IN', kn: 'kn-IN',
  ml: 'ml-IN', mr: 'mr-IN', bn: 'bn-IN', gu: 'gu-IN', pa: 'pa-IN',
};

// How Aaria opens a reminder she is reading out late, so it is heard as a
// reminder rather than as a sentence arriving from nowhere. Short on purpose:
// the reminder itself is the content, and the Telugu and Hindi wording here has
// not been checked by a native speaker.
const MISSED_PREFIX = {
  en: 'Reminder.',
  te: 'గుర్తు చెబుతున్నాను.',
  hi: 'याद दिला रही हूँ।',
};
function speechLang(lang) {
  const l = String(lang || 'en-IN');
  return LANG_MAP[l.split('-')[0]] || l;
}

export function AariaProvider({ children }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, accessToken } = useAuth();
  const { voiceLang } = useLanguage();

  // Hand the token to the speech layer. speak() is a plain module function
  // called from a dozen components and has no access to React context, so the
  // token has to be pushed in rather than pulled. Without it Aaria cannot
  // speak - the /api/voice/tts proxy requires a signed-in user - and every
  // reply falls back to the phone's built-in voice, which is what happened
  // for the whole of the product's life until now.
  useEffect(() => { setSpeechAuthToken(accessToken); }, [accessToken]);

  // ── REMINDERS THAT SPEAK ─────────────────────────────────────────────────
  //
  // A reminder in a voice product should be SPOKEN, not chimed. The machinery
  // for that already existed on both sides and had no caller on either:
  //
  //   * Android: ReminderAlarmPlugin (registered in MainActivity) →
  //     AlarmManager → AlarmReceiver → ReminderTTSService, which speaks the
  //     reminder aloud with the app closed and the screen off. Present in the
  //     installed v1.2.0-vc9 bundle. Never once asked to schedule anything.
  //   * Web: the service worker's SCHEDULE_REMINDER handler, with IndexedDB so
  //     a pending reminder outlives the worker being killed. Never once sent a
  //     reminder either.
  //
  // Why the device and not the server: server-side reminders go out by EMAIL,
  // and an account created by mobile OTP has a synthetic address on our own
  // send-only domain. There is nowhere to deliver to. The device needs no email,
  // no push service and no API key, and it works with the phone offline.
  //
  // Re-arming is safe on both paths: the native plugin replaces an alarm with
  // the same reminderId, and the worker clears an existing timer before setting
  // a new one.
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;

    async function arm() {
      try {
        const { supabase } = await import('@/lib/supabase');
        const { armVoiceReminders, speakMissedReminders, canSpeakWhenClosed,
          retireExpiredReminders, reportLastAlarm } =
          await import('@/lib/reminder-voice');
        if (cancelled) return;

        // FIRST, retire what is past saying. Nothing in this product has ever
        // marked a reminder done, so they accumulated: twelve of them on 28
        // September, every one overdue, all still counted in Today's Brief as
        // work outstanding. Doing this before arming means the arming below
        // never considers a reminder from two days ago, and the count on the
        // home screen is right from the moment the app opens.
        const retired = await retireExpiredReminders({ supabase, userId: user.id });
        if (retired) console.log('[Aaria] retired', retired, 'expired reminders');
        if (cancelled) return;

        // Only the web path needs notification permission, and only so that it
        // has something to fall back to when no page is open to speak. The
        // native alarm needs none, so this prompt never appears in the app.
        if (!canSpeakWhenClosed()
          && typeof Notification !== 'undefined'
          && Notification.permission === 'default') {
          try { await Notification.requestPermission(); } catch { }
        }

        const armed = await armVoiceReminders({ supabase, userId: user.id });
        if (cancelled) return;
        console.log('[Aaria] reminders armed:', armed.armed, 'via', armed.channel);

        // What the phone did the last time an alarm fired - so "it spoke but
        // did not call" can be answered from a record instead of a guess.
        reportLastAlarm({ supabase, userId: user.id }).catch(() => { });

        // Anything that came due while the phone was in a bag is read out now,
        // rather than being lost in silence.
        await speakMissedReminders({
          supabase, userId: user.id,
          speak: (t, o) => {
            holdForSpeech(t, { queue: true });
            return speak(t, {
              useAaria: true,
              ...(voiceLang ? { lang: voiceLang } : {}),
              ...o,
            });
          },
          prefix: MISSED_PREFIX[String(voiceLang || 'en').split('-')[0]] || MISSED_PREFIX.en,
        });
      } catch {
        // Reminders on the device are an addition to delivery, never a
        // dependency of the app working.
      }
    }

    arm();
    // Anything that creates or changes a reminder can dispatch this to re-arm
    // without waiting for the next app open.
    const onChanged = () => { arm(); };
    window.addEventListener('qk_reminders_changed', onChanged);
    // Coming back to the app after an alarm: send up what the phone noted.
    const onVisible = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const { supabase } = await import('@/lib/supabase');
        const { reportLastAlarm } = await import('@/lib/reminder-voice');
        reportLastAlarm({ supabase, userId: user.id }).catch(() => { });
      } catch { }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener('qk_reminders_changed', onChanged);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user?.id, voiceLang]);

  // The service worker wakes at the due moment and asks whichever page is open
  // to say the reminder out loud. It only falls back to a silent banner when
  // there is no page to speak — a chime is the failure case here, not the
  // feature.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    function onWorkerMessage(event) {
      const msg = event.data;
      if (!msg || msg.type !== 'REMINDER_DUE' || !msg.text) return;
      holdForSpeech(msg.text);
      speak(String(msg.text), {
        priority: 'high',
        useAaria: true,
        ...(voiceLang ? { lang: voiceLang } : {}),
      });
    }
    navigator.serviceWorker.addEventListener('message', onWorkerMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onWorkerMessage);
  }, [voiceLang]);

  // 'idle' | 'listening' | 'thinking' | 'speaking'
  const [status, setStatus] = useState('idle');
  const [open, setOpen] = useState(false);
  const [interim, setInterim] = useState('');
  const [transcript, setTranscript] = useState('');
  const [reply, setReply] = useState(null);
  const [error, setError] = useState('');
  // RV-QK-2: words that could not be saved, handed back to the dock's text box.
  // `at` makes the same words twice in a row still count as a new hand-back.
  const [unsent, setUnsent] = useState(null);   // {text, at} or null
  const [wakeInfo, setWakeInfo] = useState(null);
  const [notice, setNotice] = useState(null);   // {text, count} or null
  // Which listener heard the last turn - shown in the dock so "did Aaria hear
  // me, or the phone?" has an answer on screen, not in a settings page.
  const [heardBy, setHeardBy] = useState(null);   // {path, finaliseMs} or null
  // Is the microphone actually open yet? Opening it takes a few hundred
  // milliseconds after the tap, and the screen used to say "Listening" at
  // once - so the first word was spoken into a closed microphone ("Remind me
  // to buy milk" arrived as "Money to buy milk", 3 October 2026).
  const [micLive, setMicLive] = useState(false);
  // "Which Venu?" - the people Aaria is asking about, shown as buttons.
  const [choices, setChoices] = useState(null);
  const choicesRef = useRef(null);
  useEffect(() => { choicesRef.current = choices; }, [choices]);
  const lastListenRef = useRef(null);  // sent with the next capture call
  const startListenRef = useRef(null);  // startListening, for the follow-up loop
  const followUpTurns = useRef(0);     // automatic re-listens in a row
  const followUpTimer = useRef(null);
  const autoTurnRef = useRef(false); // this turn was opened by Aaria, not a tap

  // ── Conversation mode (CARD T21) ──────────────────────────────────────────
  // Persistent setting from Settings → Voice, and session state from long-press.
  // When active: Aaria keeps listening after every reply without a 3-turn limit.
  // Ends on: stop words (en/te/hi), 2 silent turns, background/screen off, or mic tap.
  const [conversationSetting, setConversationSetting] = useState(() => {
    if (typeof window === 'undefined') return false;
    try { return localStorage.getItem('qk_conversation_mode') === 'true'; } catch { return false; }
  });
  const conversationSettingRef = useRef(false);
  useEffect(() => { conversationSettingRef.current = conversationSetting; }, [conversationSetting]);

  const [conversationActive, setConversationActive] = useState(false);
  const conversationActiveRef = useRef(false);
  useEffect(() => { conversationActiveRef.current = conversationActive; }, [conversationActive]);

  const silentTurnsRef = useRef(0);
  const phoneLockedRef = useRef(false);

  useEffect(() => {
    if (!accessToken) return;
    fetch('/api/voice/preferences', { headers: { Authorization: `Bearer ${accessToken}` } })
      .then((r) => r.json())
      .then((d) => {
        if (d && typeof d.conversation_mode === 'boolean') {
          setConversationSetting(d.conversation_mode);
          try { localStorage.setItem('qk_conversation_mode', String(d.conversation_mode)); } catch { }
        }
      })
      .catch(() => { });
  }, [accessToken]);

  useEffect(() => {
    const onConvChange = (e) => {
      const val = typeof e?.detail === 'boolean'
        ? e.detail
        : (typeof localStorage !== 'undefined' && localStorage.getItem('qk_conversation_mode') === 'true');
      setConversationSetting(val);
    };
    window.addEventListener('qk_conversation_mode_changed', onConvChange);
    return () => window.removeEventListener('qk_conversation_mode_changed', onConvChange);
  }, []);

  const checkPhoneLocked = useCallback(async () => {
    if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
      try {
        const res = await window.Capacitor?.Plugins?.WakeWordPlugin?.isKeyguardLocked();
        const locked = !!res?.locked;
        phoneLockedRef.current = locked;
        return locked;
      } catch { return false; }
    }
    return false;
  }, []);

  const startConversationMode = useCallback(() => {
    autoTurnRef.current = false;
    silentTurnsRef.current = 0;
    conversationActiveRef.current = true;
    setConversationActive(true);
    setOpen(true);
    startListenRef.current?.({ conversation: true });
  }, []);

  const recognitionRef = useRef(null);
  const listeningRef = useRef(false);
  const submittingRef = useRef(false);
  // The web hotword holds a second, permanently-open recogniser. Exactly one
  // recogniser may be live at a time or the browser wedges the microphone until
  // reload, so every start/stop below suspends and resumes this handle. All the
  // arbitration lives in this file on purpose — split across two components it
  // would drift within a week.
  const hotwordRef = useRef(null);
  const [hotwordOn, setHotwordOn] = useState(false);
  // "The microphone is taken" / "free again", for the phone-side listener
  // (src/lib/mic-hold.js has the why). Taken when Aaria opens the microphone;
  // free only when the whole turn is over - not listening, no call to the
  // brain in flight, nothing being spoken, no answer awaited.
  const brainBusyRef = useRef(0);
  const speakUntilRef = useRef(0);
  const micHold = useMemo(() => createMicHold({
    claim: claimMic,
    release: () => { releaseMic(); resumeNativeVoiceSoon(); },
    isBusy: () => listeningRef.current
      || submittingRef.current
      || brainBusyRef.current > 0
      || followUpTimer.current !== null
      || Date.now() < speakUntilRef.current
      || isSpeaking(),
  }), []);
  useEffect(() => () => { micHold.dispose(); }, [micHold]);
  // She is about to speak. The phone-side listener must not be transcribing
  // her own voice, so "taken" is said here too - not only when the microphone
  // opens. That covers a one-breath command ("Hey Aaria, remind me..."), a
  // typed question, and a reminder read out on opening, none of which open the
  // microphone. `queue` is for things said one after another.
  const holdForSpeech = useCallback((text, { queue = false } = {}) => {
    const est = Math.min(20000, 1200 + String(text || '').length * 75);
    const from = queue ? Math.max(speakUntilRef.current, Date.now()) : Date.now();
    speakUntilRef.current = Math.min(from + est, Date.now() + 60000);
    if (!hotwordRef.current) micHold.hold();
  }, [micHold]);
  // The hotword listener is created ONCE and lives across navigation. Its
  // callbacks must therefore never close over `submit` directly: `submit`
  // depends on `pathname`, so listing it as an effect dependency would tear
  // down and restart the microphone on every page change, and omitting it
  // would leave the callback calling a stale version — the exact bug that
  // silently broke 28 pages in this codebase since April. A ref gives the
  // current function without making the effect depend on it.
  const submitRef = useRef(null);

  const silent = isSilent(pathname);
  const signedIn = !!user && !!accessToken;

  // WHICH BUSINESS, ON A BUSINESS SCREEN. (15 Oct 2026)
  // This dock never sent a workspace, so on /b/... screens "mark Ravi absent
  // today" could not reach the business records. On a business screen the
  // workspace is resolved once (owner first, then membership -
  // resolve-workspace.js) and sent as business_workspace_id. The server uses
  // it ONLY for attendance / stock / payroll and checks the person's role in
  // it before reading or writing anything; elsewhere nothing changes.
  const workspaceRef = useRef({ userId: null, id: null });
  const businessWorkspaceId = useCallback(async () => {
    if (!user?.id || !/^\/b(\/|$)/.test(pathname || '')) return null;
    if (workspaceRef.current.userId === user.id && workspaceRef.current.id) return workspaceRef.current.id;
    try {
      const [{ supabase }, { resolveWorkspace }] = await Promise.all([
        import('@/lib/supabase'), import('@/lib/resolve-workspace'),
      ]);
      const ws = await resolveWorkspace(supabase, user.id, 'id');
      workspaceRef.current = { userId: user.id, id: ws?.id || null };
      return ws?.id || null;
    } catch { return null; }
  }, [user?.id, pathname]);
  const here = useMemo(() => pageLabel(pathname), [pathname]);

  // ── thinking sounds (plan item 10, step 15) ────────────────────────────────
  // While the brain works, a short "okay" / "సరే" after 700 ms of silence -
  // the rules are in src/lib/fillers.js. The two clips for the current
  // language are made once, ahead of time, and played from memory: a filler
  // never waits on the network at the moment it is needed.
  const fillerTokenRef = useRef(null);
  fillerTokenRef.current = accessToken;
  const fillerRef = useRef(null);
  const prevTurnRef = useRef(null);   // last turn's timing, sent with the next one
  if (fillerRef.current === null && typeof window !== 'undefined') {
    fillerRef.current = createFillerPlayer({
      synth: async (text, lang) => {
        const token = fillerTokenRef.current;
        if (!token) throw new Error('signed out');
        const res = await fetch('/api/voice/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ text, lang, quality_tier: 'standard' }),
        });
        if (!res.ok) throw new Error(`tts ${res.status}`);
        const json = await res.json();
        if (json?.audio) {
          const bin = atob(json.audio);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
        }
        return json?.audio_url || null;
      },
      play: (url) => {
        const audio = new Audio(url);
        // Registered as the active audio, so anything that interrupts speech
        // (a tap, the real reply) stops the filler too.
        window.__qkActiveAudio = audio;
        // V1: the call channel was already left when thinking began
        // (prepareReplyAudio in askBrain); asking again costs nothing and never waits.
        prepareReplyAudio();
        audio.play().catch(() => { });
        return {
          stop: () => {
            try { audio.pause(); audio.currentTime = 0; } catch { }
            if (window.__qkActiveAudio === audio) window.__qkActiveAudio = null;
          },
        };
      },
    });
  }
  useEffect(() => {
    if (!signedIn || silent) return;
    fillerRef.current?.warm(speechLang(voiceLang));
  }, [signedIn, silent, voiceLang]);

  // ── speaking ───────────────────────────────────────────────────────────────
  // 4.1: "Speaking" follows the sound, not a guess. The places that make the
  // sound announce its real start and end (src/lib/avatar/speech-signal.js);
  // this tracker turns that into the dock's state. Until the first sound the
  // dock says "Thinking" - the voice is still being fetched - and two safety
  // nets (no sound in 6 s; no end 2 s after the sound's own length) mean the
  // state can never stick. The system voice cannot report its end, so for that
  // one path the end is still an estimate.
  const sayThinkingRef = useRef(false);   // the "Thinking" on screen was set by say()
  const answerClockRef = useRef(null);   // T36: { t0, timing } of the turn whose answer is due
  // T37: when her voice was last OBSERVED to end (not estimated), so the
  // microphone can reopen right then instead of after a fixed guess.
  const realSpeechEndRef = useRef(0);
  useEffect(() => onSpeechSignal((e) => {
    if (e && e.type === 'end' && !e.estimated && e.reason === 'ended') realSpeechEndRef.current = Date.now();
  }), []);
  const speakingTracker = useMemo(() => createSpeakingTracker({
    onSpeaking: (e) => {
      sayThinkingRef.current = false;
      // T36: the moment the real answer is first heard, from when the person
      // finished speaking. Sent with the next turn, next to reply_ms.
      const turn = answerClockRef.current;
      if (turn && turn.timing && turn.timing.answer_ms == null) {
        turn.timing.answer_ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - turn.t0);
        answerClockRef.current = null;
      }
      setStatus((s) => (s === 'listening' ? s : 'speaking'));
      try { console.log('[Aaria] speaking: sound started', { source: e.source, estimated: e.estimated }); } catch { }
    },
    onIdle: (reason) => {
      // Clears "Speaking", and the "Thinking" that say() itself put up - never
      // a "Thinking" that belongs to a new question being worked on.
      const ownThinking = sayThinkingRef.current;
      sayThinkingRef.current = false;
      setStatus((s) => (s === 'speaking' || (s === 'thinking' && ownThinking) ? 'idle' : s));
      try { console.log('[Aaria] speaking: ended', { reason }); } catch { }
    },
  }), []);
  useEffect(() => () => { speakingTracker.dispose(); }, [speakingTracker]);
  // A new listening turn: whatever reply was awaited is no longer awaited.
  useEffect(() => {
    if (status === 'listening') { sayThinkingRef.current = false; speakingTracker.cancel(); }
  }, [status, speakingTracker]);

  const say = useCallback((text, { lang } = {}) => {
    if (!text) return;
    setReply(String(text));
    // Not "speaking" yet: that is set by the first real sound. A reply that is
    // already audible stays "speaking" until the new one takes over.
    sayThinkingRef.current = true;
    setStatus((s) => (s === 'speaking' ? s : 'thinking'));
    // How long she will be talking, at least - the microphone is not called
    // free before this has passed (same estimate the follow-up loop waits on).
    holdForSpeech(text);
    const spokenLang = lang || voiceLang || undefined;
    speakingTracker.expect();   // BEFORE speak(): a skipped reply reports at once
    try {
      speak(String(text), {
        priority: 'high',
        useAaria: true,
        ...(spokenLang ? { lang: spokenLang } : {}),
      });
    } catch { }
  }, [holdForSpeech, voiceLang, speakingTracker]);

  const stopAll = useCallback(() => {
    if (followUpTimer.current) { clearInterval(followUpTimer.current); followUpTimer.current = null; }
    followUpTurns.current = 0;
    silentTurnsRef.current = 0;
    conversationActiveRef.current = false;
    setConversationActive(false);
    listeningRef.current = false;
    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch { }
      recognitionRef.current = null;
    }
    try { cancelSpeech(); } catch { }
    speakUntilRef.current = 0;   // stopped by hand: nothing more will be said
    setInterim('');
    setStatus('idle');
    // Give the microphone back to the hotword, but only after the capture
    // recogniser has actually released it.
    if (hotwordRef.current) setTimeout(() => hotwordRef.current?.resume(), 300);
  }, []);

  // Screen off or background: conversation mode ends immediately
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (conversationActiveRef.current) {
          stopAll();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [stopAll]);

  const scheduleConversationReopen = useCallback((spoken) => {
    if (!conversationActiveRef.current) return;
    const startedAt = Date.now();
    const atLeast = estimatedFloorMs(spoken);
    if (followUpTimer.current) clearInterval(followUpTimer.current);
    followUpTimer.current = setInterval(async () => {
      const waited = Date.now() - startedAt;
      // T37: open as soon as her voice is heard to end; the estimate only when it can't be.
      if (!readyToReopen({ waited, floorMs: atLeast, realEndAt: realSpeechEndRef.current, startedAt })) return;
      if (isSpeaking() && waited < 25000) return;
      clearInterval(followUpTimer.current); followUpTimer.current = null;
      if (!conversationActiveRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (await checkPhoneLocked()) return;
      if (isSpeaking()) return;
      if (!listeningRef.current) { autoTurnRef.current = true; startListenRef.current?.(); }
    }, 150);
  }, [checkPhoneLocked]);

  // H1/H2 (4 Dec 2026): a screen finished a voice action - say what it did.
  useEffect(() => {
    const onDone = (e) => {
      const spoken = e?.detail?.spoken;
      if (!spoken) return;
      say(spoken);
      scheduleConversationReopen(spoken);
    };
    window.addEventListener(SCREEN_ACTION_DONE_EVENT, onDone);
    return () => window.removeEventListener(SCREEN_ACTION_DONE_EVENT, onDone);
  }, [say, scheduleConversationReopen]);

  // T32 (30 Nov 2026): the last person a reply was about, for five minutes,
  // on this phone only - so "call him" right after "call Ravi Kumar" works.
  const lastPersonRef = useRef(null);
  // T32 part 2: the reminder just set, so "change it to 6" moves THAT one.
  const lastReminderRef = useRef(null);
  // T32 part 3: the keep just saved, so "add eggs too" goes into THAT one.
  const lastKeepRef = useRef(null);

  // Nearby step 3 (30 Nov 2026): voice asks for nearby shops only while the
  // "Shops near me" switch is on (NEARBY_SEARCH_ENABLED on the server).
  const nearbyOnRef = useRef(false);
  useEffect(() => {
    if (!user?.id) return;
    fetch('/api/nearby/status', { cache: 'no-store' })
      .then((r) => r.json()).then((d) => { nearbyOnRef.current = d?.enabled === true; })
      .catch(() => { nearbyOnRef.current = false; });
  }, [user?.id]);

  // T17 (25 Nov 2026): the on-phone wake listener checks the name in the
  // person's language. It forgets the language when the app closes, so tell it
  // on every open and whenever the language changes.
  useEffect(() => { tellEdgeLanguage(voiceLang); }, [voiceLang]);

  // T31 (23 Nov 2026): once after the app opens, if Aaria is sure of a habit
  // and it is the right moment, she asks ONCE (hybrid). Then she listens for
  // the answer; a spoken yes / no within two minutes is handled in askBrain.
  // T34 (3 Dec 2026): any help she is sure about (habits, bills due, documents
  // expiring), checked when the app opens AND when it comes back on screen
  // (at most every 20 minutes). The server decides: it learns from yes / no,
  // backs off after repeated no's, keeps quiet hours and a 45-minute gap.
  const pendingOfferRef = useRef(null);
  const lastOfferCheckRef = useRef(0);
  useEffect(() => {
    if (!user?.id || !accessToken) return;
    let cancelled = false;
    let poll = null;
    const OFFER_RECHECK_MS = 20 * 60 * 1000;
    const check = async () => {
      try {
        if (cancelled || typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        if (listeningRef.current || conversationActiveRef.current || isSpeaking()) return;
        if (pendingOfferRef.current && Date.now() - pendingOfferRef.current.at < 120000) return;
        if (Date.now() - lastOfferCheckRef.current < OFFER_RECHECK_MS) return;
        lastOfferCheckRef.current = Date.now();
        const lang = voiceLang || 'en-IN';
        const r = await fetch(`/api/aaria/offer?lang=${encodeURIComponent(lang)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
        const j = await r.json().catch(() => ({}));
        if (cancelled || !j?.offer?.question || listeningRef.current) return;
        pendingOfferRef.current = { id: j.offer.id, type: j.offer.type || null, at: Date.now(), lang };
        say(j.offer.question, { lang });
        const startedAt = Date.now();
        if (poll) clearInterval(poll);
        poll = setInterval(() => {
          const waited = Date.now() - startedAt;
          if (cancelled || waited > 30000) { clearInterval(poll); poll = null; return; }
          if (waited < 1500 || isSpeaking()) return;
          clearInterval(poll); poll = null;
          if (!listeningRef.current) { autoTurnRef.current = true; startListenRef.current?.(); }
        }, 200);
      } catch { }
    };
    const timer = setTimeout(check, 12000);
    const onVisible = () => { if (document.visibilityState === 'visible') setTimeout(check, 4000); };
    try { document.addEventListener('visibilitychange', onVisible); } catch { }
    return () => {
      cancelled = true; clearTimeout(timer); if (poll) clearInterval(poll);
      try { document.removeEventListener('visibilitychange', onVisible); } catch { }
    };
  }, [user?.id, accessToken]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSilence = useCallback(async () => {
    if (!conversationActiveRef.current) return;
    silentTurnsRef.current += 1;
    if (silentTurnsRef.current >= 2) {
      stopAll();
      return;
    }
    setTimeout(async () => {
      if (!conversationActiveRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (await checkPhoneLocked()) return;
      if (isSpeaking()) return;
      if (!listeningRef.current) {
        autoTurnRef.current = true;
        startListenRef.current?.();
      }
    }, 400);
  }, [stopAll, checkPhoneLocked]);

  // ── the brain call ─────────────────────────────────────────────────────────
  const askBrain = useCallback(async (text, extra = null) => {
    if (!signedIn) {
      setError('Sign in first and I can act on that.');
      setStatus('idle');
      return;
    }
    // T32 part 2: "change it to 6 / రేపటికి మార్చు / 6 बजे कर दो" right after a reminder.
    const lastRem = lastReminderRef.current;
    if (lastRem && Date.now() - lastRem.at < CHANGE_TTL_MS && detectChange(text)) {
      try {
        const r = await fetch('/api/aaria/change-last', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({ reminder_id: lastRem.id, text, lang: voiceLang }),
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.ok) {
          setTranscript('');
          say(j.line, { lang: voiceLang });
          lastReminderRef.current = { ...lastRem, at: Date.now() };
          if (typeof window !== 'undefined') window.dispatchEvent(new Event('qk_reminders_changed'));
          return;
        }
      } catch { }
      // Could not move it: the sentence goes to the brain as before.
    }
    // T32 part 3: "add eggs too / గుడ్లు కూడా / अंडे भी" right after a list or note.
    const lastKeep = lastKeepRef.current;
    if (lastKeep && Date.now() - lastKeep.at < ADD_TTL_MS && detectAddition(text)) {
      try {
        const r = await fetch('/api/aaria/add-to-last', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({ keep_id: lastKeep.id, text, lang: voiceLang }),
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.ok) {
          setTranscript('');
          say(j.line, { lang: voiceLang });
          lastKeepRef.current = { ...lastKeep, at: Date.now() };
          if (typeof window !== 'undefined') window.dispatchEvent(new Event('qk_reminders_changed'));
          return;
        }
      } catch { }
      // Could not add it: the sentence goes to the brain as before.
    }
    // T31: the answer to the habit Aaria just offered.
    // T34: anything else said instead is counted as "ignored" (she learns from
    // that too), and the sentence then goes on to the brain as usual.
    const offer = pendingOfferRef.current;
    if (offer && Date.now() - offer.at < 120000) {
      const yn = offerAnswer(text);
      pendingOfferRef.current = null;
      if (!yn) {
        fetch('/api/aaria/offer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fillerTokenRef.current}` },
          body: JSON.stringify({ id: offer.id, answer: 'ignored', lang: offer.lang }),
        }).catch(() => { });
      }
      if (yn) {
        setTranscript('');
        try {
          const r = await fetch('/api/aaria/offer', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fillerTokenRef.current}` },
            body: JSON.stringify({ id: offer.id, answer: yn, lang: offer.lang }),
          });
          const j = await r.json().catch(() => ({}));
          say(j.line || (yn === 'yes' ? 'Done.' : 'Okay.'), { lang: offer.lang });
          if (r.ok && yn === 'yes' && typeof window !== 'undefined') window.dispatchEvent(new Event('qk_reminders_changed'));
        } catch {
          say(yn === 'yes' ? 'Sorry, I could not set that just now.' : 'Okay.', { lang: offer.lang });
        }
        return;
      }
    }
    // Thread 4: "change your face to the man" etc. only changes a setting on
    // this phone, so it is done here, not sent to the server.
    let faceReply = null;
    try { faceReply = handleFaceCommand(text, speechLang(voiceLang)); } catch { }
    if (faceReply) {
      setTranscript('');
      say(faceReply, { lang: voiceLang });
      return;
    }
    setStatus('thinking');
    // V1: the microphone has closed and a reply is coming. On Bluetooth earbuds,
    // leave the call channel now so they switch to media before the first word.
    prepareReplyAudio();
    brainBusyRef.current += 1;   // the turn is not over while this is in flight
    // Thinking sound for this turn (fillers.js): silent unless the wait passes
    // 700 ms; stopped the moment the reply arrives, before it is spoken.
    const fillerEnd = (!silent && isVoiceTalkbackOn())
      ? fillerRef.current?.begin(speechLang(voiceLang))
      : null;
    const turnT0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const endFiller = () => {
      const timing = fillerEnd ? fillerEnd() : null;
      if (timing) {
        prevTurnRef.current = timing;
        answerClockRef.current = { t0: turnT0, timing }; // T36: filled in when she is heard
      }
      return timing;
    };
    const prevTurn = prevTurnRef.current;
    prevTurnRef.current = null;   // reported once
    try {
      const workspaceId = await businessWorkspaceId();
      let phoneLocked = false;
      if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
        try {
          const res = await window.Capacitor?.Plugins?.WakeWordPlugin?.isKeyguardLocked();
          phoneLocked = !!res?.locked;
        } catch { }
      }
      // AG-I3: When NEXT_PUBLIC_SHARED_BRAIN=1, invoke shared brain understand & decide
      if (USE_SHARED_BRAIN) {
        try {
          const understood = await sharedBrainUnderstand(text, {
            language: speechLang(voiceLang),
            pageLabel: here || null,
            workspaceMode: workspaceId ? 'business' : 'personal',
          });
          const decision = sharedBrainDecide(understood, {
            proof: {
              unlocked: !(extra?.phone_locked !== undefined ? extra.phone_locked : phoneLocked),
              spokenYes: extra?.confirmed_by === 'spoken_yes',
              pin: !!extra?.biometric_proof,
              biometric: !!extra?.biometric_proof,
            },
            context: {
              speedKmh: getDriveSpeedKmh(),
              language: speechLang(voiceLang),
            },
          });
          console.log('[Aaria] shared brain v0:', understood.intent, decision.level, decision.action);
        } catch (sbErr) {
          console.warn('[Aaria] shared brain v0 error:', sbErr);
        }
      }
      // T32: "him / her / ఆయనకి / उसे" becomes the last person, and the person sees it.
      const turnText = resolvePronouns(text, lastPersonRef.current);
      if (turnText.person) setTranscript(turnText.text);
      const res = await fetch('/api/voice/capture', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          transcript: turnText.text,
          phone_locked: extra?.phone_locked !== undefined ? extra.phone_locked : phoneLocked,
          ...(extra?.confirmed_by ? { confirmed_by: extra.confirmed_by } : {}),
          ...(extra?.proof ? { proof: extra.proof } : {}),
          // 3.6: the signed fingerprint proof; the server checks it itself.
          ...(extra?.biometric_proof ? { biometric_proof: extra.biometric_proof } : {}),
          source: 'voice',
          language: speechLang(voiceLang),
          ...(getActiveRun() ? { tasks100_run: getActiveRun() } : {}),
          // DRV-02 speed gate: the phone's GPS speed while Drive Mode or a
          // ride is running (src/lib/drive-speed.js). Omitted when unknown or
          // stale, so the server's safety check behaves exactly as before.
          ...(getDriveSpeedKmh() != null ? { speed_kmh: getDriveSpeedKmh() } : {}),
          // Only for attendance / stock / payroll: NOT workspace_id, which
          // would also switch on the older business ledger path that writes
          // money lines without a spoken yes.
          ...(workspaceId ? { business_workspace_id: workspaceId } : {}),
          // Page context. The understanding prompt is materially better when it
          // knows the user is staring at Invoices — "add 2000 for Ravi" is an
          // invoice there and an expense on the Money screen.
          page_context: { path: pathname, label: here || null },
          // How this sentence was heard (engine or phone, timings, what ended
          // the turn). Stored with the capture so a "it cut me off" report can
          // be checked against what actually happened.
          ...(lastListenRef.current ? { listen: lastListenRef.current } : {}),
          // The previous turn's reply time and thinking sound (item 10).
          ...(prevTurn ? { prev_turn: prevTurn } : {}),
          // Where the phone is, when it already knows - so a place name is
          // matched to the one nearby, not the first one in the country.
          ...(() => { const p = lastKnownPosition(); return p ? { current_lat: p.latitude, current_lng: p.longitude } : {}; })(),
          ...(extra || {}),
        }),
      });
      lastListenRef.current = null;   // it described THIS sentence only
      const json = await res.json().catch(() => null);
      if (json?.step_record) {
        // The phone counts the steps, so drop the server's number.
        try { recordStep({ ...json.step_record, step: undefined }); } catch { }
      }
      endFiller();   // the reply is here: the thinking sound stops now
      if (!res.ok || !json) {
        setUnsent({ text, at: Date.now() });
        setError(UNSENT.save_failed);
        setStatus('idle');
        reportOutcome(outcomeFromCapture(null, false));
        return;
      }
      if (json.ignored) {
        setTranscript('');
        setInterim('');
        setStatus('idle');
        handleSilence();
        return;
      }
      silentTurnsRef.current = 0;
      lastPersonRef.current = rememberPerson(lastPersonRef.current, json.contact_matched?.name);
      if (json.reminder?.id) lastReminderRef.current = { id: json.reminder.id, at: Date.now() };
      if (json.keep?.id && ADDABLE_TYPES.has(String(json.keep.intent_type || '').toLowerCase())) lastKeepRef.current = { id: json.keep.id, at: Date.now() };
      // N20: a call is announced by the phone after it dials (exec_tts below),
      // so there is nothing to say yet - not even the 'Saved.' fallback.
      let spoken = json.exec_tts ? '' : (json.tts_response || json.assistant?.reply || 'Saved.');

      // DRIVE MODE ACTIONS (hand-off DRV-03, 17 Oct 2026). Present only when
      // the server's level table said "do". Carried out here, on the phone:
      // seal the black box's last 60 seconds, read the hazard map ahead, or
      // the stay-awake companion, or read the connected car reader. What is said is the RESULT, never a promise
      // - "Saved the last 60 seconds" only once the phone says it sealed one.
      if (json.drive_action?.action) {
        try {
          const [{ runDriveAction }, blackbox, hazards, rideGuard, carReader] = await Promise.all([
            import('@/lib/drive-voice'), import('@/lib/blackbox'),
            import('@/lib/hazard-alerts'), import('@/lib/ride-guard'),
            import('@/lib/obd/active-reader'),
          ]);
          const said = await runDriveAction(json.drive_action.action, {
            language: json.drive_action.language || voiceLang,
            deps: {
              isBlackboxAvailable: blackbox.isBlackboxAvailable,
              saveLast60s: blackbox.saveLast60s,
              isRideGuardActive: rideGuard.isRideGuardActive,
              // the car reader Drive Mode connected (read-only; null when none)
              describeCar: carReader.describeCar,
              describeFaults: carReader.describeFaults,
              phraseFor: hazards.phraseFor,
              position: () => {
                const p = lastKnownPosition(5 * 60 * 1000);
                return p ? { lat: p.latitude, lng: p.longitude, headingDeg: typeof p.heading === 'number' ? p.heading : undefined } : null;
              },
              fetchSpots: async (pos) => {
                const r = await fetch('/api/ride/hazards-near', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
                  body: JSON.stringify({ lat: pos.lat, lng: pos.lng, radiusMetres: 1500 }),
                });
                const d = await r.json().catch(() => null);
                return Array.isArray(d?.spots) ? d.spots : [];
              },
            },
          });
          if (said) spoken = said;
        } catch (e) { console.warn('[Aaria] drive action failed:', e); }
      }
      const replyLang = json.assistant?.language || voiceLang;
      if (spoken) say(spoken, { lang: replyLang });
      // For the face only: what really happened, read from the server's own
      // record - never from the words of the reply (src/lib/avatar/outcome.js).
      reportOutcome(outcomeFromCapture(json, true));
      setTranscript('');
      setChoices(Array.isArray(json.choices) && json.choices.length ? json.choices : null);

      // THE ACTION, ONCE THE SAFETY CHECK SAID DO.
      //
      // 13 October 2026: "call Surya Kiran" ... "now" came back as "Calling
      // Surya now." and this dock never dialled - it read tts_response and
      // nothing else. auto_exec is present only when the server's level table
      // (src/lib/action-levels.js) decided "do": a spoken yes on an unlocked
      // phone for a call, read-back for navigation. It is carried out here,
      // after the read-back has been said, never before.
      // WAKE WORD WHILE PHONE IS LOCKED (CARD 51)
      if (json.needs_unlock) {
        say(spoken, { lang: replyLang });
        setTranscript('');
        if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
          try {
            const { requestDismissKeyguardOnPhone } = await import('@/lib/voice-gate');
            const res = await requestDismissKeyguardOnPhone({ timeoutMs: 30000, language: voiceLang });
            if (res.unlocked) {
              askBrain(text, { phone_locked: false });
              return;
            } else if (res.say) {
              say(res.say);
            }
          } catch (e) {
            console.warn('[Aaria] keyguard unlock failed:', e);
          }
        }
        return;
      }

      // VOICE STEP-UP FOR FINGERPRINT ACTIONS (CARD 51; server-checked since 3.6, 3 Dec 2026)
      // The fingerprint prompt signs the server's challenge with a key held in
      // the phone's secure hardware, and the sentence is sent again with that
      // proof. The server decides; a "fingerprint passed" flag alone does
      // nothing any more. A proof the server refused is never retried here.
      if (json.needs_biometric) {
        const reason = json.prompt_reason || "Confirm with fingerprint";
        const { getCancelledPrompt } = await import('@/lib/voice-gate');
        if (extra?.biometric_proof) {
          say(getCancelledPrompt(voiceLang));
          setTranscript('');
          return;
        }
        try {
          const { confirmWithDeviceKey, proofFailureLine } = await import('@/lib/biometric-proof-client');
          const r = await confirmWithDeviceKey({
            challenge: json.biometric_challenge,
            keyIds: json.biometric_key_ids || [],
            reason,
            accessToken,
          });
          if (r.ok) {
            // The exact sentence the challenge was issued for (pronouns already resolved).
            askBrain(turnText.text, { confirmed_by: 'biometric', biometric_proof: r.proof });
            return;
          }
          say(proofFailureLine(r.reason, voiceLang) || getCancelledPrompt(voiceLang));
          setTranscript('');
          return;
        } catch (e) {
          console.warn('[Aaria] fingerprint proof failed:', e);
          say(getCancelledPrompt(voiceLang));
          setTranscript('');
          return;
        }
      }

      if (json.auto_exec && !json.follow_up) {
        const exec = json.auto_exec;
        const wait = typeof exec.delay_ms === 'number' ? exec.delay_ms : 1000;
        setTimeout(async () => {
          try {
            const { executeClientAction } = await import('@/lib/intent-executor');
            const done = executeClientAction({
              intent_type: exec.intent_type, content: exec.content || '',
              navigation_query: exec.navigation_query || null,
              contact_phone: exec.contact_phone || null, contact_name: exec.contact_name || null,
            });
            console.log('[Aaria] action:', exec.intent_type, done?.action_taken || null);
            reportOutcome(outcomeFromClientAction(done));
            const after = execAnnouncement(json.exec_tts, done);
            if (after) say(after, { lang: json.exec_tts?.lang || replyLang });
          } catch (e) {
            console.warn('[Aaria] action failed:', e); reportOutcome(outcomeFromClientAction(null));
            const after = execAnnouncement(json.exec_tts, null);
            if (after) say(after, { lang: json.exec_tts?.lang || replyLang });
          }
        }, wait);
      }

      // WHEN AARIA ASKS, SHE LISTENS FOR THE ANSWER.
      //
      // 2 October 2026: Aaria asked "eppudu gurthu cheyamantaru?" and then sat
      // there with the microphone off. The server has known how to take the
      // answer since #128 (src/lib/follow-up-answer.js); nothing on the phone
      // ever gave the person the chance to say it without tapping again. A
      // person who asks a question and then looks away is not an assistant.
      //
      // So: if the reply is a question, wait until she has finished speaking,
      // then open the microphone. At most three in a row, and saying nothing
      // simply ends it (the listener gives up on its own after 8 seconds).
      const isConv = conversationActiveRef.current;
      const asked = !!json.follow_up || /[?？]\s*$/.test(String(spoken).trim());
      if (isConv || (asked && followUpTurns.current < 3)) {
        if (!isConv) {
          followUpTurns.current += 1;
        }
        const startedAt = Date.now();
        // The native voice cannot tell us when it stops, so there is a floor
        // estimated from the length of the sentence; where the end IS
        // observable (isSpeaking), we wait for that as well.
        const atLeast = estimatedFloorMs(spoken);
        if (followUpTimer.current) clearInterval(followUpTimer.current);
        followUpTimer.current = setInterval(async () => {
          const waited = Date.now() - startedAt;
          // T37: open as soon as her voice is heard to end; the estimate only when it can't be.
          if (!readyToReopen({ waited, floorMs: atLeast, realEndAt: realSpeechEndRef.current, startedAt })) return;
          if (isSpeaking() && waited < 25000) return;
          clearInterval(followUpTimer.current); followUpTimer.current = null;
          if (isConv && !conversationActiveRef.current) return;
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          if (await checkPhoneLocked()) return;
          if (isSpeaking()) return;
          if (!listeningRef.current) { autoTurnRef.current = true; startListenRef.current?.(); }
        }, 150);
      } else {
        followUpTurns.current = 0;
      }

      // ARM THE ALARM FROM HERE TOO.
      //
      // 30 September 2026, 8:08 pm: the founder tapped THIS microphone, said
      // "ek minute ke baad Surya Kiran ko call karo", the keep was saved with
      // the right name and 8:09 pm, Aaria confirmed it aloud - and at 8:09
      // nothing happened. #127 had taught the home-screen capture box to hand
      // a new reminder to the native alarm the moment it is saved; this dock
      // is a second entry point to the same brain and was never taught the
      // same thing. Two microphones, one of which set alarms.
      //
      // Same call, same guard, same safety as the dashboard: re-arming
      // replaces an alarm with the same id, never throws, reports what it did.
      if (json.reminder_at || json.keep?.reminder_at || json.reminder) {
        try {
          const { supabase } = await import('@/lib/supabase');
          const { armVoiceReminders } = await import('@/lib/reminder-voice');
          armVoiceReminders({ supabase, userId: user?.id })
            .then((r) => console.log('[Aaria] armed after capture:', r))
            .catch(() => { });
        } catch { /* arming is best-effort; the keep is already saved */ }
      }
    } catch {
      setUnsent({ text, at: Date.now() });
      setError(UNSENT.network);
      setStatus('idle');
      reportOutcome(outcomeFromCapture(null, false));
    } finally {
      endFiller();   // a network failure must not leave it playing
      brainBusyRef.current = Math.max(0, brainBusyRef.current - 1);
    }
  }, [signedIn, accessToken, voiceLang, pathname, here, say, user?.id, silent, businessWorkspaceId, checkPhoneLocked, handleSilence]);

  // A tap on one of the offered names. Exact - the id goes with it, so two
  // contacts with the same name can be told apart.
  const choose = useCallback((choice) => {
    if (!choice) return;
    if (followUpTimer.current) { clearInterval(followUpTimer.current); followUpTimer.current = null; }
    if (listeningRef.current && recognitionRef.current) {
      // Close the automatic listening turn without submitting it.
      autoTurnRef.current = false;
      try { recognitionRef.current.abort?.(); } catch { }
      recognitionRef.current = null;
      listeningRef.current = false;
    }
    try { cancelSpeech(); } catch { }
    setChoices(null);
    setInterim('');
    setTranscript(choice.label || choice.name);
    askBrain(choice.name, choice.id ? { answer_contact_id: choice.id } : null);
  }, [askBrain]);

  // ── the single entry point for everything Aaria hears or is typed ──────────
  const submit = useCallback(async (raw) => {
    const text = String(raw || '').trim();
    if (!text) return;
    if (submittingRef.current) {
      // A second sentence while the first is still being saved. Aaria's own
      // turns (auto) are dropped as before; the person's words are kept.
      if (!autoTurnRef.current) { setUnsent({ text, at: Date.now() }); setError(UNSENT.busy); }
      return;
    }
    // A turn Aaria opened herself can catch the tail of her own question.
    // Hearing her own words is not an answer.
    const auto = autoTurnRef.current;
    autoTurnRef.current = false;
    if (auto && looksLikeSelfEcho(text)) { setTranscript(''); setInterim(''); return; }
    submittingRef.current = true;
    setError('');

    try {
      // LAYER 0 — SOS, ON ITS OWN PATH. Before the reflex, before the brain,
      // before the network. Only when the WHOLE utterance is an SOS word
      // ("my friend said SOS means..." is a sentence, not a command). On the
      // phone this opens the ten-second countdown and the phone sends the
      // SMS itself; on the web it opens the Emergency screen.
      if (isSosUtterance(text)) {
        if (getActiveRun()) {
          try {
            recordStep({
              heard_text: text,
              decided_action: 'sos',
              action_level: 'sos',          // SOS asks for nothing (safety rule)
              asked_confirmation: false,
              result: 'sos_triggered',
            });
          } catch { }
        }
        const r = await triggerSOS('dock', { navigate: (p) => router.push(p) });
        if (r.path === 'native' && r.started) say('SOS. Ten seconds to cancel.');
        else if (r.path === 'native' && r.reason === 'already_running') say('SOS is already running.');
        else if (r.path === 'native') { say('SOS could not start. Opening Emergency.'); router.push('/emergency?sos=1'); }
        else say('Opening Emergency. Hold the red button.');
        setTranscript(''); setInterim(''); setOpen(false);
        return;
      }

      // An emergency number ("call 112", "call ambulance"): the dialler, now,
      // with no fingerprint and no server (safety rule, 10 Dec 2026).
      const emergencyNumber = emergencyCallNumber(text);
      if (emergencyNumber) {
        say(`Calling ${emergencyNumber.split('').join(' ')}.`);
        try { window.location.href = `tel:${emergencyNumber}`; } catch { }
        setTranscript(''); setInterim(''); setOpen(false);
        return;
      }

      // Nearby step 3: "where can I get Dolo 650 near me" opens the Shops near me
      // map with the item typed in. Location is still asked only on that screen.
      // Never while driving (Drive Mode keeps its own screen).
      if (nearbyOnRef.current && !String(pathname || '').startsWith('/drive')) {
        const near = detectNearby(text, voiceLang);
        if (near) {
          setTranscript('');
          say(phrase('nearby_open', near.lang, { what: near.query }) || `Showing shops near you for ${near.query}.`, { lang: speechLang(near.lang) });
          router.push(`/nearby?q=${encodeURIComponent(near.query)}`);
          setOpen(false);
          return;
        }
      }

      // LAYER 1 — reflex.
      const action = routeUtterance(text, { wakeWord: getWakeWord() });

      if (action?.kind === 'stop') { stopAll(); return; }
      if (action?.kind === 'help') {
        const txt = helpText(here);
        say(txt);
        if (conversationActiveRef.current) scheduleConversationReopen(txt);
        return;
      }
      if (action?.kind === 'back') { router.back(); setOpen(false); return; }

      if (action?.kind === 'theme') {
        try {
          document.documentElement.setAttribute('data-theme', action.value);
          localStorage.setItem('qk_theme', action.value);
        } catch { }
        say(action.spoken);
        if (conversationActiveRef.current) scheduleConversationReopen(action.spoken);
        return;
      }

      if (action?.kind === 'navigate') {
        if (pathname === action.path) {
          say(`You're already on ${action.label}.`);
          return;
        }
        say(action.spoken);
        router.push(action.path);
        setOpen(false);
        return;
      }

      // LAYER 1b — a screen's main action (master plan H1/H2,
      // src/lib/screen-actions.js): "log 3 glasses of water", "which bills are
      // due", "read the news". The screen does it with its own button code and
      // reports back (the listener above says it). Risky actions are not in
      // that table and go on to the brain and its fingerprint gate. Never in
      // Drive Mode: nothing there may invite a tap.
      const onRoad = /^\/(drive|driving|ride)(\/|$)/.test(String(pathname || ''));
      const screenAction = onRoad ? null : matchScreenAction(text);
      if (screenAction) {
        setTranscript('');
        queueScreenAction(screenAction);
        if (pathname !== screenAction.path) {
          say(screenAction.spoken);
          router.push(screenAction.path);
          setOpen(false);
        }
        return;
      }

      // LAYER 2 — the brain.
      // A turn Aaria opened to hear an ANSWER says so, and the server then
      // never files a short non-answer as a brand-new keep (3 October 2026:
      // "Which Vinay?" - "Surya Exactly." was saved as a note and became a
      // second question about six Suryas).
      // CARD T23: Every turn the app opened by itself sends auto_turn: true.
      await askBrain(text, auto ? { answering: true, auto_turn: true } : null);
    } finally {
      submittingRef.current = false;
      // The "still saving" note is out of date once the save is done.
      setError((e) => (e === UNSENT.busy ? UNSENT.busy_done : e));
    }
  }, [here, pathname, router, say, stopAll, askBrain, scheduleConversationReopen, voiceLang]);

  // ── listening, path B: the phone's own recogniser (browser SpeechRecognition)
  // The fallback since step 11 part 3. Unchanged otherwise.
  const startBrowserListening = useCallback(({ preserveError = false } = {}) => {
    if (typeof window === 'undefined') return;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setError('This browser has no speech recognition. Type instead — same brain.');
      setOpen(true);
      return;
    }
    if (listeningRef.current) return;

    // Take the microphone off the hotword before opening our own recogniser.
    // With no web hotword in play (the phone app), say "taken" for whoever
    // else is listening - the phone-side "Hey Aaria" listener steps aside on
    // it and comes back on "free". The web hotword is handled directly here,
    // as it always was, so it is not also sent the signal.
    if (!hotwordRef.current) micHold.hold();
    try { hotwordRef.current?.suspend(); } catch { }
    try { cancelSpeech(); } catch { }
    if (!preserveError) setError('');
    setTranscript('');
    setInterim('');
    setReply(null);
    setOpen(true);

    const rec = new SR();
    // W5 (redone on the path that is actually live).
    //
    // This used to be `continuous = false`, which hands endpointing - the
    // decision that the person has stopped talking - entirely to the browser.
    // The browser's threshold is tuned for English and cannot be configured,
    // and NVIDIA's streaming session is explicit that Indic pauses are longer,
    // so English tuning "fails sooner than it suggests". In practice it cut
    // people off exactly where our users pause: mid-sentence, switching
    // between Telugu and English.
    //
    // Continuous mode plus our own silence timer moves that decision into
    // src/lib/endpointing.js, where it is a per-language dial we can tune
    // against real recordings. Finals accumulate across pauses instead of each
    // one ending the turn.
    rec.continuous = true;
    rec.interimResults = true;
    const fallbackLang = resolveFallbackListenLang({
      voiceLang,
      browserLang: typeof navigator !== 'undefined' ? navigator.language : '',
    });
    if (fallbackLang) rec.lang = fallbackLang;

    const silenceMs = endpointSilenceMsFor(fallbackLang || speechLang(voiceLang));
    let heard = '';          // finals accumulated across pauses
    let lastPartial = '';
    let silenceTimer = null;
    let maxTimer = null;
    let finished = false;
    let errored = false;     // an error the person was already told about

    const clearTimers = () => {
      if (silenceTimer) { clearTimeout(silenceTimer); silenceTimer = null; }
      if (maxTimer) { clearTimeout(maxTimer); maxTimer = null; }
    };

    // The endpoint decision itself. Called from the silence timer, or from the
    // hard cap. Idempotent - the browser can still fire onend underneath us.
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimers();
      const text = (heard + ' ' + lastPartial).trim();
      try { rec.stop(); } catch { }
      if (text) {
        setInterim('');
        setTranscript(text);
        submit(text);
      }
    };

    const armSilence = () => {
      if (silenceTimer) clearTimeout(silenceTimer);
      silenceTimer = setTimeout(finish, silenceMs);
    };

    rec.onstart = () => {
      listeningRef.current = true;
      setMicLive(true);
      setStatus('listening');
      // A hard cap so a stuck recogniser cannot hold the microphone forever.
      // We take what we have rather than dropping the turn.
      maxTimer = setTimeout(finish, MAX_LISTEN_MS);
    };

    rec.onresult = (ev) => {
      let final = '', partial = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) final += r[0].transcript;
        else partial += r[0].transcript;
      }
      if (final) {
        // A final no longer ends the turn. It is one phrase; the person may
        // still be mid-sentence and simply pausing to switch language.
        heard = (heard + ' ' + final).trim();
        lastPartial = '';
        setInterim('');
      }
      if (partial) {
        lastPartial = partial;
        setInterim((heard + ' ' + partial).trim());
      }
      // Any speech at all restarts the clock.
      if (final || partial) armSilence();
    };

    rec.onerror = (ev) => {
      if (ev.error !== 'no-speech' && ev.error !== 'aborted') errored = true;
      listeningRef.current = false;
      clearTimers();
      setStatus('idle');
      setInterim('');
      if (ev.error === 'not-allowed') {
        setError('Microphone blocked. Allow it in your browser settings, then tap again.');
      } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        setError(`Microphone error: ${ev.error}`);
      }
    };

    rec.onend = () => {
      listeningRef.current = false;
      clearTimers();
      // The browser can end the session on its own - a long silence, a tab
      // change, an internal timeout. Anything already heard must still be
      // acted on, or the turn is silently lost.
      if (!finished) {
        finished = true;
        const text = (heard + ' ' + lastPartial).trim();
        if (text) {
          if (!autoTurnRef.current) silentTurnsRef.current = 0;
          setTranscript(text);
          submit(text);
        } else {
          // RV-QK-2: a tap that heard nothing says so (it used to end in silence).
          if (shouldSayNothingHeard({ auto: autoTurnRef.current, conversation: conversationActiveRef.current, errored })) {
            setError(UNSENT.nothing_heard);
          }
          handleSilence();
        }
      }
      setStatus((s) => (s === 'listening' ? 'idle' : s));
      setInterim('');
      if (hotwordRef.current) setTimeout(() => hotwordRef.current?.resume(), 300);
    };

    recognitionRef.current = rec;
    try { rec.start(); }
    catch { setError('Could not start the microphone.'); setStatus('idle'); }
  }, [voiceLang, submit, micHold, handleSilence]);

  // ── listening, path A: through Aaria's engine while the person speaks ─────
  // src/lib/listen-stream.js has the why. Sarvam saaras:v4 with this user's
  // names, words on screen as they are heard, the same per-language silence
  // wait. Any failure before a word is heard drops to path B above, so the
  // worst case is exactly what the app did yesterday.
  const namesRef = useRef({ names: [], at: 0 });
  // The list from last time, so the very first sentence after opening the app
  // already has the names (3 October: every first turn went up with none).
  useEffect(() => {
    try {
      const cached = JSON.parse(localStorage.getItem('qk_spoken_names') || 'null');
      if (Array.isArray(cached) && cached.length && !namesRef.current.names.length) {
        namesRef.current = { names: cached.slice(0, 40), at: 0 };
      }
    } catch { }
  }, []);
  const refreshNames = useCallback(async () => {
    if (!accessToken) return namesRef.current.names;
    if (Date.now() - namesRef.current.at < 10 * 60 * 1000) return namesRef.current.names;
    try {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const kill = setTimeout(() => ctl?.abort(), 5000);
      const res = await fetch('/api/voice/spoken-names', {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: ctl?.signal,
      });
      clearTimeout(kill);
      const json = await res.json().catch(() => null);
      if (Array.isArray(json?.names)) {
        namesRef.current = { names: json.names, at: Date.now() };
        try { localStorage.setItem('qk_spoken_names', JSON.stringify(json.names.slice(0, 40))); } catch { }
      }
    } catch { }
    return namesRef.current.names;
  }, [accessToken]);

  // The engine pass for the listening socket (src/lib/aaria-pass.js,
  // /api/voice/engine-pass). Kept ready BEFORE a tap, the same way as the
  // names, so opening the microphone never waits on it. A pass lasts 10
  // minutes; it is fetched again when under 3 minutes remain. No pass ->
  // the socket opens exactly as before.
  const passRef = useRef({ pass: null, expiresAt: 0 });
  const refreshPass = useCallback(async () => {
    if (!accessToken) return null;
    if (passRef.current.pass && passRef.current.expiresAt - Date.now() > 3 * 60 * 1000) return passRef.current.pass;
    try {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const kill = setTimeout(() => ctl?.abort(), 5000);
      const res = await fetch('/api/voice/engine-pass', {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: ctl?.signal,
      });
      clearTimeout(kill);
      const json = await res.json().catch(() => null);
      if (json?.pass && Number(json.expires_at) > Date.now()) {
        passRef.current = { pass: json.pass, expiresAt: Number(json.expires_at) };
      }
    } catch { }
    return passRef.current.pass;
  }, [accessToken]);
  const currentPass = () => (passRef.current.pass && passRef.current.expiresAt > Date.now() + 15000 ? passRef.current.pass : null);

  // Wake the engine and fetch the names before the first tap, not during it,
  // and keep the engine awake while QuietKeep stays on screen (see keepEngineWarm).
  useEffect(() => {
    if (silent || !signedIn) return;
    const stopWarm = keepEngineWarm();
    refreshNames();
    refreshPass();
    const passTimer = setInterval(() => { refreshPass(); }, 5 * 60 * 1000);
    return () => { clearInterval(passTimer); stopWarm?.(); };
  }, [silent, signedIn, refreshNames, refreshPass]);

  const startListening = useCallback(({ conversation = false } = {}) => {
    if (typeof window === 'undefined') return;
    if (listeningRef.current) return;
    // T36 part 2: a turn is coming (wake word, mic button, hotword): warm the
    // engine and the voice function now, while the person is still speaking.
    prewarmVoicePath();
    if (conversation || conversationSettingRef.current) {
      silentTurnsRef.current = 0;
      conversationActiveRef.current = true;
      setConversationActive(true);
    }
    if (!listenStreamWanted() || !streamingSupported(window)) {
      const info = { path: 'phone', reason: listenStreamWanted() ? 'not supported here' : 'switched off' };
      recordLastListen(info); lastListenRef.current = info; setHeardBy(info);
      startBrowserListening();
      return;
    }
    // The Always-On service records on its own; while it does, this microphone
    // hears silence. Stop it for this turn first (it comes back when the turn
    // is over - see micHold above).
    keepNativeVoicePaused();
    if (nativeVoiceMayHoldMic()) {
      pauseNativeVoiceForTurn().then(() => startListening(), () => startListening());
      return;
    }

    if (!hotwordRef.current) micHold.hold();   // see startBrowserListening
    try { hotwordRef.current?.suspend(); } catch { }
    try { cancelSpeech(); } catch { }
    setError('');
    setTranscript('');
    setInterim('');
    // The question stays on screen while she listens for its answer. Only a
    // turn the person started themselves clears the last reply.
    const answerTurn = autoTurnRef.current;
    if (!answerTurn) { setReply(null); setChoices(null); }
    setOpen(true);
    listeningRef.current = true;
    setMicLive(false);
    setStatus('listening');
    refreshNames();   // for the NEXT turn, if the list was not loaded yet
    refreshPass();    // likewise the engine pass

    const lang = speechLang(voiceLang);
    const session = startListenStream({
      lang: 'auto',
      pass: currentPass(),
      engine: engineFor('auto', nemotronWanted()),
      // Listening for "which one?" - the names on offer go first, so the
      // recogniser leans toward the answers that are actually possible.
      keyterms: answerTurn && Array.isArray(choicesRef.current)
        ? [...choicesRef.current.map((c) => c.name), ...namesRef.current.names]
        : namesRef.current.names,
      silenceMs: endpointSilenceMsFor(lang),
      maxMs: MAX_LISTEN_MS,
      onPartial: (text) => setInterim(text),
      // The moment audio is really flowing: say so on screen and with a short
      // buzz, so the person knows when to start speaking.
      onLive: () => {
        setMicLive(true);
        try { navigator.vibrate?.(35); } catch { }
      },
    });
    // stopAll() calls .stop() on whatever is here: for this path that means
    // "finish now and keep what was said", exactly like the browser path.
    recognitionRef.current = { stop: session.stop, abort: session.abort };

    session.result.then(
      ({ text, ...turn }) => {
        if (recognitionRef.current?.stop === session.stop) recognitionRef.current = null;
        listeningRef.current = false;
        const info = { path: 'engine', ...turn, chars: text.length };
        recordLastListen(info); lastListenRef.current = info; setHeardBy(info);
        setInterim('');
        setStatus((st) => (st === 'listening' ? 'idle' : st));
        if (text) {
          if (!autoTurnRef.current) silentTurnsRef.current = 0;
          setTranscript(text);
          submit(text);
        } else {
          handleSilence();
        }
        if (hotwordRef.current) setTimeout(() => hotwordRef.current?.resume(), 300);
        resumeNativeVoiceSoon(20000);   // a fallback; micHold's release brings it back sooner
      },
      (err) => {
        if (recognitionRef.current?.stop === session.stop) recognitionRef.current = null;
        listeningRef.current = false;
        resumeNativeVoiceSoon(20000);
        setInterim('');
        const info = { path: err?.fallback ? 'phone' : 'none', reason: err?.reason || 'unknown' };
        recordLastListen(info);
        // Silence after Aaria's own question is normal - say nothing. Silence
        // after the person tapped the mic deserves a word, or it looks broken.
        const wasAuto = autoTurnRef.current;
        autoTurnRef.current = false;
        if (!wasAuto && err?.reason === 'nothing heard' && !conversationActiveRef.current) {
          setError('I did not hear anything. Tap the mic and try again.');
        }
        if (err?.fallback) {
          lastListenRef.current = info; setHeardBy(info);
          setError(
            err.lostSpeech
              ? 'Aaria engine took too long — please say that again (using phone mic).'
              : 'Aaria engine unavailable — using phone mic fallback.'
          );
          startBrowserListening({ preserveError: true });
          return;
        }
        setStatus((st) => (st === 'listening' ? 'idle' : st));
        if (hotwordRef.current) setTimeout(() => hotwordRef.current?.resume(), 300);
        handleSilence();
      },
    );
  }, [voiceLang, submit, startBrowserListening, refreshNames, refreshPass, micHold, handleSilence]);
  useEffect(() => { startListenRef.current = startListening; }, [startListening]);

  const toggleListening = useCallback(() => {
    if (listeningRef.current || status === 'speaking' || conversationActiveRef.current) stopAll();
    else {
      autoTurnRef.current = false;
      startListening();
    }
  }, [status, stopAll, startListening]);

  // ── wake engine: booted ONCE, app-wide ─────────────────────────────────────
  // Previously nothing called this outside the settings page, so every wake
  // mode was inert. Booting here is what turns the setting into a behaviour.
  useEffect(() => {
    if (silent || !signedIn) return;
    let info = null;
    try { info = initWakeEngine(); } catch { }
    setWakeInfo(info);
    // A wake that already carries the command ("Hey Aaria, remind me...") is
    // acted on directly, through the same door the web hotword uses for a
    // one-breath sentence. A bare wake opens the microphone, as before.
    const off = onWake((wake) => {
      const text = typeof wake?.text === 'string' ? wake.text.trim() : '';
      if (text) {
        prewarmVoicePath();   // T36 part 2: the reply is seconds away
        // No microphone is opened for this turn, but she is about to think
        // and speak: the phone-side listener steps aside from the start.
        if (!hotwordRef.current) micHold.hold();
        setOpen(true); setTranscript(text); submitRef.current?.(text);
      } else startListening();
    });
    return () => { try { off(); } catch { } };
  }, [silent, signedIn, startListening, micHold]);

  // Keep the ref pointing at the current submit, every render.
  useEffect(() => { submitRef.current = submit; }, [submit]);

  // ── web hotword: opt-in, for the propped-up counter phone ──────────────────
  // Deliberately not started by initWakeEngine: that engine's honest answer for
  // the web is "you cannot listen in the background", and that stays true. This
  // only listens while the tab is open and visible, and only if the user asked.
  useEffect(() => {
    if (silent || !signedIn) return;
    if (!isWebHotwordEnabled() || !isHotwordSupported()) { setHotwordOn(false); return; }

    const handle = startWebHotword({
      wakeWord: getWakeWord(),
      lang: speechLang(voiceLang),

      // Name heard, still mid-sentence. Show it instantly — the acknowledgement
      // is what makes someone keep talking instead of repeating themselves.
      onArmed: () => { setOpen(true); setStatus('listening'); setError(''); },

      // "Aaria, open invoices" — name AND command in one breath. The hotword
      // recogniser already has the whole thing, so act on it directly. Handing
      // off here is what used to drop the command.
      onUtterance: (text) => { setTranscript(text); submitRef.current?.(text); },

      // Name alone. Open a capture recogniser and wait for the command.
      onWake: () => { startListening(); },

      onError: (reason) => {
        setHotwordOn(false);
        if (reason === 'microphone-denied') {
          setError('Wake word stopped — microphone permission was refused.');
        }
      },
    });

    hotwordRef.current = handle;
    setHotwordOn(!!handle);
    return () => {
      try { handle?.stop(); } catch { }
      hotwordRef.current = null;
      setHotwordOn(false);
    };
  }, [silent, signedIn, voiceLang, startListening]);

  // ── the watcher ────────────────────────────────────────────────────────────
  // Runs on mount and when the tab comes back to the front. It raises a badge;
  // it never speaks on its own. See the rules at the top of aaria-watch.js —
  // an assistant that talks unprompted in a meeting gets uninstalled.
  useEffect(() => {
    if (silent || !signedIn) return;
    let alive = true;

    const run = () => {
      checkForNotices(accessToken)
        .then((n) => { if (alive && n) setNotice(n); })
        .catch(() => { });
    };

    const onFocus = () => { if (!document.hidden) run(); };
    run();
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [silent, signedIn, accessToken]);

  // ── place reminders ────────────────────────────────────────────────────────
  // "Remind me to pick up beer when I reach Chintal Kunta." Nothing used to
  // watch for the arrival at all (see src/lib/geo.js). Started for any
  // signed-in user, on every screen INCLUDING the silent ones - Drive mode is
  // exactly where arriving somewhere happens. Unlike the watcher above, this
  // DOES speak unprompted: the person asked to be told on arrival, the same
  // way an alarm they set rings.
  const tokenRef = useRef(accessToken);
  useEffect(() => { tokenRef.current = accessToken; }, [accessToken]);
  useEffect(() => {
    if (!signedIn) return;
    let stopped = false;
    import('@/lib/geo').then(({ startGeoFencing }) => {
      if (stopped) return;
      startGeoFencing((keep) => {
        const where = keep?.location_name || 'your place';
        const what = String(keep?.content || keep?.subject || '').slice(0, 120);
        const line = what ? `You're at ${where}. ${what}` : `You're at ${where}.`;
        if (silent) {
          holdForSpeech(line);
          try {
            speak(line, {
              priority: 'high',
              useAaria: true,
              ...(voiceLang ? { lang: voiceLang } : {}),
            });
          } catch { }
        }
        else { setOpen(true); say(line); }
      }, () => tokenRef.current);
    }).catch(() => { });
    return () => {
      stopped = true;
      import('@/lib/geo').then(({ stopGeoFencing }) => stopGeoFencing()).catch(() => { });
    };
  }, [signedIn, silent, say, voiceLang]);

  // Opening the panel is consent to hear it. Speaking it here — and only here —
  // is what keeps rule 1 in aaria-watch.js true.
  useEffect(() => {
    if (!open || !notice) return;
    say(notice.text);
    setNotice(null);
  }, [open, notice, say]);

  // Keyboard: hold-free push-to-talk for desktop and for anyone who cannot
  // rely on a wake word.
  useEffect(() => {
    if (silent || !signedIn) return;
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '')
        || e.target?.isContentEditable;
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
        e.preventDefault();
        toggleListening();
      }
      if (e.key === 'Escape' && (listeningRef.current || status === 'speaking')) stopAll();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [silent, signedIn, toggleListening, stopAll, status]);

  // Leaving a page should never leave a hot microphone behind it.
  useEffect(() => () => {
    if (recognitionRef.current) { try { recognitionRef.current.stop(); } catch { } }
  }, [pathname]);

  const value = useMemo(() => ({
    status, open, setOpen, interim, transcript, reply, error, wakeInfo, hotwordOn,
    notice, here, silent, signedIn, heardBy, micLive, choices, choose,
    submit, say, stopAll, startListening, toggleListening,
    setError, setReply,
    unsent,
    conversationMode: conversationActive,
    conversationSetting,
    startConversationMode,
  }), [status, open, interim, transcript, reply, error, unsent, wakeInfo, hotwordOn, notice, heardBy, micLive, choices, choose,
    here, silent, signedIn, submit, say, stopAll, startListening, toggleListening,
    conversationActive, conversationSetting, startConversationMode]);

  return <AariaContext.Provider value={value}>{children}</AariaContext.Provider>;
}

export function useAaria() {
  const ctx = useContext(AariaContext);
  // Returning a safe stub rather than throwing: a page that reaches for Aaria
  // outside the provider should degrade, not white-screen.
  if (!ctx) {
    return {
      status: 'idle', open: false, setOpen: () => { }, interim: '', transcript: '',
      reply: null, error: '', wakeInfo: null, hotwordOn: false, notice: null,
      here: null, silent: true, signedIn: false,
      submit: async () => { }, say: () => { }, stopAll: () => { },
      startListening: () => { }, toggleListening: () => { },
      setError: () => { }, setReply: () => { },
      unsent: null,
      conversationMode: false,
      conversationSetting: false,
      startConversationMode: () => { },
    };
  }
  return ctx;
}

export default AariaProvider;
