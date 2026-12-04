'use client';
// src/app/settings/voice/page.jsx — Voice & Language (Aaria talk-back, your own voice, wake word)
// Aurora-styled. Uses existing /api/voice/clone + new /api/voice/preferences.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/context/auth';
// Without this the language picker below is decoration: it POSTs the choice to
// user_settings and never touches the value the speaking code actually reads.
import { useLanguage } from '@/lib/context/language';
import { availableWakeModes, getWakeMode, setWakeMode, getWakeWord } from '@/lib/wake-word-engine';
import { isWebHotwordEnabled, setWebHotwordEnabled, isHotwordSupported } from '@/lib/aaria-hotword';
import { listenStreamWanted, setListenStreamWanted, readLastListen, nemotronWanted, setNemotronWanted } from '@/lib/listen-stream';
import { getActiveRun, startRun, stopRun, getSteps, clearSteps, exportSteps } from '@/lib/step-log';
import {
  getTasksList,
  substituteContactNames,
  getSavedIndex,
  saveIndex,
  getSavedContacts,
  saveContacts,
  formatProgress,
  computeRunSummary,
  STANDARD_CONTACT_KEYS,
} from '@/lib/tasks100-guided';
import { CLONED_VOICE_CONSENT_TEXTS } from '@/lib/cloned-voice-safeguards';
import { KOYAL_CREDIT, getOfflineRecognizer, setOfflineRecognizer, offlineReasonText } from '@/lib/edge-offline-recognizer';

const P = '#6366f1';
const LANGS = [
  { v: 'en-IN', l: 'English' }, { v: 'hi-IN', l: 'हिन्दी Hindi' }, { v: 'te-IN', l: 'తెలుగు Telugu' },
  { v: 'ta-IN', l: 'தமிழ் Tamil' }, { v: 'kn-IN', l: 'ಕನ್ನಡ Kannada' }, { v: 'ml-IN', l: 'മലയാളം Malayalam' },
  { v: 'mr-IN', l: 'मराठी Marathi' }, { v: 'bn-IN', l: 'বাংলা Bengali' }, { v: 'gu-IN', l: 'ગુજરાતી Gujarati' },
];
const TONES = [['warm', '☺️ Warm'], ['formal', '🎩 Formal'], ['energetic', '⚡ Energetic']];
const PRESETS = [['aaria_f', 'Aaria (female)'], ['aaria_m', 'Arjun (male)'], ['calm', 'Calm']];
// What each option ACTUALLY does on this build - checked against the Android
// code on 1 October 2026, not against what the option was meant to become:
//   invoke  - the home-screen mic widget. The power-button / default-assistant
//             half was never finished (no session service, nothing in
//             MainActivity handled it), so "power" is no longer promised.
//   counter - saying "Aaria" with the screen locked. The on-phone detector is
//             still a placeholder, so this option is never offered yet.
const WAKE_LABELS = { manual: 'Tap to talk', invoke: 'Home-screen mic button', counter: 'Always-on “Aaria” (counter)' };
const WAKE_HINTS = {
  manual: 'Tap the mic in the app, then speak.',
  invoke: 'Add the “Talk to Aaria” widget: tap the button below, or long-press your home screen → Widgets → “QuietKeep Personal”. One tap and Aaria is listening.',
};
const SAMPLE_LINE = 'Hello, I am setting up my QuietKeep voice. Please remind me and read my day out loud in my own voice.';

