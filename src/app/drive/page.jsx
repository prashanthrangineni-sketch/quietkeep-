'use client';
import useAndroidBack from '@/lib/useAndroidBack';
import BackButton from '@/components/BackButton';
import { nearestHospitalNow, startRideGuard, stopRideGuard, feedRideSpeed } from '@/lib/ride-guard';
import { openRideSession, closeRideSession } from '@/lib/ride-session';
import { useAuth } from '@/lib/context/auth';
import { speak, cancelSpeech } from '@/components/VoiceTalkback';
// src/app/drive/page.jsx — Drive Mode UI (voice-first, big-button layout)
// FIXED v2: dialContactByName — safe name-matching before calling
// FIXED v3: drivespeak() replaced with speak() from VoiceTalkback.
//   speak() tries window.__QK_TTS__ (native Android TTS) first, then
//   falls back to browser speechSynthesis. This fixes the silent drive
//   mode on Capacitor WebView where speechSynthesis has no voices loaded.

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { triggerSOS, isSosUtterance, emergencyCallNumber } from '@/lib/sos';
import { onLeaveApp } from '@/lib/on-leave-app';
import { supabase } from '@/lib/supabase';
import { isNavigationRequest, extractDestination, navigationUrl } from '@/lib/intent-executor';
import {
  startBlackbox,
  stopBlackbox,
  freezeBlackbox,
  listBlackboxRecords,
  splitRecords,
  requestMicPermission,
} from '@/lib/blackbox';
import { startBlackboxSync, syncPendingRecords } from '@/lib/blackbox-sync';
import { ObdReader, createPluginTransport } from '@/lib/obd/reader';
import { ObdSimulator } from '@/lib/obd/simulator';
import { startObdFeed } from '@/lib/obd/blackbox-feed';
import { setActiveReader } from '@/lib/obd/active-reader';
import { setDriveSpeed, clearDriveSpeed } from '@/lib/drive-speed';
import { loadLastRideClips, labelLastRideClip } from '@/lib/ride-clips';
import { createRideNotes } from '@/lib/ride-notes';

// drivespeak: thin wrapper — onEnd callback for sequential speech+action
function drivespeak(text, onEnd) {
  // Use VoiceTalkback speak() which routes through native TTS on Android
  speak(text);
  // onEnd: execute after a generous delay (native TTS has no onend event
  // via the __QK_TTS__ bridge). 1.5s covers most short drive-mode phrases.
  // For longer phrases (read keep), the delay is extended by caller.
  if (onEnd) setTimeout(onEnd, Math.max(1500, text.length * 60));
}

