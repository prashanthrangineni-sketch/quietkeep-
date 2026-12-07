// src/app/api/voice/tts/route.js
// Indic reply voice — via Pranix Aaria (the shared voice engine for ALL projects).
//
// CARD AG-AARIA-24:
// - Sends `purpose` on every call to Aaria's /api/voice/speak endpoint.
// - Enforces standard Aaria voice on SOS, alarm, money, payment, and confirmation replies.
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { extractAudio } from '@/lib/aaria-audio';
import { engineHeaders } from '@/lib/aaria-pass';
import { decideTtsVoice, hasAllClonedVoiceConsents } from '@/lib/cloned-voice-safeguards';
import {
  buildAariaSpeakPayload, normalizeTtsLang,
  callEngine, engineIsAway, retryAllowanceMs, parseJsonOrNull, ENGINE_SPEAK_TIMEOUT_MS,
} from '@/lib/tts-request';
import { getSpeakerForChoice } from '@/lib/speaker-map';

export const dynamic = 'force-dynamic';

const AARIA_BASE_URL = process.env.AARIA_BASE_URL || 'https://pranix-aaria.onrender.com';

function bearer(req) {
  const a = (req.headers.get('Authorization') || '').trim();
  const t = a.startsWith('Bearer ') ? a.slice(7).trim() : a;
  if (!t) return null;
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    { global: { headers: { Authorization: `Bearer ${t}` } } }
  );
}

