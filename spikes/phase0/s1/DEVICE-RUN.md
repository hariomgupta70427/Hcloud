# HCloud on your phone — the device run (S1 spike + full app)

**For:** Hariom. **Date written:** 28 Nov 2026.
**Status:** NOTHING HERE HAS RUN ON A PHONE YET. This document is the
checklist for the first real-device run. Every verdict it produces is
unproven until you run it.

**What this is, in plain language:** the app streams your files through a
Service Worker and keeps its one Telegram connection in a worker. Both
are things only a real Android phone can prove — a computer browser
cannot. So there are two small test apps to install on your phone:

1. **The spike app** — a tiny test page, no sign-in, no Telegram. It
   answers four questions (Q1–Q4 below) in about 30 seconds.
2. **The real HCloud app** (debug APK) — the actual app, where you sign
   in and open a real file, set a PIN, move a file to Trash, and kill an
   upload halfway to prove it resumes.

Run the spike first. Then run the real app on the same phone. Send back
what §6 asks for. That is the whole job — about 15 minutes.

**What this is NOT:** not a Play Store install, not a release, not a
promise that Android works. If the spike fails, the plan changes to a
different streaming route (see §7) — it does not mean the project is
dead, and it does not mean switching to Flutter.

---

## 0. The two APK files (ready — built 28 Nov 2026 on this VM)

| APK | File | Size | SHA-256 |
|---|---|---|---|
| Spike APK (scratch test app, `com.hcloud.spike`) | `hcloud-spike-builds/s1-scratch/android/app/build/outputs/apk/debug/app-debug.apk` | 4,171,688 bytes | `45dd9475fee213f85871706a8464a53b03666a771dd716b533f7a0a71aeed7a2` |
| Real HCloud debug APK (`com.hcloud.app`) | `hcloud-live/android/app/build/outputs/apk/debug/app-debug.apk` | 7,890,217 bytes | `492bfaeda217807866f09ebdafce8096ce58b40c30908b06e1c83d70e284ac96` |

Both are debug-signed (installs with a tap, or via `adb install -r`). The real APK was rebuilt last (28 Nov ~20:02 IST) from the current code — it contains the native-download, trash-race, back-button and touch-target fixes. If the SHA-256 of the file you receive does not match the table, do not install it — say so.

---

## 1. Phone prep (5 minutes, do once)

**Phone needed:** a real Android phone, Android 8 or newer. Not an
emulator — emulators ship an old WebView and do not reproduce how a
real phone handles the Service Worker.

1. **Update Android System WebView.** Open the Play Store, search
   "Android System WebView", tap Update if it offers one. This matters
   more than anything else: whether the phone has a SharedWorker depends
   on this version.
2. **Write down three things before you install anything:**
   - Phone model (e.g. "Pixel 8", "Galaxy M34") — Settings → About phone.
   - Android version — Settings → About phone → Android version.
   - Android System WebView version — open **Chrome** on the phone,
     type `chrome://version` in the address bar, and copy the line that
     starts with the version number (it looks like
     `148.0.1234.56` or similar). The spike page also prints it in its
     `env` row, so if you forget, the results JSON has it.
3. **Turn on USB debugging** (only needed if you install from your
   computer — see §2): Settings → About phone → tap "Build number"
   7 times until it says you are a developer, then Settings →
   Developer options → turn on **USB debugging**. Plug the phone into
   your computer with a cable and tap **Allow** when it asks about the
   computer's fingerprint.
4. **Check `adb` works on your computer** (the tool that installs APKs
   from a computer). In a terminal:

   ```sh
   adb devices
   ```

   You should see your phone listed as `device`. If it says
   `unauthorized`, unplug, plug back in, and tap Allow on the phone.
   If `adb` is not found, install Android platform-tools first
   (Android Studio, or the standalone platform-tools zip from Google)
   — do not install anything else for this run.

---

## 2. Installing the APKs

From your computer, with the phone plugged in and `adb devices`
showing it:

```sh
adb install -r app-debug.apk
```

