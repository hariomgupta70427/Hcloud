# S1 — Android streaming spike ("the streaming trap")

**Date:** 28 Nov 2026. **Track:** HCloud Phase 0, spike S1 (PLAN.md §1).
**Status:** SPIKE BUILT, NOT RUN ON A DEVICE. Every device verdict below is
**UNPROVEN** — no real Android device was available in this environment, and
no device result has been faked, inferred, or approximated anywhere in this
report.

**Bottom line:** the mechanism is sound on paper and the fallback is real
code, not a stub — but nothing about the Android WebView has been proven.
**Recommendation: CONDITIONAL GO for Capacitor** (§9) — proceed to build on
Capacitor, with the device run of this spike as the first gate before any
user-facing Android work. A fail on Q1 or Q4 on the device flips the plan
to the native local-HTTP range server (§7), not to another stack.

## 1. Verdicts

| # | Question | Verdict | Exact evidence |
|---|---|---|---|
| Q0 | Capacitor version pinned in the repo | **PROVEN** | `package.json`: `@capacitor/android ^8.6.0`, `@capacitor/core ^8.6.0`, `@capacitor/cli ^8.6.0`; installed versions read from `node_modules/*/package.json`: core **8.6.0**, android **8.6.0**, cli **8.6.0**, `@capacitor/app` **8.1.2**, `@mtcute/web` **0.32.1**. `android/` exists, appId `com.hcloud.app`, `variables.gradle`: minSdk 24, target/compile SDK 36. |
| Q1 | Does the Service Worker Range path work with `resolveServiceWorkerRequests`, and does the bridge survive? | **UNPROVEN** (device) — **mechanism PLAUSIBLE, with one structural reason to be optimistic** (§3) | No device ran the spike. On paper: the flag exists, defaults true, and routes SW-originated requests through Capacitor's local server (Bridge.java:283–290). HCloud's SW never fetches from the network for stream URLs and returns early for non-stream URLs, so the documented conflict (bridge JS not injected into SW-served documents) should not bite the stream path at all — but WebView SW registration/control on `https://localhost` and media-element Range requests through a SW in a WebView are both unverified behaviours. Spike tests Q1 end-to-end (SW register → 7 Range fetches byte-exact → `<video>` seek). |
| Q2 | Is SharedWorker available in the Android WebView? | **UNPROVEN** (device) — **expected NO on most devices** | MDN compat data (fetched 28 Nov 2026) still lists **WebView Android: No** for SharedWorker. Chrome 148 stable (5 May 2026) re-enabled SharedWorker on **Chrome for Android** and added `extendedLifetime`; the blink-dev intent left WebView coverage open, and no source found confirms WebView 148 has it. The repo comment in `packages/core/src/workerSupport.ts` ("Android Chromium 148 / Android WebView 148 (July 2026)") is **unverified** for the WebView half and should not be relied on. Spike feature-detects on the real WebView. |
| Q3 | Does the dedicated-Worker fallback actually exist and work? | **PROVEN at code + library level; UNPROVEN on device** | The fallback is real, reviewed in §4: `pickWorkerMode` (pure, unit-tested, 5 tests), `getMtprotoClient` constructs a real `new Worker(...)` in dedicated mode, and mtcute's own `TelegramWorker.registerWorker` explicitly branches dedicated vs shared (`@mtcute/web/worker.js`, read 28 Nov 2026) and `TelegramWorkerPort.connectToWorker` accepts `Worker`. What is NOT proven: a real mtcute client running in a dedicated Worker inside the Android WebView (needs the full app + sign-in on a device). **Correction to the plan:** no BroadcastChannel exists anywhere in `src/` or `packages/` and none is needed — see §4.3. |
| Q4 | Does the Capacitor bridge survive while the SW is active? | **UNPROVEN** (device) — **mechanism PROVEN in source** | `Bridge.getJSInjector()` injects globalJS + bridgeJS + `JSExport.getPluginJS(...)` (a per-plugin `window.Capacitor.Plugins.<id>` proxy with every native method) into every document the local server serves (Bridge.java:1023–1037, JSExport.java:59–93). That is what makes a real plugin call possible from a plain static page. Whether injection still happens once a SW controls the page is exactly what the spike's `bridge-plugin-post` test settles. |
| Q5 | Is a local Android build possible from this VM? | **FAILED** (environment, not the spike) | No Java on PATH (`which java javac sdkmanager adb gradle` → only node/npm found), no Android SDK, `ANDROID_HOME`/`ANDROID_SDK_ROOT` unset, no `~/Android`. A local `./gradlew` build is impossible here. Mitigation built instead: `android-spike.yml` (GitHub Actions, mirrors `android-release.yml`: setup-node 24, setup-java Temurin 21, setup-android SDK 36, `assembleDebug`). |