export default function VoiceSettings() {
  const { accessToken } = useAuth();
  const { setVoiceLang } = useLanguage();
  const [prefs, setPrefs] = useState(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [wakeModes, setWakeModes] = useState(['manual']);
  const [wake, setWake] = useState('manual');
  // The on-phone wake-word engine (Aaria Edge) is in this app, but not set up yet.
  const [edgePresent, setEdgePresent] = useState(false);
  const [wakeName, setWakeName] = useState('Aaria');
  // After set-up: the user's on-phone listening choices, and the plugin's own wording for the battery switch.
  const [edgeChoices, setEdgeChoices] = useState(null);
  const [edgeText, setEdgeText] = useState({});
  // Offline Telugu recogniser (Koyal te-120M): null = this phone's engine does not have it. Off by default.
  const [offlineTe, setOfflineTe] = useState(null);
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [webWake, setWebWake] = useState(false);
  const [webWakePossible, setWebWakePossible] = useState(false);
  const [streamOn, setStreamOn] = useState(true);
  const [nemoOn, setNemoOn] = useState(false);
  const [lastListen, setLastListen] = useState(null);
  const tasks = getTasksList();
  const [activeRun, setActiveRun] = useState(null);
  const [taskIdInput, setTaskIdInput] = useState('');
  const [stepCount, setStepCount] = useState(0);
  const [copyFeedback, setCopyFeedback] = useState('');
  const [guidedIndex, setGuidedIndex] = useState(0);
  const [savedIndex, setSavedIndex] = useState(0);
  const [contactsMap, setContactsMap] = useState({});
  const [manualMode, setManualMode] = useState(false);

  const currentTask = tasks[guidedIndex];
  const isCompleted = guidedIndex >= tasks.length;
  const isGuidedActive = !!activeRun && !manualMode;
  const recordedSteps = getSteps();
  const currentTaskSteps = currentTask
    ? recordedSteps.filter((s) => s?.task_id === currentTask.id).length
    : 0;
  const summary = computeRunSummary(tasks, recordedSteps);

  useEffect(() => {
    try {
      const run = getActiveRun();
      setActiveRun(run);
      setStepCount(getSteps().length);
      const sIndex = getSavedIndex(tasks.length);
      setSavedIndex(sIndex);
      if (run && run.task_id) {
        const found = tasks.findIndex((t) => t.id === run.task_id);
        if (found !== -1) {
          setGuidedIndex(found);
        } else {
          setManualMode(true);
        }
      } else {
        setGuidedIndex(sIndex < tasks.length ? sIndex : 0);
      }
      setContactsMap(getSavedContacts());
    } catch {}
  }, []);

  // Poll local steps count so phone updates live when Aaria finishes a turn
  useEffect(() => {
    const timer = setInterval(() => {
      try {
        setStepCount(getSteps().length);
      } catch {}
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  function handleStartGuided(index = 0) {
    const clamped = Math.max(0, Math.min(index, tasks.length - 1));
    const task = tasks[clamped];
    if (!task) return;
    setGuidedIndex(clamped);
    setSavedIndex(clamped);
    saveIndex(clamped);
    const run = startRun(task.id);
    setActiveRun(run);
    setStepCount(getSteps().length);
    setManualMode(false);
  }

  function handleResumeGuided() {
    const sIndex = getSavedIndex(tasks.length);
    const resumeIdx = sIndex >= tasks.length ? 0 : sIndex;
    handleStartGuided(resumeIdx);
  }

  function handleNextGuided() {
    if (guidedIndex < tasks.length - 1) {
      const nextIdx = guidedIndex + 1;
      handleStartGuided(nextIdx);
    } else {
      const endIdx = tasks.length;
      setGuidedIndex(endIdx);
      setSavedIndex(endIdx);
      saveIndex(endIdx);
      stopRun();
      setActiveRun(null);
      setStepCount(getSteps().length);
    }
  }

  function handleBackGuided() {
    if (guidedIndex > 0) {
      const prevIdx = guidedIndex - 1;
      handleStartGuided(prevIdx);
    }
  }

  function handleSkipGuided() {
    if (guidedIndex < tasks.length - 1) {
      const nextIdx = guidedIndex + 1;
      handleStartGuided(nextIdx);
    } else {
      const endIdx = tasks.length;
      setGuidedIndex(endIdx);
      setSavedIndex(endIdx);
      saveIndex(endIdx);
      stopRun();
      setActiveRun(null);
      setStepCount(getSteps().length);
    }
  }

  function handleStopGuided() {
    stopRun();
    setActiveRun(null);
    setStepCount(getSteps().length);
  }

  function handleContactChange(key, value) {
    const updated = { ...contactsMap, [key]: value };
    setContactsMap(updated);
    saveContacts(updated);
  }

  function handleStartRun() {
    if (!taskIdInput.trim()) return;
    const run = startRun(taskIdInput.trim());
    setActiveRun(run);
    setTaskIdInput('');
    setStepCount(getSteps().length);
  }

  function handleStopRun() {
    stopRun();
    setActiveRun(null);
    setStepCount(getSteps().length);
  }

  function handleClearSteps() {
    clearSteps();
    setStepCount(0);
  }

  function handleDownloadSteps() {
    const text = exportSteps();
    if (!text) return;
    const blob = new Blob([text], { type: 'application/x-jsonlines;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tasks100_steps_${activeRun?.task_id || 'run'}.jsonl`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleCopySteps() {
    const text = exportSteps();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback('Copied!');
      setTimeout(() => setCopyFeedback(''), 2000);
    } catch {
      setCopyFeedback('Failed to copy');
      setTimeout(() => setCopyFeedback(''), 2000);
    }
  }


  // recording & 3-part consent state
  const [consentOwnership, setConsentOwnership] = useState(false);
  const [consentNoDeception, setConsentNoDeception] = useState(false);
  const [consentInAppAiLabel, setConsentInAppAiLabel] = useState(false);
  const [consentLang, setConsentLang] = useState('en');
  const allConsentsTicked = consentOwnership && consentNoDeception && consentInAppAiLabel;
  const [rec, setRec] = useState('idle'); // idle | recording | recorded | creating
  const [audioUrl, setAudioUrl] = useState('');
  const mrRef = useRef(null); const chunksRef = useRef([]); const blobRef = useRef(null); const stopTimer = useRef(null);

  useEffect(() => {
    if (!accessToken) return;
    (async () => {
      try {
        const r = await fetch('/api/voice/preferences', { headers: { Authorization: `Bearer ${accessToken}` } });
        const d = await r.json(); if (r.ok) setPrefs(d);
      } catch {}
      try { setWakeModes(availableWakeModes()); setWake(getWakeMode()); } catch {}
      try {
        setEdgePresent(!!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AariaEdge));
        const w = String(getWakeWord() || 'aaria').trim();
        setWakeName(w ? w.charAt(0).toUpperCase() + w.slice(1) : 'Aaria');
      } catch {}
      try { setWebWakePossible(isHotwordSupported()); setWebWake(isWebHotwordEnabled()); } catch {}
      try { setStreamOn(listenStreamWanted()); setLastListen(readLastListen()); setNemoOn(nemotronWanted()); } catch {}
      try {
        const edge = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AariaEdge;
        if (edge) {
          const l = (localStorage.getItem('qk_voice_lang') || 'en').slice(0, 2).toLowerCase();
          const n = await edge.getNotice({ lang: l === 'hi' || l === 'te' ? l : 'en' });
          if (n && n.strings) setEdgeText(n.strings);
          const c = await edge.getConsent();
          if (c && c.consent && c.consent.choices) setEdgeChoices(c.consent.choices);
          setOfflineTe(await getOfflineRecognizer());
        }
      } catch {}
    })();
  }, [accessToken]);

  async function save(patch) {
    // If enabling own voice, do NOT optimistically show provider as 'own' before save is confirmed
    const optimisticPatch = patch.provider === 'own' ? { ...patch, provider: prefs?.provider || 'system' } : patch;
    setPrefs(p => ({ ...p, ...optimisticPatch })); setSaving(true); setMsg('');
    // Apply it to this device immediately. Deliberately before the fetch: if
    // the save fails the user still hears the language they just chose, and
    // the LanguageProvider startup read will reconcile on the next launch.
    if (patch.voice_language) { try { setVoiceLang(patch.voice_language); } catch {} }
    try {
      const r = await fetch('/api/voice/preferences', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify(patch),
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        setMsg(d.error || 'Could not save');
        return false;
      }
      setPrefs(p => ({ ...p, ...patch }));
      setMsg('Saved ✓'); setTimeout(() => setMsg(''), 1500);
      return true;
    } catch { setMsg('Could not save'); return false; } finally { setSaving(false); }
  }

  // The plugin replaces the whole set of choices, so send every choice back with only this one changed.
  async function toggleWakeOnBattery(on) {
    const edge = typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins
      ? window.Capacitor.Plugins.AariaEdge : null;
    if (!edge || !edgeChoices) return;
    const before = edgeChoices;
    const next = { ...before, wakeOnBattery: !!on };
    setEdgeChoices(next);
    try { await edge.updateChoices({ choices: next }); } catch { setEdgeChoices(before); }
  }

  // Offline Telugu: the setting is kept on the phone by Aaria Edge. Turning it on also starts the
  // Telugu model download (Wi-Fi only) if it is not on the phone yet.
  async function toggleOfflineTe(on) {
    if (offlineBusy) return;
    const before = offlineTe;
    setOfflineBusy(true);
    setOfflineTe((s) => ({ ...(s || {}), on: !!on }));
    const next = await setOfflineRecognizer(!!on);
    if (next) {
      setOfflineTe(next);
      if (on && next.downloading) setMsg('Downloading the Telugu voice file on Wi-Fi…');
    } else {
      setOfflineTe(before);
      setMsg('Could not change this on the phone. Please try again.');
    }
    setOfflineBusy(false);
  }

  // Ask Android to place the widget itself - no hunting through the launcher's
  // widget list, which files it under "QuietKeep Personal".
  function pinWidget() {
    setMsg('');
    const cap = typeof window !== 'undefined' ? window.Capacitor : null;
    if (!cap?.toNative) { setMsg('Open this in the QuietKeep Android app to add the button.'); return; }
    cap.toNative('WakeWordPlugin', 'pinWidget', {}, {
      resolve: (r) => {
        if (r?.requested) setMsg('Your phone will ask to place the button — tap “Add”.');
        else setMsg('This phone can’t place it automatically. Long-press the home screen → Widgets → “QuietKeep Personal” → “Talk to Aaria”.');
      },
      reject: () => setMsg('Could not ask the phone. Long-press the home screen → Widgets → “QuietKeep Personal” → “Talk to Aaria”.'),
    });
  }

  function applyWake(m) { try { const applied = setWakeMode(m); setWake(applied); } catch { setWake(m); } }

  // ── own-voice recording ──
  async function startRec() {
    setMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunksRef.current = [];
      const mr = new MediaRecorder(stream);
      mr.ondataavailable = e => { if (e.data.size) chunksRef.current.push(e.data); };
      mr.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        blobRef.current = blob; setAudioUrl(URL.createObjectURL(blob)); setRec('recorded');
      };
      mrRef.current = mr; mr.start(); setRec('recording');
      stopTimer.current = setTimeout(() => { try { mr.stop(); } catch {} }, 25000); // safety cap 25s
    } catch { setMsg('Microphone permission needed to record.'); }
  }
  function stopRec() { clearTimeout(stopTimer.current); try { mrRef.current?.stop(); } catch {} }

  async function createVoice() {
    if (!allConsentsTicked) { setMsg('Please review and tick all three consent boxes first.'); return; }
    if (!blobRef.current) { setMsg('Record a sample first.'); return; }
    setRec('creating'); setMsg('');
    try {
      const fd = new FormData();
      fd.append('consent_own_or_permitted', consentOwnership ? 'true' : 'false');
      fd.append('consent_no_deception', consentNoDeception ? 'true' : 'false');
      fd.append('consent_in_app_labeled', consentInAppAiLabel ? 'true' : 'false');
      fd.append('consent', 'true');
      fd.append('voice_name', 'My QuietKeep voice');
      fd.append('audio_0', blobRef.current, 'sample.webm');
      const r = await fetch('/api/voice/clone', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body: fd });
      const d = await r.json();
      if (!r.ok) { setMsg(d.error || 'Could not create voice.'); setRec('recorded'); return; }
      const saved = await save({
        provider: 'own',
        consents: {
          consent_own_or_permitted: consentOwnership,
          consent_no_deception: consentNoDeception,
          consent_in_app_labeled: consentInAppAiLabel,
        },
      });
      if (!saved) return;
      setPrefs(p => ({
        ...p,
        has_own_voice: true,
        consent: true,
        provider: 'own',
        consents: {
          consent_own_or_permitted: true,
          consent_no_deception: true,
          consent_in_app_labeled: true,
          consented_at: new Date().toISOString(),
        },
      }));
      setRec('idle'); setAudioUrl(''); blobRef.current = null; setMsg('Your voice is ready 🎉');
    } catch { setMsg('Could not reach the voice service.'); setRec('recorded'); }
  }

  async function deleteVoice() {
    if (!confirm('Delete this voice? This removes it from QuietKeep and the voice provider.')) return;
    setMsg('Deleting voice...');
    try {
      // Server-side preferences DELETE calls engine forget and deletes provider voices
      const r = await fetch('/api/voice/preferences', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) {
        setMsg(d.error || 'Could not delete voice.');
        return;
      }
      setPrefs(p => ({
        ...p,
        has_own_voice: false,
        consent: false,
        provider: 'system',
        consents: {
          consent_own_or_permitted: false,
          consent_no_deception: false,
          consent_in_app_labeled: false,
          consented_at: null,
        },
      }));
      setConsentOwnership(false);
      setConsentNoDeception(false);
      setConsentInAppAiLabel(false);
      setMsg('Your voice was deleted.');
    } catch {
      setMsg('Could not delete voice.');
    }
  }

  if (!prefs) return <div style={wrap}><p style={{ color: '#64748b' }}>Loading…</p></div>;

  return (
    <div style={wrap}>
      <div style={{ position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none', overflow: 'hidden' }}>
        <span style={blob('#a5b4fc', '-120px', 'auto', 'auto', '-80px')} />
        <span style={blob('#a7f3d0', 'auto', '-100px', '-100px', 'auto')} />
      </div>
      <div style={{ position: 'relative', zIndex: 1 }}>
        <Link href="/settings" style={{ color: P, textDecoration: 'none', fontWeight: 700, fontSize: 14 }}>← Settings</Link>
        <h1 style={{ fontSize: 24, fontWeight: 900, letterSpacing: '-.6px', margin: '6px 0 2px' }}>Voice &amp; Language</h1>
        <p style={{ color: '#64748b', fontSize: 14, margin: '0 0 18px' }}>Choose how Aaria talks back, in your language — or teach it your own voice.</p>
        {msg && <div style={{ ...card, padding: '10px 14px', background: '#eef0fb', color: '#4749d4', fontWeight: 700, fontSize: 13 }}>{msg}</div>}

        {/* Language */}
        <div style={card}>
          <h3 style={h3}>🌐 Language</h3>
          <select value={prefs.voice_language} onChange={e => save({ voice_language: e.target.value })} style={inp}>
            {LANGS.map(l => <option key={l.v} value={l.v}>{l.l}</option>)}
          </select>
          <p style={hint}>Aaria will listen and reply in this language across the app.</p>
        </div>

        {/* How Aaria hears you */}
        <div style={card}>
          <h3 style={h3}>👂 Listen while I speak</h3>
          <label style={{ ...opt, borderColor: streamOn ? P : 'rgba(0,0,0,.1)' }}>
            <input type="checkbox" checked={streamOn}
              onChange={e => { setStreamOn(e.target.checked); setListenStreamWanted(e.target.checked); }} />
            <span><b style={{ fontSize: 14 }}>Hear me through Aaria (recommended)</b>
              <small style={{ display: 'block', color: '#64748b', fontSize: 12 }}>
                Aaria hears your words as you say them, knows the names you use, and is ready about half a second after you stop.
                If it cannot connect, your phone&apos;s own listener takes over automatically.
              </small></span>
          </label>
          {streamOn && (
            <label style={{ ...opt, borderColor: nemoOn ? P : 'rgba(0,0,0,.1)' }}>
              <input type="checkbox" checked={nemoOn}
                onChange={e => { setNemoOn(e.target.checked); setNemotronWanted(e.target.checked); }} />
              <span><b style={{ fontSize: 14 }}>Try NVIDIA Nemotron for English (experimental)</b>
                <small style={{ display: 'block', color: '#64748b', fontSize: 12 }}>
                  English only. Finishes your sentence faster, but in our tests it made a few more mistakes than the standard listener. Other languages are not affected.
                </small></span>
            </label>
          )}
          {edgePresent && offlineTe && (
            <label style={{ ...opt, borderColor: offlineTe.on ? P : 'rgba(0,0,0,.1)' }}>
              <input type="checkbox" checked={!!offlineTe.on} disabled={offlineBusy}
                onChange={e => toggleOfflineTe(e.target.checked)} />
              <span><b style={{ fontSize: 14 }}>Understand Telugu on this phone (offline)</b>
                <small style={{ display: 'block', color: '#64748b', fontSize: 12, lineHeight: 1.5 }}>
                  Telugu commands are written down on the phone itself, without the internet. If the phone is busy,
                  hot, low on battery or too slow, Aaria uses the cloud as usual. Off unless you turn it on.
                </small>
                {offlineTe.on && (
                  <small style={{ display: 'block', color: '#4749d4', fontSize: 12, marginTop: 4 }}>{offlineReasonText(offlineTe)}</small>
                )}
                <small style={{ display: 'block', color: '#94a3b8', fontSize: 11, marginTop: 4 }}>{KOYAL_CREDIT}</small>
              </span>
            </label>
          )}
          <p style={hint}>
            {!lastListen ? 'Last time: not used yet on this phone.'
              : lastListen.path === 'engine'
                ? `Last time: heard through Aaria${lastListen.engine === 'nemotron' ? ' (NVIDIA Nemotron)' : ''}${lastListen.finaliseMs != null ? ` · ready ${(lastListen.finaliseMs / 1000).toFixed(1)} s after you stopped` : ''}${lastListen.keyterms ? ` · ${lastListen.keyterms} names known` : ''}.`
                : lastListen.path === 'phone'
                  ? `Last time: your phone's own listener was used (${lastListen.reason}).`
                  : `Last time: nothing was sent (${lastListen.reason}).`}
          </p>
        </div>

        {/* Talk-back voice */}
        <div style={card}>
          <h3 style={h3}>🗣️ Talk-back voice</h3>
          {(() => {
            const currentVoiceChoice = prefs.voice_choice ||
              (prefs.provider === 'own' ? 'own' : (prefs.provider === 'system' ? 'system' : (prefs.preset_voice === 'aaria_m' ? 'aaria_m' : 'aaria_f')));
            return (
              <>
                {[
                  ['aaria_f', 'Aaria female', 'Natural female voice across every language.'],
                  ['aaria_m', 'Aaria male', 'Natural male voice across every language (Tarun in Telugu).'],
                  ['own', 'My own voice', 'Aaria speaks back in your voice — recorded with your consent.'],
                  ['system', 'Device voice', 'Free, works offline. Uses your phone’s built-in voice.'],
                ].map(([v, t, d]) => (
                  <label key={v} style={{ ...opt, borderColor: currentVoiceChoice === v ? P : 'rgba(0,0,0,.1)' }}>
                    <input
                      type="radio"
                      name="voice_choice"
                      checked={currentVoiceChoice === v}
                      onChange={() => {
                        if (v === 'own' && !prefs.consent && !allConsentsTicked) {
                          setPrefs(p => ({ ...p, provider: 'own', voice_choice: 'own' }));
                          setMsg('Please review and tick all three consent boxes below to enable your voice.');
                          return;
                        }
                        if (v === 'aaria_f') {
                          save({ voice_choice: 'aaria_f', provider: 'preset', preset_voice: 'aaria_f' });
                        } else if (v === 'aaria_m') {
                          save({ voice_choice: 'aaria_m', provider: 'preset', preset_voice: 'aaria_m' });
                        } else if (v === 'system') {
                          save({ voice_choice: 'system', provider: 'system' });
                        } else if (v === 'own') {
                          save({
                            voice_choice: 'own',
                            provider: 'own',
                            consents: {
                              consent_own_or_permitted: consentOwnership,
                              consent_no_deception: consentNoDeception,
                              consent_in_app_labeled: consentInAppAiLabel,
                            },
                          });
                        }
                      }}
                    />
                    <span><b style={{ fontSize: 14 }}>{t}</b><small style={{ display: 'block', color: '#64748b', fontSize: 12 }}>{d}</small></span>
                  </label>
                ))}

                {currentVoiceChoice === 'own' && (
                  <div style={{ marginTop: 12, background: '#faf8ff', border: '1px solid #ece9ff', borderRadius: 14, padding: 14 }}>
                    {prefs.has_own_voice ? (
                      <div>
                        <b style={{ fontSize: 14 }}>✓ Your voice is set up</b>
                        <p style={hint}>Aaria talks back in your voice inside QuietKeep. You can remove it anytime.</p>
                        
                        {!prefs.consent && (
                    <div style={{ margin: '12px 0', padding: 12, background: '#fff', border: '1px solid #e0e7ff', borderRadius: 10 }}>
                      <b style={{ fontSize: 13, color: '#1e293b' }}>Confirm permissions to enable this voice:</b>
                      <div style={{ display: 'flex', gap: 6, margin: '8px 0' }}>
                        {[
                          ['en', 'English'],
                          ['te', 'తెలుగు'],
                          ['hi', 'हिन्दी'],
                        ].map(([code, label]) => (
                          <button
                            key={code}
                            type="button"
                            onClick={() => setConsentLang(code)}
                            style={{
                              padding: '4px 8px',
                              fontSize: 11,
                              borderRadius: 6,
                              border: '1px solid #cbd5e1',
                              background: consentLang === code ? P : '#fff',
                              color: consentLang === code ? '#fff' : '#475569',
                              cursor: 'pointer',
                            }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div style={{ display: 'grid', gap: 8, margin: '10px 0' }}>
                        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12, color: '#334155' }}>
                          <input
                            type="checkbox"
                            checked={consentOwnership}
                            onChange={e => setConsentOwnership(e.target.checked)}
                            style={{ marginTop: 2 }}
                          />
                          <span>{CLONED_VOICE_CONSENT_TEXTS[consentLang]?.consent_own_or_permitted || CLONED_VOICE_CONSENT_TEXTS.en.consent_own_or_permitted}</span>
                        </label>
                        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12, color: '#334155' }}>
                          <input
                            type="checkbox"
                            checked={consentNoDeception}
                            onChange={e => setConsentNoDeception(e.target.checked)}
                            style={{ marginTop: 2 }}
                          />
                          <span>{CLONED_VOICE_CONSENT_TEXTS[consentLang]?.consent_no_deception || CLONED_VOICE_CONSENT_TEXTS.en.consent_no_deception}</span>
                        </label>
                        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12, color: '#334155' }}>
                          <input
                            type="checkbox"
                            checked={consentInAppAiLabel}
                            onChange={e => setConsentInAppAiLabel(e.target.checked)}
                            style={{ marginTop: 2 }}
                          />
                          <span>{CLONED_VOICE_CONSENT_TEXTS[consentLang]?.consent_in_app_labeled || CLONED_VOICE_CONSENT_TEXTS.en.consent_in_app_labeled}</span>
                        </label>
                      </div>

                      <button
                        type="button"
                        onClick={() => save({
                          provider: 'own',
                          consents: {
                            consent_own_or_permitted: consentOwnership,
                            consent_no_deception: consentNoDeception,
                            consent_in_app_labeled: consentInAppAiLabel,
                          },
                        })}
                        disabled={!allConsentsTicked}
                        style={{ ...btn, width: '100%', opacity: allConsentsTicked ? 1 : 0.5 }}
                      >
                        Confirm &amp; Enable Voice
                      </button>
                    </div>
                  )}

                  <div style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      onClick={deleteVoice}
                      style={{ ...btn, background: '#ef4444' }}
                    >
                      Delete this voice
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <b style={{ fontSize: 14 }}>Record your voice</b>
                  <p style={hint}>Read this line aloud once (~15 seconds):</p>
                  <div style={{ background: '#fff', border: '1px dashed #c7c2f0', borderRadius: 10, padding: 10, fontSize: 13, color: '#334155', margin: '8px 0' }}>"{SAMPLE_LINE}"</div>

                  {/* Consent language selector */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '12px 0 6px' }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: '#64748b' }}>Consent language:</span>
                    {[
                      ['en', 'English'],
                      ['te', 'తెలుగు'],
                      ['hi', 'हिन्दी'],
                    ].map(([code, label]) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setConsentLang(code)}
                        style={{
                          padding: '3px 8px',
                          fontSize: 11,
                          borderRadius: 6,
                          border: '1px solid #cbd5e1',
                          background: consentLang === code ? P : '#fff',
                          color: consentLang === code ? '#fff' : '#475569',
                          cursor: 'pointer',
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* 3 separate unticked consent checkboxes */}
                  <div style={{ display: 'grid', gap: 8, margin: '8px 0 14px', background: '#fff', padding: 10, borderRadius: 10, border: '1px solid #e2e8f0' }}>
                    <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, color: '#334155' }}>
                      <input
                        type="checkbox"
                        checked={consentOwnership}
                        onChange={e => setConsentOwnership(e.target.checked)}
                        style={{ marginTop: 2 }}
                      />
                      <span>{CLONED_VOICE_CONSENT_TEXTS[consentLang]?.consent_own_or_permitted || CLONED_VOICE_CONSENT_TEXTS.en.consent_own_or_permitted}</span>
                    </label>

                    <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, color: '#334155' }}>
                      <input
                        type="checkbox"
                        checked={consentNoDeception}
                        onChange={e => setConsentNoDeception(e.target.checked)}
                        style={{ marginTop: 2 }}
                      />
                      <span>{CLONED_VOICE_CONSENT_TEXTS[consentLang]?.consent_no_deception || CLONED_VOICE_CONSENT_TEXTS.en.consent_no_deception}</span>
                    </label>

                    <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, color: '#334155' }}>
                      <input
                        type="checkbox"
                        checked={consentInAppAiLabel}
                        onChange={e => setConsentInAppAiLabel(e.target.checked)}
                        style={{ marginTop: 2 }}
                      />
                      <span>{CLONED_VOICE_CONSENT_TEXTS[consentLang]?.consent_in_app_labeled || CLONED_VOICE_CONSENT_TEXTS.en.consent_in_app_labeled}</span>
                    </label>
                  </div>

                  {rec === 'idle' && (
                    <button
                      type="button"
                      onClick={startRec}
                      disabled={!allConsentsTicked}
                      style={{ ...btn, opacity: allConsentsTicked ? 1 : 0.5 }}
                    >
                      🎙️ Start recording
                    </button>
                  )}
                  {rec === 'recording' && <button type="button" onClick={stopRec} style={{ ...btn, background: '#ef4444' }}>⏹ Stop</button>}
                  {rec === 'recorded' && (
                    <div style={{ display: 'grid', gap: 8 }}>
                      {audioUrl && (
                        <audio
                          controls
                          controlsList="nodownload"
                          src={audioUrl}
                          style={{ width: '100%' }}
                        />
                      )}
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button type="button" onClick={startRec} style={{ ...btn, flex: 1, background: '#64748b' }}>Re-record</button>
                        <button
                          type="button"
                          onClick={createVoice}
                          disabled={!allConsentsTicked}
                          style={{ ...btn, flex: 1, opacity: allConsentsTicked ? 1 : 0.5 }}
                        >
                          Use this voice
                        </button>
                      </div>
                    </div>
                  )}
                  {rec === 'creating' && <button disabled style={{ ...btn, opacity: .6 }}>Creating your voice...</button>}
                  <p style={{ ...hint, marginTop: 10 }}>🔒 Your recording is used only to build your voice inside QuietKeep. You can delete it anytime.</p>
                </div>
              )}
            </div>
          )}
          </>
          );
        })()}

          <div style={{ marginTop: 12, display: 'flex', gap: 10 }}>
            {TONES.map(([v, l]) => (
              <button key={v} onClick={() => save({ voice_tone: v })}
                style={{ ...pill, ...(prefs.voice_tone === v ? { background: P, color: '#fff', borderColor: P } : {}) }}>{l}</button>
            ))}
          </div>
        </div>

        {/* Wake word */}
        <div style={card}>
          <h3 style={h3}>✨ Wake word</h3>
          {wakeModes.map(m => (
            <label key={m} style={{ ...opt, borderColor: wake === m ? P : 'rgba(0,0,0,.1)' }}>
              <input type="radio" name="wake" checked={wake === m} onChange={() => applyWake(m)} />
              <span>
                <b style={{ fontSize: 14 }}>{WAKE_LABELS[m] || m}</b>
                {WAKE_HINTS[m] && <small style={{ display: 'block', color: '#64748b', fontSize: 12, lineHeight: 1.5 }}>{WAKE_HINTS[m]}</small>}
              </span>
            </label>
          ))}
          {edgePresent && wake === 'counter' && edgeChoices && edgeText.s2_wake_on_battery && (
            <label style={opt}>
              <input type="checkbox" checked={!!edgeChoices.wakeOnBattery} onChange={(e) => toggleWakeOnBattery(e.target.checked)} />
              <span>
                <b style={{ fontSize: 14 }}>{edgeText.s2_wake_on_battery}</b>
                {edgeText.s2_wake_on_battery_hint && <small style={{ display: 'block', color: '#64748b', fontSize: 12, lineHeight: 1.5 }}>{edgeText.s2_wake_on_battery_hint}</small>}
              </span>
            </label>
          )}
          {wakeModes.includes('invoke') && (
            <button onClick={pinWidget} style={{ ...btn, width: '100%', marginTop: 4 }}>
              ➕ Add “Talk to Aaria” to my home screen
            </button>
          )}
          {/* This line used to say always-on "Aaria" was available in the
              Android app. It was not - the detector is a placeholder - and
              the founder read that promise inside the Android app itself. */}
          {/* Android app with the on-phone engine: the way in to the consent and set-up screen.
              Button wording approved by the founder on 2 Oct 2026. */}
          {edgePresent && !wakeModes.includes('counter') && (
            <Link href="/aaria-consent" style={{ ...btn, display: 'block', textAlign: 'center', textDecoration: 'none', marginTop: 4 }}>
              Set up hands-free "Hey {wakeName}"
            </Link>
          )}
          {!edgePresent && !wakeModes.includes('counter') && (
            <p style={hint}>
              Saying “Aaria” with the screen locked is not ready yet — it is being built.
              {wakeModes.includes('invoke')
                ? ' Until then, the home-screen mic button is the fastest way in.'
                : ' Until then, tap the mic, or use the home-screen mic button in the Android app.'}
            </p>
          )}

          {/* Teach Aaria your voice */}
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid rgba(0,0,0,.08)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <b style={{ fontSize: 14 }}>Teach Aaria your voice</b>
                <small style={{ display: 'block', color: '#64748b', fontSize: 12, lineHeight: 1.5 }}>
                  Say your wake name a few times so Aaria learns how you speak.
                </small>
              </div>
              <Link
                href="/settings/voice/teach"
                style={{
                  ...pill,
                  flex: 'none',
                  textDecoration: 'none',
                  background: '#f8fafc',
                  color: P,
                  borderColor: '#e2e8f0',
                  padding: '8px 14px',
                  fontSize: 13,
                  fontWeight: 700,
                  textAlign: 'center',
                }}
              >
                Teach →
              </Link>
            </div>
          </div>

          {/* Browser wake word — the propped-up counter phone.
              Kept separate from the modes above because it is a genuinely
              different promise: it works only while this tab is open and in
              front. Saying otherwise is the dishonesty wake-word-engine.js was
              written to remove, so the copy here states the limit plainly. */}
          {webWakePossible && (
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
              gap:12, marginTop:14, paddingTop:14, borderTop:'1px solid rgba(0,0,0,.08)' }}>
              <div style={{ minWidth:0 }}>
                <b style={{ fontSize:14 }}>Listen for “Aaria” in this tab</b>
                <small style={{ display:'block', color:'#64748b', fontSize:12, lineHeight:1.5 }}>
                  For a phone or tablet propped up while you work. The microphone
                  stays open while this tab is open and in front — and only then.
                  It stops the moment you switch tabs or lock the screen.
                </small>
              </div>
              <button
                aria-label="Toggle browser wake word"
                onClick={() => {
                  const next = !webWake;
                  setWebWake(next);
                  try { setWebHotwordEnabled(next); } catch {}
                  // The listener is created once, in AariaProvider, from this
                  // stored value. Reload so it picks the change up rather than
                  // leaving a half-applied state the user cannot see.
                  setTimeout(() => window.location.reload(), 250);
                }}
                style={{ ...toggle, background: webWake ? P : '#cbd5e1', flexShrink:0 }}>
                <span style={{ ...knob, transform: webWake ? 'translateX(20px)' : 'translateX(0)' }} />
              </button>
            </div>
          )}
        </div>

        {/* Voice input */}
        <div style={{ ...card, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div><b style={{ fontSize: 14 }}>🎤 Voice input</b><small style={{ display: 'block', color: '#64748b', fontSize: 12 }}>Let me speak commands to QuietKeep.</small></div>
          <button onClick={() => save({ voice_input_enabled: !prefs.voice_input_enabled })}
            style={{ ...toggle, background: prefs.voice_input_enabled ? P : '#cbd5e1' }}>
            <span style={{ ...knob, transform: prefs.voice_input_enabled ? 'translateX(20px)' : 'translateX(0)' }} />
          </button>
        </div>

        {/* Conversation mode */}
        <div style={{ ...card, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <b style={{ fontSize: 14 }}>💬 Keep listening after each reply</b>
            <small style={{ display: 'block', color: '#64748b', fontSize: 12 }}>
              Keep the microphone open after Aaria speaks so you can give another command without tapping again.
            </small>
          </div>
          <button
            aria-label="Toggle keep listening after each reply"
            onClick={() => {
              const next = !prefs.conversation_mode;
              try { localStorage.setItem('qk_conversation_mode', String(next)); } catch {}
              try { window.dispatchEvent(new CustomEvent('qk_conversation_mode_changed', { detail: next })); } catch {}
              save({ conversation_mode: next });
            }}
            style={{ ...toggle, background: prefs.conversation_mode ? P : '#cbd5e1', flexShrink: 0 }}
          >
            <span style={{ ...knob, transform: prefs.conversation_mode ? 'translateX(20px)' : 'translateX(0)' }} />
          </button>
        </div>
        {/* Developer / 100-Task Step Log */}
        <details style={{ ...card, padding: 14 }}>
          <summary style={{ fontSize: 13, fontWeight: 700, color: '#64748b', cursor: 'pointer', outline: 'none' }}>
            🛠️ Developer: 100-Task Step Log {activeRun ? `(Active: ${activeRun.task_id})` : '(Off)'}
          </summary>
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid rgba(0,0,0,.08)' }}>
            <p style={{ ...hint, margin: '0 0 10px', color: '#475569' }}>
              On-device recorder for the 100-task evaluation run. Records step timestamps, transcribed text, action levels, and decisions locally. Off by default. Nothing is sent to any server.
            </p>

            {/* Run state rendering */}
            {isCompleted ? (
              <div style={{ marginBottom: 14, padding: 14, background: '#f0fdf4', border: '1.5px solid #86efac', borderRadius: 12 }}>
                <div style={{ fontSize: 17, fontWeight: 800, color: '#166534', marginBottom: 4 }}>
                  🎉 100-Task Run Complete!
                </div>
                <p style={{ margin: '0 0 10px', fontSize: 13, color: '#15803d' }}>
                  All 100 evaluation tasks have been stepped through.
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12, fontSize: 12, background: '#fff', padding: 10, borderRadius: 8, border: '1px solid #bbf7d0' }}>
                  <div><b>Total Tasks:</b> 100</div>
                  <div><b>Measured:</b> {summary.measuredCount} / 100</div>
                  <div><b>Total Steps:</b> {summary.totalSteps}</div>
                  <div><b>Unmeasured / Skipped:</b> {summary.unmeasuredCount}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleStartGuided(0)}
                  style={{ ...pill, width: '100%', textAlign: 'center', fontWeight: 700 }}
                >
                  ↺ Restart from Task 1
                </button>
              </div>
            ) : isGuidedActive && currentTask ? (
              <div style={{ marginBottom: 14, padding: 14, background: '#ffffff', border: '2px solid #818cf8', borderRadius: 14, boxShadow: '0 4px 14px rgba(99,102,241,.12)' }}>
                {/* Progress Header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 14, fontWeight: 800, color: '#4338ca' }}>
                    {formatProgress(guidedIndex, tasks.length)}
                  </span>
                  <span style={{ fontSize: 12, color: '#64748b', fontWeight: 600 }}>
                    {currentTaskSteps} step{currentTaskSteps === 1 ? '' : 's'} recorded
                  </span>
                </div>

                {/* Progress Bar */}
                <div style={{ width: '100%', height: 6, background: '#e2e8f0', borderRadius: 99, overflow: 'hidden', marginBottom: 14 }}>
                  <div
                    style={{
                      width: `${((guidedIndex + 1) / tasks.length) * 100}%`,
                      height: '100%',
                      background: P,
                      transition: 'width .2s ease-out',
                    }}
                  />
                </div>

                {/* Task ID and Badges */}
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                  <span style={{ fontFamily: 'monospace', fontSize: 17, fontWeight: 800, color: '#1e1b4b', background: '#eef2ff', padding: '3px 8px', borderRadius: 6, border: '1px solid #c7d2fe' }}>
                    {currentTask.id}
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 7px', borderRadius: 6, background: '#f1f5f9', color: '#475569', textTransform: 'uppercase' }}>
                    {currentTask.lang}
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 600, padding: '3px 7px', borderRadius: 6, background: '#f8fafc', color: '#64748b', border: '1px solid #e2e8f0' }}>
                    {currentTask.category}
                  </span>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '3px 7px',
                      borderRadius: 6,
                      background: currentTask.risk === 'high' ? '#fee2e2' : currentTask.risk === 'medium' ? '#fef3c7' : '#ecfdf5',
                      color: currentTask.risk === 'high' ? '#991b1b' : currentTask.risk === 'medium' ? '#92400e' : '#065f46',
                    }}
                  >
                    {currentTask.risk} risk
                  </span>
                </div>

                {/* Big Plain Letters Utterance */}
                <div
                  style={{
                    fontSize: 22,
                    fontWeight: 700,
                    lineHeight: 1.35,
                    color: '#0f172a',
                    padding: '14px 16px',
                    background: '#f8fafc',
                    border: '1.5px solid #cbd5e1',
                    borderRadius: 12,
                    marginBottom: 10,
                    wordBreak: 'break-word',
                  }}
                >
                  {substituteContactNames(currentTask.say, contactsMap)}
                </div>

                {/* Note / instruction if present */}
                {(currentTask.note || currentTask.wrong_if) && (
                  <div style={{ fontSize: 12, color: '#64748b', fontStyle: 'italic', marginBottom: 14, background: '#f1f5f9', padding: '6px 10px', borderRadius: 6 }}>
                    ℹ️ {currentTask.note || currentTask.wrong_if}
                  </div>
                )}

                {/* Navigation Buttons */}
                <button
                  type="button"
                  onClick={handleNextGuided}
                  style={{
                    ...btn,
                    width: '100%',
                    padding: '12px 16px',
                    fontSize: 15,
                    fontWeight: 800,
                    marginBottom: 8,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                  }}
                >
                  Next Task →
                </button>

                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    onClick={handleBackGuided}
                    disabled={guidedIndex === 0}
                    style={{ ...pill, flex: 1, opacity: guidedIndex === 0 ? 0.35 : 1, textAlign: 'center' }}
                  >
                    ← Back
                  </button>
                  <button
                    type="button"
                    onClick={handleSkipGuided}
                    style={{ ...pill, flex: 1, textAlign: 'center' }}
                  >
                    Skip ↷
                  </button>
                  <button
                    type="button"
                    onClick={handleStopGuided}
                    style={{ ...pill, flex: 1, textAlign: 'center', color: '#dc2626' }}
                  >
                    Pause
                  </button>
                </div>
              </div>
            ) : activeRun ? (
              /* Manual mode active run */
              <div style={{ marginBottom: 12, padding: 10, background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8 }}>
                <p style={{ margin: 0, fontSize: 13, color: '#166534', fontWeight: 600 }}>
                  Active Task ID: <span style={{ fontFamily: 'monospace' }}>{activeRun.task_id}</span>
                </p>
                <p style={{ margin: '4px 0 10px', fontSize: 12, color: '#15803d' }}>
                  Recorded steps: {stepCount}
                </p>
                <button
                  type="button"
                  onClick={handleStopRun}
                  style={{ ...btn, background: '#dc2626', padding: '8px 14px', fontSize: 13 }}
                >
                  Stop Run
                </button>
              </div>
            ) : (
              /* Idle / start guided run */
              <div style={{ marginBottom: 14 }}>
                {savedIndex > 0 && savedIndex < tasks.length ? (
                  <>
                    <button
                      type="button"
                      onClick={handleResumeGuided}
                      style={{
                        ...btn,
                        width: '100%',
                        padding: '12px 16px',
                        fontSize: 15,
                        fontWeight: 800,
                        background: '#16a34a',
                        marginBottom: 8,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                      }}
                    >
                      ▶ Resume where I stopped ({formatProgress(savedIndex, tasks.length)})
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStartGuided(0)}
                      style={{ ...pill, width: '100%', marginBottom: 12, textAlign: 'center' }}
                    >
                      Start from Beginning (Task 1 of 100)
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleStartGuided(0)}
                    style={{
                      ...btn,
                      width: '100%',
                      padding: '12px 16px',
                      fontSize: 15,
                      fontWeight: 800,
                      marginBottom: 12,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                    }}
                  >
                    ▶ Start Guided 100-Task Run
                  </button>
                )}

                {/* Names used in the tasks */}
                <details style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: 10, marginBottom: 12 }}>
                  <summary style={{ fontSize: 13, fontWeight: 700, color: '#334155', cursor: 'pointer' }}>
                    ⚙️ Names used in the tasks {Object.values(contactsMap).some((v, i) => v && v !== STANDARD_CONTACT_KEYS[i]?.defaultVal) ? '(Customized)' : ''}
                  </summary>
                  <p style={{ margin: '8px 0 10px', fontSize: 12, color: '#64748b', lineHeight: 1.4 }}>
                    Tasks that call or message a person must use ONE exact name. Type the exact name saved in your phone (e.g. Mom → Amma). Defaults stay as in the task list until set.
                  </p>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    {STANDARD_CONTACT_KEYS.map((item) => (
                      <div key={item.key}>
                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 2 }}>
                          {item.label}
                        </label>
                        <input
                          type="text"
                          placeholder={item.defaultVal}
                          value={contactsMap[item.key] ?? ''}
                          onChange={(e) => handleContactChange(item.key, e.target.value)}
                          style={{ ...inp, padding: '6px 8px', fontSize: 12 }}
                        />
                      </div>
                    ))}
                  </div>
                </details>

                {/* Manual fallback mode */}
                <details style={{ marginBottom: 8 }}>
                  <summary style={{ fontSize: 12, color: '#64748b', cursor: 'pointer' }}>
                    Manual Mode: enter individual task ID by hand
                  </summary>
                  <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                    <input
                      type="text"
                      placeholder="Enter task ID (e.g. en-rem-01)"
                      value={taskIdInput}
                      onChange={(e) => setTaskIdInput(e.target.value)}
                      style={{ ...inp, padding: '8px 12px', fontSize: 13, flex: 1 }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        handleStartRun();
                        setManualMode(true);
                      }}
                      style={{ ...btn, padding: '8px 14px', fontSize: 13 }}
                    >
                      Start Run
                    </button>
                  </div>
                </details>
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
              <button
                type="button"
                onClick={handleDownloadSteps}
                disabled={stepCount === 0}
                style={{ ...pill, opacity: stepCount === 0 ? 0.5 : 1, textAlign: 'center' }}
              >
                📥 Download Steps (.jsonl)
              </button>
              <button
                type="button"
                onClick={handleCopySteps}
                disabled={stepCount === 0}
                style={{ ...pill, opacity: stepCount === 0 ? 0.5 : 1, textAlign: 'center' }}
              >
                📋 {copyFeedback || 'Copy Steps'}
              </button>
              <button
                type="button"
                onClick={handleClearSteps}
                disabled={stepCount === 0}
                style={{ ...pill, opacity: stepCount === 0 ? 0.5 : 1, textAlign: 'center', color: '#dc2626' }}
              >
                🗑️ Clear ({stepCount})
              </button>
            </div>
          </div>
        </details>

        {saving && <p style={{ ...hint, textAlign: 'center' }}>saving…</p>}
      </div>
    </div>
  );
}

