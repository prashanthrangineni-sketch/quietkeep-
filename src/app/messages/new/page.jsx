'use client';
/**
 * src/app/messages/new/page.jsx
 *
 * Find & Connect — type someone's exact email or @handle and send a
 * connection request. Nobody's profile is shown before they accept.
 */
import { useAuth } from '@/lib/context/auth';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import NavbarClient from '@/components/NavbarClient';
import { apiPost } from '@/lib/safeFetch';
import { connectPayloadFromQuery } from '@/lib/qk-connect-lookup';

const G = '#6366f1';

export default function NewMessagePage() {
  const router = useRouter();
  const { user, accessToken, loading: authLoading } = useAuth();
  const [query, setQuery] = useState('');
  const [sending, setSending] = useState(false);
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.replace('/login'); return; }
  }, [authLoading, user]);

  // Sends the request straight away. The other person's name and details are never shown
  // to you before they accept: the privacy rules keep every profile private, and the server
  // only checks that an account with exactly this email or @handle exists.
  async function sendRequest() {
    const payload = connectPayloadFromQuery(query);
    if (!payload) return;
    setSending(true);
    setError('');
    setSuccess('');

    const { error: err } = await apiPost('/api/qk-connect/request', payload, accessToken);
    setSending(false);

    if (err) {
      if (err.includes('already exists')) {
        setError('You are already connected, or a request is already waiting.');
      } else if (err.includes('not found')) {
        setError('No QuietKeep account has that email or @handle. Check the spelling.');
      } else if (err.includes('yourself')) {
        setError('That is your own account.');
      } else {
        setError(err);
      }
      return;
    }

    setSuccess('Request sent! They will see it in their Messages.');
    setQuery('');
  }

  // ── Styles ──
  const inp = {
    width: '100%', background: 'var(--surface)', border: '1px solid var(--border)',
    borderRadius: 10, padding: '10px 14px', color: 'var(--text)',
    fontSize: 14, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box',
  };

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)', color: 'var(--text)', fontFamily: 'system-ui,sans-serif' }}>
      <NavbarClient />
      <div style={{ maxWidth: 540, margin: '0 auto', padding: '5rem 16px 6rem', paddingBottom: 100 }}>
        {/* Back + Header */}
        <button
          onClick={() => router.push('/messages')}
          style={{
            background: 'none', border: 'none', color: '#a5b4fc',
            fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
            padding: 0, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 4,
          }}
        >
          &larr; Back to Messages
        </button>
        <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 4 }}>Find & Connect</h1>
        <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 20 }}>
          Type their email or @handle to send a connection request.
        </p>

        {/* Search */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <input
            style={{ ...inp, flex: 1 }}
            placeholder="Email or @handle"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && sendRequest()}
          />
          <button
            onClick={sendRequest}
            disabled={sending || !query.trim()}
            style={{
              padding: '0 18px', borderRadius: 10, border: 'none',
              background: query.trim() ? G : 'var(--surface-hover)',
              color: query.trim() ? '#fff' : '#475569',
              fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
              opacity: sending ? 0.7 : 1,
            }}
          >
            {sending ? '...' : 'Send request'}
          </button>
        </div>

        {/* Error / Success */}
        {error && (
          <div style={{
            padding: '10px 14px', borderRadius: 10, marginBottom: 12,
            background: 'rgba(248,113,113,0.1)', border: '1px solid rgba(248,113,113,0.2)',
            color: '#f87171', fontSize: 13,
          }}>
            {error}
          </div>
        )}
        {success && (
          <div style={{
            padding: '10px 14px', borderRadius: 10, marginBottom: 12,
            background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.2)',
            color: '#6ee7b7', fontSize: 13, fontWeight: 600,
          }}>
            {success}
          </div>
        )}

      </div>
    </div>
  );
}
