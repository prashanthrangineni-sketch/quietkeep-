// tests/android-cleanup.test.mjs - Android cleanup, 3 Dec 2026 (items 1.2, 1.3,
// 1.4, 1.5, 1.10, 3.3/3.8). Reads the source; no phone needed. What only a
// phone can prove (assistant picker, notification leaving the shade) is in
// the PR's phone-test list.
import { readFileSync, existsSync } from 'node:fs';

let pass = 0, fail = 0;
function check(name, ok) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); ok ? pass++ : fail++; }
const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const has = (p) => existsSync(new URL(p, root));
// Code only: comments may explain what was removed and why.
const code = (src) => src.replace(/\/\*[^]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/\{\/\*[^]*?\*\/\}/g, '');
const J = 'android/app/src/main/java/com/pranix/quietkeep/';

// 1.2 old Always-On button
const dash = code(read('src/app/dashboard/page.jsx'));
check('1.2 dashboard never starts the old voice service', !/startNativeVoice\(/.test(dash));
check('1.2 dashboard has no Always-On button', !/toggleNativeVoice|Always-On/.test(dash));

// 1.3 boot never opens the microphone
const boot = code(read(J + 'receivers/BootReceiver.java'));
check('1.3 BootReceiver still restores alarms', /ReminderAlarmManager\.restoreAlarms\(context\)/.test(boot));
check('1.3 BootReceiver does not start VoiceService', !/VoiceService|startForegroundService|startService\(/.test(boot));

// 1.4 assistant registration
const man = read('android/app/src/main/AndroidManifest.xml');
const asst = man.slice(man.indexOf('.services.QuietKeepVoiceAssistantService'));
check('1.4 assistant meta-data is android.voice_interaction', /<meta-data\s+android:name="android\.voice_interaction"\s+android:resource="@xml\/voice_interaction_service"/.test(asst));
check('1.4 assistant no longer uses the android.speech label', !/android:name="android\.speech"\s+android:resource="@xml\/voice_interaction_service"/.test(man));
const xml = read('android/app/src/main/res/xml/voice_interaction_service.xml');
check('1.4 XML names a session service', /android:sessionService="com\.pranix\.quietkeep\.services\.QuietKeepVoiceInteractionSessionService"/.test(xml));
check('1.4 XML names a recognition service', /android:recognitionService="com\.pranix\.quietkeep\.services\.QuietKeepRecognitionService"/.test(xml));
for (const cls of ['QuietKeepVoiceInteractionSessionService', 'QuietKeepVoiceInteractionSession', 'QuietKeepRecognitionService']) {
  check('1.4 ' + cls + '.java exists', has(J + 'services/' + cls + '.java'));
}
check('1.4 session service declared with BIND_VOICE_INTERACTION', /android:name="\.services\.QuietKeepVoiceInteractionSessionService"\s+android:permission="android\.permission\.BIND_VOICE_INTERACTION"/.test(man));
check('1.4 recognition service declared with its intent filter', /\.services\.QuietKeepRecognitionService"[^]*?<action android:name="android\.speech\.RecognitionService" \/>/.test(man));
const sess = read(J + 'services/QuietKeepVoiceInteractionSession.java');
check('1.4 invoking the assistant opens the app with the widget\'s talk action', /ACTION_VOICE_MIC_TAP/.test(sess) && /startAssistantActivity\(/.test(sess));
const rec = read(J + 'services/QuietKeepRecognitionService.java');
check('1.4 recognizer hands requests to another app, never itself', /pkg\.equals\(ownPackage\)\) continue/.test(rec));

// 1.5 keep-alive notification goes away
const ka = code(read(J + 'services/KeepAliveService.java'));
check('1.5 KeepAliveService calls stopForeground', /stopForeground\(/.test(ka));
check('1.5 KeepAliveService calls stopSelf on ACTION_STOP', /ACTION_STOP\.equals[^]*?stopSelf\(\)/.test(ka));
check('1.5 KeepAliveService is not sticky', !/START_STICKY/.test(ka));
const main = read(J + 'MainActivity.java');
check('1.5 MainActivity stops it after the page loads', /onPageFinished[^]*?scheduleKeepAliveStop\(\)/.test(main) && /KeepAliveService\.stop\(getApplicationContext\(\)\)/.test(main));
check('1.5 MainActivity stops it when destroyed', /onDestroy\(\) \{[^}]*KeepAliveService\.stop\(/.test(main));

// 1.10 dead code
check('1.10 WakeWordEngine.java deleted', !has(J + 'services/WakeWordEngine.java'));
check('1.10 voiceUnlock.ts deleted', !has('src/lib/voiceUnlock.ts'));
check('1.10 VoiceService no longer references WakeWordEngine', !/WakeWordEngine|wakeWordEngine/.test(code(read(J + 'services/VoiceService.java'))));

// 3.3 / 3.8 Play declarations
const play = read('docs/play-release-declarations.md');
check('3.3 no usage-access justification left to paste', !/UsageStatsManager|queryEvents|app_foreground/.test(play));
check('3.8 microphone row describes AariaListenService', /`FOREGROUND_SERVICE_MICROPHONE` \/ `microphone` \| `AariaListenService`/.test(play));
check('3.8 the old "owned by the voice thread" placeholder is gone', !/Owned by the \*\*voice thread\*\*/.test(play));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
