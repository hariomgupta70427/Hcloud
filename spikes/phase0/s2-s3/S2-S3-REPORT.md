# HCloud Phase 0 — S2 (Tauri streaming prototype) + S3 (mtcute-in-Tauri)

**Date:** 28 November 2026. **Track C.** **Author:** subagent (Track C).
**Plan refs:** `~/workspace/hcloud-platform/PLAN.md` §1 (S2/S3), `RESEARCH.md` §2.2, §2.7.
**Prototype:** `s2-s3-app/` in this folder. **Evidence:** `results-run5-linux.jsonl`
(11 checks), `run5-linux-stdout.log` (same run, with Rust-side logs).

> **Read this first — the Linux line.** This VM is Linux. Tauri on Linux runs in
> **WebKitGTK, not WebView2**. Every result below is **LINUX-ONLY evidence** unless
> it says otherwise. Nothing here proves Windows/WebView2 behaviour, and nothing
> below claims it does. The Windows question is answered only by the Windows run
> in §5.

---

## 0. Verdicts (one line each)

| Spike | Verdict | In one sentence |
|---|---|---|
| **S2** — Service Worker Range streaming in Tauri | **FAIL on Linux; UNPROVEN on Windows** | WebKitGTK rejects `serviceWorker.register()` on the `tauri://` custom-scheme origin (`register() must be called with a script URL whose protocol is either HTTP or HTTPS`); on Windows the origin would be `https://tauri.localhost`, which is a different question the Linux run cannot answer. |
| **S3** — mtcute runs in the Tauri WebView; Rust ↔ JS works | **PASS on Linux; UNPROVEN on Windows** | Real `@mtcute/web` 0.32.1 client constructs, IndexedDB storage round-trips (page + dedicated-Worker variants), and a Rust → JS → Rust round-trip completes with the exact nonce in ~0.5 s. No sign-in, no real credentials, no Telegram network call. |
| **Native Rust Range seam** (the plan's design default, PLAN D4) | **PASS on Linux** | `hcloud-range://localhost/test.bin` serves byte-exact `206 Partial Content` (`Content-Range: bytes 100-199/1048576`) over both `fetch()` and `XMLHttpRequest`, plus a byte-exact `invoke()` ground truth. Works only after the CORS fix in §4 — see the lesson, it matters for Phase 3. |
| **Tauri desktop path overall** | **GO** | Tauri 2.12.7 builds, bundles (3.29 MiB `.deb`, 12.8 MB binary), and runs the full stack on Linux. Design default stays the **Rust Range seam**; the Service Worker stays a fallback candidate **only** pending the Windows run. No plan change needed. |

---

## 1. What was built

` s2-s3-app/` — a minimal Tauri 2.12 app, hand-rolled (no `tauri init` wizard;
the CLI cannot scaffold here without the same files). No sign-in, no real
Telegram credentials anywhere: the mtcute client uses placeholder
`apiId 123456` / `apiHash 'spike-placeholder-not-a-real-hash'` and is **never
connected** — no `connect()`, no `call()`, no `getMe()`, no QR/phone flow.

| File | What it is |
|---|---|
| `package.json` | `hcloud-s2-s3-spike` 0.1.0; `@mtcute/web` 0.32.1, `@tauri-apps/api` 2.12.5, `@tauri-apps/cli` 2.12.6, Vite 7, TS 5. |
| `src-tauri/Cargo.toml` | `tauri = "=2.12.7"` (the CVE-2026-42184 pin), `tauri-build = "=2.7.6"` (see §4: it versions independently). |
| `src-tauri/tauri.conf.json` | `useHttpsScheme: true` **from the start** (window-level setting — see §4), `frontendDist: ../dist`, `devUrl: http://localhost:1420`, bundle target `deb` on Linux. |
| `src-tauri/capabilities/default.json` | Minimal: `core:default` only. No fs, shell, dialog or network capability granted. |
| `src-tauri/src/main.rs` | 8 Tauri commands (`spike_config`, `ping`, `rust_ping`, `js_pong`, `pong_status`, `report_js_result`, `native_range`, `tests_done`) + the `hcloud-range://` custom-scheme Range handler (1 MiB deterministic buffer, byte `i % 256`; 206/416/200 + CORS + OPTIONS preflight) + a 150 s headless watchdog that exits(3) instead of hanging. |
| `src/main.ts` | The suite: S2 registration + control + Range fetch + plain-fetch control; S3 raw-IndexedDB probe, page client, dedicated-Worker client, Rust→JS→Rust; seam fetch/XHR/invoke. Every check is reported to Rust (JSONL + stdout) and to the DOM. |
| `src/mtcute-worker.ts` | Dedicated-Worker variant mirroring `src/workers/mtprotoWorker.ts` exactly in shape: `BaseTelegramClient({ apiId, apiHash, storage: new IdbStorage(db) })` + `TelegramWorker({ client, customMethods, onLastDisconnected: 'nothing' })` + `mount()`. Its `spikeStatus()` does the storage round-trip inside the worker. |
| `public/sw.js` | S2 worker: `skipWaiting` + `clients.claim()`; synthesises 206 for `/range-test.bin` (1,024 deterministic bytes) and postMessages every fetch it sees. |
| `public/range-test.bin` | 1,024 bytes, byte `i % 256` (same pattern as the SW synthesises). |
| `run-headless.sh` | Runs the release binary under `xvfb-run` with `S2S3_AUTOQUIT=1`; exits 0 only if no check is FAIL. |

**Environment the Linux run used:** Rust 1.99.1 (stable, pre-installed at
`~/.cargo/bin` — **not** on the default `PATH`; no rustup install was needed),
WebKitGTK 2.52.6 / libsoup 3.0.4 / GTK 3.24.41 (installed via apt, §4),
Node 24.22.1, Xvfb for the headless run. No account created, $0 spent.

**Build outputs (kept out of the repo on purpose):** the 4.1 GiB
`src-tauri/target/` tree was moved to `~/workspace/hcloud-spike-builds/s2-s3-target/`
after it broke the repo-wide `npm run verify` ESLint gate (Tauri codegen emits
binary blobs with `.js` extensions; the root config ignores only the main app's
`src-tauri/target`). The runnable release binary and the `.deb` live there:
`…/s2-s3-target/release/hcloud-s2-s3-spike` (12.8 MB),
`…/s2-s3-target/release/bundle/deb/HCloud S2-S3 Spike_0.1.0_amd64.deb` (3.29 MiB).
Rebuild from source any time with `npm run tauri:build` (see §5).

---

## 2. S2 — Service Worker streaming: FAIL on Linux, UNPROVEN on Windows

**Test (PLAN §1 S2):** minimal Tauri 2.12 app, `useHttpsScheme: true`; does
`navigator.serviceWorker.register()` succeed, and does a registered worker's
`fetch` handler fire for a same-origin Range request?

**Result on Linux (final run 5, 28 Nov 2026 ~13:24 IST, WebKitGTK 2.52.6):**

| Check | Verdict | Exact evidence |
|---|---|---|
| `s2.register` | **FAIL** | `register() rejected: serviceWorker.register() must be called with a script URL whose protocol is either HTTP or HTTPS` |
| `s2.controlled` | not reached | Registration is the gate; nothing to control. |
| `s2.range-fetch` | not reached | No worker, no interception to test. |
| `s2.plain-fetch` | not reached | Same. |

**Why it fails on Linux — the mechanism, verified, not guessed:**
`useHttpsScheme` is a **per-window** setting, and the Tauri 2.12 config schema
says it applies **"on Windows and Android" only**. On Linux (and macOS) the app
origin is always the custom scheme `tauri://localhost` — the run's own log
confirms it (`page loaded: window=main url=tauri://localhost`,
`origin=tauri://localhost`). WebKitGTK refuses Service Worker registration for
a non-HTTP(S) script URL outright. This is a property of the **Linux
origin + WebKitGTK**, not of the Service Worker code: the same `sw.js` is a
correct worker (it synthesises 206 + postMessage; it was never given the chance
to run).

**What this does and does not prove:**
- It does **NOT** prove the SW path fails on Windows. On Windows,
  `useHttpsScheme: true` takes effect and the origin becomes
  `https://tauri.localhost` — an HTTPS origin, where WebView2 (Chromium) may
  well accept the registration. That is exactly the Windows run in §5.
- It **does** confirm the plan's caution (RESEARCH §2.2: "UNVERIFIED — must
  prototype") and **vindicates PLAN D4**: designing around the Service Worker
  on desktop would have been building on an unverified assumption. The Rust
  Range seam (§3) is the correct design default regardless of what Windows says.

**S2 verdict: FAIL (Linux) / UNPROVEN (Windows).**

---

## 3. S3 — mtcute-in-Tauri: PASS on Linux, UNPROVEN on Windows

**Test (PLAN §1 S3, scoped by the task):** the real mtcute client instantiates
in the WebView, its storage adapters work, and a call travels Rust → JS → Rust.
**No real Telegram sign-in** — never signed in, never used credentials; a folder
upload/download round-trip through the real channel needs a signed-in account
and was **not** done. The procedure for it is in §6.

**Result on Linux (final run 5, same run as §2 — full suite, ~4 s wall time):**

| Check | Verdict | Exact evidence |
|---|---|---|
| `s3.import` | **PASS** | `@mtcute/web module imported in the WebView (incl. wasm crypto assets)` — the 0.32.1 bundle incl. its WASM crypto loads and executes in WebKitGTK. |
| `s3.tauri-internals` | **PASS** | `window.__TAURI_INTERNALS__ present` — the Tauri JS bridge is live. (This is also what `src/lib/mtprotoPort.ts:isSingleWindowShell()` keys the dedicated-Worker mode on.) |
| `s3.indexeddb-raw` | **PASS** | `raw indexedDB.open + put + get round-trip OK` — IndexedDB itself works in the WebView on the `tauri://` origin. This isolates the engine from the library. |
| `s3.page-client` | **PASS** | `BaseTelegramClient constructed (storage db=hcloud-spike-s2s3-page); kv round-trip OK (12 bytes identical); self.getCached(true)=null (null = no signed-in user, as expected); no connect()/call()/getMe() was invoked` |
| `s3.worker-client` | **PASS** | `TelegramWorkerPort.connect() resolved; TelegramClient layered on the port; worker spikeStatus: clientConstructed=true dbName=hcloud-spike-s2s3-worker kvRoundTripOk=true (wrote 12 bytes, read back identical); storage.self.fetch()=null (null = no signed-in user, as expected); no Telegram network call was made` |
| `s3.rust-js-rust` | **PASS** | `Rust emitted s2s3-rust-ping (event received (sentAt=…)); JS handler invoked js_pong; Rust recorded the pong with the exact nonce in ~510ms; status echoed: "js-alive; mtcute checks done=7"` (run 5: ~531 ms) |

**What this proves:** the MTProto layer runs in the Tauri WebView exactly in the
shape the real app uses — direct client **and** the dedicated-Worker variant
that mirrors `src/workers/mtprotoWorker.ts` (same `BaseTelegramClient` +
`IdbStorage` + `TelegramWorker` construction, same `TelegramWorkerPort` +
`TelegramClient({ client: port })` page side). Storage round-trips through the
real `IdbStorage` driver, and the Rust sync core can reach the JS layer and get
a correct answer back. That is RESEARCH §2.7 option (a) — "keep mtcute in JS,
Rust sync core talks to it over Tauri IPC/events" — demonstrated end to end as
far as it can be demonstrated without signing in.

**What it does not prove:** anything about WebView2 (same code, different
engine — the Windows re-run in §5 is still owed), and nothing about a live
Telegram session (no auth key exists in this spike; `self` is null by design).
The signed-in round-trip procedure is §6.

**S3 verdict: PASS (Linux) / UNPROVEN (Windows).**

### The native Range seam (design default) — PASS on Linux

| Check | Verdict | Exact evidence |
|---|---|---|
| `seam.fetch` | **PASS** | `status=206 Content-Range=bytes 100-199/1048576 bytes=100 bytesOk=true` — real 206, real header, byte-exact slice of the 1 MiB Rust buffer, via `fetch()` from the page. |
| `seam.xhr` | **PASS** | `status=206 bytes=100 bytesOk=true` — same via `XMLHttpRequest`. |
| `seam.invoke` | **PASS** | `native_range(100,199)=100 bytes bytesOk=true; native_range(0,1023)=1024 bytes fullOk=true` — the Rust range logic itself, independent of any WebView behaviour. |

Rust-side logs confirm the handler ran for each WebView request
(`[seam] request method=GET path=/test.bin range=bytes=100-199`). The seam
works on Linux; the Windows re-run still has to confirm the WebView2 side of
the same fetch (the Rust handler is engine-independent, the fetch is not).

---

## 4. What the build taught us (keep these for Phase 3)

1. **Rust was already here, just off-PATH.** `cargo`/`rustc` 1.99.1 live in
   `~/.cargo/bin`, which the default `PATH` does not include. The task brief
   said "no cargo/rustc on PATH" — true, but no rustup install was needed.
   Phase 3 note: add `~/.cargo/bin` to `PATH` (or document it) on any machine
   that builds the desktop app.
2. **WebKitGTK dev libs were missing, and apt fought back.** `apt-get install
   libwebkit2gtk-4.1-dev …` failed on a held-broken-packages conflict: this
   image's `libzstd1` is a hatch-patched `1.5.5+dfsg2-2build1.1+hatch2`, and
   `libzstd-dev` demands exactly `1.5.5+dfsg2-2build1.1`. Fix: downgrade
   `libzstd1` to the stock Ubuntu build (`--allow-downgrades`, dry-run showed
   that single package changing, nothing else removed). $0, no account. If a
   future Linux build machine shows the same error, this is the fix.
3. **`tauri-build` versions independently of `tauri`.** There is no
   `tauri-build` 2.12.x — latest 2.x is **2.7.6**, and it is the companion of
   `tauri` 2.12.7. The CVE pin (≥2.12.7) applies to the `tauri` runtime crate.
   Likewise the **npm** `@tauri-apps/cli` 2.x tops out at **2.12.6** (there is
   no 2.12.7 npm package), and `@tauri-apps/api` must stay on the same
   minor as the Rust core: `^2.12.0` floated to 2.13.0 and the CLI refused
   to build (`Found version mismatched Tauri packages`). Pinned to `~2.12.0`
   → resolved 2.12.5. Phase 3: pin all three explicitly, never float.
4. **Raw `cargo build` silently builds a dev-mode app.** `tauri::is_dev()` is
   `!cfg!(feature = "custom-protocol")`, and only the **CLI** (`tauri build`)
   enables that feature. A plain `cargo build` — even `--release` — serves
   `devUrl` (`http://localhost:1420`) instead of the bundled `dist/`, so with
   no dev server running the window is blank and the suite reports nothing.
   This cost two 150-second watchdog runs to diagnose (the Rust
   `on_page_load` log showing `url=http://localhost:1420/` gave it away).
   **Phase 3 rule: always build the desktop app with `tauri build`, never
   raw `cargo build`.**
5. **`useHttpsScheme` is per-window and Windows/Android-only.** It lives on
   `WindowConfig`, not under `app.security`, and the schema says it changes
   the scheme "on Windows and Android". On Linux the origin stays
   `tauri://localhost`. Set it in the window config from the first release
   (done here) and never change it — the IndexedDB stranding warning stands.
6. **`productName` may not contain `/`.** `tauri build` rejects
   `"HCloud S2/S3 Spike"` (`^[^/\:*?"<>|]+$`); renamed to `HCloud S2-S3 Spike`.
7. **mtcute storage lifecycle is easy to get wrong.** `client.storage` is the
   high-level `TelegramStorageManager` — it has **no** `load()`/`save()`.
   The driver opens IndexedDB only on `client.mt.storage.load()`, and `kv.set`
   is a deferred write flushed only by `client.mt.storage.save()`. Run 1
   failed both S3 storage checks for exactly these two mistakes
   (`db.transaction` on undefined; write never flushed → `get` returned null).
   The real app never calls these directly (the worker path loads storage via
   mount/connect), but any desktop code that touches the client outside the
   worker must follow this order.
8. **Tauri events are not queued.** `listen()` must be **awaited** before the
   `emit`, or the event is lost. Run 1's round-trip failed on this race alone.
9. **A custom-scheme fetch is cross-origin.** `fetch()` from
   `tauri://localhost` to `hcloud-range://localhost` is blocked by the
   WebView even though Rust serves the response — run 3 proved it: the Rust
   handler logged the GET and returned 206, yet `fetch` threw `Load failed`.
   Fix: `Access-Control-Allow-Origin: *` on every seam response,
   `Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges`
   (otherwise JS cannot read `Content-Range` off a 206), and an `OPTIONS`
   preflight answer. Run 4/5 pass with this. The media-element path
   (`<video src="hcloud-range://…">`) does not do CORS, but `fetch()`-based
   streaming code must keep these headers — bake them into the Phase 3 seam.
10. **IndexedDB under `tauri://` works; Service Workers under `tauri://` do
    not (WebKitGTK).** Both facts are about the scheme, and both flip or may
    flip on Windows (`https://tauri.localhost`). Do not generalise either
    across platforms.

**Run history (for the record):** run 1 — dev-mode binary, blank page, zero
results, watchdog exit(3) ×2; run 2 — same blank page (release binary still
built with raw cargo); run 3 — first real results (10 checks: S2 FAIL as
above, S3 storage checks FAIL on the §4.7 lifecycle mistakes, round-trip FAIL
on the §4.8 race, seam fetch/XHR FAIL on the §4.9 CORS gap); run 4 — all
green except S2, `Content-Range` unreadable to JS; run 5 (final, ~13:24 IST)
— **10 PASS / 1 FAIL**, `Content-Range` now readable. Each failure was a
test-harness or seam bug, diagnosed from the evidence and fixed — none was
worked around silently.

---

## 5. Windows run instructions (the proof still owed)

The Linux run answers the harness, the JS wiring, and the Rust seam. It does
**not** answer the Windows question. Run this on a real Windows machine
(Windows 10 22H2+ or 11; a clean VM is ideal — WebView2 bootstrapper behaviour
is itself part of the test).

### 5.1 Install (all $0, no account creation except where noted)

1. **Rust:** https://rustup.rs — install the stable toolchain, then
   `cargo --version` (need ≥1.95; the Linux run used 1.99.1). Close and reopen
   the terminal so `cargo` is on `PATH`.
2. **Node 24:** https://nodejs.org — the repo's `engines` pin is Node 24.x.
   Verify `node --version` starts with `v24`.
3. **Visual Studio Build Tools** (cargo needs `link.exe` + the Windows SDK):
   https://visualstudio.microsoft.com/downloads — "Build Tools for Visual
   Studio", workload **"Desktop development with C++"**. (Full Visual Studio
   with the same workload also works.)
