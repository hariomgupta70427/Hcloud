# Windows Round 3 — progress

Scope: 2 user-reported bugs on the delivered v1.1 build. Fix, test, recompile, deliver v1.2 installer + portable. Do NOT touch landing files (hero round-8 agent is editing those), session/auth core, Brand/logo, or the Android Gradle build (APK rebuild is a separate step after hero round 8 lands).

## Baseline

- Vitest at round start: **1757 passed (1757)** (started 16:42, finished ~16:47; the brief's 1741/1741 is stale — hero round 8 added tests concurrently). Baseline for this round is 1757; final count must be >= 1757 plus this round's new tests.
- Cargo baseline: lib 75/75, bin 55/55, integration 3/3 (round 2).
- Version at start: 1.1.0 everywhere.

## Diagnosis (29 Nov ~22:15 IST)

### BUG 1 — `sync_pick_folder` not found: CONFIRMED, wider than reported

- `main.rs` builds the app itself (fn main, inline `generate_handler![]`); it does NOT call `lib.rs::with_sync_engine` (dead code — only referenced in lib.rs itself).
- Enumerated all `#[tauri::command]` fns vs main.rs's handler list: **42 defined, 38 registered; exactly 4 missing** — `sync_register_watched_folder`, `sync_unregister_watched_folder`, `sync_list_watched_folders`, `sync_pick_folder`. All four are invoked by the frontend (`src/lib/desktopSync.ts:455/463/468/474`). So in v1.1 the WHOLE watched-folders feature is dead (list, pick, register, unregister), not just the picker — the user's error was the picker because the banner calls it first.
- Root cause: round 2 added the 4 commands to the `sync_invoke_handler()` helper in `commands.rs` (which nothing calls) but not to main.rs's own list. The header comment in main.rs still says "All 28 sync commands" — stale since round 2 (28 + 4 = 32).
- Why tests missed it: `src/test/desktopSync.test.ts` mocks `invoke`, so it verifies the frontend calls the right names but never that Rust registers them.
- Fix: add the 4 commands to main.rs's `generate_handler!` (after `sync_set_root`, matching the helper order) + fix the two stale "28" comments + a Rust regression test in main.rs that parses the command-defining sources and asserts every `#[tauri::command]` fn is named in the handler block.

### BUG 2 — no public share link on Windows: CONFIRMED, two layers

- **Layer 1 (primary): Worker CORS blocks native shells.** The Worker's `ALLOWED_ORIGINS` = {https://hcloud.pages.dev, http://127.0.0.1:5173, http://localhost:5173}. Live-proved: OPTIONS preflight from `https://tauri.localhost` → 204 with NO `Access-Control-Allow-Origin`; same for `https://localhost` (Capacitor). POST /share from the Tauri origin → 201 Created but NO ACAO header, so the WebView's fetch cannot read the response — "Create public link" fails on Windows (and Android) with a network error. Control: POST from https://hcloud.pages.dev → 201 WITH ACAO.
- **Layer 2 (discoverability): the viewer share flow never offers creating a public link.** The viewer header has only "Share" (same-account) + "Share via…" (native sheet, same link); `publicShareState` renders uploading/ready/error but no setter ever sets 'uploading' — Batch 4I deleted the viewer's creator (`sharePublicViewing`). Creation lives only in the Details pane, which the user never found. The FileMenu "Share" title ("copy link or create a public link") promises what the viewer does not offer.
- **The Worker preview itself is FINE and already live.** Live-proved with a real probe (70-byte PNG, key u3sVM0ADrNf2B5IsyOENMQ): GET /f/:key as a browser → preview page with `<img src="/f/...">` + "no account needed" + Download button; raw GET → 200 `image/png`, `Content-Disposition: inline`, `Accept-Ranges: bytes`, `Cache-Control: no-store`. No login anywhere. (Track D live-verified the same for MP3/MP4 on 28 Nov.)
- Fix: (i) Worker: add `https://tauri.localhost`, `https://localhost`, `capacitor://localhost` to ALLOWED_ORIGINS + CORS tests in shareWorker.test.ts + redeploy via `cf_r2.py upload-worker 858819055faa0ac4f449e3ec5d10d45a hcloud-share workers/hcloud-share.js hcloud-shares` (established route, worklog line 389/471). (ii) App: add a "Create public link" action in the viewer share area, sharing the creation path with Details (extract a shared helper), with the 100 MB cap handled honestly; same shared code covers Android. (iii) Live-verify after redeploy: preflight + POST from the Tauri origin, preview pages for image/audio/video/PDF, Range 206, revoke all probes.
- Live probes created during diagnosis (REVOKE before finishing): u3sVM0ADrNf2B5IsyOENMQ / eULGrqVMZtdJE9zDPWD8hg (web-origin PNG); vFRU3WUcEpzfSaZK2hLQRA / ei6iWSDYUNBo3WUdZafDkw (Tauri-origin PNG).

## Checkpoints

- [ ] BUG 1: failing Rust registration test first, then fix, test green.
- [ ] BUG 2: Worker CORS fix + tests; viewer "Create public link" + tests.
- [ ] Worker redeployed; live verification (preflight/POST/preview per type/Range/revoke).
- [ ] `npm run verify` PASS; cargo pass; .deb rebuild + xvfb smoke.
- [ ] Cross-compile LAST: v1.2 installer + portable, hashes verified, copied to ~/workspace/hcloud-installers/.

## ~22:47 IST — BUG 1 FIX APPLIED + TEST GREEN (red→green proven)
- Background cargo test (proc_47936a0e2965) had FAILED as designed: `sync/commands.rs defines #[tauri::command] sync_register_watched_folder but main.rs never registers it in generate_handler!` — the exact user-facing failure, test-first.
- Fix: added the 4 commands (`sync_register_watched_folder`, `sync_unregister_watched_folder`, `sync_list_watched_folders`, `sync_pick_folder`) to main.rs `generate_handler!` after `sync_set_root`, with a comment pinning why; fixed the two stale "28 sync commands" comments → 32. NOTE: `sync_invoke_handler()` in commands.rs is still dead code (called by nothing) — it must never be trusted as the registration list; the test parses main.rs's own handler block.
- Re-ran: `test tests::invoke_handler_registers_every_tauri_command ... ok` (1 passed, 55 filtered). BUG 1 fix confirmed at the Rust level; the folder picker opening on his real machine is still unproven until his test.

## ~22:47 IST — BUG 2 helper suite 9/9
- 101 MB blob test timed out because it allocated a real 106 MB string in jsdom. Fixed by passing a size-only stand-in (`{ size: 101 * 1024 * 1024 } as Blob`) — the helper only reads `.size` before refusing, so the check is proven without the allocation.
- `src/test/publicShareFlow.test.ts`: 9 passed in 18ms. Worker CORS suite still 14/14.
- Next: viewer "Create public link" wiring in FilesPage (refactor `createDetailsPublicLink` to the shared helper; idle branch in the viewer body), then Worker redeploy + live probes + full gate + v1.2 build.

## ~22:55 IST — BUG 2 viewer wiring DONE (typecheck clean)
- `src/pages/FilesPage.tsx`: (1) `createDetailsPublicLink` refactored onto the shared `createPublicLinkForEntry` helper — same cap/reuse/refusal behaviour, ~60 lines of hand-rolled plan/read/cap/upload deleted; (2) new shared `readBlobForPublicShare` (Tauri size-verified ranges / web download-URL fetch) used by both creators; (3) new `createViewingPublicLink` + an idle branch in the viewer body: "Create public link" button + "no sign-in, expires in 30 days, revocable" note when shareable; honest cap note (`This file is X — public links are capped at 100.0 MB…`) when over cap; empty-file note when size is 0; (4) header "Share" relabelled "Share · this account" so the in-app link is never mistaken for a public link; (5) removed the now-unused `uploadPublicShare`/`savePublicShare` imports (the helper owns upload + record now). Stale Batch 4I comments updated to Round 3.
- Android: no separate share flow exists — Android runs the same FilesPage/viewer, so it gets the same button via this shared code, and the Worker CORS fix already covers `capacitor://localhost`. Known limit, unchanged: the native "Share via…" sheet still shares the same-account link (Phase 2 Track A behaviour); the public link is created + copied from the viewer/Details.
- `npx tsc --noEmit`: exit 0. Full `npm run verify` + vitest count still to come at the gate.
- Next: Worker redeploy, live probes (preflight + POST from the Tauri origin, preview pages per media type, Range 206), revoke all probes, full gate, .deb smoke, v1.2 build.

## ~23:05 IST — Worker REDEPLOYED + LIVE-VERIFIED (BUG 2, end to end)
- Deploy: `cf_r2.py upload-worker … hcloud-share workers/hcloud-share.js hcloud-shares` → "uploaded worker hcloud-share, id=hcloud-share".
- Preflights (OPTIONS /share): `https://tauri.localhost` → ACAO ✓; `https://localhost` → ACAO ✓; `capacitor://localhost` → ACAO ✓; `https://evil.example.com` → NO ACAO ✓ (arbitrary origins still denied).
- POST /share from the Tauri origin: 201 for all 4 types — PNG (68 B), MP3 (417 B), MP4 (28 B), PDF (422 B, minimal valid), each with url/key/revokeToken/expiresAt 2026-12-29 (30 days). Keys: tt1EPnQjsWFHIvnNE-MeeA / Q2WVnJXWID2CZwP-ddUwoQ / kCMLw1NRQWo5OMBs7NbVrQ / S3FmwYjz5x7ty-7179nhZg.
- Preview pages (/p/<key>): PNG `<img`, MP3 `<audio`, MP4 `<video`, PDF `<iframe` — all with a Download button, no login mention anywhere.
- Raw GET /f/<key>: 200, correct Content-Type, `Content-Disposition: inline`, `Accept-Ranges: bytes`, exact Content-Length. Range bytes=0-9 → 206 + correct Content-Range, all 4 types. `?download=1` → attachment disposition ✓.
- Honesty note: probe media are synthetic minimal files (1x1 PNG real; MP3/MP4/ PDF bytes minimal) — they prove markup + headers + CORS, NOT real playback. Real audio/video playback from a public link is his test.
- Revoke: all 8 probes revoked (4 new + 4 diagnosis: u3sVM0ADrNf2B5IsyOENMQ, vFRU3WUcEpzfSaZK2hLQRA) — revoke=200, GET after = 404 for every one. Nothing live left over.
- Next: full gate (npm run verify + vitest + cargo test), version bump 1.2.0, .deb rebuild + xvfb smoke, Windows cross-compile.

## ~23:30 IST — FULL GATE GREEN (verify + cargo)
- `npm run verify`: PASS, 8 steps (root typecheck, core typecheck, ESLint, vitest, production build + bundle-secret scan, licence gate, generated-text scan, plan scope check). Golden SKIP (no golden/), gitleaks SKIP (binary absent). Vitest: **1770 passed in 111 files** (round-start baseline 1757; +13 — 11 are round 3's: 2 Worker CORS + 9 publicShareFlow; the other 2 are hero round 8's concurrent additions). First verify attempt was SIGTERM-killed at ~86 s by a runtime restart; the retry (output to a log file) passed in ~6.5 min.
- `cargo test` (full): **lib 75/75, bin 56/56, integration 3/3** (baseline was 75/55/3; +1 = the new registration test). The first run failed to LINK: a runtime restart had wiped the GTK -dev packages AND the apt cache (0 .debs left), and `apt-get install libwebkit2gtk-4.1-dev …` is blocked — libzstd-dev requires libzstd1 = 1.5.5+dfsg2-2build1.1 but the image ships 1.5.5+dfsg2-2build1.1+hatch2. Workaround (no system-lib downgrade): installed only the RUNTIME packages (libwebkit2gtk-4.1-0, libjavascriptcoregtk-4.1-0, libsoup-3.0-0) and created unversioned linker symlinks in /usr/lib/x86_64-linux-gnu/ (libgtk-3, libgdk-3, libatk-1.0, libgdk_pixbuf-2.0, libsoup-3.0, libjavascriptcoregtk-4.1, libwebkit2gtk-4.1, libdbus-1 → .so.3). Build-script caches survived, so no .pc files were needed. NOTE: these symlinks + the runtime libs live in the VM image, not the repo — another restart may wipe them again; the .deb/Windows builds below will prove whether they hold.
- Next: version bump 1.2.0 (package.json, tauri.conf.json, Cargo.toml, main.rs test, tauriShell.test.ts — package-lock.json root stays 1.0.0, pre-existing, same as round 2), .deb rebuild + xvfb smoke, Windows cross-compile.

## ~23:40 IST — .deb BUILD + XVFB SMOKE PASS (v1.2.0)
- Version bump 1.2.0 applied to all 5 pins (package.json, tauri.conf.json, Cargo.toml, main.rs `config_product_identity` test, tauriShell.test.ts); no 1.1.0 pins left. package-lock.json root stays 1.0.0 (pre-existing, same as round 2 — not touched).
- `.deb` build: first attempt failed at bundle time — `Can't detect any appindicator library` (tauri-cli panic; the release Rust build had already finished in 1m 57s). Fix: installed runtime `libayatana-appindicator3-1` (no -dev needed) + `libayatana-appindicator3.so` symlink + a minimal `ayatana-appindicator3-0.1.pc` shim (no Requires line — gtk+-3.0.pc is also absent; the file is labelled as a shim). Retry: **EXIT 0 — `HCloud_1.2.0_amd64.deb`, 7,628,896 B, sha256 b5155c21b8f9158cd55518971d196d309a81a4ccf2cdbd1c243076ab277537f6**. Bundled dist stamp 2026-11-29T17:32:28.276Z (from the app footer in the smoke screenshot — current).
- xvfb smoke (Xvfb :99, 1280x800, 40 s): **PASS** — exit 124 (stayed up the full timeout), `[hcloud] sync engine opened`, `page loaded: window=main` ×2, `page loaded: window=tray` ×2, no panic. Only the known libayatana-appindicator D-Bus warnings (no session bus in headless xvfb; Windows tray unaffected). Screenshot `hcloud-round3-probes/smoke/smoke-30s.png`: real sign-in page in DARK by default ("Sign in to HCloud", Scan QR code / Phone number, "Sign-in could not be completed. Error: load failed" + Start again — the same environmental no-Telegram-reach as round 2, not a regression).
- Next: Windows cross-compile LAST, artefact verification, copy to ~/workspace/hcloud-installers/, final report.

## ~23:50 IST — WINDOWS v1.2.0 BUILT, VERIFIED, DELIVERED (ROUND 3 COMPLETE)
- Cross-compile took 3 attempts (all environment, no code): (1) tauri-winres `NotAttempted("llvm-rc")` — /usr/lib/llvm-18/ wiped by a restart; fixed with `apt-get install -y llvm-18 clang-18`. (2) cc-rs `failed to find tool "clang-cl"` — cargo-xwin's cache symlink `~/.cache/cargo-xwin/clang-cl -> /usr/bin/clang` was broken (/usr/bin/clang gone); fixed with `apt-get install -y clang`. (3) EXIT 0 in ~4 min. Also reinstalled makensis 3.09 and p7zip-full (both wiped too).
- Artefacts (same identifier com.hcloud.app, version 1.2.0, install over v1.1, no uninstall; unsigned — SmartScreen "More info → Run anyway" as before):
  - Installer `HCloud_1.2.0_x64-setup.exe`: 4,623,429 B, sha256 9d7a8068802e79173c3ca2f5337443c3431ea2b9f242a3bc258e96677e1ed1cd; PE32 GUI Intel 80386, NSIS self-extracting archive.
  - Portable `hcloud.exe`: 13,691,904 B, sha256 9e50850425298e19a8e6f9f24937989cdeb1706f1ecfba0972246e0f80bf8bd4; PE32+ GUI x86-64.
  - 7z listing: NSIS-3 Unicode, 8 files incl. hcloud.exe 13,691,904 + uninstall.exe + nsis_tauri_utils.dll. installer.nsi line 56: `INSTALLWEBVIEW2MODE "downloadBootstrapper"` (downloads the WebView2 bootstrapper from Microsoft at install time if missing). Bundled dist stamp 2026-11-29T17:40:26.962Z (rebuilt by this build's beforeBuildCommand — current).
  - Copies in ~/workspace/hcloud-installers/: HCloud-Windows-Setup-v1.2.exe / HCloud-Windows-Portable-v1.2.exe (hashes verified identical to build outputs).
  - Links (expire 2026-12-01 ~17:47 UTC / ~23:17 IST 1 Dec): installer https://muse.ai/files/1419596467897362/1117700277305552/btqje7ba0m99gt3igsglxzsj/HCloud-Windows-Setup-v1.2.exe ; portable https://muse.ai/files/1419596467897362/1520543303466781/mkfsnfoi4p43dy9ncqm6585c/HCloud-Windows-Portable-v1.2.exe
- ROUND 3 DONE. Full gate: verify PASS (vitest 1770/1770 in 111 files), cargo lib 75/75 bin 56/56 integration 3/3, .deb + xvfb smoke PASS, Worker live-verified + all probes revoked. Unproven until his Windows test: folder picker opening, public preview rendering per media type from a signed-out browser (synthetic probes proved markup/headers/CORS, not real playback), 100 MB cap behaviour, NSIS install + WebView2 bootstrap on a clean machine.