export async function POST(req) {
  const sb = bearer(req);
  if (!sb) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const text = (body.text || '').toString().trim().slice(0, 1500);
  if (!text) return NextResponse.json({ error: 'text required' }, { status: 400 });

  const lang = normalizeTtsLang(body.lang);
  const rawPurpose = String(body.purpose || 'general').trim().toLowerCase();
  const purpose = rawPurpose || 'general';

  // Ignore client body.voice_id. Securely load session user's settings and consent record.
  const { data: userSettings } = await sb.from('user_settings')
    .select('elevenlabs_voice_id, consent_own_or_permitted, consent_no_deception, consent_in_app_labeled, voice_clone_consent, settings')
    .eq('user_id', user.id)
    .maybeSingle();

  const { data: consentRecord } = await sb.from('voice_profile_consents')
    .select('voice_id, voice_name, consent_own_or_permitted, consent_no_deception, consent_in_app_labeled')
    .eq('user_id', user.id)
    .maybeSingle();

  // Item 2: only use the cloned voice if user_settings.elevenlabs_voice_id equals voice_profile_consents.voice_id for that user
  // and ALSO all three consent booleans are true on the voice_profile_consents record (not only user_settings)
  const voiceIdMatchesConsent = Boolean(
    userSettings?.elevenlabs_voice_id &&
    consentRecord?.voice_id &&
    userSettings.elevenlabs_voice_id === consentRecord.voice_id
  );

  const consentRecordValid = Boolean(
    voiceIdMatchesConsent &&
    hasAllClonedVoiceConsents({
      consent_own_or_permitted: consentRecord?.consent_own_or_permitted,
      consent_no_deception: consentRecord?.consent_no_deception,
      consent_in_app_labeled: consentRecord?.consent_in_app_labeled,
    })
  );

  const { voiceId: candidateVoiceId } = decideTtsVoice({
    userSettings,
    purpose,
    isOutbound: body.is_outbound,
    isCall: body.is_call,
    isExport: body.is_export,
  });

  const voiceId = consentRecordValid ? candidateVoiceId : null;
  const choseClonedVoice = Boolean(voiceId);

  const voiceChoice = userSettings?.settings?.voice_choice ||
    (userSettings?.settings?.preset_voice === 'aaria_m' ? 'aaria_m' : 'aaria_f');
  const chosenSpeaker = choseClonedVoice ? null : getSpeakerForChoice(voiceChoice, lang);

  try {
    const payload = buildAariaSpeakPayload({
      text,
      lang,
      qualityTier: body.quality_tier || 'standard',
      purpose,
      userId: user.id,
      voiceId,
      speaker: chosenSpeaker,
    });

    // Every request to the engine has a time limit (src/lib/tts-request.js):
    // an engine that is asleep or stuck must not hold the reply in silence.
    const startedAt = Date.now();
    let res = await callEngine(`${AARIA_BASE_URL}/api/voice/speak`, {
      method: 'POST',
      headers: engineHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    }, ENGINE_SPEAK_TIMEOUT_MS);

    let speakerFallback = false;
    // CARD T13b: If the engine call fails (non-ok) AND a speaker was sent, retry ONCE without the speaker before giving up.
    if (!res.ok && chosenSpeaker) {
      // 502 / 503 / 504 is the hosting saying the engine is not there at all:
      // the same request without a speaker would get the same answer, so the
      // phone's voice takes over straight away instead of after a second wait.
      const allowance = engineIsAway(res.status) ? 0 : retryAllowanceMs(Date.now() - startedAt);
      if (allowance > 0) {
        const fallbackPayload = buildAariaSpeakPayload({
          text,
          lang,
          qualityTier: body.quality_tier || 'standard',
          purpose,
          userId: user.id,
          voiceId,
          speaker: null,
        });

        const retryRes = await callEngine(`${AARIA_BASE_URL}/api/voice/speak`, {
          method: 'POST',
          headers: engineHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(fallbackPayload),
        }, allowance);

        if (retryRes.ok) {
          res = retryRes;
          speakerFallback = true;
        } else {
          res = retryRes;
        }
      }
    }

    if (!res.ok) {
      const detail = String(res.bodyText || '').slice(0, 200);
      return NextResponse.json({
        audio: null,
        reason: `aaria_${res.status}`,
        detail,
        ...(speakerFallback ? { speaker_fallback: true } : {}),
      });
    }

    const data = parseJsonOrNull(res.bodyText);
    const { audio, audio_url } = extractAudio(data);

    // No audio yet (e.g. Aaria returned metadata only) → client uses browser voice.
    if (!audio && !audio_url) {
      return NextResponse.json({
        audio: null,
        reason: 'aaria_no_audio',
        visual_companion: data?.visual_companion ?? null,
        cloned_voice: false,
        voice_name: null,
        ...(speakerFallback ? { speaker_fallback: true } : {}),
      });
    }

    return NextResponse.json({
      audio,
      audio_url,
      codec: data?.codec || data?.output_audio_codec || 'mp3',
      provider: data?.engine_used || data?.provider || 'aaria',
      speaker: speakerFallback
        ? (data?.speaker_used || null)
        : (choseClonedVoice ? (consentRecord?.voice_name || 'own-voice') : (chosenSpeaker || data?.speaker_used || null)),
      lang,
      visual_companion: data?.visual_companion ?? null,
      cloned_voice: choseClonedVoice,
      voice_name: choseClonedVoice ? (consentRecord?.voice_name || 'My Voice') : null,
      ...(speakerFallback ? { speaker_fallback: true } : {}),
    });
  } catch (e) {
    // audio: null tells the app to speak with the phone's own voice.
    return NextResponse.json({
      audio: null,
      reason: e?.code === 'engine_timeout' ? 'aaria_timeout' : 'aaria_unreachable',
      detail: String(e?.message || e).slice(0, 200),
    });
  }
}

// T36 part 2 (3 Dec 2026): GET warms the reply's voice path before the reply.
// The app calls this when the wake word is heard or the mic is pressed
// (src/lib/listen-stream.js prewarmVoicePath). It starts this function if it
// was cold, and pings the engine's cheapest endpoint so the engine is awake and
// has its provider connection open. No sign-in needed: nothing is read, written
// or spent, and the answer carries no data. Waits at most 2.5 s for the engine.
export async function GET() {
  const t0 = Date.now();
  let engine = 'waking';
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 2500);
    const r = await fetch(`${AARIA_BASE_URL}/api/ping?warm=1`, { cache: 'no-store', signal: ctl.signal });
    clearTimeout(timer);
    engine = r.ok ? 'up' : `http_${r.status}`;
  } catch { /* asleep and waking, or offline: the ping itself wakes it */ }
  return NextResponse.json({ ok: true, engine, ms: Date.now() - t0 }, { headers: { 'Cache-Control': 'no-store' } });
}
