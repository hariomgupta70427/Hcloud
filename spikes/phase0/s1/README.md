# HCloud S1 spike — Android streaming: build / install / run

**What this is:** a standalone, no-sign-in test page that settles the four
questions in `S1-REPORT.md` on a **real Android phone** (not an emulator —
the plan requires a real device, because emulators ship a stale system
WebView and do not reproduce WebView lifecycle behaviour).

**What it tests:** (Q1) Service Worker registration + Range-fetch
interception + a real `<video>` seeking through the SW bridge; (Q2)
SharedWorker availability; (Q3) dedicated-Worker fallback (ping/pong,
IndexedDB in the worker, 1 MiB chunked transfer); (Q4) Capacitor bridge
survival — a real `App.getInfo()` plugin call before the SW is active and
again after it is controlling the page and streams have run.

**No device was available while this spike was built** (no Android SDK, no
Java, no `ANDROID_HOME` on the build VM — see report §2). Nothing here has
run on a phone yet. Every verdict in the report is therefore UNPROVEN until
someone runs the steps below.

## 0. Prerequisites (parent / device owner)

- A real Android phone, Android 8+ (the app's `minSdk` is 24), with
  **Android System WebView** updated from the Play Store. Before running,
  note the WebView version: in Chrome on the phone, open
  `chrome://version` and copy the line (or read it from the spike's own
  `env` row — it prints the user agent, which contains the Chrome/WebView
  version). The SharedWorker answer depends on this version more than on
  anything else.
- USB debugging on (Settings → Developer options → USB debugging), a USB
  cable, and desktop Chrome for `chrome://inspect` (remote WebView
  debugging). The spike is fully usable on-screen without this, but
  `chrome://inspect` is how you copy the JSON if the on-screen copy button
  misbehaves.
- `adb` on the host (comes with Android Studio / platform-tools).

## 1. Build the APK — Option A (recommended): GitHub Actions, scratch app

No local Android toolchain needed; no repo files touched except one
workflow copy.

1. Copy `android-spike.yml` to `.github/workflows/android-spike.yml`.
2. Push that one file (or run it from the Actions tab → "Android S1 spike"
   → Run workflow). It checks out the repo, assembles the spike bundle
   (`build-spike.sh`), creates a **scratch** Capacitor app
   (`com.hcloud.spike`, Capacitor **8.6.0** — the same version the repo
   pins), sets `android.resolveServiceWorkerRequests: true` explicitly and
   `server.androidScheme: 'https'`, adds Android, and builds a debug APK.
3. Download the `s1-spike-debug-apk` artifact (kept 14 days).

Why a scratch app: the spike must stay runnable even if the real app build
is broken, and it must not be able to disturb the real shell. The only
difference from production that matters is the app id and the absence of
the real app's code — the WebView, the bridge, the SW mechanism and the
Capacitor version are identical.

## 2. Build the APK — Option B (most faithful): inside the real shell

Use this if Option A passes and you want the result on the exact
production config (same `capacitor.config.ts`, same plugins).

1. On a machine with the Android SDK: `npm ci && npm run build`
   (produces `dist/`).
2. Copy the assembled spike bundle into the built app under its own
   subpath (so it cannot collide with the app's own Service Worker, which
   owns scope `/`):
   `cp -r spikes/phase0/s1/spike-www dist/s1-spike`
3. `npx cap sync android && cd android && ./gradlew assembleDebug`
4. The spike page is then at `https://localhost/s1-spike/index.html`
   inside the app. **Do not** put the spike files at the root of `dist/`:
   its Service Worker would register at scope `/` and fight
   `hcloud-sw.js` for the same scope.
5. Note: production `capacitor.config.ts` does **not** set
   `resolveServiceWorkerRequests` — it relies on Capacitor's default
   `true`. Option A sets it explicitly; if Option B ever disagrees with
   Option A, that missing line is the first suspect (see report §5).

## 3. Install and run

```sh
adb install -r app-debug.apk        # Option A artifact, or Option B output
adb shell am start -n com.hcloud.spike/.MainActivity   # Option A only
# Option B: launch the HCloud app, then navigate to /s1-spike/ in-app
# (or open https://localhost/s1-spike/index.html if the app exposes it).
```

- The spike **auto-runs on load**. Wait until "Run complete." appears
  (about 20–30 s: SW registration + range fetches + video seek +
  worker probes).
- If a red **"Reload & resume"** button appears, tap it: it means the SW
  registered but was not yet controlling the first load. That is itself a
  finding — record whether it happened. The run resumes automatically
  after the reload.
- Read the **Per-question verdicts** table at the top, then the per-test
  table for evidence.
- Tap **Copy results JSON** (or **Download results JSON**), and send the
  JSON back with: phone model, Android version, Android System WebView
  version, and whether the reload button appeared.
- For a second opinion, remote-debug: desktop Chrome →
  `chrome://inspect` → the phone's WebView → Console, filter
  `[s1-spike]`. Or `adb logcat | grep s1-spike`.

## 4. Manual checks (not automatable — do these by hand, 2 minutes)

1. **Background / foreground:** with the spike page open, press Home,
   wait 10 s, return to the app, tap **"Re-run bridge + asset checks"**.
   Bridge + asset fetch must still PASS. (Android may kill the Service
   Worker while backgrounded; the re-run shows whether it comes back.)
2. **Cold start:** force-stop the app, relaunch, confirm the run still
   completes without the reload button on the second launch.
3. **Video:** watch the `<video>` element — it should show the test
   pattern and actually play when you press play. A PASS row with a black
   frame is worth reporting as a visual anomaly.

## 5. What counts as PASS (per question)

- **Q1 — SW + Range streaming:** `sw-register` + `sw-controller` PASS,
  all seven `range-*` PASS (byte-exact), `video-metadata` +
  `video-seek` PASS. If `sw-controller` needed the reload button, note
  it: PASS-with-reload is still a pass for the mechanism, but the real
  app must handle first-load control (it does — `registerStreamWorker`
  waits for `ready` and checks the controller — but the UX consequence
  needs a look).
- **Q2 — SharedWorker:** `shared-ping` + `shared-idb` PASS means the
  WebView has a usable SharedWorker (unexpected pre-148, expected on
  WebView ≥ 148 if Google shipped it there — record the version either
  way). FAIL here is the *expected* result on most devices today and does
  **not** fail S1 by itself: it routes the app to Q3.
- **Q3 — Dedicated-Worker fallback:** all three `dedicated-*` PASS.
  This is the path the real app will actually take on most phones, so
  this is the load-bearing result. Any FAIL here is an S1 FAIL.
- **Q4 — Bridge survival:** `bridge-plugin-pre` PASS **and**
  `bridge-plugin-post` PASS. If pre passes and post fails, the Service
  Worker killed the bridge — that is the exact failure
  `resolveServiceWorkerRequests` exists to prevent, and S1 FAILS.

**Overall S1 PASS = Q1 PASS and Q3 PASS and Q4 PASS** (Q2 is
informational: it decides *which* worker mode the app uses, not whether
Capacitor works). If Q1 or Q4 fails, do not re-run hoping for a flake:
capture the failing rows + WebView version and bring it back — the
fallback is the native local-HTTP range server (report §7), not a retry.

## 6. Files in this directory

| File | What it is |
|---|---|
| `index.html` | The spike page (results table, verdicts, video element, JSON export). |
| `spike.js` | Harness: runs the tests, answers SW range requests from the fixture. |
| `spike-sw.js` | Mini Service Worker — a faithful cut-down clone of `public/hcloud-sw.js` (same page↔SW MessageChannel bridge, same 4 s timeout, same failure-as-Response rule). |
| `spike-worker.js` | Dedicated-Worker probe (ping/pong, IndexedDB, 1 MiB chunked transfer). |
| `spike-shared-worker.js` | SharedWorker probe (ping/pong, IndexedDB). |
| `fixture/test.mp4` | 2 s H.264 + AAC test clip, 320×180, 29,247 bytes, sha256 `c969e0312fede73175b1d17f2cc1cbfe4fb524cf95779a07baebb4edc7d147b3` (generated with ffmpeg; regenerate with the command in `S1-REPORT.md` §6 if ever lost). |
| `build-spike.sh` | Assembles `spike-www/` (the deployable bundle) and validates it: `node --check` on all JS, no absolute URLs, fixture sha. Run `./build-spike.sh --check` for validation only. |
| `spike-www/` | Assembled bundle (output of `build-spike.sh`; what the APK build copies). |
| `android-spike.yml` | GitHub Actions workflow for Option A (copy to `.github/workflows/` to use). |
| `S1-REPORT.md` | The verdicts, the code review, the fallback design, the recommendation. |

## 7. Local validation already done (no device)

- `node --check` passes on all four JS files (via `build-spike.sh`).
- The page-side Range parser + FNV checksum were unit-tested in Node
  (vm with browser stubs): 8 range cases (full, `0-15`, `100-199`,
  open-ended, suffix, out-of-range → 416, malformed, reversed) plus the
  fixture size/sha — all PASS (see `S1-REPORT.md` §6).
- The Service Worker / `<video>` / Capacitor-bridge behaviour **cannot**
  be validated without a real Android WebView and was **not** faked.
