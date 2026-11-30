# Android Viewer + Playback + Mobile Design Round — v1.2.2 — progress

Scope: fix the 9 issues the user found testing v1.2.1 on his phone (screenshots 30 Nov 2026 08:47–08:48 IST). v1.2.1 LAYOUT fixes WORK (tab bar fits, FAB visible). This round is viewer/playback/header/design. No landing (PARKED), no Windows/Tauri/Worker, no new features, no brand/logo changes.

## Baseline

- Vitest at round start: **1790 passed (1790) in 113 files** (run 30 Nov, confirmed).
- Version at start: 1.2.1 (package.json). Target: 1.2.2.
- File count question from last round: ANSWERED — screenshot 4 shows '41 files · 4 folders · 13.3 GB stored'. Sync catches up; no sync bug. Maqbool duplicate (3.37 GB, Nov 28 vs Oct 9) still his call; delete nothing.

## Diagnosis — issue 1 (MP3 does not play) — the important one

**Evidence on the phone:**
- mp3 (Kina Chir, 8.29 MB) opened 08:47: media element MEDIA_ERR_SRC_NOT_SUPPORTED; the 16-byte probe fetch of the same SW URL failed with `TypeError: Failed to fetch` after **58 ms**; the failure card says "Service Worker bridge is the fault. Nothing was ever fetched from Telegram."
- The SAME SW URL played the Dhindora MKV (3.83 GB) at 08:48 — 0:03/4:02:19, metadata + duration present. Same transport, same code path (`planClick` → `resolveStreamUrl` → `/hcloud-stream/...`), one minute later.
- The click gate (`buildStreamGate` → `streamGate`, filesView.ts) reads `navigator.serviceWorker.controller?.scriptURL` LIVE at click time and refuses with 'not-ready' when it is null or foreign. The mp3 viewer OPENED (player + failure card, not the not-ready card), so the gate PASSED: our worker (`/hcloud-sw.js`) WAS the controller at click time. The cold-start "no controller yet" theory is therefore OUT.
- The SW's fetch handler (public/hcloud-sw.js) can never produce a TypeError: every path returns a Response (failures carry status + X-HCloud-Stage). A fetch that rejects in 58 ms never reached the SW's handler at all.

**Mechanism (proven in Capacitor source, in this checkout):**
- `capacitor.config.ts`: `resolveServiceWorkerRequests: true`.
- `node_modules/@capacitor/android/.../Bridge.java:283-290`: when true, Capacitor installs a `ServiceWorkerClient` whose `shouldInterceptRequest` delegates to `getLocalServer().shouldInterceptRequest(request)`.
- `WebViewLocalServer.shouldInterceptRequest`: for `https://localhost/hcloud-stream/...` the URI matcher finds the asset handler, `isMainUrl` is true → `handleLocalRequest`. The Range branch returns a **404 WebResourceResponse** when the asset stream cannot be opened (missing asset); the extension branch (`.mp3`/`.mp4`/`.pdf` in the name) likewise returns a non-null response. A non-null return from `ServiceWorkerClient.shouldInterceptRequest` means the Service Worker is BYPASSED for that request — the local server answers 404 (with a body stream that fails on read, which surfaces as a network error / TypeError) before the SW ever sees it.
- So: **with `resolveServiceWorkerRequests: true`, same-origin stream fetches are answered by Capacitor's local server (404, no such asset) and the SW never serves them.** The probe's 58 ms TypeError is exactly that.
- Caveat (honest): the MKV playing at 08:48 shows the bypass is NOT absolute — some stream requests DO reach the SW (media-element requests evidently take a different path than fetch(), or the bypass is timing-dependent). The exact split (fetch vs media, or a registration window) is unresolved from here; the S1 spike APK on his phone (range fetches + real <video> in the same WebView) is the instrument that would settle it. The fix below does NOT depend on resolving the split.

