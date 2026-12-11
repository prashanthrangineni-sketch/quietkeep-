'use client';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/context/auth';

import { useEffect, useState, useRef, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import NavbarClient from '@/components/NavbarClient';
import { shareLinks, openedForSos, EMERGENCY_NUMBER, openInAppLink, showOpenInApp, appDidNotOpen } from '@/lib/emergency-share';
import { triggerSOS as phoneSOS, nativeSosAvailable, syncEmergencyContactsToPhone, requestSmsPermission, sosStatus } from '@/lib/sos';
import SosTileCard from '@/components/SosTileCard';

const RELATIONS = ['spouse', 'parent', 'sibling', 'child', 'friend', 'doctor', 'neighbour', 'other'];

const RELATION_ICONS = {
  spouse: '💑', parent: '👨‍👩‍👧', sibling: '👫', child: '👶',
  friend: '🤝', doctor: '⚕️', neighbour: '🏠', other: '👤',
};

export default function EmergencyPage() {
  const router = useRouter();
  const { user, accessToken, loading: authLoading } = useAuth();
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editContact, setEditContact] = useState(null);
  const [form, setForm] = useState({ name: '', phone: '', relation: 'other', is_primary: false });
  const [error, setError] = useState('');

  // GPS sharing state
  const [gpsState, setGpsState] = useState('idle'); // idle | locating | ready | sending | sent | error
  const [location, setLocation] = useState(null);
  const [gpsError, setGpsError] = useState('');
  const [sentTo, setSentTo] = useState([]);
  const [sosTrigger, setSosTrigger] = useState(false);
  const sosHoldRef = useRef(null);
  const [sosHoldProgress, setSosHoldProgress] = useState(0);

  // Help never sits behind a sign-in: signed out, this screen still offers
  // SOS, a call to 112 and sharing the location. Only the saved contacts
  // need an account.
  const signedOut = !authLoading && !user;

  // In an Android browser (an SOS link opened before the app took it over):
  // offer to open this screen in the QuietKeep app. Set after the first paint,
  // so the server HTML and the first render match.
  const [appLink, setAppLink] = useState('');
  const [noApp, setNoApp] = useState(false);
  useEffect(() => {
    try {
      const native = !!window.Capacitor?.isNativePlatform?.();
      if (!showOpenInApp(navigator.userAgent, native)) return;
      // Came back from "Open in app" without the app opening: say so once,
      // and do not offer the same dead end again.
      if (appDidNotOpen(window.location.search)) { setNoApp(true); return; }
      setAppLink(openInAppLink(window.location.search));
    } catch {}
  }, []);
  useEffect(() => {
    if (authLoading) return;
    if (!user) { setContacts([]); setLoading(false); return; }
    loadContacts(user.id);
  }, [user, authLoading]);

  // Opened from an SOS elsewhere (…/emergency?sos=1, the web fallback):
  // start finding the location at once, so sharing it is one tap away.
  useEffect(() => {
    if (typeof window !== 'undefined' && openedForSos(window.location.search)) {
      setSosTrigger(true);
      getLocation();
    }
  }, []);

  async function loadContacts(uid) {
    setLoading(true);
    const { data, error } = await supabase
      .from('emergency_contacts')
      .select('*')
      .eq('user_id', uid)
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: true });
    if (!error) setContacts(data || []);
    // Keep a copy ON THE PHONE, so an SOS can send the SMS with no internet.
    if (!error) {
      syncEmergencyContactsToPhone(data || []).then((r) => {
        if (r?.saved !== null) setPhoneSos((p) => ({ ...p, contacts_saved: r.saved }));
      }).catch(() => {});
    }
    setLoading(false);
  }

  // The phone's own SOS path (countdown + SMS radio): is it here, and may it send?
  const [phoneSos, setPhoneSos] = useState({ available: false, sms_permission: null, contacts_saved: null });
  useEffect(() => {
    if (!nativeSosAvailable()) return;
    sosStatus().then((s) => {
      if (s) setPhoneSos({ available: true, sms_permission: s.sms_permission ?? null, contacts_saved: s.contacts_saved ?? null });
      else setPhoneSos((p) => ({ ...p, available: true }));
    }).catch(() => setPhoneSos((p) => ({ ...p, available: true })));
  }, []);
  async function allowSosSms() {
    const r = await requestSmsPermission();
    setPhoneSos((p) => ({ ...p, sms_permission: r?.sms_permission ?? p.sms_permission }));
  }

  function openAdd() {
    setEditContact(null);
    setForm({ name: '', phone: '', relation: 'other', is_primary: contacts.length === 0 });
    setError('');
    setShowForm(true);
  }

  function openEdit(c) {
    setEditContact(c);
    setForm({ name: c.name, phone: c.phone, relation: c.relation || 'other', is_primary: c.is_primary || false });
    setError('');
    setShowForm(true);
  }

  async function saveContact() {
    if (!user) return setError('Sign in to save emergency contacts.');
    if (!form.name.trim()) return setError('Name is required');
    if (!form.phone.trim()) return setError('Phone is required');
    setSaving(true);
    setError('');

    // If marking as primary, unset others first
    if (form.is_primary && contacts.some(c => c.is_primary && c.id !== editContact?.id)) {
      await supabase
        .from('emergency_contacts')
        .update({ is_primary: false })
        .eq('user_id', user.id)
        .eq('is_primary', true);
    }

    const payload = {
      user_id: user.id,
      name: form.name.trim(),
      phone: form.phone.trim(),
      relation: form.relation,
      is_primary: form.is_primary,
    };

    let err;
    if (editContact) {
      ({ error: err } = await supabase.from('emergency_contacts').update(payload).eq('id', editContact.id));
    } else {
      ({ error: err } = await supabase.from('emergency_contacts').insert(payload));
    }

    setSaving(false);
    if (err) return setError(err.message);
    setShowForm(false);
    loadContacts(user.id);
  }

  async function deleteContact(id) {
    if (!user) return;
    if (!confirm('Remove this emergency contact?')) return;
    await supabase.from('emergency_contacts').delete().eq('id', id);
    loadContacts(user.id);
  }

  // GPS — get current location
  function getLocation() {
    setGpsState('locating');
    setGpsError('');
    if (!navigator.geolocation) {
      setGpsState('error');
      setGpsError('Geolocation not supported on this device.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude, acc: Math.round(pos.coords.accuracy) });
        setGpsState('ready');
      },
      (err) => {
        setGpsState('error');
        setGpsError(err.code === 1 ? 'Location permission denied. Please enable in browser settings.' : 'Could not get location. Try again.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }

  // Share location via WhatsApp deep link
  function shareViaWhatsApp(contact) {
    if (!location) return;
    const mapsUrl = `https://maps.google.com/?q=${location.lat},${location.lng}`;
    const msg = `🚨 EMERGENCY — I need help!\nMy location: ${mapsUrl}\nAccuracy: ~${location.acc}m\nSent from QuietKeep`;
    const wa = `https://wa.me/${contact.phone.replace(/\D/g, '')}?text=${encodeURIComponent(msg)}`;
    window.open(wa, '_blank');
    setSentTo(prev => {
      const next = [...prev, contact.id];
      writeSosEvent(next.length, 'whatsapp');
      return next;
    });
  }

  // Share via SMS fallback
  function shareViaSMS(contact) {
    if (!location) return;
    const mapsUrl = `https://maps.google.com/?q=${location.lat},${location.lng}`;
    const msg = `EMERGENCY — I need help! My location: ${mapsUrl} (accuracy ~${location.acc}m) — Sent from QuietKeep`;
    window.location.href = `sms:${contact.phone}?body=${encodeURIComponent(msg)}`;
    setSentTo(prev => {
      const next = [...prev, contact.id];
      writeSosEvent(next.length, 'sms');
      return next;
    });
  }


  // Write SOS event to sos_events table — non-blocking
  async function writeSosEvent(contactsNotified, channel) {
    if (!user) return;
    try {
      // Column names MUST match the sos_events schema: location_lat / location_lng.
      // This previously inserted `latitude`/`longitude`, which do NOT exist on the
      // table — PostgREST rejected every insert, so NO SOS event was ever recorded.
      const { error } = await supabase.from('sos_events').insert({
        user_id: user.id,
        triggered_at: new Date().toISOString(),
        location_lat: location?.lat ?? null,
        location_lng: location?.lng ?? null,
        location_accuracy: location?.acc ?? null,
        contacts_notified: contactsNotified,
        channel: channel,
        is_resolved: false,
        notes: `SOS via ${channel}. Location: ${location ? `${location.lat.toFixed(5)},${location.lng.toFixed(5)}` : 'unavailable'}`,
      });
      // supabase-js RESOLVES with { error } instead of throwing, so the catch
      // below never fired — that is why this failed silently for so long.
      if (error) console.error('[SOS write-back] failed to record SOS event:', error.message);
    } catch (e) {
      console.error('[SOS write-back]', e);
    }
  }

  // SOS hold button — hold 3 seconds to trigger
  function startSosHold() {
    setSosHoldProgress(0);
    const start = Date.now();
    const duration = 3000;
    sosHoldRef.current = setInterval(() => {
      const elapsed = Date.now() - start;
      const pct = Math.min((elapsed / duration) * 100, 100);
      setSosHoldProgress(pct);
      if (elapsed >= duration) {
        clearInterval(sosHoldRef.current);
        setSosHoldProgress(0);
        triggerSOS();
      }
    }, 50);
  }

  function stopSosHold() {
    if (sosHoldRef.current) {
      clearInterval(sosHoldRef.current);
      sosHoldRef.current = null;
      setSosHoldProgress(0);
    }
  }

  async function triggerSOS() {
    // On the phone: its own countdown screen, then the phone sends the SMS
    // itself (no internet needed). Only if that path is absent or refuses to
    // start does the web flow below run (locate, then per-contact buttons).
    if (nativeSosAvailable()) {
      const r = await phoneSOS('emergency_screen');
      if (r.started) return;
    }
    setSosTrigger(true);
    getLocation();
  }

  const primaryContacts = contacts.filter(c => c.is_primary);
  const otherContacts = contacts.filter(c => !c.is_primary);

  return (
    <>
      <NavbarClient />
      <div style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--text-muted)', fontFamily: "'DM Sans', -apple-system, sans-serif", paddingBottom: '80px', paddingTop: '96px' }}>

      {/* Header */}
      <div style={{ background: 'linear-gradient(135deg, rgba(220,30,30,0.14) 0%, var(--bg) 100%)', borderBottom: '1px solid rgba(255,80,80,0.2)', padding: '20px 16px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
          <span style={{ fontSize: '22px' }}>🆘</span>
          <h1 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: 'var(--text)', letterSpacing: '-0.3px' }}>Emergency Contacts</h1>
        </div>
        <p style={{ margin: 0, fontSize: '13px', color: 'var(--sos-muted)' }}>
          Share your live location instantly in emergencies
        </p>
      </div>

      {/* SOS BUTTON */}
      <div style={{ padding: '20px 16px 8px' }}>
        <div style={{
          background: 'linear-gradient(135deg, rgba(220,30,30,0.15) 0%, rgba(180,20,20,0.08) 100%)',
          border: '1px solid rgba(255,60,60,0.3)',
          borderRadius: '16px',
          padding: '20px',
          textAlign: 'center'
        }}>
          {appLink && (
            <a
              href={appLink}
              data-testid="open-in-app"
              style={{ display: 'block', margin: '0 0 12px', padding: '12px', borderRadius: '12px', background: '#fff', color: '#b91c1c', fontSize: '15px', fontWeight: 700, textDecoration: 'none' }}
            >
              Open SOS in the QuietKeep app
            </a>
          )}
          {noApp && (
            <p data-testid="app-did-not-open" style={{ margin: '0 0 12px', fontSize: '13px', color: 'var(--text)' }}>
              The QuietKeep app did not open on this phone. Everything below works right here in the browser.
            </p>
          )}
          <a
            href={`tel:${EMERGENCY_NUMBER}`}
            data-testid="call-112"
            style={{ display: 'block', margin: '0 0 16px', padding: '14px', borderRadius: '12px', background: '#dc2626', color: '#fff', fontSize: '17px', fontWeight: 700, textDecoration: 'none' }}
          >
            📞 Call {EMERGENCY_NUMBER} (police, ambulance, fire)
          </a>
          <p style={{ margin: '0 0 14px', fontSize: '12px', color: 'var(--sos-muted)', letterSpacing: '0.5px', textTransform: 'uppercase' }}>
            Hold 3 seconds to trigger emergency
          </p>
          {phoneSos.available && (
            <p style={{ margin: '0 0 14px', fontSize: '12px', color: 'var(--text-muted)' }}>
              {phoneSos.sms_permission === 'granted'
                ? `This phone will send the SOS SMS itself after a 10-second countdown — no internet needed${typeof phoneSos.contacts_saved === 'number' ? ` (${phoneSos.contacts_saved} contact${phoneSos.contacts_saved === 1 ? '' : 's'} kept on the phone)` : ''}.`
                : 'To send the SOS SMS automatically, QuietKeep needs permission to send SMS. Without it, the SMS app opens and you press Send.'}
              {phoneSos.sms_permission !== 'granted' && (
                <>
                  {' '}
                  <button onClick={allowSosSms} style={{ padding: '4px 10px', borderRadius: '8px', border: '1px solid rgba(255,80,80,0.4)', background: 'rgba(255,80,80,0.12)', color: 'var(--sos-err)', fontSize: '12px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                    Allow SOS SMS
                  </button>
                </>
              )}
            </p>
          )}

          {/* SOS hold button */}
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '14px' }}>
            <div style={{ position: 'relative', width: '88px', height: '88px' }}>
              {/* Progress ring */}
              <svg style={{ position: 'absolute', top: 0, left: 0, transform: 'rotate(-90deg)' }} width="88" height="88">
                <circle cx="44" cy="44" r="40" fill="none" stroke="rgba(255,60,60,0.15)" strokeWidth="4" />
                <circle
                  cx="44" cy="44" r="40" fill="none"
                  stroke="#ff3c3c" strokeWidth="4"
                  strokeDasharray={`${2 * Math.PI * 40}`}
                  strokeDashoffset={`${2 * Math.PI * 40 * (1 - sosHoldProgress / 100)}`}
                  style={{ transition: 'stroke-dashoffset 0.05s linear' }}
                />
              </svg>
              <button
                onMouseDown={startSosHold}
                onMouseUp={stopSosHold}
                onMouseLeave={stopSosHold}
                onTouchStart={(e) => { e.preventDefault(); startSosHold(); }}
                onTouchEnd={stopSosHold}
                style={{
                  position: 'absolute', top: '6px', left: '6px',
                  width: '76px', height: '76px', borderRadius: '50%',
                  background: sosHoldProgress > 0
                    ? 'linear-gradient(135deg, #ff3c3c, #cc2020)'
                    : 'linear-gradient(135deg, #cc2020, #991010)',
                  border: 'none',
                  color: '#fff',
                  fontSize: '26px',
                  cursor: 'pointer',
                  userSelect: 'none',
                  WebkitUserSelect: 'none',
                  boxShadow: sosHoldProgress > 0
                    ? '0 0 24px rgba(255,60,60,0.6)'
                    : '0 4px 16px rgba(180,20,20,0.5)',
                  transition: 'box-shadow 0.2s',
                  display: 'flex', alignItems: 'center', justifyContent: 'center'
                }}
              >
                🆘
              </button>
            </div>
          </div>

          {/* GPS status */}
          {gpsState === 'idle' && sosTrigger === false && (
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--sos-muted)' }}>
              Or tap below to get location first
            </p>
          )}
          {gpsState === 'locating' && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              <span style={{ animation: 'spin 1s linear infinite', display: 'inline-block', fontSize: '16px' }}>📡</span>
              <span style={{ fontSize: '13px', color: 'var(--sos-warn)' }}>Getting your location...</span>
            </div>
          )}
          {gpsState === 'ready' && location && (
            <div style={{ background: 'rgba(40,200,80,0.1)', border: '1px solid rgba(40,200,80,0.3)', borderRadius: '10px', padding: '10px 14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', marginBottom: '4px' }}>
                <span style={{ fontSize: '14px' }}>📍</span>
                <span style={{ fontSize: '13px', color: 'var(--sos-ok)', fontWeight: 600 }}>Location captured</span>
              </div>
              <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-muted)' }}>
                {location.lat.toFixed(5)}, {location.lng.toFixed(5)} · ±{location.acc}m accuracy
              </p>
              <a
                href={`https://maps.google.com/?q=${location.lat},${location.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{ display: 'inline-block', marginTop: '6px', fontSize: '11px', color: 'var(--sos-link)', textDecoration: 'none' }}
              >
                Verify on Google Maps ↗
              </a>
            </div>
          )}
          {gpsState === 'error' && (
            <div style={{ background: 'rgba(255,60,60,0.1)', border: '1px solid rgba(255,60,60,0.3)', borderRadius: '10px', padding: '10px 14px' }}>
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--sos-err)' }}>⚠️ {gpsError}</p>
            </div>
          )}

          {/* Send the location to anyone: works signed out and with no saved contacts. */}
          {(gpsState === 'ready' || (gpsState === 'error' && sosTrigger)) && (
            <div data-testid="share-anyone" style={{ display: 'flex', gap: '8px', justifyContent: 'center', marginTop: '12px', flexWrap: 'wrap' }}>
              <a href={shareLinks(location).whatsapp} target="_blank" rel="noopener noreferrer"
                style={{ padding: '10px 14px', borderRadius: '10px', background: '#16a34a', color: '#fff', fontSize: '13px', fontWeight: 600, textDecoration: 'none' }}>
                Send location on WhatsApp
              </a>
              <a href={shareLinks(location).sms}
                style={{ padding: '10px 14px', borderRadius: '10px', background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: '13px', fontWeight: 600, textDecoration: 'none' }}>
                Send location by SMS
              </a>
            </div>
          )}

          {/* Manual location button */}
          {gpsState === 'idle' && (
            <button
              onClick={getLocation}
              style={{
                marginTop: '12px', padding: '9px 20px',
                background: 'var(--surface)', border: '1px solid var(--border)',
                borderRadius: '8px', color: 'var(--text)', fontSize: '13px',
                cursor: 'pointer'
              }}
            >
              📍 Get my location
            </button>
          )}
          {(gpsState === 'ready' || gpsState === 'error') && (
            <button
              onClick={getLocation}
              style={{
                marginTop: '10px', padding: '7px 16px',
                background: 'transparent', border: '1px solid var(--border)',
                borderRadius: '8px', color: 'var(--text-muted)', fontSize: '12px',
                cursor: 'pointer'
              }}
            >
              🔄 Refresh location
            </button>
          )}
        </div>
      </div>
      {/* In the app: offer to put SOS in the phone's quick settings (below the SOS button, never above it) */}
      <SosTileCard />
      {/* CONTACTS LIST */}
      <div style={{ padding: '8px 16px' }}>
        {/* Section: Primary */}
        {primaryContacts.length > 0 && (
          <div style={{ marginBottom: '4px' }}>
            <p style={{ margin: '12px 0 8px', fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.8px' }}>
              ★ Primary Contact
            </p>
            {primaryContacts.map(c => (
              <ContactCard
                key={c.id}
                contact={c}
                location={location}
                sentTo={sentTo}
                onEdit={() => openEdit(c)}
                onDelete={() => deleteContact(c.id)}
                onWhatsApp={() => shareViaWhatsApp(c)}
                onSMS={() => shareViaSMS(c)}
                isPrimary
              />
            ))}
          </div>
        )}

        {/* Section: Others */}
        {otherContacts.length > 0 && (
          <div>
            <p style={{ margin: '12px 0 8px', fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.8px' }}>
              Other Contacts
            </p>
            {otherContacts.map(c => (
              <ContactCard
                key={c.id}
                contact={c}
                location={location}
                sentTo={sentTo}
                onEdit={() => openEdit(c)}
                onDelete={() => deleteContact(c.id)}
                onWhatsApp={() => shareViaWhatsApp(c)}
                onSMS={() => shareViaSMS(c)}
              />
            ))}
          </div>
        )}

        {signedOut && (
          <div data-testid="signed-out-contacts" style={{
            textAlign: 'center', padding: '24px 20px',
            background: 'var(--surface)', border: '1px dashed var(--border)',
            borderRadius: '16px', marginTop: '16px'
          }}>
            <p style={{ margin: '0 0 6px', fontSize: '14px', color: 'var(--text)', fontWeight: 500 }}>You are not signed in</p>
            <p style={{ margin: '0 0 12px', fontSize: '12px', color: 'var(--text-muted)' }}>SOS, the call to {EMERGENCY_NUMBER} and sharing your location work without signing in. Sign in to save emergency contacts.</p>
            <a href="/login" style={{ fontSize: '13px', color: 'var(--sos-link)' }}>Sign in</a>
          </div>
        )}

        {!signedOut && !loading && contacts.length === 0 && (
          <div style={{
            textAlign: 'center', padding: '40px 20px',
            background: 'var(--surface)', border: '1px dashed var(--border)',
            borderRadius: '16px', marginTop: '16px'
          }}>
            <div style={{ fontSize: '40px', marginBottom: '12px' }}>👤</div>
            <p style={{ margin: '0 0 6px', fontSize: '15px', color: 'var(--text)', fontWeight: 500 }}>No emergency contacts yet</p>
            <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>Add trusted people who can help in emergencies</p>
          </div>
        )}

        {loading && (
          <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)', fontSize: '13px' }}>
            Loading contacts...
          </div>
        )}
      </div>

      {/* ADD BUTTON (saved contacts need an account) */}
      {!signedOut && <div style={{ padding: '12px 16px' }}>
        <button
          onClick={openAdd}
          style={{
            width: '100%', padding: '14px',
            background: 'linear-gradient(135deg, var(--surface) 0%, var(--surface-hover) 100%)',
            border: '1px dashed var(--border)',
            borderRadius: '12px', color: 'var(--text)',
            fontSize: '14px', cursor: 'pointer', fontFamily: 'inherit',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px'
          }}
        >
          <span style={{ fontSize: '18px' }}>+</span> Add Emergency Contact
        </button>
      </div>}

      {/* FORM MODAL */}
      {showForm && (
        <div
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)',
            display: 'flex', alignItems: 'flex-end', zIndex: 100
          }}
          onClick={(e) => { if (e.target === e.currentTarget) setShowForm(false); }}
          >
          <div style={{
            background: 'var(--surface)', borderRadius: '20px 20px 0 0',
            padding: '20px 20px 36px', width: '100%', maxWidth: '480px', margin: '0 auto',
            border: '1px solid var(--border)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: 'var(--text)' }}>
                {editContact ? 'Edit Contact' : 'Add Emergency Contact'}
              </h3>
              <button onClick={() => setShowForm(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: '20px', cursor: 'pointer', padding: '4px' }}>✕</button>
            </div>

            {/* Name */}
            <label style={{ display: 'block', marginBottom: '14px' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Full Name</span>
              <input
                type="text"
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Ramesh Kumar"
                style={{
                  display: 'block', width: '100%', marginTop: '6px', padding: '11px 12px',
                  background: 'var(--surface)', border: '1px solid var(--border)',
                  borderRadius: '10px', color: 'var(--text)', fontSize: '14px', fontFamily: 'inherit',
                  outline: 'none', boxSizing: 'border-box'
                }}
              />
            </label>

            {/* Phone */}
            <label style={{ display: 'block', marginBottom: '14px' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Phone Number</span>
              <input
                type="tel"
                value={form.phone}
                onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                placeholder="+91 9876543210"
                style={{
                  display: 'block', width: '100%', marginTop: '6px', padding: '11px 12px',
                  background: 'var(--surface)', border: '1px solid var(--border)',
                  borderRadius: '10px', color: 'var(--text)', fontSize: '14px', fontFamily: 'inherit',
                  outline: 'none', boxSizing: 'border-box'
                }}
              />
            </label>

            {/* Relation */}
            <label style={{ display: 'block', marginBottom: '14px' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Relation</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                {RELATIONS.map(r => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setForm(f => ({ ...f, relation: r }))}
                    style={{
                      padding: '6px 12px', borderRadius: '20px', fontSize: '12px',
                      background: form.relation === r ? 'rgba(255,80,80,0.2)' : 'var(--surface)',
                      border: form.relation === r ? '1px solid rgba(255,80,80,0.5)' : '1px solid var(--border)',
                      color: form.relation === r ? 'var(--sos-err)' : 'var(--text-muted)',
                      cursor: 'pointer', fontFamily: 'inherit'
                    }}
                  >
                    {RELATION_ICONS[r]} {r}
                  </button>
                ))}
              </div>
            </label>

            {/* Primary toggle */}
            <label style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '20px', cursor: 'pointer' }}>
              <div
                onClick={() => setForm(f => ({ ...f, is_primary: !f.is_primary }))}
                style={{
                  width: '42px', height: '24px', borderRadius: '12px',
                  background: form.is_primary ? 'rgba(255,80,80,0.7)' : 'var(--surface)',
                  position: 'relative', transition: 'background 0.2s', flexShrink: 0
                }}
              >
                <div style={{
                  position: 'absolute', top: '3px',
                  left: form.is_primary ? '21px' : '3px',
                  width: '18px', height: '18px', borderRadius: '50%',
                  background: '#fff', transition: 'left 0.2s',
                  boxShadow: '0 1px 4px rgba(0,0,0,0.3)'
                }} />
              </div>
              <span style={{ fontSize: '13px', color: 'var(--text)' }}>
                ★ Mark as primary contact
              </span>
            </label>

            {error && (
              <p style={{ margin: '0 0 12px', fontSize: '12px', color: 'var(--sos-err)', background: 'rgba(255,80,80,0.1)', padding: '8px 12px', borderRadius: '8px' }}>
                {error}
              </p>
            )}

            <button
              onClick={saveContact}
              disabled={saving}
              style={{
                width: '100%', padding: '13px',
                background: saving ? 'rgba(255,80,80,0.3)' : 'linear-gradient(135deg, #cc2020, #991010)',
                border: 'none', borderRadius: '12px',
                color: '#fff', fontSize: '14px', fontWeight: 600,
                cursor: saving ? 'not-allowed' : 'pointer', fontFamily: 'inherit'
              }}
            >
              {saving ? 'Saving...' : editContact ? 'Save Changes' : 'Add Contact'}
            </button>
          </div>
        </div>
      )}

      <style>{`
        /* Readable in the light theme (the default) and in dark / AMOLED. */
        :root { --sos-warn: #b45309; --sos-ok: #15803d; --sos-link: #1d4ed8; --sos-err: #b91c1c; --sos-muted: #475569; }
        [data-theme="dark"], [data-theme="amoled"] { --sos-warn: #ffb347; --sos-ok: #4ade80; --sos-link: #60a5fa; --sos-err: #ff8080; --sos-muted: var(--text-muted); }
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        * { -webkit-tap-highlight-color: transparent; }
        input::placeholder { color: var(--text-muted); }
        input:focus { border-color: rgba(255,80,80,0.4) !important; box-shadow: 0 0 0 3px rgba(255,60,60,0.1); }
      `}</style>
    </div>
    </>
  );
}

function ContactCard({ contact, location, sentTo, onEdit, onDelete, onWhatsApp, onSMS, isPrimary }) {
  const alreadySent = sentTo.includes(contact.id);

  return (
    <div style={{
      background: isPrimary
        ? 'linear-gradient(135deg, rgba(220,30,30,0.12) 0%, rgba(180,20,20,0.06) 100%)'
        : 'var(--surface)',
      border: isPrimary ? '1px solid rgba(255,80,80,0.25)' : '1px solid var(--border)',
      borderRadius: '14px',
      padding: '14px',
      marginBottom: '10px'
    }}>
      {/* Top row */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '10px' }}>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <div style={{
            width: '40px', height: '40px', borderRadius: '50%',
            background: isPrimary ? 'rgba(255,80,80,0.2)' : 'var(--surface)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '18px', flexShrink: 0
          }}>
            {RELATION_ICONS[contact.relation] || '👤'}
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text)' }}>{contact.name}</span>
              {isPrimary && <span style={{ fontSize: '10px', color: 'var(--sos-err)', background: 'rgba(255,80,80,0.15)', padding: '2px 6px', borderRadius: '10px', letterSpacing: '0.3px' }}>PRIMARY</span>}
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '1px' }}>
              {contact.relation} · {contact.phone}
            </div>
          </div>
        </div>
        {/* Edit / Delete */}
        <div style={{ display: 'flex', gap: '4px' }}>
          <button onClick={onEdit} style={{ background: 'var(--surface)', border: 'none', borderRadius: '8px', padding: '6px 10px', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '12px' }}>
            ✏️
          </button>
          <button onClick={onDelete} style={{ background: 'rgba(255,60,60,0.08)', border: 'none', borderRadius: '8px', padding: '6px 10px', color: 'rgba(255,80,80,0.6)', cursor: 'pointer', fontSize: '12px' }}>
            🗑️
          </button>
        </div>
      </div>

      {/* Share buttons — only show when location is ready */}
      {location && (
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            onClick={onWhatsApp}
            style={{
              flex: 1, padding: '9px 12px',
              background: alreadySent ? 'rgba(37,211,102,0.08)' : 'rgba(37,211,102,0.15)',
              border: `1px solid ${alreadySent ? 'rgba(37,211,102,0.2)' : 'rgba(37,211,102,0.35)'}`,
              borderRadius: '10px', color: alreadySent ? 'rgba(37,211,102,0.5)' : '#25d366',
              fontSize: '12px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px'
            }}
          >
            <span>📱</span> {alreadySent ? 'Sent via WhatsApp ✓' : 'Send via WhatsApp'}
          </button>
          <button
            onClick={onSMS}
            style={{
              padding: '9px 14px',
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: '10px', color: 'var(--text-muted)',
              fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit'
            }}
          >
            💬 SMS
          </button>
        </div>
      )}

      {/* If no location yet, show call button */}
      {!location && (
        <a
          href={`tel:${contact.phone}`}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
            padding: '9px', background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '10px', color: 'var(--text-muted)',
            fontSize: '12px', textDecoration: 'none', fontWeight: 500
          }}
        >
          📞 Call {contact.name.split(' ')[0]}
        </a>
      )}
    </div>
  );
}
