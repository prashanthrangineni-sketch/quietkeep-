// SOS when QuietKeep is not on screen: Android 10+ silently ignores a plain
// startActivity from the background, so the countdown is also asked for by a
// full-screen notification, and "started" says honestly how it was shown.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const J = 'android/app/src/main/java/com/pranix/quietkeep/'
const read = (p) => readFileSync(new URL('../' + J + p, import.meta.url), 'utf8')
const launcher = read('services/SosLauncher.java')
const plugin = read('plugins/SOSPlugin.java')
const activity = read('activities/SosCountdownActivity.java')
const manifest = readFileSync(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8')

test('the plugin starts SOS through the launcher and reports what really happened', () => {
  const trigger = plugin.slice(plugin.indexOf('public void trigger('), plugin.indexOf('public void requestSmsPermission('))
  assert.match(trigger, /SosLauncher\.launch\(getContext\(\)/)
  assert.match(trigger, /res\.put\("started", r\.started\)/)
  assert.match(trigger, /res\.put\("shown_by", r\.shownBy\)/)
  assert.doesNotMatch(trigger, /res\.put\("started", true\)/)      // no more "started" without knowing
  assert.doesNotMatch(trigger, /getContext\(\)\.startActivity/)    // not the plain background start alone
})

test('off screen, a full-screen notification brings the countdown up', () => {
  const launch = launcher.slice(launcher.indexOf('public static Result launch('), launcher.indexOf('public static void clearNotification('))
  assert.match(launch, /if \(!foreground\) posted = postNotification\(app, i, fullScreen\)/)
  assert.match(launch, /app\.startActivity\(i\)/)               // and directly, for when it is on screen
  assert.match(launch, /FLAG_ACTIVITY_SINGLE_TOP/)
  assert.match(launcher, /setFullScreenIntent\(pi, true\)/)
  assert.match(launcher, /setContentIntent\(pi\)/)              // the banner opens it when tapped
  assert.match(launcher, /CATEGORY_ALARM/)
  assert.match(launcher, /canUseFullScreenIntent\(\)/)          // Android 14 may withhold it
  assert.match(launcher, /areNotificationsEnabled\(\)/)
  assert.match(manifest, /android\.permission\.USE_FULL_SCREEN_INTENT/)
  assert.match(manifest, /android\.permission\.POST_NOTIFICATIONS/)
})

test('"started" is true only when the countdown can actually show', () => {
  const fn = launcher.slice(launcher.indexOf('public static String shownBy('), launcher.indexOf('public static Result launch('))
  // the decision, read from the Java and run here
  const body = fn.slice(fn.indexOf('{') + 1, fn.lastIndexOf('}'))
  const shownBy = new Function('foreground', 'notificationPosted', 'fullScreenAllowed', body)
  assert.equal(shownBy(true, false, false), 'screen')
  assert.equal(shownBy(false, true, true), 'full_screen')
  assert.equal(shownBy(false, true, false), 'banner')
  assert.equal(shownBy(false, false, true), 'none')
  assert.match(launcher, /boolean started = !"none"\.equals\(how\)/)
  assert.match(launcher, /"blocked_in_background"/)
})

test('the countdown screen clears the banner and is never restarted by a second ask', () => {
  assert.match(activity, /SosLauncher\.clearNotification\(this\);\s*\n\s*buildUi\(\)/)
  const onNew = activity.slice(activity.indexOf('protected void onNewIntent('), activity.indexOf('public void onBackPressed('))
  assert.ok(onNew.length > 0)
  assert.doesNotMatch(onNew, /timer|CountDownTimer|start\(\)/)
  assert.match(manifest, /SosCountdownActivity"[\s\S]{0,300}launchMode="singleTop"/)
})

test('the app side treats a refused start as not started (so it can offer 112)', () => {
  const sos = readFileSync(new URL('../src/lib/sos.js', import.meta.url), 'utf8')
  assert.match(sos, /started: !!r\?\.started/)
})

test('a real-Android check starts SOS from the background on the simulated phone', () => {
  const t = readFileSync(new URL('../android/app/src/androidTest/java/com/pranix/quietkeep/SosLauncherTest.java', import.meta.url), 'utf8')
  assert.match(t, /SosLauncher\.launch\(ctx, "test"\)/)
  assert.match(t, /remove\(SosCountdownActivity\.KEY_CONTACTS\)/)   // the test can never send an SMS
  assert.match(t, /a\.finish\(\)/)
})
