# HCloud for Windows — build guide (Tauri shell, folder sync in)

**Scope:** the v1 Windows app is the HCloud web app in a Tauri 2 window
(`src-tauri/`), bundled as an **unsigned NSIS `.exe`** from GitHub Releases.
No code signing, no Microsoft Store submission, no MSIX in this round
(PLAN D11 / Q4: Store MSIX is the later trust route — Microsoft re-signs
it, so no certificate has to be bought).

**Status (29 Nov 2026):** the shell builds and runs on Linux (`.deb`
proof build — see §4), and **folder sync is in this build**: the engine
opens at startup, `~/HCloud` is created on first run, and files sync both
ways with the Telegram channel (see §3 + §6). **Nothing here is proven on
Windows yet:** the NSIS installer run, the first-launch SmartScreen
prompt, first sync convergence, and video playback from the Rust Range
seam inside WebView2 are all owed on a real Windows machine — the re-run
procedure is §5.

**Scope — folder sync is in (29 Nov 2026):** this build views, plays
and downloads the files in your Telegram channel, **and** syncs a
`~/HCloud` folder both ways with it. The engine opens at startup, the
watcher runs, and the JS executor moves real bytes through mtcute
(512 KiB protocol parts, resume from the last acknowledged part). Files
only in v1 — a folder rename is N file renames. No tray, autostart,
single-instance, or updater in v1. One seam response still caps at
32 MiB (the chunked downloader covers big single-GET downloads).

## 1. Prerequisites (all $0)

| Piece | What to install | Check |
|---|---|---|
| Rust (stable) | https://rustup.rs — install the stable toolchain, then **close and reopen the terminal** so `cargo` is on `PATH` | `cargo --version` (need ≥1.95; the Linux proof build used 1.99.1) |
| Node 24 | https://nodejs.org — the repo's `engines` pin is Node 24.x | `node --version` starts with `v24` |
| Visual Studio Build Tools | https://visualstudio.microsoft.com/downloads — "Build Tools for Visual Studio", workload **"Desktop development with C++"** (cargo needs `link.exe` + the Windows SDK; full Visual Studio with the same workload also works) | `cl.exe` on `PATH` in a Developer prompt |
| WebView2 Runtime | Preinstalled on Windows 11 and on Windows 10 via Windows Update. If the app reports it missing, install the Evergreen Runtime from https://developer.microsoft.com/en-us/microsoft-edge/webview2/ | The app window opens at all |
| Git | Any install, to get the repo | `git --version` |

## 2. Build the installer

```powershell
git clone <repo-url> hcloud-live
cd hcloud-live
npm install
npm run tauri:build -- --bundles nsis
```

What this does: `npm run build` first (typecheck + Vite build of the web
app into `dist/` + the bundle-secret gate), then the Tauri CLI compiles
the Rust shell in release mode and bundles the NSIS installer.

**Outputs** (paths are under the repo checkout):

- Installer: `src-tauri\target\release\bundle\nsis\HCloud_1.0.0_x64-setup.exe`
- Raw binary: `src-tauri\target\release\hcloud.exe`

`--bundles nsis` overrides the `deb` target in `tauri.conf.json` without
editing the file. A Windows cross-build from Linux **is** proven (29 Nov
2026, cargo-xwin 0.24.2 + cached MSVC SDK + makensis 3.09 — see the
installer worklog in `HCLOUD-PEAK-WORKLOG.md` for the exact command and
the `llvm-rc` symlink fix); the "NSIS can only be built on Windows" line
in earlier revisions of this doc is superseded. `.msi` is still not
buildable from Linux — not attempted.

> **Never build the desktop app with raw `cargo build`.** Only the Tauri
> CLI (`tauri build`) enables the `custom-protocol` feature: a plain
> `cargo build` — even `--release` — serves the dev URL instead of the
> bundled `dist/`, so with no dev server running the window is blank.
> (Phase 0, S2/S3 report §4.4 — this cost two 150-second watchdog runs
> to diagnose.)

## 3. Install and run

1. Double-click the `-setup.exe`. **SmartScreen will interrupt** — the v1
   installer is **unsigned** (no certificate bought, per PLAN Q4):
   click **"More info" → "Run anyway"**. This is expected, not a broken
   build; the landing page's download card says so plainly, and the
   Microsoft Store MSIX (which Microsoft re-signs) is the planned fix.
2. The app opens a single 1200×800 window directly on the app (`/app` —
   the sign-in page when signed out, the drive when signed in). There is no
   landing page in the desktop app.
   **Sign in separately on this device** (QR scan, ~30 s) — the desktop
   key is stored encrypted on this machine only, never copied from the
   web session. The sign-in page says plainly: "Signed in as a separate device."
   Sharing one session between two live processes risks
   `AUTH_KEY_DUPLICATED` and a killed session (PLAN D6).