4. **WebView2 Runtime:** preinstalled on Windows 11 and on Windows 10 via
   Windows Update; if the app reports it missing, install the Evergreen
   Runtime from https://developer.microsoft.com/en-us/microsoft-edge/webview2/.
   The NSIS installer built in step 5.3 can bootstrap it — note whether it had to.
5. **Git** (to get this repo) — any install.

### 5.2 Get the prototype

```powershell
git clone <repo-url> hcloud-live        # or copy the existing checkout
cd hcloud-live\spikes\phase0\s2-s3\s2-s3-app
npm install
```

### 5.3 Build (always via the CLI — see §4.4, never raw `cargo build`)

```powershell
npm run tauri:build -- --bundles nsis
```

(`--bundles nsis` overrides the Linux `deb` target in `tauri.conf.json`
without editing the file. Expect the NSIS `.exe` under
`src-tauri\target\release\bundle\nsis\` and the binary at
`src-tauri\target\release\hcloud-s2-s3-spike.exe`.)

### 5.4 Run it (two ways — do the headless-style one first)

**A. Instrumented run (preferred — leaves a machine-readable transcript):**

```powershell
cd s2-s3-app
$env:S2S3_AUTOQUIT = "1"
$env:S2S3_RESULTS_FILE = "$PWD\s2s3-results-windows.jsonl"
.\src-tauri\target\release\hcloud-s2-s3-spike.exe
```

The window shows the suite running and closes by itself (auto-quit). Then read
`s2s3-results-windows.jsonl` — one JSON line per check, same ids as the Linux run.

**B. Interactive run:**

```powershell
npm run tauri:dev
```

The window stays open; the page shows the DONE line and the full log. Use this
if (A) shows anything unexpected, or to inspect the page in DevTools
(right-click → Inspect in a debug build).

### 5.5 What to observe (the Windows verdicts)

| Check | Windows expectation | What it decides |
|---|---|---|
| `boot` | `origin=https://tauri.localhost` | Confirms `useHttpsScheme: true` took effect on Windows. If the origin is `http://tauri.localhost`, the setting did not apply — stop and report that first. |
| `s2.register` | **The open question.** PASS expected if WebView2 accepts SW registration on `https://tauri.localhost`; FAIL with the exact error message if not. | Whether the SW can stay as a streaming fallback on desktop. Either answer is acceptable — the Rust seam is the default either way — but record the exact message. |
| `s2.range-fetch` | PASS only if a registered worker's `fetch` fires for the Range request (206 + `Content-Range: bytes 100-199/1024` + exact bytes + the worker's postMessage). | Whether the SW path is usable at all on Windows, not just registrable. |
| `s3.*` (import, indexeddb-raw, page-client, worker-client, rust-js-rust) | All PASS, same details as Linux. | Whether the mtcute-in-WebView architecture transfers to WebView2. A FAIL here (especially `indexeddb-raw`) is the most important possible Windows finding — report it verbatim. |
| `seam.fetch` / `seam.xhr` | PASS (`206`, `Content-Range: bytes 100-199/1048576`, exact bytes). | Whether the Rust Range seam is fetchable from WebView2 (the CORS headers are already in the handler). |
| `seam.invoke` | PASS. | Rust-side ground truth (engine-independent). |