## 2. Environment (what was checked, what was not)

- **Checked without a device:** Capacitor version + installed bits; the
  `resolveServiceWorkerRequests` flag in Capacitor's own source
  (`CapConfig.java`, `Bridge.java`, `WebViewLocalServer.java`,
  `JSExport.java`) and docs (capacitorjs.com Android troubleshooting,
  fetched 28 Nov 2026); the full worker/SW code path in the repo;
  mtcute's worker implementation in `node_modules`; MDN SharedWorker
  compat; Chrome 148 release notes; the existing GitHub Actions Android
  workflow; `variables.gradle` (minSdk 24 / targetSdk 36).
- **Not checked, cannot be checked here:** anything that needs a WebView —
  SW registration on `https://localhost`, SW `fetch` interception of
  media-element Range requests, SharedWorker presence, dedicated-Worker
  + IndexedDB behaviour, bridge injection under a controlling SW, SW
  lifecycle across background/foreground. The spike exists precisely
  because none of this is inferable from source.
- **Not faked:** no emulator was used (the plan requires a real device;
  emulators ship stale WebViews). No APK was built. No device result is
  claimed anywhere in this report or the spike.

## 3. `resolveServiceWorkerRequests` — what it actually does

Read from Capacitor 8.6.0's own source and docs, 28 Nov 2026:

- **Declaration:** `@capacitor/cli` `declarations.d.ts` —
  `resolveServiceWorkerRequests?: boolean`, `@since 7.0.0`, `@default true`,
  "Make service worker requests go through Capacitor bridge. Set it to
  false to use your own handling."
- **Default:** `CapConfig.java:56` (field default `true`) and `:288`
  (`JSONUtils.getBoolean(configJSON, "android.resolveServiceWorkerRequests", true)`).
  **Production `capacitor.config.ts` does NOT set it** — it relies on the
  default. That is currently safe (the default is true in 8.6.0) but
  implicit; §9 recommends setting it explicitly (one line, parent's call —
  this track does not touch the config).
- **Mechanism** (`Bridge.java:283–290`): when true, the bridge registers a
  `ServiceWorkerController.setServiceWorkerClient(...)` whose
  `shouldInterceptRequest` delegates to
  `WebViewLocalServer.shouldInterceptRequest(request)` — the same local
  server that serves the app's assets and injects the bridge JS.
- **The documented conflict** (capacitorjs.com Android troubleshooting,
  fetched 28 Nov 2026): "make sure you are not using service workers,
  that prevents Capacitor's and Plugins code from injecting. Or if you
  want to use them, you can use this workaround" — the workaround is this
  ServiceWorkerClient routing. The underlying Android behaviour: the
  bridge is injected via `WebViewClient.shouldInterceptRequest`, which
  Android does **not** call for requests handled by a Service Worker, so
  documents served through a SW arrive without `window.Capacitor`.
- **Why HCloud may dodge the conflict entirely** (analysis, not proof):
  the flag routes requests *originating inside the SW* (the SW's own
  `fetch()` calls / network fallbacks) through the local server, so
  documents the SW fetches still get bridge JS injected. HCloud's SW
  (`public/hcloud-sw.js`) **never fetches from the network for stream
  URLs** — it synthesises `206` responses from bytes posted over a
  MessagePort — and it **returns early for every non-stream URL**, so the
  page document itself is still loaded through
  `WebViewClient.shouldInterceptRequest` and gets the full JSInjector
  treatment. A synthesised media response needs no bridge JS injected
  into it (it is bytes, not HTML). So the failure mode the flag fixes
  should not occur on the stream path in the first place. The residual
  risks are WebView-specific behaviours no source can settle: SW
  registration/control on the `https://localhost` origin, whether a
  controlling SW changes document-load routing, media-element Range
  requests through a SW in a WebView, and SW lifetime when the app
  backgrounds. All four are in the spike.