3. First run needs network for sign-in; the shell itself loads offline.
4. **First sync:** on first launch the app creates `~/HCloud` and runs an
   initial convergence — files already in the channel download into it,
   files already in the folder upload. Watch the Account page's Folder
   sync card: it shows the real status (synced / syncing / paused /
   error with the reason), the folder path, and a pause/resume switch.
   A file edited on the web appears in `~/HCloud`; a file added locally
   appears in the app. If both sides edited the same file, the local
   copy is kept as a named conflicted copy — never silently overwritten.

## 4. Dev loop + the Linux proof build

```powershell
npm run tauri:dev
```

The dev window loads `http://localhost:1420`. Note the port: the repo's
Vite config serves the browser dev server on 5173; `tauri.conf.json`
forces the Tauri dev server onto **1420** via
`beforeDevCommand: "npm run dev -- --port 1420"`, so the Tauri `devUrl`
and the Vite server agree. Plain `npm run dev` (browser) still uses 5173.

**Linux proof build** (what CI / this VM does — `.deb` only):

```sh
export CARGO_TARGET_DIR="$HOME/workspace/hcloud-spike-builds/phase3-target"
npm run tauri:build -- --bundles deb
```

`CARGO_TARGET_DIR` must point **outside the repo**: the target tree is
multi-GB and must never land in the checkout (it also breaks the
repo-wide ESLint gate — Tauri codegen emits binary blobs with `.js`
extensions). The 28 Nov 2026 proof build produced a `.deb` bundle and a
release binary that launched under `xvfb-run` and loaded the real
`dist/` (page-load log `[hcloud] page loaded: window=main
url=tauri://localhost`); the Linux origin is `tauri://localhost`
because `useHttpsScheme` is Windows/Android-only — see §5. Launch proof:
the binary stayed up for the full 30 s timeout run with no panic or
error, and a screenshot of the running window shows the real HCloud
landing page rendered (hero, nav, vault scene — not a blank page):
`docs/WINDOWS-BUILD-launch-proof-linux.png`. Binary 14,100,520 bytes;
`.deb` 4,908,830 bytes (`HCloud_1.0.0_amd64.deb`).

## 5. The Windows re-run (proof still owed — S2/S3 report §5)

The Linux run proves the harness, the JS wiring and the Rust seam. It does
**not** answer the Windows question. Run the same checks on a real Windows
machine (Windows 10 22H2+ or 11; a clean VM is ideal — WebView2
bootstrapper behaviour is itself part of the test), using the Phase 0
spike procedure in
`spikes/phase0/s2-s3/S2-S3-REPORT.md` §5 (build the spike app the same
way, `npm run tauri:build -- --bundles nsis`, then the instrumented run
with `S2S3_AUTOQUIT=1` and read the JSONL transcript).

What to observe, in order:

| Check | Windows expectation | What it decides |
|---|---|---|
| `boot` | `origin=https://tauri.localhost` | Confirms `useHttpsScheme: true` took effect on Windows. If the origin is `http://tauri.localhost`, the setting did not apply — stop and report that first. |
| `s2.register` | **The open question.** PASS expected if WebView2 accepts Service Worker registration on `https://tauri.localhost`; FAIL with the exact error message if not. | Whether the Service Worker can stay as a streaming fallback on desktop. Either answer is acceptable — the Rust Range seam is the design default either way — but record the exact message. |
| `s2.range-fetch` | PASS only if a registered worker's `fetch` fires for the Range request (206 + `Content-Range` + exact bytes + the worker's postMessage). | Whether the SW path is usable at all on Windows, not just registrable. |
| `s3.*` (import, indexeddb-raw, page-client, worker-client, rust-js-rust) | All PASS, same details as the Linux run. | Whether the mtcute-in-WebView architecture transfers to WebView2. A FAIL here (especially `indexeddb-raw`) is the most important possible Windows finding — report it verbatim. |
| `seam.fetch` / `seam.xhr` | PASS (206, `Content-Range: bytes 100-199/1048576`, exact bytes). | Whether the Rust Range seam is fetchable from WebView2. |
| `seam.invoke` | PASS. | Rust-side ground truth (engine-independent). |

**Pass bar:** the run is *informative* if it produces the JSONL transcript
at all. It is a *Windows PASS for S2* only if `s2.register` **and**
`s2.range-fetch` both PASS on `https://tauri.localhost`. S3 is a Windows
PASS only if all five `s3.*` checks PASS. Anything else: paste the JSONL
into the Phase 0 log and re-discuss — do not work around it silently.

**Also note while there:** whether SmartScreen / the unsigned installer
interrupts the run, and whether WebView2 needed installing — both are
Phase 3 distribution facts (PLAN §4, RESEARCH §2.8), not spike failures.

## 6. Shell facts (what was pinned, and why)

