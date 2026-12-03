// src/app/api/voice/biometric-key/route.js - enrol this phone's fingerprint key (item 3.6).
//
// The phone makes a signing key in its secure hardware that only works right
// after a fingerprint/face check (BiometricProofPlugin.java) and sends the
// PUBLIC half here. /api/voice/capture later checks fingerprint-level actions
// against these keys (src/lib/biometric-proof.js explains the whole proof).
//
// Keys are kept in the account's app_metadata, which only the server can
// write: a signed-in person cannot add a key there with the browser client.
// A second key on an account that already has one needs a sign-in in the last
// 15 minutes (enrolDecision). Every change is written to audit_log.
//
//   GET   -> { key_ids: [...] }           keys enrolled on this account
//   POST  { public_key, label? }          enrol; -> { key_id } or
//         -> 403 { needs_fresh_sign_in: true }

export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { parsePublicKey, enrolledKeys, enrolDecision, withKey, signInTimeMs } from '@/lib/biometric-proof'

async function signedIn(request) {
  const authHeader = request.headers.get('Authorization') || ''
  const accessToken = authHeader.replace(/^Bearer\s+/i, '').trim()
  if (!accessToken) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const anon = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  )
  const { data: { user } = {}, error } = await anon.auth.getUser()
  if (error || !user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  return { user, accessToken }
}

export async function GET(request) {
  const s = await signedIn(request)
  if (s.error) return s.error
  return NextResponse.json({ key_ids: enrolledKeys(s.user).map((k) => k.key_id) })
}

export async function POST(request) {
  try {
    const s = await signedIn(request)
    if (s.error) return s.error
    const { user, accessToken } = s

    let body
    try { body = await request.json() } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }) }

    const parsed = parsePublicKey(body && body.public_key)
    if (!parsed.ok) return NextResponse.json({ error: 'public_key must be a P-256 public key', reason: parsed.reason }, { status: 400 })

    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

    // Read the account fresh from the server side, not from the token.
    const { data: fresh, error: readErr } = await admin.auth.admin.getUserById(user.id)
    if (readErr || !fresh?.user) return NextResponse.json({ error: 'Could not read account' }, { status: 500 })
    const existing = enrolledKeys(fresh.user)

    const decision = enrolDecision({ existing, keyId: parsed.keyId, signInAtMs: signInTimeMs(accessToken) })
    if (!decision.allowed) {
      admin.from('audit_log').insert({
        user_id: user.id, action: 'biometric_key.refused', service: 'voice_biometric',
        details: { key_id: parsed.keyId, reason: decision.reason },
      }).then(() => {}, () => {})
      return NextResponse.json({ needs_fresh_sign_in: true, reason: decision.reason }, { status: 403 })
    }

    if (decision.reason !== 'already_enrolled') {
      const next = withKey(existing, { keyId: parsed.keyId, spki: parsed.spki, label: body.label })
      const { error: writeErr } = await admin.auth.admin.updateUserById(user.id, {
        app_metadata: { ...(fresh.user.app_metadata || {}), qk_biometric_keys: next },
      })
      if (writeErr) return NextResponse.json({ error: 'Could not save key' }, { status: 500 })
      admin.from('audit_log').insert({
        user_id: user.id, action: 'biometric_key.enrolled', service: 'voice_biometric',
        details: { key_id: parsed.keyId, reason: decision.reason, keys_now: next.length },
      }).then(() => {}, () => {})
    }

    return NextResponse.json({ key_id: parsed.keyId, enrolled: true })
  } catch (err) {
    console.error('[voice/biometric-key] error:', err?.message)
    return NextResponse.json({ error: 'Enrolment failed' }, { status: 500 })
  }
}