- **Useful side finding:** `WebViewLocalServer.handleLocalRequest`
  (lines 365+) parses the `Range` header itself and returns `206` for
  local asset files. The local server can therefore serve ranges of
  *local files* even with no SW at all — relevant to the §7 fallback
  (stage bytes to a local file, or serve from memory via a custom
  `PathHandler`).

## 4. Worker fallback — code review

### 4.1 The picker is real and tested

`packages/core/src/workerSupport.ts` — `pickWorkerMode(env)`:
`shared` if SharedWorker exists; else `dedicated` if a Worker exists
**and** `singleWindow`; else `unsupported`. Pure, dependency-free, and
unit-tested (`src/test/workerSupport.test.ts`, 5 tests pinning all four
combinations, including "dedicated only in a single-window native shell"
and "refuses a tabbed browser without SharedWorker"). `workerModeBlocker`
returns the honest message for the unsupported case.

### 4.2 The dedicated path is wired end-to-end in the app

`src/lib/mtprotoPort.ts` `getMtprotoClient()` (lines 197–232): when the
mode is `dedicated` it constructs
`new Worker(new URL('../workers/mtprotoWorker.ts', import.meta.url),
{ type: 'module', name: 'hcloud-mtproto' })` and wraps it in the same
`TelegramWorkerPort` used for SharedWorker. `isSingleWindowShell()`
detects Capacitor via `window.Capacitor.isNativePlatform()` and Tauri via
`window.__TAURI_INTERNALS__`, guarded so a plain browser never takes the
path. Nothing in `mtprotoWorker.ts` assumes a SharedWorker: it calls
`TelegramWorker` from `@mtcute/web`, which does the branching itself.

### 4.3 mtcute itself supports dedicated Workers (library source, read)

`node_modules/@mtcute/web/worker.js`:
- `TelegramWorker.registerWorker(handler)` branches explicitly:
  `SharedWorkerGlobalScope` → `self.onconnect` + per-port broadcast;
  else `WorkerGlobalScope` → `self.addEventListener('message')`.
- `TelegramWorkerPort.connectToWorker(worker, handler)` accepts
  `Worker | MessagePort` (direct `postMessage`) **and** `SharedWorker`
  (via `worker.port`); anything else throws "Only workers and shared
  workers are supported".
- `SomeWorker = NodeWorker | NodeMessagePort | Worker | SharedWorker |
  MessagePort` (`@mtcute/core/highlevel/worker/protocol.d.ts:81`).

So the dedicated fallback is supported at **three** independent layers
(picker → app wiring → library). It is not a stub, and it is not
"planned".

### 4.4 Correction: there is no BroadcastChannel, and none is needed

PLAN.md §1 S1 asks about "a dedicated-Worker/BroadcastChannel fallback".
A repo-wide grep (28 Nov 2026) finds **zero** uses of `BroadcastChannel`
in `src/` and `packages/`. That is correct, not a gap: in a native
single-window shell there is exactly one page, so there is nothing to
broadcast *to* — the dedicated Worker **is** the whole fallback, and the
picker refuses the tabbed-browser case outright rather than trying to
coordinate two clients. The plan wording should be corrected to
"dedicated-Worker fallback" (the spike's Q3 tests exactly that). Do not
add a BroadcastChannel: it would only matter for multi-tab web, where
the picker deliberately refuses.

### 4.5 What the dedicated path does NOT prove (device work remaining)

- A real mtcute client (with real credentials, `IdbStorage`, WSS
  transport, WASM crypto) running in a dedicated Worker in the Android
  WebView. The spike's Q3 proves the *plumbing* (Worker runs, IndexedDB
  works inside it, 1 MiB moves back byte-exact); the full-app run must
  prove mtcute itself there. The spike deliberately carries no Telegram
  credentials and imports no mtcute — that is the full app's job on the
  same device, via its existing AccountLab page / sign-in flow.
- Background behaviour: a dedicated Worker dies with its page. In a
  Capacitor shell that is fine while the app is foreground; uploads/sync
  while backgrounded are a separate limitation (a native plugin / Work
  Manager job), not part of S1.
- `extendedLifetime: true` (Chrome 148) is irrelevant to the dedicated
  path; it only matters if SharedWorker turns out to exist, and even then
  it is an option, not a requirement.

## 5. Service Worker streaming path — code review

`public/hcloud-sw.js` (SW_VERSION 5) + `src/lib/streamBridge.ts` +
`src/lib/streamUrl.ts`, read 28 Nov 2026. Findings:

1. **No SharedWorker assumption in the SW.** The SW never constructs or
   connects to any worker. Its only dependency on the page is the
   `hcloud-range-request` MessageChannel exchange. The comment in both
   files states the reason: a ServiceWorker *cannot* connect to a
   SharedWorker, so bytes are routed page → SW by design. That routing
   is worker-type agnostic: with a dedicated Worker the page still holds
   the only port to the MTProto client, and the SW exchange is unchanged.
   **The SW path therefore does not care which worker mode Q2/Q3 pick.**
2. **No desktop-only APIs.** `self.clients.matchAll({type:'window'})`
   (one window client in a WebView — fine), `performance.timeOrigin`
   (available in WebView), `ReadableStream`, `MessageChannel`. No
   `BroadcastChannel`, no `Cache` writes (the retired cache worker is
   gone; `streamBridge.ts` deletes its caches), no `fetch()` from the SW.
3. **Failure discipline is good and is preserved in the spike:** nothing
   throws out of the fetch handler; every failure is a Response with a
   distinct status and `X-HCloud-Stage` / `X-HCloud-Error` headers
   (404 manifest-missing, 409 incomplete, 401 token, 502 read failure,
   503 no-client, 504 page-timeout). The spike mirrors this with
   `X-Spike-Stage` so a device failure names its stage.
4. **Registration path** (`registerStreamWorker`): requires
   `'serviceWorker' in navigator`, evicts foreign workers, registers
   `/hcloud-sw.js` at scope `/`, waits for `ready`, and verifies the
   controller *is* our worker via `isStreamWorker(controller.scriptURL)`
   — it does not trust a non-null controller. The spike tests the same
   sequence (register → ready → controller identity) and additionally
   records whether a reload was needed before the controller appeared.
5. **One genuine risk found — cold-start page timeout.** The SW gives the
   page **4 s** (`REQUEST_TIMEOUT_MS = 4000`) to answer with the head,
   and the page sends the head only after `getReader()` — which on a
   cold start includes `getMtprotoClient()` (worker spin-up + connect).
   On desktop that is milliseconds; on a phone on a slow network, a cold
   first stream could exceed 4 s and present as a 504 `page-timeout`.
   The spike cannot reproduce this (no Telegram), so it is flagged here
   as a **device-run check for the full app**: first stream after a cold
   start on a slow connection, watch for `X-HCloud-Stage: page-timeout`.
   If it fires, the fix is a longer timeout for the first request (or a
   warm-up), not a new streaming architecture.
6. **Scope note for the real shell:** the app SW owns scope `/`. The
   spike's SW uses relative scope `./`, so under `/s1-spike/` it owns
   only that subpath and cannot fight `hcloud-sw.js` (README Option B).
   In the scratch app it owns `/`, which is the faithful production
   shape.

## 6. The spike package

Location: `spikes/phase0/s1/` (nothing outside it was written; `src/`,
`packages/`, `android/`, `public/`, the config, the worklog and the live
deployment were not touched).

| File | What it is |
|---|---|
| `index.html` | Test page: verdict table, per-test table, `<video>` element, JSON export (copy/download, `window.__S1_RESULTS__`, `[s1-spike]` console lines). |
| `spike.js` | Harness. Tests in order: env → fixture load → bridge-pre → SW register/controller → 7 Range fetches → video metadata/seek/play → SharedWorker → dedicated Worker → worker-mode decision → bridge-post + asset fetch. Answers SW range requests from the fixture in 16 KiB chunks over a MessageChannel, mirroring `streamBridge.ts`. |
| `spike-sw.js` | Mini SW: faithful cut-down clone of `hcloud-sw.js` (same bridge, same 4 s timeout, same failure-as-Response rule), scope `./`, stream prefix `stream/`, no token auth (public fixture). |
| `spike-worker.js` | Dedicated-Worker probe: ping/pong, IndexedDB round-trip, 1 MiB deterministic transfer in 64 × 16 KiB chunks with FNV-1a verification. |
| `spike-shared-worker.js` | SharedWorker probe: ping/pong, IndexedDB round-trip. |
| `fixture/test.mp4` | 2 s H.264 (320×180) + AAC test clip, 29,247 bytes, sha256 `c969e0312fede73175b1d17f2cc1cbfe4fb524cf95779a07baebb4edc7d147b3`. Generated with `ffmpeg -f lavfi -i testsrc=duration=2:size=320x180:rate=30 -f lavfi -i sine=frequency=440:duration=2 -c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 64k -movflags +faststart -shortest test.mp4`. |
| `build-spike.sh` | Assembles `spike-www/` and validates: `node --check` on all JS, no absolute URLs, fixture sha. `./build-spike.sh --check` validates only. |
| `spike-www/` | Assembled bundle (output of `build-spike.sh`). |
| `android-spike.yml` | GitHub Actions workflow for a scratch Capacitor 8.6.0 debug APK (copy to `.github/workflows/` to use). Sets `resolveServiceWorkerRequests: true` explicitly and `androidScheme: 'https'`. |
| `README.md` | Exact build / install / run instructions for the parent, both build options, manual background + cold-start checks, per-question pass criteria. |