Both files are named `app-debug.apk` — the spike one lives in the `s1-scratch` folder, the real HCloud one in the `hcloud-live` folder. Install them one at a time from their own folders (or rename the spike copy to `app-debug-spike.apk` after downloading so they don't overwrite each other).

(`-r` just means "replace if already installed" — safe to re-run.)

- If your phone asks "Allow installing from this source?" or shows an
  "Install unknown apps" prompt, allow it for this install only. These
  are debug builds signed with a debug key, not Play Store builds —
  that is expected, and it is why we install by cable instead of the
  Store.
- **Do not uninstall the HCloud web app or sign out of anything on
  your computer.** The phone is a second device; signing in there does
  not touch your computer session or your Telegram account.

---

## 3. Running the spike (the 30-second test)

1. Open the **S1 Spike** app on the phone (app id `com.hcloud.spike`,
   it opens straight onto the test page).
2. **It starts by itself.** Wait until the page says **"Run complete."**
   — about 20–30 seconds. Do not tap anything while it runs.
3. **If a red button appears saying "Reload & resume (Service Worker
   registered but not controlling yet)":** tap it. That is itself a
   finding — it means the Service Worker registered but was not yet
   controlling the first load. The run resumes automatically after the
   reload. **Write down whether this button appeared** (yes/no) — it
   is one of the things to send back (§6).
4. Read the **"Per-question verdicts"** table at the top, then the
   per-test table underneath for the evidence.
5. Tap **"Copy results JSON"**. If it says "Copied.", paste it into a
   message to send back. If it says "Copy failed — select the JSON
   below", tap **"Download results JSON"** instead and send the
   downloaded file. (Second opinion, optional: on your computer, open
   desktop Chrome → `chrome://inspect` → the phone's WebView →
   Console, and filter for `[s1-spike]`.)

### What the spike is actually testing

| Question | What it means in plain language |
|---|---|
| **Q1 — Service Worker + Range streaming** | Can the app's Service Worker register, intercept a video's byte-range requests, and serve the right bytes? Tests: `sw-register`, `sw-controller`, seven `range-*` fetches (byte-exact), `video-metadata`, `video-seek`. |
| **Q2 — SharedWorker** | Does this phone's WebView have a SharedWorker? Informational only — it picks which worker mode the real app uses, it does not pass or fail the whole test. |
| **Q3 — Dedicated-Worker fallback** | If there is no SharedWorker, can a plain dedicated Worker do the job instead (ping/pong, IndexedDB inside the worker, 1 MiB moved in chunks, byte-exact)? This is the path the real app will actually take on most phones. |
| **Q4 — Bridge survival** | After the Service Worker is running and streams have played, can the app still call a real native plugin (`App.getInfo()`)? Tests: `bridge-plugin-pre` (before the worker) and `bridge-plugin-post` (after). If pre passes and post fails, the Service Worker killed the bridge — that is exactly what this test exists to catch. |

### Manual checks (2 minutes, by hand — the page cannot do these)

1. **Background / foreground:** with the spike page open, press Home,
   wait 10 seconds, come back to the app, tap **"Re-run bridge +
   asset checks"**. Bridge + asset fetch must still PASS. (Android
   may kill the Service Worker while the app is in the background;
   this shows whether it comes back.)
2. **Cold start:** force-stop the app (Settings → Apps → S1 Spike →
   Force stop), relaunch it, and confirm the run still completes —
   and note whether the reload button appears on this second launch.
3. **Video:** watch the `<video>` element on the page — it should
   show the test pattern and actually play when you press play. A
   PASS row with a black frame is worth reporting as a visual anomaly.

---

## 4. Full-app follow-up on the same phone

Do this after the spike, in the **real HCloud app** (`com.hcloud.app`).
Use a real file you already have in your drive — a small video is
best, because it exercises seeking.

1. **Sign in via QR.** Open the app, tap sign-in, and scan the QR
   code with Telegram on the phone (or enter the code Telegram sends
   you). **This signs the phone in as a separate device.** Your
   Telegram account is unaffected, your computer session stays as it
   is, and nothing is copied from the web session — the phone gets its
   own session key, exactly like Telegram on a second phone.
