// src/lib/lock-layout.js
// The app lock's layout, as a plain function so a test can check it.
//
// React keeps a component mounted only while it stays the same element type
// in the same place. The app (children) must stay mounted while the lock
// screen is up - unmounting it stops the Ride crash watch and Drive's ride
// guard and cancels a crash countdown - so the app is ALWAYS the first child,
// in the same <div>, whether it is shown or hidden under the lock screen.
// Before it has been shown once (cold start, locked) it is not mounted at all.
//
// React's createElement and Fragment are passed in, so this file imports
// nothing and the unit tests run without node_modules.
export function lockLayout({ createElement, Fragment }, { children, screen = null, shownOnce = false }) {
  const hide = !!screen;
  const app = shownOnce
    ? createElement('div', {
        'data-testid': 'app-under-lock',
        hidden: hide,
        inert: hide ? '' : undefined,
        'aria-hidden': hide ? 'true' : undefined,
        style: hide ? undefined : { display: 'contents' },
      }, children)
    : null;
  return createElement(Fragment, null, app, screen);
}