**Local validation done (no device):** `node --check` passes on all four
JS files; the Range parser + FNV checksum were unit-tested in Node (vm
with browser stubs) — 8 cases (full, `0-15`, `100-199`, open-ended,
suffix, out-of-range → 416, malformed, reversed) plus fixture size/sha —
all PASS; `build-spike.sh` assembles `spike-www/` cleanly with the
recorded fixture sha. The SW / `<video>` / bridge behaviour cannot be
validated without a WebView and was not faked.

**Run instructions:** see `README.md` (Option A: GitHub Actions scratch
app — recommended; Option B: inside the real shell under `/s1-spike/`).

## 7. Fallback design (NOT built) — native local-HTTP range server

**Decision point:** if the device run fails Q1 (SW does not intercept /
serve ranges in the WebView) **or** Q4 (bridge dies while the SW is
active), and the failure is in the WebView/SW interaction rather than in
HCloud's own bridge code — i.e. the spike's stage headers point at the
platform, not at the page. A failure caused by HCloud's own code (wrong
status, bad bytes, page-timeout on a warm client) is fixed in the bridge,
not by replacing it. The spike's per-stage evidence is what distinguishes
the two; do not jump to the fallback on a bare FAIL.

**Design (scoped, ~1–2 days of native work, no engine changes):**

- **Shape:** a tiny HTTP server inside the Capacitor shell, listening on
  loopback (`http://127.0.0.1:<ephemeral>/`), owned by the Android app
  (Kotlin, in `android/app/src/main/…`, or a small Capacitor plugin).
  It serves exactly one route family: `GET /stream/<manifestId>/<name>`
  with full `Range` support (`206 Partial Content`, `Content-Range`,
  `Accept-Ranges: bytes`, `416` with `bytes */N`). The web layer points
  media elements at it instead of `/hcloud-stream/...` when the native
  path is active; everything else (UI, mtcute client, manifests, oplog)
  is untouched.
- **Where bytes come from:** the server does **not** talk MTProto. The
  page keeps owning the MTProto client (dedicated Worker, Q3) and feeds
  the server: the server exposes a small in-app API (e.g. a
  `ContentProvider`-style pull or a localhost POST of chunk ranges) —
  concretely, the simplest correct version is: the page fetches ranges
  from the MTProto reader exactly as `streamBridge.ts` does today, and
  hands each requested range to the server's in-memory ring buffer keyed
  by `(manifestId, start, end)`; the server answers the media element
  from that buffer. A cleaner version, if the buffer handoff proves
  fiddly, is to stage the file to the app's private files dir on first
  open and let the server serve ranges straight off disk (Capacitor's
  own `WebViewLocalServer` already implements Range → 206 for local
  files — §3 — so a disk-backed route reuses a proven code path; the
  cost is local disk equal to the file size and a cache-eviction policy).
- **Security:** loopback-only bind (never `0.0.0.0`), per-request token
  (reuse the existing 60-minute `streamToken` minting — same
  `?t=` parameter, same validation), `no-store`, and the server stops
  with the app. Nothing new is exposed to the network; the threat model
  is unchanged from the SW path (same-origin bytes, same token).
- **What it replaces:** only the Service Worker hop (page → SW →
  media element becomes page → loopback server → media element). The
  Range math, the MTProto reader, the token, the headers and the player
  integration stay. The web build feature-flags the stream base URL
  (`/hcloud-stream/` vs `http://127.0.0.1:<port>/stream/`), so the web
  PWA keeps the SW path and Android takes the native one.
