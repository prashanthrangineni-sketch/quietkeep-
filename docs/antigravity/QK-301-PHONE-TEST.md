# QK-301 phone test: fingerprint proof (PR #301)

For the laptop agent. Do the steps in order, once each. Do not improvise extra checks.
Phone: Samsung Galaxy A50 / A50s over USB. Evidence folder (make it first):
`C:\PranixEvidence\quietkeep\2026-12-09-qk301\` (called EVID below).

**What this test covers.** The phone app loads its screens and server from quietkeep.com, so
before PR #301 is merged only its *phone half* can be tested: the fingerprint key in the
phone's secure chip. This test runs that part directly and then checks the phone's key and
signature with the server's own checking code. No spoken sentence leads to the fingerprint
step today, so do not try to reach it by voice. No sign-in is needed. Never type or save any
of the founder's passwords or codes (if asked for one, stop and ask him); the only password
here is the throw-away one you invent in step 3.

The founder must be next to the phone for checks 3, 4 and 6 (he touches the fingerprint
sensor). The phone must already have one fingerprint registered.

## Build (one build only; nothing else building on the laptop)

1. Code: branch `feat/server-checked-fingerprint`, code commit `4b918755`. In a folder
   outside OneDrive, either clone it:
   `git clone -b feat/server-checked-fingerprint https://github.com/prashanthrangineni-sketch/quietkeep-.git C:\PranixBuild\qk301`
   or, in an existing clean clone: `git fetch origin`, `git checkout feat/server-checked-fingerprint`,
   `git pull --ff-only`. Then `git diff --stat 4b918755 HEAD` must list nothing except
   `docs/antigravity/QK-301-PHONE-TEST.md`. If it lists anything else, stop and report.
