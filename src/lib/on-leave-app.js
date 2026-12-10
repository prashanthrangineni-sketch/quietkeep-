// src/lib/on-leave-app.js
// Calls `onLeave` once each time the person leaves the app: the page is hidden
// (browser, or the Android WebView pausing) or the native app goes to the
// background (@capacitor/app). Both are used because either may arrive first
// or alone, depending on the phone. Returns a function that stops listening.
//
// Used by Drive's 4-second "Calling …" countdown: a call that was still
// counting down when the person left must not fire later, behind the app lock
// (which comes up on return after 5+ minutes away and hides the Cancel button).
export function onLeaveApp(onLeave, { doc = typeof document !== 'undefined' ? document : null, loadApp } = {}) {
  let stopped = false;
  let appHandle = null;

  const onVis = () => { if (!stopped && doc && doc.visibilityState === 'hidden') onLeave(); };
  if (doc && doc.addEventListener) doc.addEventListener('visibilitychange', onVis);

  const load = loadApp || (() => import('@capacitor/app').then((m) => m.App));
  Promise.resolve()
    .then(load)
    .then((App) => {
      if (!App || !App.addListener) return null;
      return App.addListener('appStateChange', ({ isActive }) => { if (!stopped && !isActive) onLeave(); });
    })
    .then((h) => { appHandle = h; if (stopped && h && h.remove) h.remove(); })
    .catch(() => { /* not on the phone: visibilitychange alone covers it */ });

  return () => {
    stopped = true;
    if (doc && doc.removeEventListener) doc.removeEventListener('visibilitychange', onVis);
    if (appHandle && appHandle.remove) appHandle.remove();
  };
}