2. **First stream after a cold start — watch for the 4-second timeout.**
   Force-stop the app, relaunch it, and immediately open a real file.
   The app gives the page **4 seconds** to answer the first stream
   request while it spins up the Telegram client. On a phone on a slow
   connection, that first stream can take longer than 4 seconds and
   show up as a `page-timeout` error (the file will not play, or will
   fail with a stream error). Note: did the first file open cleanly,
   or did it fail the first time and work on a retry? If it failed,
   that is the one finding this step exists to catch — the fix is a
   longer timeout for the first request, not a new streaming design.
3. **Real video plays and seeks.** Open a real video, press play, drag
   the seek bar to the middle and then near the end. It should resume
   playing within a couple of seconds at each position — not restart
   from the beginning, and not sit buffering for a long time.
4. **PIN lock (Settings → Session lock).** Open Settings → Session
   lock → set a PIN. Then reload/restart the app: it should ask for
   the PIN. Enter a **wrong** PIN — it must refuse. Enter the **right**
   PIN — it must unlock. Then remove the PIN again if you do not want
   it on (your call; the test is only that set → wrong fails → right
   unlocks).
5. **Trash and restore.** Open a file's menu (⋯) → Move to Trash.
   Confirm the dialogue, check the file disappears from every view at
   once, then go to Trash and restore it. It must come back.
6. **Upload resumes after a kill.** Start uploading a file (a photo or
   a video of a few MB — anything you do not mind re-uploading), and
   **force-stop the app halfway through the upload** (swipe it away is
   not enough — use Settings → Apps → HCloud → Force stop, or
   `adb shell am force-stop com.hcloud.app`). Reopen the app: the
   upload must resume from where it stopped, not restart from zero
   and not vanish. (The app records every acknowledged chunk, so a
   killed upload loses nothing it already sent — this step proves that
   on a real phone.)
7. **If a blocked card appears:** if tapping a file shows a card saying
   "This browser cannot open your files" or "The part of HCloud that
   fetches your files has not started yet", **do not dismiss it and
   move on — that is a finding.** Screenshot it and send it back with
   the rest. In the real app that card should not appear at all: the
   app is a single-window native shell, so it is allowed to use a
   dedicated Worker even without a SharedWorker. If the card appears,
   it means the app failed to detect that it is running inside
   Capacitor — which is itself a bug to fix, not a "your phone is too
   old" answer.

---

## 5. What to send back

Send all of this in one message:

1. **The spike results JSON** (copied or downloaded in §3, step 5).
2. **Phone model** + **Android version** + **Android System WebView
   version** (from §1, step 2).
3. **Whether the reload button appeared** — on the first spike run,
   and on the cold-start relaunch (yes/no for each).
4. **Manual checks:** background/foreground re-run PASS or FAIL;
   cold-start run completed yes/no; video visibly played yes/no.
5. **Full-app results, one line each:** sign-in worked (QR) yes/no;
   first stream after cold start clean or page-timeout; video played
   and sought yes/no; PIN set → wrong PIN refused → right PIN
   unlocked yes/no; Trash → restore worked yes/no; upload resumed
   after force-stop yes/no (and roughly how far it had got before the
   kill).
6. **Anything unexpected** — a blocked card, a black video frame, a
   crash, anything that looked wrong even if a test row said PASS.
   Screenshots help more than descriptions.

---

## 6. Pass criteria (verbatim — what counts as a pass)

**Overall S1 PASS = Q1 PASS and Q3 PASS and Q4 PASS.**
Q2 is informational: it decides *which* worker mode the app uses, not
whether Capacitor works.

- **Q1 PASS:** `sw-register` + `sw-controller` PASS, all seven
  `range-*` PASS (byte-exact), `video-metadata` + `video-seek` PASS.
  If `sw-controller` needed the reload button, note it:
  PASS-with-reload is still a pass for the mechanism, but the real
  app must handle first-load control.