2. In the repo folder: `npm ci`, then `npx cap sync android`.
3. Make a throw-away signing key in `%TEMP%` (not in the repo). The alias must be exactly
   `quietkeep-testing`: in `android/app/build.gradle` that alias is the ONLY switch that
   builds arm64-v8a alone (`abiFilters 'arm64-v8a'`); debug builds have no such switch.
   Pick any password yourself, pass it on the command line, never write it to a file:
   `keytool -genkeypair -keystore "$env:TEMP\qk301-test.jks" -storetype JKS -alias quietkeep-testing -keyalg RSA -keysize 2048 -validity 30 -dname "CN=QuietKeep Testing" -storepass <yours> -keypass <yours>`
   (keytool is in `C:\Program Files\Android\Android Studio\jbr\bin\` if not on PATH.)
4. In `android\`, run once (use the JDK and Android SDK of earlier builds on this laptop):
   `.\gradlew.bat assemblePersonalRelease --no-daemon "-PRELEASE_STORE_FILE=$env:TEMP\qk301-test.jks" "-PRELEASE_STORE_PASSWORD=<yours>" "-PRELEASE_KEY_ALIAS=quietkeep-testing" "-PRELEASE_KEY_PASSWORD=<yours>"`
   The log must contain `QuietKeep phone-test build`. If the build fails, stop and report the
   last 30 lines; do not retry.
5. Check the processor type:
   `tar -tf app\build\outputs\apk\personal\release\app-personal-release.apk | Select-String '^lib/' | % { ($_ -split '/')[1] } | Sort-Object -Unique`
   must print only `arm64-v8a`.

## Phone (take the lock only now)

6. If `C:\PranixEvidence\phone.lock` exists, another agent has the phone: wait. Otherwise
   create it with the text `QK301 <time>`.
7. `adb devices` shows exactly one device. `adb install -r <the apk>`. If it says
   `INSTALL_FAILED_UPDATE_INCOMPATIBLE`: `adb uninstall com.pranix.quietkeep`, install again.
   If the phone shows a Play Protect warning, the founder taps "Install anyway".
8. Open the app: `adb shell monkey -p com.pranix.quietkeep -c android.intent.category.LAUNCHER 1`.
   In Edge open `edge://inspect/#devices`, click **inspect** under the `quietkeep.com` page,
   open **Console**. Paste each command below exactly.
9. Phone screenshot = `adb shell screencap -p /sdcard/qk.png` then
   `adb pull /sdcard/qk.png EVID\<name>.png`. Console result = right-click the result,
   "Copy object", save as `EVID\<name>.txt`. (A black fingerprint-prompt screenshot is
   Android protecting the prompt: note it, carry on.)

## Checks

| # | Do | Pass when | Save |
|---|----|-----------|------|
| 1 | App open after step 8 | QuietKeep screen shows, no crash | `01-app-open.png` |
| 2 | Turn on (make the key). `B` must not be undefined (undefined = this is not the PR's app: FAIL, stop): `B = Capacitor.Plugins.BiometricProof; qk = { before: await B.status(), enrol: await B.enroll() }; qk.after = await B.status(); qk` | `before.available` true (false = no fingerprint registered on the phone: ask the founder to add one); `enrol.publicKey` is long text; `enrol.keyId` is 16 letters/digits; `after.hasKey` true and `after.keyId` = `enrol.keyId` | `02-key.txt` |
| 3 | Right finger: `qk.sign = await B.sign({ challenge: 'qk301-check-1', reason: 'QK301 test' }); qk.sign` then founder touches sensor | Prompt titled "QK301 test" with Cancel; result `success: true`, `signature` long text, `keyId` = check 2 | `03-prompt.png`, `03-signed.txt` |
| 4 | Wrong finger: run `await B.sign({ challenge: 'qk301-check-2', reason: 'QK301 wrong finger' })`; founder touches with a finger NOT registered, at most twice, then the right finger | After wrong finger the prompt stays open saying not recognised, no result yet; after right finger `success: true` | `04-wrong.png`, `04-result.txt` |
| 5 | Cancel: run `await B.sign({ challenge: 'qk301-check-3', reason: 'QK301 cancel' })`; tap **Cancel** | `success: false`, `reason: "cancelled"` | `05-cancel.txt` |
| 6 | Close and reopen: swipe QuietKeep away from Recents, reopen (step 8 command), inspect again, run `B = Capacitor.Plugins.BiometricProof; [await B.status(), await B.sign({ challenge: 'qk301-check-4', reason: 'QK301 reopen' })]`; right finger | `hasKey` true with the SAME keyId as check 2; then `success: true` | `06-reopen.txt` |
| 7 | Server's own check accepts the phone's proof (see below) | lines 7a, 7b, 7c print `true` | `07-server-check.txt` |
| 8 | Server's own check refuses changed text (same run as 7) | line 8 prints `true` | (same file) |

After check 6: delete `C:\PranixEvidence\phone.lock` and `$env:TEMP\qk301-test.jks`.
Leave the test app installed.

**Checks 7 and 8.** Right after check 3 (same Console), run
`copy(JSON.stringify({ publicKey: qk.enrol.publicKey, keyId: qk.enrol.keyId, challenge: 'qk301-check-1', signature: qk.sign.signature }))`
and save the clipboard as `EVID\proof.json` (PowerShell: `Get-Clipboard | Set-Content EVID\proof.json`).
Save this as `EVID\verify.mjs` (outside the repo):

```js
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const [repo, file] = process.argv.slice(2);
const bp = await import(pathToFileURL(path.join(repo, 'src', 'lib', 'biometric-proof.js')).href);
const p = JSON.parse(readFileSync(file, 'utf8'));
const k = bp.parsePublicKey(p.publicKey);
console.log('7a key accepted by server code:', k.ok === true);
console.log('7b key id same as phone:', k.keyId === p.keyId);
console.log('7c signature accepted:', k.ok && bp.verifySignature({ spki: k.spki, challenge: p.challenge, signatureB64: p.signature }));
console.log('8  changed text refused:', k.ok && !bp.verifySignature({ spki: k.spki, challenge: p.challenge + 'x', signatureB64: p.signature }));
```

Run `node EVID\verify.mjs C:\PranixBuild\qk301 EVID\proof.json > EVID\07-server-check.txt`.
(If Node says "Cannot use import statement", add `--experimental-detect-module` after `node`.)
The public key and signature are not secrets.

## Result (copy to `EVID\RESULT.md` and fill in)

Built commit: ______ · APK processor types: ______ · Phone model / Android version: ______

| # | Check | PASS / FAIL | What was seen (one line) |
|---|-------|-------------|--------------------------|
| 1 | App opens | | |
| 2 | Key made (turn on) | | |
| 3 | Right finger signs | | |
| 4 | Wrong finger refused, then right finger | | |
| 5 | Cancel | | |
| 6 | Same key after close and reopen | | |
| 7 | Server code accepts phone key and signature | | |
| 8 | Server code refuses changed text | | |

**Not on the phone in this test** (covered by the 47 checks in `tests/biometric-proof.test.mjs`):
the server refusing a missing, reused, expired or forged proof, and the spoken lines the
person hears then ("Cancelled", "please update the app", "sign in again").