**Pass bar for the Windows run:** the run is *informative* if it produces the
JSONL transcript at all. It is a *Windows PASS for S2* only if `s2.register`
**and** `s2.range-fetch` both PASS on `https://tauri.localhost`. S3 is a
Windows PASS only if all five `s3.*` checks PASS. Anything else: paste the
JSONL into the Phase 0 log and re-discuss — do not work around it silently.

**Also note while there:** whether SmartScreen / the unsigned installer
interrupts the run, and whether WebView2 needed installing — both are Phase 3
distribution facts (PLAN §4, RESEARCH §2.8), not spike failures.

---

## 6. What is still blocked, and what unblocks it

| # | Blocked | Unblocked by | Owner |
|---|---|---|---|
| 1 | **S2 on Windows** — SW registration + Range interception on `https://tauri.localhost` in WebView2. | The §5 run on a real Windows machine. Nothing else. | Whoever has Windows (Hariom's PC or a clean VM). |
| 2 | **S3 on Windows** — mtcute + IndexedDB + IPC in WebView2. | Same §5 run (same binary, same transcript). | Same. |
| 3 | **Signed-in folder upload/download round-trip through the real channel** (PLAN §1 S3's full bar). Deliberately not attempted here: it needs a signed-in account, and this track never signs in. | Hariom's sign-in in the prototype, then the procedure below. | Hariom (sign-in step only); then any agent. |
| 4 | **Shipping any installable desktop app** — S0 (session encryption at rest, audit Critical #1) is still open. This spike does not touch it. | Track S0 (PIN-derived session encryption). | S0 track. |
| 5 | **Desktop sync engine** (watcher, state DB, oplog) — not part of this spike; the IPC path it would use is what S3 proved. | Phase 3, after S2/S3 + S0. | Phase 3. |

### 6.1 Procedure: signed-in folder round-trip (for later, with Hariom's sign-in)

Do this only after the §5 Windows run (or on Linux if the Windows machine is
unavailable — the steps are identical; the engine differs).

1. Build the prototype (`npm run tauri:build`, §5.3) — do **not** reuse the
   spike's placeholder `apiId`/`apiHash` for a real sign-in. A signed-in test
   needs a build wired to the real app credentials the way
   `src/workers/mtprotoWorker.ts` gets them (Vite `define` from the environment,
   never pasted into the spike source, never committed).
2. Add a **temporary, clearly-marked** test page to the prototype that (a)
   constructs the client exactly as `src/workers/mtprotoWorker.ts` does, (b)
   offers the QR sign-in flow (reuse `signInQr` from the real app — do not
   invent a new auth path), (c) after sign-in, uploads a uniquely-named test
   folder (e.g. `hcloud-spike-<date>/` containing one small text file with a
   known hash and one ~5 MB binary file with a known hash), (d) lists the
   channel history to confirm both files landed, (e) downloads both back
   through the Range path and compares hashes, (f) deletes the test folder
   from the channel afterwards.
3. Hariom signs in with the QR flow in the prototype window (his step, his
   account, his phone approving). No agent ever types a code or handles the
   session string; the session stays in the prototype's own IndexedDB.
4. Pass bar: upload → both files visible in channel history → download →
   hashes match → test folder deleted. Record the transcript (hashes, timings,
   any `FLOOD_WAIT` observed) in this folder as
   `SIGNED-IN-ROUNDTRIP-<date>.md`.
5. Afterwards, sign out from the prototype and delete its IndexedDB
   (`hcloud-mtproto` database) so no session lingers in a test build.

---

## 7. Go / no-go for the Tauri desktop path

**GO — with the design default as specified in PLAN D4.**

- **Tauri 2.12.7 is viable.** It builds and bundles small (3.29 MiB `.deb`,
  12.8 MB binary vs the ~269 MB Electron figure in RESEARCH §2.1), the JS
  bridge, IndexedDB, workers, WASM crypto and custom schemes all work, and
  the Rust ↔ JS seam carries real traffic.
- **Streaming default: the Rust Range seam, not the Service Worker.** The seam
  is proven on Linux (fetch + XHR + invoke, byte-exact 206s); the SW path is
  already **proven to fail** on one Tauri platform (Linux/WebKitGTK, custom
  scheme) and is unproven on the target platform. Designing the desktop
  streamer around the SW would repeat the exact unverified-assumption mistake
  this spike was run to catch. Keep the web UI's SW path untouched (it serves
  the browser); feature-flag the desktop build to the native seam, as PLAN §4
  already says. If the §5 Windows run shows the SW *also* working there, it
  may stay as a fallback — never as the default.
- **MTProto path: mtcute-in-JS (RESEARCH §2.7 option (a)), confirmed as the
  v1 approach.** No Rust MTProto port, no TDLib FFI, is needed to start Phase 3.
  The sync engine's Rust side talks to mtcute over the IPC/events path this
  spike proved. TDLib stays a parallel spike only if a concrete need appears.
- **Conditions on the GO:** (1) the §5 Windows run happens before any desktop
  streaming design is frozen — S2/S3 are *Linux-proven*, not *proven*; (2) S0
  (session encryption) gates shipping, unchanged; (3) the §6.1 signed-in
  round-trip happens before the sync engine is trusted with real data.

**No plan change is needed.** The plan already assumed the Rust seam (D4) and
mtcute-in-JS (§2.7 option (a)); this spike confirms both assumptions on Linux
and leaves exactly one open empirical question (Windows/WebView2 behaviour),
with the exact run written down to answer it.

---

## Appendix A — Final Linux run transcript (run 5, 28 Nov 2026 ~13:24 IST)

Full file: `results-run5-linux.jsonl`. Summary: **10 PASS, 1 FAIL** (11 checks).

```json
{"id":"boot","verdict":"PASS","detail":"suite started; origin=tauri://localhost href=tauri://localhost"}
{"id":"s2.register","verdict":"FAIL","detail":"register() rejected: serviceWorker.register() must be called with a script URL whose protocol is either HTTP or HTTPS"}
{"id":"s3.import","verdict":"PASS","detail":"@mtcute/web module imported in the WebView (incl. wasm crypto assets)"}
{"id":"s3.tauri-internals","verdict":"PASS","detail":"window.__TAURI_INTERNALS__ present"}
{"id":"s3.indexeddb-raw","verdict":"PASS","detail":"raw indexedDB.open + put + get round-trip OK"}
{"id":"s3.page-client","verdict":"PASS","detail":"BaseTelegramClient constructed (storage db=hcloud-spike-s2s3-page); kv round-trip OK (12 bytes identical); self.getCached(true)=null (null = no signed-in user, as expected); no connect()/call()/getMe() was invoked"}
{"id":"s3.worker-client","verdict":"PASS","detail":"TelegramWorkerPort.connect() resolved; TelegramClient layered on the port; worker spikeStatus: clientConstructed=true dbName=hcloud-spike-s2s3-worker kvRoundTripOk=true (wrote 12 bytes, read back identical); storage.self.fetch()=null (null = no signed-in user, as expected); no Telegram network call was made"}
{"id":"s3.rust-js-rust","verdict":"PASS","detail":"Rust emitted s2s3-rust-ping (event received (sentAt=1795873445684)); JS handler invoked js_pong; Rust recorded the pong with the exact nonce in ~531ms; status echoed: \"js-alive; mtcute checks done=7\""}
{"id":"seam.fetch","verdict":"PASS","detail":"status=206 Content-Range=bytes 100-199/1048576 bytes=100 bytesOk=true"}
{"id":"seam.xhr","verdict":"PASS","detail":"status=206 bytes=100 bytesOk=true"}
{"id":"seam.invoke","verdict":"PASS","detail":"native_range(100,199)=100 bytes bytesOk=true; native_range(0,1023)=1024 bytes fullOk=true"}
```

(Rust stdout for the same run, `run5-linux-stdout.log`, additionally shows the
two `[seam] request method=GET path=/test.bin range=bytes=100-199` lines —
the handler ran for each WebView request — and `page loaded: window=main
url=tauri://localhost` twice, which is Tauri loading the main window; harmless.)

## Appendix B — Versions pinned by this spike

| Piece | Version | Note |
|---|---|---|
| Tauri Rust core | **2.12.7** | CVE-2026-42184 pin (≥2.12.7); `tauri = "=2.12.7"` |
| `tauri-build` | **2.7.6** | Versions independently; there is no 2.12.x |
| `@tauri-apps/cli` (npm) | **2.12.6** | Latest 2.x on npm; there is no 2.12.7 npm package |
| `@tauri-apps/api` (npm) | **2.12.5** | Pinned `~2.12.0`; 2.13.0 is refused by the CLI as mismatched |
| `@mtcute/web` | **0.32.1** | Same as the live app |
| Rust toolchain | 1.99.1 stable | Pre-installed at `~/.cargo/bin` |
| WebKitGTK / libsoup / GTK | 2.52.6 / 3.0.4 / 3.24.41 | Ubuntu 24.04, apt-installed for this run |
| Node | 24.22.1 | Matches repo `engines` |

## Appendix C — Gate check

- Repo-wide `npm run verify` in `~/workspace/hcloud-live`, run twice at the end
  of this track (28 Nov 2026 ~13:45 IST): **PASS — "HCloud verification PASS:
  8 executed steps"**, exit 0. **Tests: 1081 passed (1081) in 64 test files
  (64 passed)** — the baseline holds exactly. ESLint: PASS; bundle-secret gate:
  PASS (scanned 21 files in `dist/`, no forbidden values).
  (Note: the spike initially broke the ESLint stage — Tauri codegen assets under
  the spike's `src-tauri/target/` were linted as JS. Fixed without touching repo
  config: the 4.1 GiB `target/` tree was moved out of the repo to
  `~/workspace/hcloud-spike-builds/s2-s3-target/`; the root config already
  ignores the main app's `src-tauri/target`, and flat config does not cascade
  per-directory configs, so a nested `eslint.config.js` could not fix it.
  The spike's hand-written sources still lint clean.)
- No changes were made outside `spikes/phase0/s2-s3/` (plus the moved build
  outputs in `~/workspace/hcloud-spike-builds/`). No `src/`, `packages/`,
  `android/`, `public/`, logo, deployment, worklog, or `.env` contact of any kind.