- **Q2:** `shared-ping` + `shared-idb` PASS means the WebView has a
  usable SharedWorker (unexpected before WebView 148, expected on
  WebView ≥ 148 if Google shipped it there — record the version
  either way). FAIL here is the *expected* result on most devices
  today and does **not** fail S1 by itself: it routes the app to Q3.
- **Q3 PASS:** all three `dedicated-*` PASS. This is the path the
  real app will actually take on most phones, so this is the
  load-bearing result. Any FAIL here is an S1 FAIL.
- **Q4 PASS:** `bridge-plugin-pre` PASS **and** `bridge-plugin-post`
  PASS. If pre passes and post fails, the Service Worker killed the
  bridge — that is the exact failure `resolveServiceWorkerRequests`
  exists to prevent, and S1 FAILS.

**Full-app follow-up PASS (Phase 2 exit criteria, PLAN.md §3):** APK
installs on the real phone, sign-in works (QR), files list / stream /
upload, transfers resume after the app is killed, and the app passes
the "would the user lose anything by deleting it?" test with a
straight face. (Play Store submission is a separate step — $25 fee
decision, 14-day closed test with ≥ 12 testers, reviewer credentials —
not bundled into this run.)

---

## 7. What happens if something fails

- **If Q1 or Q4 fails:** do **not** re-run hoping it was a flake, and
  do **not** switch stacks. Send back the failing rows verbatim plus
  the WebView version. The next step is a **native loopback range
  server** — a tiny HTTP server inside the app on `127.0.0.1` that
  serves the same byte ranges to the player instead of the Service
  Worker. Same stack, same engine, only the Service Worker hop is
  replaced. That needs a half-day prototype first, and the plan is
  re-discussed with Hariom before a single platform is built
  (PLAN.md exit criteria).
- **If Q3 fails:** that is an S1 FAIL too, and more serious — no
  working dedicated Worker means no Telegram client at all on
  Android. Same rule: send the failing rows + WebView version, do not
  re-run, do not switch stacks. The fallback discussion happens with
  Hariom.
- **If Q2 fails:** nothing happens. That is the expected result on
  most phones today; the app takes the Q3 dedicated-Worker path.
- **If the first stream after a cold start times out (§4, step 2):**
  that is a timeout fix (longer first-request timeout or a warm-up),
  not a streaming-architecture failure. Report it exactly as seen.
- **If the blocked card appears in the real app (§4, step 7):** that
  is a detection bug, not a phone problem. Screenshot it and send it
  back.

---

## 8. Reference (where each fact above comes from)

- Spike design, verdicts, fallback design: `spikes/phase0/s1/S1-REPORT.md`
  (§5.5 cold-start page-timeout risk, §7 fallback design, §8 device
  checklist, §9 pass criteria).
- Spike build / install / run instructions: `spikes/phase0/s1/README.md`
  (Options A/B, §4 manual checks, §5 pass criteria).
- Phase 2 exit criteria: `~/workspace/hcloud-platform/PLAN.md` §3.
- Worker-mode decision: `packages/core/src/workerSupport.ts`
  (`pickWorkerMode` — shared if available, else dedicated only in a
  single-window shell, else unsupported) and
  `src/lib/mtprotoPort.ts` (`isSingleWindowShell` detects Capacitor via
  `window.Capacitor.isNativePlatform()`; `supportsMtprotoWorker()`).
- Blocked-card wording: `src/pages/filesView.ts` (`streamGate` — four
  stages: `worker-unsupported`, `sw-unsupported`,
  `sw-not-controlling`, `sw-foreign-worker`; the card renders in
  `src/pages/FilesPage.tsx` as a `role="alert"` notice, with a
  "Reload and try again" button when `reloadFixes` is true).
- Cold-start timeout: `public/hcloud-sw.js` gives the page 4 s
  (`REQUEST_TIMEOUT_MS = 4000`) to answer with the head; the page
  sends the head only after `getReader()`, which on a cold start
  includes worker spin-up + connect (`src/lib/streamBridge.ts`).
- `capacitor.config.ts` already sets
  `android.resolveServiceWorkerRequests: true` explicitly (S1-REPORT
  §9 action 1, already done) and `server.androidScheme: 'https'`.