- **What would still need a spike before committing:** a half-day
  prototype (loopback server + one `<video>` seeking through it in the
  same scratch app) — the risk being moved, not removed: loopback
  servers in WebViews have their own quirks (mixed-content rules on
  `https://localhost` origins — the server must be reached in a way the
  page's origin allows; test with `http://127.0.0.1` from an
  `https://localhost` page, and fall back to a custom scheme /
  `shouldInterceptRequest` path if mixed content blocks it).
- **Explicit non-goals:** no TDLib, no second MTProto client, no Flutter,
  no changes to the channel/oplog/manifest model. If the loopback server
  *also* fails in the WebView, only then does PLAN.md's last resort apply
  (spike Flutter + `mtflute`).

## 8. What a real-device run must check (checklist for the parent)

1. Phone model, Android version, **Android System WebView version**
   (from `chrome://version` or the spike's `env` row) — record all three
   with the results; the SharedWorker answer is version-dependent.
2. Option A APK (scratch app) first; Option B (real shell) if A passes.
3. Per-question results from the spike's verdict table + the full JSON.
4. Whether the **reload button** appeared (SW registered but not
   controlling first load).
5. Manual: background 10 s → foreground → "Re-run bridge + asset
   checks" (SW survival across backgrounding).
6. Manual: cold start (force-stop → relaunch) — run completes without
   the reload button on second launch.
7. Full-app follow-up on the same device (separate from this spike):
   sign in, open a real file, watch the first stream after a cold start
   for `X-HCloud-Stage: page-timeout` (§5.5); confirm
   `pickWorkerMode` resolves to `dedicated` (or `shared` if Q2 passed)
   and a real file plays.
8. If Q1 or Q4 fails: capture the failing rows verbatim + WebView
   version. Do not re-run hoping for a flake, and do not jump stacks —
   the next step is §7's prototype, discussed with Hariom (PLAN.md exit
   criteria: "If S1 fails, the plan is re-discussed with Hariom before a
   single platform is built").

## 9. Recommendation — CONDITIONAL GO for Capacitor

- **Go, conditionally:** nothing found in source, docs, or library code
  gives a reason to abandon Capacitor. The version is pinned and current
  (8.6.0); the flag under test exists, defaults on, and has a documented
  mechanism; the SW path is worker-type agnostic by design; the
  dedicated-Worker fallback is real at three layers; the bridge injection
  that a SW could threaten is a solved, shipped mechanism (plugin JS is
  injected by the native side into every served document). The spike is
  built and ready to run the moment a real phone is available.
- **The condition:** the device run (§8) must return **Q1 PASS, Q3 PASS,
  Q4 PASS** before any user-facing Android work (landing-page download
  button, Play listing, beta). Q2 is informational — it picks the worker
  mode, it does not gate Capacitor. If Q1 or Q4 fails on the device, the
  plan flips to the §7 native range server (same stack, same engine),
  not to Flutter/RN.
- **Two small actions for the parent (not this track):**
  1. Set `android.resolveServiceWorkerRequests: true` explicitly in
     `capacitor.config.ts` (today it rides on Capacitor's default true;
     explicit is one line and removes a silent dependency on a default).
  2. Correct PLAN.md §1 S1 wording from "dedicated-Worker/
     BroadcastChannel fallback" to "dedicated-Worker fallback" (§4.4).
- **What would change this to NO-GO:** Q3 failing on the device (no
  working dedicated Worker → no MTProto client at all on Android), or Q1
  failing *and* the §7 loopback prototype failing too. Neither is
  indicated by anything found so far.

## 10. Open items / blockers

- **Blocked on:** a real Android phone + the parent running README.md
  (Option A needs only a GitHub Actions run + `adb install`; no local
  SDK needed by anyone).
- **Not in this spike:** real mtcute in a dedicated Worker (full-app
  device run, §8.7); S0 session encryption (separate track — the spike
  carries no credentials by design); Tauri SW behaviour (spike S2);
  Play Store submission (needs a $25 developer account — a spending
  decision for Hariom, not this track).
- **Gate status:** `npm run verify` run at the end of this track — **PASS**
  (exit 0, "HCloud verification PASS: 8 executed steps"), and `npm test`
  confirms the baseline exactly: **1081/1081 tests in 64 files**. This
  track added no app code and touched no source, so the gate is unchanged.
