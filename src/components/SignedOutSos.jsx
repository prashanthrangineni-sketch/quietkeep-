// src/components/SignedOutSos.jsx — the SOS button on the signed-out screens
// (home page, Personal and Business sign-in).
//
// SAFETY RULE: help never sits behind a sign-in. On the signed release build
// the signed-out app showed only "Sign in" (the home page hides its other
// links on a phone), so there was no way to SOS without an account. This
// button is always on screen, bottom left, and opens the Emergency screen:
// SOS countdown, call 112 and share location, none of which needs an account
// or a fingerprint.
//
// A plain link with no JavaScript, so it is in the HTML the server sends and
// works before the page has finished loading (scripts/check-home-html.mjs
// checks it is there).
export default function SignedOutSos() {
  return (
    <>
    {/* Room at the end of the page, so the button never hides the last thing on it. */}
    <div aria-hidden="true" style={{ height: 84 }} />
    <a
      href="/emergency"
      data-testid="signed-out-sos"
      aria-label="SOS emergency help, no sign-in needed"
      style={{
        position: 'fixed',
        left: 16,
        bottom: 'calc(16px + env(safe-area-inset-bottom, 0px))',
        zIndex: 9000,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        minHeight: 52,
        padding: '0 20px',
        borderRadius: 999,
        background: '#dc2626',
        color: '#fff',
        fontWeight: 800,
        fontSize: 17,
        letterSpacing: 0.5,
        textDecoration: 'none',
        boxShadow: '0 6px 20px rgba(220,38,38,.45)',
      }}
    >
      <span aria-hidden="true">🆘</span> SOS
    </a>
    </>
  );
}