**Fix (decided): SW-first with AUTOMATIC reader-backed fallback — do NOT build a native loopback server (the evidence does not require it; the SW demonstrably serves sometimes).**
- Keep the SW URL as the primary src (fast, full seeking when it works).
- On a transport failure (classifier kind no-response / error-status / empty-body), automatically switch to the reader-backed path instead of stopping at the red card: files ≤256 MiB → whole-file blob via the MTProto reader (no SW, no network request — a blob: URL cannot be bypassed); media >256 MiB → growing blob via `progressiveBridgeBlob` with a reader-backed fetchRange (1 GiB cap, same as desktop dead-seam path); image/pdf/other >256 MiB → download-only. Show an honest note ("Streaming didn't answer — playing from a local copy").
- `playFromMemory` currently fetches the SW URL — the same URL that just failed. Fix it to fetch via the reader, so the manual button actually works as a fallback.
- New modules: `src/lib/readerRange.ts` (`fetchRangeViaReader`, using `getStreamReader` + `TelegramFileReader.read`) and `src/lib/webPlayback.ts` (`resolveWebPlaybackSource`, mirroring `desktopPlayback.ts`'s selection but for the Capacitor/web shell).
- Verification here: unit tests (reader range, selection branches, fallback decision), headless render with a stubbed failing SW asserting the viewer switches to the blob path with the note. The phone verdict (does the mp3 play via the fallback) is HIS — do not claim it until he confirms.

**Also checked:** 'Play from memory instead' as written does NOT work as an interim path on this phone — it fetches the same SW URL that just failed. That is why the fix re-roots it on the reader.

## Diagnosis — other issues (confirmed in code)

2. **PDF blank.** Viewer uses `<iframe src={SW URL}>` (FilesPage.tsx ~4598); Android WebView has no built-in PDF viewer, so the frame stays white. Fix: pdf.js canvas renderer (pdf.worker.min.mjs already bundled for thumbnails — see thumbnails.ts), bytes via the reader (not the SW URL) on Capacitor; pinch zoom + page controls.
3. **Video fullscreen.** ViewerOverlay header fullscreen does `dialog.requestFullscreen()` — the WHOLE dialog (title, share buttons, text) goes fullscreen. The player's own fullscreen (`MediaPlayer.toggleFull` → `box.requestFullscreen()` on `.hc-video-shell`) is the correct target. Fix: hide the header fullscreen button for the media variant (player keeps its own), attempt landscape lock on entering fullscreen. The red-bar frame on the HEVC MKV is inside the video frame (decode artifact, MKV/HEVC unofficial) — verify it is not a layout bug and say so.
4. **Pinch zoom missing.** ZoomableImage has wheel zoom only. Add touch pinch (two-pointer tracking) via a pure `pinchZoom` helper in zoomMath.ts; apply to images and the PDF renderer.
5. **Header congested.** Topbar holds breadcrumb + search field + view toggle + Search ⌘K + Density + Settings + ThemeToggle + avatar (~391px+ vs 390px viewport). Fix: mobile single row — search field (flex-1) + avatar + ONE overflow menu (view/density/Search-all/settings/theme); breadcrumb hidden on mobile (current folder is already the page title); "/" kbd hidden on mobile.
6. **Viewer toolbar wraps.** 'Share · this account' (3 lines) / 'Share via…' (2 lines) in the viewer header. Fix: compact non-wrapping action buttons on narrow screens (icon + short label, flex-shrink 0, white-space nowrap) — verify at 360px.
7. **Desktop hints on mobile.** `.hc-help` ('Click to select · double-click to open · Ctrl/Cmd-click…') renders on touch. Fix: hide via `@media (pointer: coarse)` (text stays in DOM, so the batch4i-chrome test still passes).
8. **Interrupted uploads clutter.** 15 unfinished; rows show 'interrupted — 0 of N pieces' + Resume/Discard in the main list. Fix: split into a collapsible 'Unfinished uploads' section above the main list (count kept in the header meta); verify the Resume code path (askToResume → file picker → checkResume → resumeUpload) works in the shell; delete/discard nothing without his say-so.
9. **Mobile design pass.** Viewer becomes a proper full-screen sheet on phones (dialog inset 0, no radius); clean action rows; Files list spacing/FAB/empty states tidy. Ink & Pine identity kept. No landing, no logo.

## Implementation plan (test-first, AGENTS.md)

- `src/lib/readerRange.ts` (NEW): `fetchRangeViaReader(ref)` — one cached `getStreamReader` + `readAll`; `loadFileViaReader(ref)` — whole file as a size-verified Blob. Used by the playback fallback, playFromMemory, PDF bytes, image error fallback.
- `src/lib/webPlayback.ts` (NEW): `isNativeApp()` (`'Capacitor' in window`; FilesPage switches to it), `resolveWebPlaybackSource(ref, kind)` — mirrors desktopPlayback: non-native → `{web, SW url}`; native → reader blob ≤256 MiB / progressive >256 MiB media (1 GiB cap) / download-only image|pdf|other >256 MiB; `shouldAutoFallback(kind)` — transport kinds no-response|error-status|empty-body only (never decode/aborted).
- `src/lib/zoomMath.ts`: pure `pinchZoom` helper (two-pointer start/current → scale/pan).
- `src/components/PdfViewer.tsx` (NEW): pdf.js canvas, bytes via `getBytes`, page prev/next, fit/actual, pinch zoom, loading/error states; deps-injectable pdf.js loader.
- `src/components/TopActionsMenu.tsx` (NEW): overflow menu (view, Search all, Density, Settings, Theme) — HeaderProfileMenu pattern.
- FilesPage.tsx (CRLF): onMediaError auto-fallback; playFromMemory via reader in shell; PDF → PdfViewer in shell; image onError → reader blob; viewer actions `hc-viewer-action` + short/long labels; topbar mobile collapse + TopActionsMenu; unfinished section (row renderer extracted to `renderFileRow` so both lists share it); `.hc-help` untouched in JSX (CSS hides it).
- ViewerOverlay.tsx: header fullscreen hidden for variant media; ZoomableImage pinch + onError prop.
- MediaPlayer.tsx: toggleFull attempts landscape lock (video, guarded).
- index.css: mobile header rules, viewer-action nowrap, coarse-pointer .hc-help hide, viewer full-screen sheet ≤640px, PdfViewer + unfinished-section styles, list spacing.
- Harness: v1.2.1 probe pattern (probe.html + vite.config.probe.ts + src/probe-mount.tsx + stubbed index, CDP Chromium 1254) at 360/390/411; screenshots in ~/workspace/hcloud-viewer-evidence/.

## Checkpoints

- [ ] Issue 1: SW-bypass diagnosis recorded; readerRange + webPlayback; auto-fallback on transport failure; playFromMemory re-rooted; tests.
- [ ] Issue 2: PDF via pdf.js canvas (reader bytes), pinch zoom, page controls; tests.
- [ ] Issue 3: header fullscreen hidden for media; player fullscreen targets shell only (+ landscape attempt); tests.
- [ ] Issue 4: pinch zoom helper + ZoomableImage + PDF; tests.
- [ ] Issue 5: mobile header redesign (search + avatar + overflow menu); tests + screenshots.
- [ ] Issue 6: viewer actions no-wrap at 360/390/411; tests + screenshots.
- [ ] Issue 7: .hc-help hidden on coarse pointers; test.
- [ ] Issue 8: unfinished-uploads section; Resume path verified; tests.
- [ ] Issue 9: mobile design pass (viewer sheet, list spacing); screenshots.
- [ ] Harness: real FilesPage + viewer render at 360/390/411, zero overflow, no wrapped buttons, header fits, PDF canvas present, fullscreen target = video shell.
- [ ] Full gate: npm run verify PASS; vitest green (baseline 1790/113).
- [ ] APK v1.2.2 built; cert checked vs 6573f58a… (v1.2.1 key — copy backup keystore to ~/.android/debug.keystore for BOTH homes first); upload + link.

## 2026-11-30 ~04:05 IST — FilesPage + CSS wiring DONE; androidViewer tests 15/15

- FilesPage: `onImageError` (reader fallback for images in the shell, ≤256 MiB, note via playbackNote), `activate` PDF over-cap check (>256 MiB in shell → playbackDownloadOnly + note), PDF branch replaced with `PdfViewer` in the shell (iframe kept on web), `ZoomableImage onError={onImageError}`, header wired with `TopActionsMenu` (view/search/density/settings) + `hc-cmdk-btn` / `hc-settings-btn` classes, viewer share buttons get `hc-viewer-action` + short/long label spans.
- CSS (src/index.css): ≤640px hides crumbs, view-toggle, CmdK button, Settings, theme toggle, search kbd; shows `.hc-top-menu` (hidden on desktop); `.hc-viewer-action` nowrap + short/long switch; `@media (pointer: coarse) .hc-help { display: none }` (text stays in DOM); viewer full-screen sheet ≤640px (backdrop safe-area only, dialog borderless/radius 0, 100%); `.hc-pdf-*` styles; `.hc-unfinished*` styles (inner list borderless — .hc-files is a bordered box itself); `touch-action: none` on `.hc-zoom-stage` (base) + `.hc-pdf-stage`.
- `src/test/androidViewer.test.tsx` — 15/15 PASS: 7 CSS pins; header menu present/opens/view-switch works; unfinished section collapsed (row out of main list) + expands with Resume/Discard; viewer share buttons non-wrapping with short label; PDF in shell renders pdf.js canvas (600×800) from reader bytes, no iframe; 300 MB PDF download-only + note, reader never asked; audio auto-fallback end-to-end (SW URL → error → probe fails → reader blob, "local copy" note, no "Transport failure" card).
- Test-harness findings (worth keeping): jsdom has no SharedWorker/SW, so the click gate refuses every file — stub `navigator.serviceWorker` (controller scriptURL …/hcloud-sw.js) + mock `@/lib/mtprotoPort` (supportsMtprotoWorker true, getMtprotoClient no-op); jsdom `canPlayType` returns '' so the open-mode probe refuses audio/video — stub `HTMLAudioElement.prototype.canPlayType`; double-click must target the MAIN-list row — the Recent strip renders the same names as tiles first; icon+label buttons have a leading space in textContent (trim before comparing); the `pdfjs-dist` module mock also covers thumbnails' dynamic import (harmless here).
- REMAINING: browser harness (real FilesPage + viewer at 360/390/411 + screenshots) → full `npm run verify` → v1.2.2 APK build (signing key 6573f58a…).

## 2026-11-30 ~04:25 IST — Browser harness GREEN at 360/390/411 (real FilesPage, Chromium 1254)

- Harness: probe vite server (8932) + CDP, touch emulation (coarse pointer), evidence ~/workspace/hcloud-viewer-evidence/ (15 PNGs + 3 JSONs + summary). Probe files: probe.html, vite.config.probe.ts, src/probe-mount.tsx, src/probe/{indexStub,streamBridge,mtprotoPort}.ts (stub index mirrors his screenshots; stub reader returns a REAL minimal PDF + 1x1 PNG, zeros for mp3/MKV so the blob swap is real but decoding fails — a fake-bytes artifact).
- Results (all widths): overflowX false, scrollWidth == innerWidth; search 262/292/313px (was 0); menu visible, view-toggle + theme-toggle display none, help display none (coarse=true); unfinished section collapsed, main list clean; image viewer = true full-screen sheet (dialog 0,0,viewport,844); share buttons single-line (scrollW == clientW); pinch 200% (synthetic PointerEvents + CDP touch both move it; jsdom already proved the handler); PDF canvas 326–377px wide with "Hello HCloud" content, no iframe, "Page 1 of 1"; audio fell back to blob + "local copy" note; video header fullscreen 0 buttons, player fullscreen targets the video shell DIV (requestFullscreen spy — synthetic clicks carry no user activation so headless refuses the real fullscreen; the spy is the proof of target).
- HARNESS-CAUGHT FIX 1 — viewer sheet inset: the Track D `.hc-viewer-backdrop` rule (16px-min padding) sits AFTER the 640px sheet block, so same-specificity later won and the sheet kept a 16px inset (dialog 323x800 at 360). Fix: the backdrop env()-only override moved to the v1.2.2 section AFTER the Track D rule (notch/gesture bar still cleared — env() IS the inset). + regression pin asserting the order.
- HARNESS-CAUGHT FIX 2 — decode mislabelled as transport: after the blob swap, the player errored again on the (zero) blob bytes; onMediaError probed the SW URL — still dead — and reported "Transport failure" for bytes that HAD been delivered. Fix (test-first, androidViewer 16/16): when memorySrc is set, onMediaError skips the probe and reports a decode failure (probe record = the size-verified local-copy delivery, not an HTTP probe). The audio screenshot now reads "DECODE FAILURE — BYTES WERE DELIVERED".
- Harness lessons: vite alias order — the generic '@' alias swallows '@/index/index' unless the specific aliases come first; the stub must export every name the graph imports (flushIndexOps, seedIndexToChannel, repairStorageChannel, INDEX_DB_NAME — the lab page imports them); pinch must wait for the image src to settle to the blob (ZoomableImage resets scale on src change); shell backgrounding of vite/chrome inside exec is unreliable — the harness spawns/manages them from Node.
- REMAINING: delete probe files → final `npm run verify` → v1.2.2 APK build (signing key 6573f58a…).

## 2026-11-30 ~04:30 IST — v1.2.2 DELIVERED
- Final `npm run verify` PASS (8 steps); vitest 1843 passed / 120 files (baseline 1790/113; +53 tests, +7 files).
- Build: npm run build OK, cap sync OK (6 plugins), gradle assembleDebug BUILD SUCCESSFUL in 1m 3s (VERSION_NAME=1.2.2).
- APK: ~/workspace/hcloud-installers/HCloud-Android-v1.2.2.apk, 7,339,828 B, sha256 a183377b6f5484f7ab3b6aec83603fdfe10c92864218548021eabf607db09fee, com.hcloud.app versionName 1.2.2 versionCode 1 minSdk 24 targetSdk 36. apksigner: v2 scheme, 1 signer, cert SHA-256 6573f58a9d92971ced7ba3c930e1ae30d8ea5099e97961fd1d7ae0d65e446019 — EXACT match with v1.2.1, installs OVER v1.2.1 with NO uninstall. Fix strings confirmed in the bundled dist ("local copy" in FilesPage bundle, "hc-viewer-action" in index CSS).
- Link: https://muse.ai/files/1419596467897362/1459481832480356/da1hsrt5z3zn7ddm4s59hyy7/HCloud-Android-v1.2.2.apk — expires 2026-12-02T04:29:36Z (~09:59 IST 2 Dec).
- STILL UNPROVEN until his phone test (state plainly): real mp3/video playback through the reader fallback (the harness proves the swap with fake bytes; only his phone proves real decoding + seeking), pinch on a real photo (harness proves the gesture math + 200% zoom), PDF pinch/page-turn on a real document, video fullscreen + landscape lock on the device, Resume on a real interrupted upload, the header/menu feel on his phone.
- Good news (no fix needed): file count is 41 files · 4 folders · 13.3 GB — sync catches up on later syncs, no sync bug. Maqbool duplicate still his call; nothing deleted.
