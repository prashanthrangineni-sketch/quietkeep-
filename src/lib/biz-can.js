// src/lib/biz-can.js
// What a Business screen may offer, from the answer of /api/business/permissions.
//
// Until 10 Dec 2026 each screen had its own copy of this check, and every copy
// allowed EVERYTHING whenever the permissions were empty or had not loaded:
// a cashier saw owner-only buttons whenever that call failed. Now nothing is
// allowed until a real answer arrives (null = not loaded yet, {} = nothing).
// The server still checks every action; this only decides what is shown.

export function canFrom(permissions) {
  return (resource, action) =>
    !!permissions && permissions?.[resource]?.[action] === true;
}

// Loads the permissions once; always resolves, so a screen can await it
// before acting instead of guessing. It resolves to null when the call failed
// (nothing is allowed, and the screen can say it could not check), and to {}
// when the answer really is "nothing".
export async function loadBizPermissions(apiGet, accessToken) {
  try {
    const { data, error } = await apiGet('/api/business/permissions', accessToken);
    if (error) return null;
    return data && data.permissions && typeof data.permissions === 'object' ? data.permissions : {};
  } catch {
    return null;
  }
}