| Piece | Version / value | Note |
|---|---|---|
| Tauri Rust core | `=2.12.7` | CVE-2026-42184 pin (≥2.12.7) |
| `tauri-build` | `=2.7.6` | Versions independently of `tauri` — there is no 2.12.x |
| `@tauri-apps/cli` (npm) | `^2.12.4` (installed 2.12.4) | Latest npm 2.x is 2.12.6; there is no 2.12.7 npm package |
| `@tauri-apps/api` (npm) | `~2.12.0` (installed 2.12.5) | `^2.12.0` floated to 2.13.0 and the CLI refused it as mismatched — pin `~2.12.0`, never float |
| Identifier | `com.hcloud.app` | Product name `HCloud`, version `1.0.0`. Settled 29 Nov 2026 (see §8): matches `docs/STORE-WINDOWS.md` Stage E and the Android appId. The earlier delivered installer used `dev.hcloud.app` — uninstall it before installing this build; no updater exists yet, so there is no migration. |
| Window | single `main`, 1200×800 (min 390×600) | `useHttpsScheme: true` **from the first release** — changing it later moves IndexedDB and strands user data. It is a per-window setting, Windows/Android-only; on Linux the origin stays `tauri://localhost`. |
| Frontend | `frontendDist: ../dist`, `devUrl: http://localhost:1420` | Same `dist/` as the web app |
| Bundle targets | `nsis` + `deb` | NSIS is the Windows v1 target; `deb` lets Linux prove the build |
| Capabilities | `core:default` + `core:event:default` | Event is Track B's grant (Range seam listens over Tauri events). No fs/shell/dialog grant. Downloads in the shell go through a same-origin `blob:` URL (29 Nov recheck, finding 4) — no download grant is needed. |
| Folder sync | **In this build (29 Nov 2026)** | Engine opens at startup (`main.rs` `.setup()`, fallibly — a failure is stored in `SyncEngineState` and the Account card shows the real reason, never a fake "synced"). `~/HCloud` created on first run; watcher + initial convergence; executor in `src/lib/desktopSyncExecutor.ts` (uploads/downloads through mtcute, 512 KiB parts, resume from the durable op queue); local IO via `sync_local_*` commands (`src-tauri/src/sync/localio.rs`, paths validated under the root); conflicts via the Account card (Keep both / Keep local / Keep remote). Known v1 gaps: a local edit landing during an active download is overwritten by the download's temp move on completion; remotely-trashed files leave the local copy on disk; no bandwidth limit (unlimited in v1). |
| CSP | `app.security.csp` mirrors the web CSP from `vercel.json` (minus `upgrade-insecure-requests`, plus `ipc: http://ipc.localhost` so Tauri IPC stays reachable) | `devCsp` is the dev variant (allows Vite HMR on `ws://localhost:1420` + `unsafe-inline` for the dev client) |
| Icons | generated from `resources/icon-only.png` via `tauri icon` | `icon.ico` (16–256 px, 6 sizes) + 32/128/256 PNGs + `icon.png` in `src-tauri/icons/` |
| `productName` | `HCloud` | May not contain `/` — `tauri build` rejects it |

## 7. Troubleshooting

- **`cargo` not found:** Rust lives in `~/.cargo/bin`, which the default
  `PATH` does not include on this VM. Add it (`export
  PATH="$HOME/.cargo/bin:$PATH"`) or document it on the build machine —
  no rustup reinstall is needed.
- **`gdk-3.0` / `webkit2gtk-4.1` not found by pkg-config:** the `-dev`
  packages are missing. On Ubuntu 24.04:
  `apt-get install libwebkit2gtk-4.1-dev libgtk-3-dev
  libayatana-appindicator3-dev librsvg2-dev`. If apt reports
  held-broken-packages on `libzstd1` (this image ships a hatch-patched
  `1.5.5+dfsg2-2build1.1+hatch2` while `libzstd-dev` demands exactly
  `1.5.5+dfsg2-2build1.1`): downgrade that one package first —
  `apt-get install --allow-downgrades libzstd1=1.5.5+dfsg2-2build1.1`.
- **Blank window after a raw `cargo build`:** expected — see the warning
  in §2. Rebuild with `tauri build`.
- **CLI refuses the build with "Found version mismatched Tauri
  packages":** `@tauri-apps/api` floated past the CLI's minor. Pin
  `~2.12.0` and reinstall.
- **`npm install` as root fails with EPERM chown:** on this VM the
  working route is to copy the tree to `/var/tmp/hcloud-install-copy`
  with `.env` **excluded and verified absent**, install as user `nobody`,
  and copy `node_modules` back.

## 8. Open decisions (not Track A's call)

- **Identifier — SETTLED 29 Nov 2026:** `com.hcloud.app`. Reasoning:
  it matches `docs/STORE-WINDOWS.md` Stage E and the Android appId
  (`com.hcloud.app`), so one identity covers the store listing, the
  updater, and the mobile app. No updater exists yet, so there is no
  migration cost — but the earlier delivered installer used
  `dev.hcloud.app`, so that build must be uninstalled before this one
  is installed. Changing the identifier after the first public release
  would break update continuity; that is why it was settled now, before
  shipping sync.
- **Code signing / Store:** PLAN Q4 — ship unsigned + "Run anyway"
  guide, then Microsoft Store MSIX as the trust route (free
  registration, Microsoft re-signs), or pay ~$129/yr for an OV
  certificate later. Store MSIX is **not** in this round.
