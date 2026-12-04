// src/lib/qk-connect-lookup.js
// Find & Connect: turn what the person typed into the other person's account id.
//
// The look-up runs in the database (find_connect_user, migration 20261204130000):
// exact email or exact @handle in, that account's id out - nothing else about them.
// It replaced a direct read of "profiles" that the privacy rules block (every
// request said "User not found").

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** What was typed -> { email } or { handle } or null. Pure. */
export function connectTarget({ receiver_email, receiver_handle } = {}) {
  const email = typeof receiver_email === 'string' ? receiver_email.trim().toLowerCase() : '';
  if (email) return EMAIL_RE.test(email) && email.length <= 254 ? { email } : null;
  const handle = typeof receiver_handle === 'string' ? receiver_handle.trim().replace(/^@+/, '').toLowerCase() : '';
  if (handle) return handle.length <= 64 && !/\s/.test(handle) ? { handle } : null;
  return null;
}

/** Search box text -> the request body the route takes. Pure. */
export function connectPayloadFromQuery(query) {
  const q = String(query || '').trim();
  if (!q) return null;
  return q.includes('@') && !q.startsWith('@') ? { receiver_email: q } : { receiver_handle: q };
}

/**
 * Looks the person up as the signed-in caller. Returns { id } (found), { id: null }
 * (no such account) or { error } (the look-up itself failed).
 */
export async function findConnectUser(supabase, target) {
  if (!target) return { id: null };
  const { data, error } = await supabase.rpc('find_connect_user', {
    p_email: target.email || null,
    p_handle: target.handle || null,
  });
  if (error) return { error };
  return { id: typeof data === 'string' && data ? data : null };
}