export default function DriveModePage() {
  const router = useRouter();
  // SOS starts at once, never after speech and never by reloading the page:
  // a reload re-runs the app lock, and SOS must never wait for a fingerprint
  // (safety rule, 10 Dec 2026). On the phone: the native countdown + SMS. On
  // the web: the Emergency screen, opened in place.
  async function startDriveSos() {
    const r = await triggerSOS('drive', { navigate: (p) => router.push(p) });
    if (r.path === 'native' && r.started) drivespeak('S O S. Ten seconds to cancel.');
    else if (r.path === 'native' && r.reason === 'already_running') drivespeak('S O S is already running.');
    else if (r.path === 'native') { drivespeak('S O S could not start. Calling 1 1 2.'); try { window.location.href = 'tel:112'; } catch { } }
  }
  const { user, accessToken, loading: authLoading } = useAuth();
  useAndroidBack();
  const [keeps, setKeeps] = useState([]);
  const [keepIdx, setKeepIdx] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceCmd, setVoiceCmd] = useState('');
  const [timeStr, setTimeStr] = useState('');
  // callConfirm: { name, phone, countdown } — shown as overlay before call fires
  const [callConfirm, setCallConfirm] = useState(null);

  // Black box (DRV-01) state
  const [audioOptIn, setAudioOptIn] = useState(false);
  const [testMode, setTestMode] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const [indicatorMode, setIndicatorMode] = useState('reminders');
  const [devTapCount, setDevTapCount] = useState(0);
  const [records, setRecords] = useState([]);
  const [shareToast, setShareToast] = useState(null);

  // Ride sensor clips (AG-D2 / DRV-15) state
  const [clipsOptIn, setClipsOptIn] = useState(false);
  const [unlabelledClips, setUnlabelledClips] = useState([]);

  // Ride notes (AG-06)
  const rideNotesRef = useRef(null);
  const [rideNotes, setRideNotes] = useState([]);

  // Car reader (OBD-II, DRV-06) state
  const [obdSimulated, setObdSimulated] = useState(false);
  const [obdStatus, setObdStatus] = useState('Disconnected');
  const [obdConnected, setObdConnected] = useState(false);
  const [obdScanning, setObdScanning] = useState(false);
  const [obdDevices, setObdDevices] = useState([]);
  const [obdSummaryText, setObdSummaryText] = useState('');
  const [obdReading, setObdReading] = useState(false);
  const obdReaderRef = useRef(null);
  const obdFeedStopRef = useRef(null);

  const recognitionRef = useRef(null);
  const keepIdxRef = useRef(0);
  const keepsRef = useRef([]);
  const callTimerRef = useRef(null);
  // Bumped when the person leaves the app: a call still being announced
  // ("Calling … in 4 seconds") must not start its countdown afterwards.
  const callGenRef = useRef(0);
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  keepIdxRef.current = keepIdx;
  keepsRef.current = keeps;

  useEffect(() => {
    if (authLoading) return;
    if (!user) return;

    if (!rideNotesRef.current) {
      rideNotesRef.current = createRideNotes();
    } else {
      rideNotesRef.current.clear();
    }
    setRideNotes(rideNotesRef.current.list());

    let currentSessionId = null;
    let currentSessionStartedAt = null;
    let unmounted = false;

    openRideSession({ db: supabase, userId: user.id }).then((res) => {
      if (unmounted) {
        if (res?.id) {
          closeRideSession({
            db: supabase,
            id: res.id,
            startedAt: res.startedAt,
          });
        }
        return;
      }
      if (res?.id) {
        currentSessionId = res.id;
        currentSessionStartedAt = res.startedAt || new Date().toISOString();
      }
    });

    startRideGuard({
      getAccessToken: () => tokenRef.current,
      onState: (state, detail) => {
        if (rideNotesRef.current) {
          rideNotesRef.current.add(state, detail);
          setRideNotes(rideNotesRef.current.list());
        }
      },
    });

    const handlePageHide = () => {
      if (currentSessionId) {
        closeRideSession({
          db: supabase,
          id: currentSessionId,
          startedAt: currentSessionStartedAt,
        });
        currentSessionId = null;
        currentSessionStartedAt = null;
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', handlePageHide);
    }

    supabase.from('keeps')
        .select('content,contact_name,contact_phone')
        .eq('user_id', user.id)
        .eq('status', 'open')
        .order('created_at', { ascending: false })
        .limit(20)
        .then(({ data }) => {
          const k = data || [];
          setKeeps(k);
          keepsRef.current = k;
          window.__driveKeeps = k;
        });
    const tick = () => setTimeStr(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }));
    tick();
    const t = setInterval(tick, 30000);
    setTimeout(() => drivespeak('Drive Mode on. Tap a button or say a command.'), 600);

    // Start blackbox recording for Drive Mode
    const optIn = typeof window !== 'undefined' && localStorage.getItem('qk_blackbox_audio_opt_in') === 'true';
    const testM = typeof window !== 'undefined' && localStorage.getItem('qk_blackbox_test_mode') === 'true';
    const obdSim = typeof window !== 'undefined' && localStorage.getItem('qk_obd_use_simulated') === 'true';
    let indMode = 'reminders';
    try {
      const m = typeof window !== 'undefined' ? localStorage.getItem('qk_indicator_mode') : null;
      if (m === 'off' || m === 'reminders' || m === 'listen') indMode = m;
    } catch { /* keep the default */ }
    setAudioOptIn(optIn);
    setTestMode(testM);
    setObdSimulated(obdSim);
    setIndicatorMode(indMode);
    const cOpt = typeof window !== 'undefined' && localStorage.getItem('qk_ride_clips_opt_in') === 'true';
    setClipsOptIn(cOpt);
    const storedClips = loadLastRideClips();
    setUnlabelledClips(storedClips.filter(c => c.label === null));
    startBlackbox({ audioOptIn: optIn, testMode: testM });
    listBlackboxRecords().then(r => setRecords(r.records || []));
    // Upload sealed records now and on every reconnect (DRV-01 step 7)
    const stopSync = startBlackboxSync(supabase);

    // DRV-02 speed gate: keep the phone's GPS speed fresh while Drive Mode is
    // open, so Aaria can pass it to the server's safety check. Uses the
    // fix's own speed, else distance / time between two fixes.
    let speedWatch = null;
    let prevFix = null;
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        speedWatch = navigator.geolocation.watchPosition((pos) => {
          const c = pos.coords;
          let kmh = typeof c.speed === 'number' && c.speed >= 0 ? c.speed * 3.6 : null;
          if (kmh == null && prevFix) {
            const dt = (pos.timestamp - prevFix.t) / 1000;
            if (dt > 0 && dt < 30) {
              const R = 6371000, toRad = (d) => d * Math.PI / 180;
              const dLat = toRad(c.latitude - prevFix.lat), dLng = toRad(c.longitude - prevFix.lng);
              const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(prevFix.lat)) * Math.cos(toRad(c.latitude)) * Math.sin(dLng / 2) ** 2;
              kmh = (2 * R * Math.asin(Math.sqrt(h)) / dt) * 3.6;
            }
          }
          prevFix = { lat: c.latitude, lng: c.longitude, t: pos.timestamp };
          if (kmh != null) setDriveSpeed(kmh);
          feedRideSpeed(kmh, {
            lat: c.latitude,
            lng: c.longitude,
            accuracy: c.accuracy ?? null,
            headingDeg: typeof c.heading === 'number' && !isNaN(c.heading)
              ? c.heading
              : null,
          });
        }, () => {}, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
      } catch { speedWatch = null; }
    }

    return () => {
      unmounted = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', handlePageHide);
      }
      stopRideGuard();
      if (currentSessionId) {
        closeRideSession({
          db: supabase,
          id: currentSessionId,
          startedAt: currentSessionStartedAt,
        });
        currentSessionId = null;
        currentSessionStartedAt = null;
      }
      clearInterval(t);
      if ('speechSynthesis' in window) cancelSpeech();
      if (recognitionRef.current) { try { recognitionRef.current.stop(); } catch {} }
      if (callTimerRef.current) clearInterval(callTimerRef.current);
      if (obdFeedStopRef.current) {
        try { obdFeedStopRef.current(); } catch {}
        obdFeedStopRef.current = null;
      }
      if (obdReaderRef.current) {
        try { obdReaderRef.current.destroy(); } catch {}
      }
      setActiveReader(null);
      if (speedWatch != null) { try { navigator.geolocation.clearWatch(speedWatch); } catch {} }
      clearDriveSpeed();
      stopBlackbox();
      stopSync();
    };
  }, [user, authLoading]);

  async function connectCarReader(targetDevice = null) {
    setObdStatus('Connecting...');
    setObdSummaryText('');
    try {
      let transport;
      if (obdSimulated) {
        transport = new ObdSimulator();
      } else {
        const plugin = window.Capacitor?.Plugins?.QkObd;
        if (!plugin) {
          throw new Error('Bluetooth OBD plugin not available. On desktop or web, enable "Use simulated car" in developer options below.');
        }
        if (!targetDevice) {
          setObdScanning(true);
          setObdStatus('Scanning for car readers...');
          const scanRes = await plugin.scan({ timeoutMs: 5000 });
          setObdScanning(false);
          const devs = scanRes?.devices || [];
          setObdDevices(devs);
          if (devs.length === 0) {
            setObdStatus('No Bluetooth OBD readers found nearby.');
            return;
          }
          if (devs.length > 1) {
            setObdStatus(`Found ${devs.length} device(s). Pick one below to connect.`);
            return;
          }
          targetDevice = devs[0];
        }
        await plugin.connect({ address: targetDevice.address });
        transport = createPluginTransport(plugin);
      }

      const reader = new ObdReader(transport);
      await reader.connect();
      obdReaderRef.current = reader;
      setActiveReader(reader); // so "how is my car?" by voice uses this same reader
      if (obdFeedStopRef.current) {
        try { obdFeedStopRef.current(); } catch {}
        obdFeedStopRef.current = null;
      }
      obdFeedStopRef.current = startObdFeed(reader, {
        source: obdSimulated ? 'simulated' : (targetDevice?.name || 'car_reader'),
      });
      setObdConnected(true);
      setObdStatus(obdSimulated ? 'Connected (Simulated Car)' : `Connected: ${targetDevice?.name || 'Car reader'}`);
      setObdDevices([]);
      drivespeak('Car reader connected.');
    } catch (err) {
      setObdConnected(false);
      setObdStatus(`Connection failed: ${err.message || 'unknown error'}`);
      drivespeak('Could not connect to car reader.');
    }
  }

  async function disconnectCarReader() {
    if (obdFeedStopRef.current) {
      try { obdFeedStopRef.current(); } catch {}
      obdFeedStopRef.current = null;
    }
    if (obdReaderRef.current) {
      obdReaderRef.current.destroy();
      obdReaderRef.current = null;
      setActiveReader(null);
    }
    if (!obdSimulated && window.Capacitor?.Plugins?.QkObd) {
      try { await window.Capacitor.Plugins.QkObd.disconnect(); } catch {}
    }
    setObdConnected(false);
    setObdStatus('Disconnected');
    setObdSummaryText('');
    drivespeak('Car reader disconnected.');
  }

  async function readCarNow() {
    if (!obdReaderRef.current) return;
    setObdReading(true);
    setObdStatus('Reading vehicle data...');
    try {
      const snapshot = await obdReaderRef.current.readSnapshot();
      const faults = await obdReaderRef.current.readFaults();
      const summary = obdReaderRef.current.summary(snapshot, faults);
      setObdSummaryText(summary);
      setObdStatus(obdSimulated ? 'Connected (Simulated Car)' : 'Connected');
      drivespeak(summary);
    } catch (err) {
      setObdStatus(`Read error: ${err.message || 'unknown'}`);
      drivespeak('Could not read vehicle data.');
    } finally {
      setObdReading(false);
    }
  }

  async function handleLabelClip(clipId, labelVal) {
    labelLastRideClip(clipId, labelVal);
    setUnlabelledClips(prev => prev.filter(c => c.id !== clipId));
    if (user) {
      try {
        await supabase
          .from('ride_sensor_clips')
          .update({ label: labelVal })
          .eq('id', clipId);
      } catch {}
    }
  }

  function readNextKeep() {
    const k = keepsRef.current;
    if (!k.length) { drivespeak('No pending keeps.'); return; }
    const keep = k[keepIdxRef.current % k.length];
    setSpeaking(true);
    drivespeak(keep.content, () => setSpeaking(false));
    setKeepIdx(i => i + 1);
  }

  // FIXED: extract spoken name from command and find matching contact keep
  // "call vaastav" → spokenName = "vaastav"
  // Find a keep whose contact_name contains "vaastav" (case-insensitive)
  // If no match: speak "Contact not found" — NEVER dial wrong person
  function findContactBySpokenName(cmd) {
    // Extract everything after "call" or "contact" keyword
    const match = cmd.match(/(?:call|contact|dial|phone|ring)\s+(.+)/i);
    if (!match) return null;
    const spoken = match[1].trim().toLowerCase();
    if (!spoken) return null;
    const k = keepsRef.current;
    // Exact name match first
    const exact = k.find(item =>
      item.contact_phone && item.contact_name?.toLowerCase() === spoken
    );
    if (exact) return exact;
    // Partial match (spoken name appears anywhere in stored name)
    const partial = k.find(item =>
      item.contact_phone && item.contact_name?.toLowerCase().includes(spoken)
    );
    if (partial) return partial;
    // Reverse partial (stored name appears in spoken phrase)
    const reverse = k.find(item =>
      item.contact_phone &&
      spoken.includes(item.contact_name?.toLowerCase() || '__no_match__')
    );
    return reverse || null;
  }

  // SAFETY: show 4-second confirmation overlay before actually dialing
  function initiateCallWithConfirmation(contactName, phone) {
    let countdown = 4;
    setCallConfirm({ name: contactName, phone, countdown });
    callTimerRef.current = setInterval(() => {
      countdown -= 1;
      if (countdown <= 0) {
        clearInterval(callTimerRef.current);
        callTimerRef.current = null;
        setCallConfirm(null);
        window.location.href = `tel:${phone}`;
      } else {
        setCallConfirm(prev => prev ? { ...prev, countdown } : null);
      }
    }, 1000);
  }

  function cancelCall() {
    if (callTimerRef.current) {
      clearInterval(callTimerRef.current);
      callTimerRef.current = null;
    }
    setCallConfirm(null);
    drivespeak('Call cancelled.');
  }

  // SAFETY: leaving the app during the 4-second countdown cancels the call.
  // Otherwise it could fire later, unseen, and behind the app lock (which
  // hides the Cancel button). The person says or taps Call again on return.
  useEffect(() => onLeaveApp(() => {
    callGenRef.current += 1;             // a call still being announced will not start
    if (!callTimerRef.current) return;
    clearInterval(callTimerRef.current);
    callTimerRef.current = null;
    setCallConfirm(null);
  }), []);

  // Called when user taps Dial button (no spoken name — show dialer)
  function dialTapAction() {
    drivespeak('Opening dialer.', () => { window.location.href = 'tel:'; });
  }

  function handleVoiceCommand(cmd) {
    // SOS and emergency numbers first, before maps or contacts (safety rule).
    // The same whole-phrase list as the dock ("sos", "send sos", "help me",
    // "bachao"...). A question or "cancel sos" that only mentions it does not count.
    if (isSosUtterance(cmd)) { startDriveSos(); return; }
    const emergencyNumber = emergencyCallNumber(cmd);
    if (emergencyNumber) {
      drivespeak(`Calling ${emergencyNumber.split('').join(' ')}.`);
      try { window.location.href = `tel:${emergencyNumber}`; } catch { }
      return;
    }
    // "navigate to X" / "set location to X" / "take me to X" → start the route.
    // Previously every Maps command opened the bare map with no destination.
    const destination = isNavigationRequest(cmd) ? extractDestination(cmd) : '';
    if (destination) {
      drivespeak(`Starting navigation to ${destination}.`, () => window.open(navigationUrl(destination), '_blank'));
    } else if (cmd.includes('maps') || cmd.includes('navigate') || cmd.includes('location')) {
      drivespeak('Opening Maps.', () => window.open('https://maps.google.com', '_blank'));
    } else if (cmd.includes('music') || cmd.includes('spotify')) {
      drivespeak('Opening Music.', () => {
        window.open('spotify://', '_blank');
        setTimeout(() => window.open('https://music.youtube.com', '_blank'), 800);
      });
    } else if (cmd.includes('call') || cmd.includes('contact') || cmd.includes('dial')) {
      // FIXED: find contact by spoken name, not first-in-list
      const contactKeep = findContactBySpokenName(cmd);
      if (contactKeep?.contact_phone) {
        const name = contactKeep.contact_name || 'contact';
        const gen = callGenRef.current;
        drivespeak(`Calling ${name} in 4 seconds. Tap cancel to stop.`, () => {
          if (gen !== callGenRef.current) return; // left the app while it was being announced
          initiateCallWithConfirmation(name, contactKeep.contact_phone);
        });
      } else {
        // Extract what name was said for a useful error message
        const nameMatch = cmd.match(/(?:call|contact|dial|phone|ring)\s+(.+)/i);
        const saidName = nameMatch ? nameMatch[1].trim() : 'that contact';
        drivespeak(`${saidName} not found in your contacts. Opening dialer.`, () => {
          window.location.href = 'tel:';
        });
      }
    } else if (cmd.includes('whatsapp')) {
      const text = encodeURIComponent("I'm driving — will reply later. Sent via QuietKeep 🚗");
      drivespeak('Sending WhatsApp message.', () => window.open(`https://wa.me/?text=${text}`, '_blank'));
    } else if (cmd.includes('hospital') || cmd.includes('emergency room') || cmd.includes('casualty')) {
      // Spoken aloud and then opened in maps, so a rider who is shaken does
      // not have to read, type or search for it.
      nearestHospitalNow().then((hospital) => {
        if (hospital) {
          window.open(`https://www.google.com/maps/dir/?api=1&destination=${hospital.lat},${hospital.lng}`, '_blank');
        }
      });
    } else if (/(fill|filled|filling|petrol|fuel|diesel)/.test(cmd) && /\d/.test(cmd)) {
      // "filled three litres", "petrol 200 rupees". Numbers spoken as words are
      // already turned into digits by the phone's speech recognition.
      const litres = Number((cmd.match(/([\d.]+)\s*(?:litre|liter|l\b)/) || [])[1]);
      const rupees = Number((cmd.match(/([\d.]+)\s*(?:rupee|rs|rupees)/) || [])[1]);
      recordUpkeep({ event: 'fuel', litres: litres || null, amountRupees: rupees || null });
    } else if (/(service|serviced|servicing)/.test(cmd) && /(done|finished|complete|over)/.test(cmd)) {
      recordUpkeep({ event: 'service' });
    } else if (cmd.includes('save last 60') || cmd.includes('save 60') || cmd.includes('black box') || cmd.includes('save record')) {
      drivespeak('Saving. Recording fifteen more seconds.');
      freezeBlackbox('voice_save').then((r) => {
        if (r && r.saved) {
          drivespeak(r.sealed ? 'Record saved and sealed.' : 'Record saved, but it could not be sealed.');
          listBlackboxRecords().then(x => setRecords(x.records || []));
          syncPendingRecords(supabase).catch(() => {});
        } else {
          drivespeak('Black box is not recording. Record not saved.');
        }
      });
    } else if (cmd.includes('home') || cmd.includes('dashboard')) {
      drivespeak('Leaving drive mode.', () => { window.location.href = '/dashboard'; });
    } else if (cmd.includes('keep') || cmd.includes('read')) {
      readNextKeep();
    } else {
      drivespeak(`Sorry, I didn't understand: ${cmd}. Try: navigate to a place, music, call a name, read, nearest hospital, home, or S O S.`);
    }
  }

  // Fuel fills and services, recorded by voice while the rider is still on the
  // bike. The reply is spoken because the point of the whole feature is that
  // nobody looks at the screen.
  async function recordUpkeep(payload) {
    try {
      const res = await fetch('/api/ride/upkeep', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken || ''}` },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      drivespeak(data?.spoken || 'Noted.');
    } catch {
      drivespeak('I could not save that right now. It will need doing later.');
    }
  }

  function startVoiceCommand() {
    const SR = window.webkitSpeechRecognition || window.SpeechRecognition;
    if (!SR) { drivespeak('Voice commands not supported on this browser.'); return; }
    if (voiceListening) {
      try { recognitionRef.current?.stop(); } catch {}
      setVoiceListening(false); return;
    }
    const r = new SR();
    r.lang = 'en-IN'; // Drive mode: STT intentionally en-IN — fixed English command set (maps/call/SOS/read/home)
    r.continuous = false; r.interimResults = false;
    r.onstart = () => setVoiceListening(true);
    r.onend = () => setVoiceListening(false);
    r.onerror = () => { setVoiceListening(false); drivespeak('Could not hear you. Try again.'); };
    r.onresult = (e) => {
      const cmd = e.results[0][0].transcript.toLowerCase().trim();
      setVoiceCmd(cmd);
      handleVoiceCommand(cmd);
    };
    recognitionRef.current = r;
    r.start();
    drivespeak('Listening.');
  }

  const GRID = [
    { icon: '🗺️', label: 'Maps', color: '#60a5fa', bg: 'rgba(96,165,250,0.15)',
      action: () => { drivespeak('Opening Maps.', () => window.open('https://maps.google.com', '_blank')); } },
    { icon: '🎵', label: 'Music', color: '#a78bfa', bg: 'rgba(167,139,250,0.15)',
      action: () => { drivespeak('Opening Music.', () => { window.open('spotify://', '_blank'); setTimeout(() => window.open('https://music.youtube.com', '_blank'), 800); }); } },
    { icon: '📞', label: 'Dial', color: '#34d399', bg: 'rgba(52,211,153,0.15)',
      action: dialTapAction },
    { icon: speaking ? '🔊' : '📋', label: speaking ? 'Reading…' : 'Read Keep', color: '#fbbf24', bg: 'rgba(251,191,36,0.15)',
      action: readNextKeep },
    { icon: '🆘', label: 'SOS', color: '#f87171', bg: 'rgba(248,113,113,0.18)',
      action: () => { startDriveSos(); } },
    { icon: '🏠', label: 'Home', color: '#94a3b8', bg: 'rgba(148,163,184,0.1)',
      action: () => { drivespeak('Leaving drive mode.', () => { window.location.href = '/dashboard'; }); } },
  ];

  return (
    <div style={{
      minHeight: '100dvh', background: 'var(--bg)', color: 'var(--text)',
      display: 'flex', flexDirection: 'column',
      fontFamily: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif',
      userSelect: 'none', paddingBottom: 'env(safe-area-inset-bottom)',
    }}>
      {/* Header */}
      <div style={{ background: 'var(--bg)', borderBottom: '1px solid var(--border)', padding: '12px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        {/* Drive Mode draws its own header rather than using the shared navbar,
            so it was the one screen left without a visible way back. The arrow
            sits in the row beside the title, never floating over it. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <BackButton size={34} />
          <span style={{ fontSize: 18 }}>🛣️</span>
          <span
            onClick={() => {
              const next = devTapCount + 1;
              setDevTapCount(next);
              if (next >= 5) drivespeak('Developer settings active.');
            }}
            style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)', cursor: 'pointer' }}
          >
            Drive Mode
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button
            onClick={() => {
              setShowSetup(s => !s);
              if (!showSetup) listBlackboxRecords().then(r => setRecords(r.records || []));
            }}
            style={{
              fontSize: 11, color: '#6366f1', background: '#6366f115',
              border: '1px solid #6366f130', padding: '4px 8px', borderRadius: 8,
              cursor: 'pointer', fontFamily: 'inherit'
            }}
          >
            ⚙️ Setup
          </button>
          <span style={{ fontSize: 14, fontWeight: 700, color: '#94a3b8', fontVariantNumeric: 'tabular-nums' }}>{timeStr}</span>
          <span style={{ fontSize: 11, color: '#6366f1' }}>
            {keeps.length} keep{keeps.length !== 1 ? 's' : ''}
          </span>
          <a href="/driving" style={{ fontSize: 11, color: '#6366f1', textDecoration: 'none', background: '#6366f115', border: '1px solid #6366f130', padding: '4px 10px', borderRadius: 8 }}>
            Log ›
          </a>
        </div>
      </div>

      {/* Voice command status bar */}
      {(voiceListening || voiceCmd) && (
        <div style={{ background: voiceListening ? 'rgba(99,102,241,0.2)' : 'rgba(251,191,36,0.15)', borderBottom: '1px solid rgba(99,102,241,0.3)', padding: '8px 18px', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 14 }}>{voiceListening ? '🎤' : '💬'}</span>
          <span style={{ fontSize: 12, color: voiceListening ? '#a5b4fc' : '#fbbf24', fontWeight: 600 }}>
            {voiceListening ? 'Listening for command…' : `"${voiceCmd}"`}
          </span>
        </div>
      )}

      {/* SAFETY: Call confirmation overlay — 4-second cancel window */}
      {callConfirm && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          background: 'rgba(0,0,0,0.92)',
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          padding: 32,
        }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>📞</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--text)', marginBottom: 8, textAlign: 'center' }}>
            Calling {callConfirm.name}
          </div>
          <div style={{ fontSize: 14, color: '#64748b', marginBottom: 32 }}>
            {callConfirm.phone}
          </div>
          <div style={{
            width: 80, height: 80, borderRadius: '50%',
            background: 'rgba(239,68,68,0.15)', border: '3px solid #ef4444',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 32, fontWeight: 900, color: '#ef4444', marginBottom: 24,
          }}>
            {callConfirm.countdown}
          </div>
          <button
            onClick={cancelCall}
            style={{
              padding: '16px 48px', borderRadius: 18,
              background: '#ef4444', border: 'none', color: '#fff',
              fontSize: 18, fontWeight: 800, cursor: 'pointer',
              fontFamily: 'inherit', WebkitTapHighlightColor: 'transparent',
            }}
          >
            ✕ Cancel
          </button>
          <div style={{ marginTop: 16, fontSize: 12, color: '#334155' }}>
            Call fires automatically when countdown reaches 0
          </div>
        </div>
      )}

      {/* Main grid */}
      <div style={{ flex: 1, padding: '16px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {GRID.map((item, i) => (
          <button key={i} onClick={item.action} style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            width: '100%', padding: '20px 10px', borderRadius: 18, border: `1px solid ${item.color}25`,
            background: item.bg, cursor: 'pointer', gap: 8, minHeight: 88,
            WebkitTapHighlightColor: 'transparent', fontFamily: 'inherit',
            transition: 'transform 0.1s, opacity 0.1s',
            opacity: speaking && item.label.includes('Read') ? 0.7 : 1,
          }}
          onTouchStart={e => e.currentTarget.style.transform = 'scale(0.96)'}
          onTouchEnd={e => e.currentTarget.style.transform = 'scale(1)'}
          >
            <span style={{ fontSize: 34 }}>{item.icon}</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: item.color }}>{item.label}</span>
          </button>
        ))}
      </div>

      {/* Voice command button */}
      <div style={{ padding: '0 16px 12px' }}>
        <button onClick={startVoiceCommand} style={{
          width: '100%', padding: '14px', borderRadius: 18,
          background: voiceListening ? 'rgba(99,102,241,0.3)' : 'rgba(99,102,241,0.12)',
          border: `1.5px solid ${voiceListening ? '#6366f1' : 'rgba(99,102,241,0.3)'}`,
          color: voiceListening ? '#a5b4fc' : '#818cf8',
          fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          WebkitTapHighlightColor: 'transparent',
        }}>
          <span style={{ fontSize: 18 }}>{voiceListening ? '⏹️' : '🎙️'}</span>
          {voiceListening ? 'Tap to stop listening' : 'Say a command (maps, music, call [name], SOS…)'}
        </button>
      </div>

      {/* WhatsApp quick message */}
      <div style={{ padding: '0 16px 12px' }}>
        <button onClick={() => {
          const text = encodeURIComponent("I'm driving — will reply later. Sent from QuietKeep 🚗");
          drivespeak('Sending WhatsApp driving message.');
          window.open(`https://wa.me/?text=${text}`, '_blank');
        }} style={{
          width: '100%', padding: '12px', borderRadius: 18,
          background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.25)',
          color: '#86efac', fontSize: 13, fontWeight: 700, cursor: 'pointer',
          fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          WebkitTapHighlightColor: 'transparent',
        }}>
          <span>💬</span> WhatsApp — I'm Driving
        </button>
      </div>

      {/* Label last ride card (AG-D2 / DRV-15) */}
      {unlabelledClips.length > 0 && (
        <div style={{
          margin: '0 16px 16px', padding: 14, borderRadius: 16,
          background: 'var(--card-bg, #1e293b)', border: '1px solid #6366f140',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 16 }}>🏷️</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)' }}>Label last ride</span>
            </div>
            <span style={{ fontSize: 11, color: '#818cf8', fontWeight: 600 }}>
              {unlabelledClips.length} unlabelled clip{unlabelledClips.length === 1 ? '' : 's'}
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {unlabelledClips.map((c) => {
              const peak = (c.peakG || (c.samples?.length ? Math.max(...c.samples.map(s => s.g || 0)) : 0)).toFixed(1);
              const time = c.startedAt ? new Date(c.startedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'Recent';
              return (
                <div key={c.id} style={{
                  background: 'rgba(255,255,255,0.04)', padding: '8px 10px', borderRadius: 10,
                  border: '1px solid rgba(255,255,255,0.06)', display: 'flex', flexDirection: 'column', gap: 6
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                    <span style={{ color: 'var(--text)', fontWeight: 600 }}>{time}</span>
                    <span style={{ color: '#94a3b8' }}>Kind: <span style={{ color: '#a5b4fc', textTransform: 'capitalize' }}>{c.kind.replace('_', ' ')}</span></span>
                    <span style={{ color: '#94a3b8' }}>Peak: <span style={{ color: '#facc15', fontWeight: 700 }}>{peak} g</span></span>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      onClick={() => handleLabelClip(c.id, 'bump')}
                      style={{
                        flex: 1, padding: '6px 0', borderRadius: 6, fontSize: 11, fontWeight: 700,
                        background: 'rgba(245, 158, 11, 0.2)', border: '1px solid #f59e0b', color: '#fbbf24', cursor: 'pointer'
                      }}
                    >
                      Bump
                    </button>
                    <button
                      onClick={() => handleLabelClip(c.id, 'fall')}
                      style={{
                        flex: 1, padding: '6px 0', borderRadius: 6, fontSize: 11, fontWeight: 700,
                        background: 'rgba(239, 68, 68, 0.2)', border: '1px solid #ef4444', color: '#f87171', cursor: 'pointer'
                      }}
                    >
                      Fall
                    </button>
                    <button
                      onClick={() => handleLabelClip(c.id, 'nothing')}
                      style={{
                        flex: 1, padding: '6px 0', borderRadius: 6, fontSize: 11, fontWeight: 700,
                        background: 'rgba(148, 163, 184, 0.2)', border: '1px solid #94a3b8', color: '#cbd5e1', cursor: 'pointer'
                      }}
                    >
                      Nothing
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Setup & Black Box Records Overlay */}
      {showSetup && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9998,
          background: 'rgba(0,0,0,0.85)',
          display: 'flex', flexDirection: 'column',
          padding: '24px 16px', overflowY: 'auto',
          backdropFilter: 'blur(8px)',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <h2 style={{ fontSize: 18, fontWeight: 800, margin: 0, color: 'var(--text)' }}>Drive Mode Setup & Records</h2>
            <button
              onClick={() => setShowSetup(false)}
              style={{
                background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff',
                fontSize: 16, width: 32, height: 32, borderRadius: '50%', cursor: 'pointer'
              }}
            >
              ✕
            </button>
          </div>

          {/* Audio opt-in toggle */}
          <div style={{
            background: 'var(--card-bg, #1e293b)', padding: 16, borderRadius: 14,
            border: '1px solid var(--border, #334155)', marginBottom: 16
          }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
              <label htmlFor="audio-opt-in" style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text)', cursor: 'pointer' }}>
                Include the last 60 seconds of cabin audio if a crash happens? Never saved or uploaded unless an impact is detected.
              </label>
              <input
                id="audio-opt-in"
                type="checkbox"
                checked={audioOptIn}
                onChange={async (e) => {
                  const checked = e.target.checked;
                  if (checked) {
                    const res = await requestMicPermission();
                    if (res.granted) {
                      setAudioOptIn(true);
                      if (typeof window !== 'undefined') localStorage.setItem('qk_blackbox_audio_opt_in', 'true');
                      startBlackbox({ audioOptIn: true, testMode });
                    } else {
                      setAudioOptIn(false);
                      if (typeof window !== 'undefined') localStorage.setItem('qk_blackbox_audio_opt_in', 'false');
                      drivespeak('Microphone permission required for cabin audio.');
                    }
                  } else {
                    setAudioOptIn(false);
                    if (typeof window !== 'undefined') localStorage.setItem('qk_blackbox_audio_opt_in', 'false');
                    startBlackbox({ audioOptIn: false, testMode });
                  }
                }}
                style={{ width: 22, height: 22, cursor: 'pointer', accentColor: '#6366f1', flexShrink: 0 }}
              />
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 8 }}>
              Default: OFF · Records are sealed on the phone with the Android Keystore. Audio recording itself arrives in a later update — today only your choice is saved.
            </div>
          </div>

          {/* Ride sensor clips opt-in switch (AG-D2 / DRV-15) */}
          <div style={{
            background: 'var(--card-bg, #1e293b)', padding: 16, borderRadius: 14,
            border: '1px solid var(--border, #334155)', marginBottom: 16
          }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
              <label htmlFor="ride-clips-opt-in" style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text)', cursor: 'pointer' }}>
                Help improve crash detection — keep short motion clips from my rides (no audio, no video)
              </label>
              <input
                id="ride-clips-opt-in"
                type="checkbox"
                checked={clipsOptIn}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setClipsOptIn(checked);
                  if (typeof window !== 'undefined') localStorage.setItem('qk_ride_clips_opt_in', checked ? 'true' : 'false');
                }}
                style={{ width: 22, height: 22, cursor: 'pointer', accentColor: '#6366f1', flexShrink: 0 }}
              />
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 8 }}>
              Default: OFF · Captures 10-second motion clips around suspected events or normal riding samples for false-alarm analysis.
            </div>
          </div>

          {/* Indicator reminders card (DRV-11) */}
          <div style={{
            background: 'var(--card-bg, #1e293b)', padding: 16, borderRadius: 14,
            border: '1px solid var(--border, #334155)', marginBottom: 16
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <span style={{ fontSize: 18 }}>💡</span>
              <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>Indicator reminders</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, color: 'var(--text)', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="qk_indicator_mode"
                  value="off"
                  checked={indicatorMode === 'off'}
                  onChange={() => {
                    setIndicatorMode('off');
                    if (typeof window !== 'undefined') localStorage.setItem('qk_indicator_mode', 'off');
                  }}
                  style={{ width: 18, height: 18, accentColor: '#6366f1', cursor: 'pointer' }}
                />
                <span>Off</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, color: 'var(--text)', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="qk_indicator_mode"
                  value="reminders"
                  checked={indicatorMode === 'reminders'}
                  onChange={() => {
                    setIndicatorMode('reminders');
                    if (typeof window !== 'undefined') localStorage.setItem('qk_indicator_mode', 'reminders');
                  }}
                  style={{ width: 18, height: 18, accentColor: '#6366f1', cursor: 'pointer' }}
                />
                <span>Reminders only</span>
              </label>
              <div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, color: 'var(--text)', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="qk_indicator_mode"
                    value="listen"
                    checked={indicatorMode === 'listen'}
                    onChange={async () => {
                      // The microphone is needed: ask once; if refused, stay on reminders.
                      const res = await requestMicPermission();
                      const mode = res?.granted ? 'listen' : 'reminders';
                      setIndicatorMode(mode);
                      try { localStorage.setItem('qk_indicator_mode', mode); } catch {}
                      if (!res?.granted) drivespeak('Microphone permission is needed to listen for the indicator.');
                    }}
                    style={{ width: 18, height: 18, accentColor: '#6366f1', cursor: 'pointer' }}
                  />
                  <span>Also listen for the indicator sound (mic)</span>
                </label>
                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6, marginLeft: 28, lineHeight: 1.4 }}>
                  After a turn or lane change, listens for about 5 seconds for the indicator's tick. Sound stays on your phone, never saved or uploaded. Hey Aaria pauses for those few seconds. Takes effect on your next ride.
                </div>
              </div>
            </div>
          </div>

          {/* Car reader card (OBD-II, DRV-06) */}
          <div style={{
            background: 'var(--card-bg, #1e293b)', padding: 16, borderRadius: 14,
            border: '1px solid var(--border, #334155)', marginBottom: 16
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 18 }}>🚗</span>
                <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>Car reader</span>
              </div>
              <span style={{
                fontSize: 11, padding: '3px 8px', borderRadius: 6,
                background: obdConnected ? 'rgba(34, 197, 94, 0.15)' : 'rgba(148, 163, 184, 0.15)',
                color: obdConnected ? '#4ade80' : '#94a3b8', fontWeight: 600
              }}>
                {obdConnected ? 'Connected' : 'Offline'}
              </span>
            </div>

            <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 12, lineHeight: 1.4 }}>
              Status: <span style={{ color: obdConnected ? '#38bdf8' : 'var(--text)' }}>{obdStatus}</span>
            </div>

            {/* Discovered device picker if multiple devices found during scan */}
            {obdDevices.length > 0 && !obdConnected && (
              <div style={{ marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 11, color: '#facc15', fontWeight: 600 }}>Select OBD Device:</div>
                {obdDevices.map((dev) => (
                  <button
                    key={dev.address}
                    onClick={() => connectCarReader(dev)}
                    style={{
                      padding: '8px 12px', borderRadius: 8, textAlign: 'left',
                      background: dev.isObdCandidate ? 'rgba(99, 102, 241, 0.2)' : 'rgba(255,255,255,0.05)',
                      border: dev.isObdCandidate ? '1px solid #6366f1' : '1px solid #334155',
                      color: '#fff', fontSize: 12, cursor: 'pointer', display: 'flex', justifyContent: 'space-between'
                    }}
                  >
                    <span>{dev.name || 'Unnamed'}</span>
                    <span style={{ fontSize: 10, color: '#94a3b8' }}>{dev.address}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Action buttons */}
            <div style={{ display: 'flex', gap: 8 }}>
              {!obdConnected ? (
                <button
                  onClick={() => connectCarReader()}
                  disabled={obdScanning}
                  style={{
                    flex: 1, padding: '10px 14px', borderRadius: 10, fontSize: 13, fontWeight: 700,
                    background: '#6366f1', color: '#fff', border: 'none', cursor: 'pointer',
                    opacity: obdScanning ? 0.7 : 1
                  }}
                >
                  {obdScanning ? 'Scanning...' : 'Connect car reader'}
                </button>
              ) : (
                <>
                  <button
                    onClick={readCarNow}
                    disabled={obdReading}
                    style={{
                      flex: 2, padding: '10px 14px', borderRadius: 10, fontSize: 13, fontWeight: 700,
                      background: '#10b981', color: '#fff', border: 'none', cursor: 'pointer',
                      opacity: obdReading ? 0.7 : 1
                    }}
                  >
                    {obdReading ? 'Reading car...' : 'Read car now'}
                  </button>
                  <button
                    onClick={disconnectCarReader}
                    style={{
                      flex: 1, padding: '10px 14px', borderRadius: 10, fontSize: 13, fontWeight: 600,
                      background: 'rgba(239, 68, 68, 0.15)', color: '#f87171',
                      border: '1px solid rgba(239, 68, 68, 0.3)', cursor: 'pointer'
                    }}
                  >
                    Disconnect
                  </button>
                </>
              )}
            </div>

            {/* Spoken summary display box */}
            {obdSummaryText && (
              <div style={{
                marginTop: 12, padding: 12, borderRadius: 10,
                background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.3)',
                fontSize: 12, color: '#d1fae5', lineHeight: 1.5
              }}>
                💬 &ldquo;{obdSummaryText}&rdquo;
              </div>
            )}
          </div>

          {/* Test mode switch (developer switch) */}
          {(devTapCount >= 5 || testMode) && (
            <div style={{
              background: 'rgba(234, 179, 8, 0.1)', padding: 16, borderRadius: 14,
              border: '1px solid rgba(234, 179, 8, 0.3)', marginBottom: 16
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#facc15' }}>Developer: Desk Test Mode</div>
                  <div style={{ fontSize: 12, color: '#e2e8f0', marginTop: 2 }}>
                    Tilt phone past 60° for 3 s at 0 km/h to trigger packet
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={testMode}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setTestMode(checked);
                    if (typeof window !== 'undefined') localStorage.setItem('qk_blackbox_test_mode', checked ? 'true' : 'false');
                    startBlackbox({ audioOptIn, testMode: checked });
                  }}
                  style={{ width: 20, height: 20, cursor: 'pointer', accentColor: '#eab308' }}
                />
              </div>
            </div>
          )}

          {/* Simulated car developer switch */}
          {(devTapCount >= 5 || testMode || obdSimulated) && (
            <div style={{
              background: 'rgba(234, 179, 8, 0.1)', padding: 16, borderRadius: 14,
              border: '1px solid rgba(234, 179, 8, 0.3)', marginBottom: 16
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#facc15' }}>Developer: Use simulated car</div>
                  <div style={{ fontSize: 12, color: '#e2e8f0', marginTop: 2 }}>
                    Simulate ELM327 BLE car (coolant warming, idle RPM, faults)
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={obdSimulated}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setObdSimulated(checked);
                    if (typeof window !== 'undefined') localStorage.setItem('qk_obd_use_simulated', checked ? 'true' : 'false');
                    if (obdConnected) disconnectCarReader();
                  }}
                  style={{ width: 20, height: 20, cursor: 'pointer', accentColor: '#eab308' }}
                />
              </div>
            </div>
          )}

          {/* Ride notes card (AG-06) */}
          <div style={{ marginTop: 8, marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, color: 'var(--text)' }}>Ride notes</h3>
              {rideNotes.length > 0 && (
                <span style={{ fontSize: 11, color: '#818cf8', fontWeight: 600 }}>
                  {rideNotes.length} note{rideNotes.length === 1 ? '' : 's'}
                </span>
              )}
            </div>

            {rideNotes.length === 0 ? (
              <div style={{
                padding: 24, textAlign: 'center', color: '#64748b', fontSize: 13,
                background: 'rgba(255,255,255,0.03)', borderRadius: 12, border: '1px dashed #334155'
              }}>
                Nothing noted on this ride.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {rideNotes.map((note, i) => {
                  const d = note.at ? new Date(note.at) : null;
                  const time = d && !isNaN(d.getTime())
                    ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
                    : '';
                  return (
                    <div key={i} style={{
                      background: 'var(--card-bg, #1e293b)', padding: 12, borderRadius: 12,
                      border: '1px solid var(--border, #334155)', display: 'flex',
                      alignItems: 'flex-start', gap: 10
                    }}>
                      {time && (
                        <span style={{ fontSize: 12, fontWeight: 700, color: '#818cf8', flexShrink: 0, paddingTop: 1 }}>
                          {time}
                        </span>
                      )}
                      <span style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.4 }}>
                        {note.text}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Last records list */}
          <div style={{ marginTop: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, color: 'var(--text)' }}>Last records</h3>
              <button
                onClick={() => listBlackboxRecords().then(r => setRecords(r.records || []))}
                style={{ fontSize: 11, background: 'transparent', border: 'none', color: '#818cf8', cursor: 'pointer' }}
              >
                Refresh
              </button>
            </div>

            {splitRecords(records).jolts.length > 0 && (
              <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 8 }}>
                {splitRecords(records).jolts.length} road jolt{splitRecords(records).jolts.length === 1 ? '' : 's'} kept on this phone only (not crashes, not uploaded).
              </div>
            )}
            {splitRecords(records).crashes.length === 0 ? (
              <div style={{
                padding: 24, textAlign: 'center', color: '#64748b', fontSize: 13,
                background: 'rgba(255,255,255,0.03)', borderRadius: 12, border: '1px dashed #334155'
              }}>
                No black box records on this device yet.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {splitRecords(records).crashes.map((r, i) => (
                  <div key={r.id || i} style={{
                    background: 'var(--card-bg, #1e293b)', padding: 12, borderRadius: 12,
                    border: '1px solid var(--border, #334155)', display: 'flex',
                    alignItems: 'center', justifyContent: 'space-between', gap: 12
                  }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)' }}>
                        {r.started_at ? new Date(r.started_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric' }) : (r.id || 'Recent')}
                      </div>
                      <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                        Trigger: <span style={{ color: '#818cf8' }}>{r.trigger || 'unknown'}</span>
                        {' · Place: '}
                        {typeof r.lat === 'number' && typeof r.lon === 'number'
                          ? `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}`
                          : 'no GPS fix'}
                        {r.sealed === false && <span style={{ color: '#f87171' }}> · NOT sealed</span>}
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        setShareToast('Coming soon');
                        setTimeout(() => setShareToast(null), 2500);
                      }}
                      style={{
                        padding: '6px 14px', borderRadius: 8, background: 'rgba(99,102,241,0.2)',
                        border: '1px solid rgba(99,102,241,0.4)', color: '#a5b4fc',
                        fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit'
                      }}
                    >
                      Share
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Share Toast */}
      {shareToast && (
        <div style={{
          position: 'fixed', bottom: 32, left: '50%', transform: 'translateX(-50%)',
          zIndex: 10000, background: '#1e293b', color: '#f8fafc',
          border: '1px solid #6366f1', padding: '10px 20px', borderRadius: 20,
          fontSize: 13, fontWeight: 700, boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
        }}>
          {shareToast}
        </div>
      )}

      <div style={{ textAlign: 'center', padding: '0 16px 16px', color: '#334155', fontSize: 11 }}>
        🛡️ Eyes on road. Say "call [name]" — exact name required. 4-second cancel window.
      </div>
    </div>
  );
}