// paddingBottom clears Aaria's floating mic (about 64px plus its margin): on
// 1 October it sat on top of the wake-word note and cut the sentence in half.
const wrap = { minHeight: '100dvh', maxWidth: 560, margin: '0 auto', padding: 16, paddingBottom: 120, fontFamily: "'Inter',-apple-system,sans-serif", position: 'relative', background: 'radial-gradient(900px 500px at 90% -10%,#eef1ff 0,transparent 55%),linear-gradient(180deg,#f7f8ff,#f1f3fb)' };
function blob(c, top, bottom, b2, right) { return { position: 'absolute', width: 340, height: 340, borderRadius: '50%', filter: 'blur(60px)', opacity: .45, background: `radial-gradient(circle,${c},transparent 65%)`, top, bottom, right }; }
const card = { background: 'rgba(255,255,255,.85)', backdropFilter: 'blur(8px)', border: '1px solid #fff', borderRadius: 18, padding: 16, marginBottom: 14, boxShadow: '0 10px 26px rgba(80,90,160,.1)' };
const h3 = { fontSize: 15, fontWeight: 800, margin: '0 0 12px' };
const inp = { width: '100%', padding: '11px 13px', border: '1.5px solid rgba(0,0,0,.12)', borderRadius: 10, fontSize: 15, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' };
const opt = { display: 'flex', gap: 10, alignItems: 'center', border: '1.5px solid rgba(0,0,0,.1)', borderRadius: 12, padding: 12, marginBottom: 8, cursor: 'pointer' };
const hint = { color: '#94a3b8', fontSize: 12, margin: '8px 0 0', lineHeight: 1.5 };
const btn = { padding: '11px 16px', border: 0, borderRadius: 11, background: P, color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer' };
const pill = { flex: 1, padding: '9px', border: '1.5px solid rgba(0,0,0,.12)', borderRadius: 10, background: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer' };
const toggle = { width: 44, height: 24, borderRadius: 999, border: 0, position: 'relative', cursor: 'pointer', flex: 'none' };
const knob = { position: 'absolute', top: 2, left: 2, width: 20, height: 20, borderRadius: '50%', background: '#fff', transition: 'transform .2s', boxShadow: '0 1px 3px rgba(0,0,0,.3)' };
