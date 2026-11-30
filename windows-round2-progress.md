# HCloud Windows — ROUND 2 progress

Final Windows round. User tested fix build v1.0 (installer 4,230,607 B sha256
78a3cbf0…; portable 13,255,680 B sha256 8d713dce…) on his Windows machine:
GOOD NEWS — content opens and streams (seam workaround + bridge fallback WORK).
Seven items below. Parent go-ahead received 29 Nov ~19:0x IST (parent verify
PASS, vitest 1667/1667, round-7 deployed 669f87f9). Round 8 (hero, landing
files only) runs in parallel — DO NOT touch landing files.

Baseline: `npm run verify` PASS, vitest 1667/1667 in 105 files (round-7 tree).
Worklog: `HCLOUD-PEAK-WORKLOG.md` (append-only). This file: checkpoint after
every finished item/test run. Serialize heavy commands,
NODE_OPTIONS=--max-old-space-size=2048 on builds.

## Diagnosis (read-only, 29 Nov ~19:00 IST — all five screenshots read by agent)

### Item 1 — viewer clipping (audio disc)
MEASURED (PIL on image-12b8d480.png, 970x248): the disc is a circle centred
~(94,170) r~57px (fit from rows y=116/124/132/140 widths 40/70/86/98, centre
x=94 throughout). Its white region ends at y~162; the circle geometry says
it continues to y~227. So the BOTTOM ~57% of the disc is hidden behind a
horizontal cut at y~162 (the user described it as "clipped at the top" — the
cut is in fact at the bottom of the disc; the visible sliver is the disc's
TOP). The green label centre is below the cut, so the monogram is hidden too.
Code: `.hc-audio-disc` is `position:relative;flex:none;width:120px;height:120px`
(built CSS confirms flex:none — not a flex-shrink issue). Shell:
`.hc-video-shell { overflow:hidden }` + MediaPlayer inline `maxHeight:'60vh'`
when not fullscreen. At the default 1200x800 window 60vh=480px and audio
content is ~316px, so the 60vh cap alone does NOT explain the cut — the
covering element must be pinned by a rendered reproduction (see plan).
Video screenshot (image-0445fb66.png, 965x647): columns 2-13 brighter than
the backdrop — the underlying page shows through at the left edge. Cause:
`.hc-backdrop` in dark mode is `hsl(30 15% 10% / 0.26)` — only 26% opaque
(index.css:1764), vs 0.55 in light. The viewer does not isolate its content.
Fix direction: reproduce the viewer in headless Chromium with the real dist
CSS + verbatim DOM, measure the disc rect vs the covering element, fix the
layout (shell/head/body sizing + backdrop opacity), re-measure. Same shared
code fixes web too.

### Item 2 — image wheel zoom (MISSING feature, confirmed)
`ZoomableImage` (ViewerOverlay.tsx) has NO wheel handler — buttons, keyboard
+/-, drag-pan only. Straight implementation in ZoomableImage (web + desktop),
zoom toward cursor, clamped min/max, reset. Unit-test the zoom math.

### Item 3 — video/PDF thumbnails (NOT reaching tiles, root cause found)
- `RowThumb` IS wired into RecentsGrid + FilesPage (row ~4087 passes
  `capture={...}`? — verify during implementation).
- Capture URL = seam workaround origin (correct — `resolveStreamUrl` ->
  `desktopStreamUrl`, probe override 'workaround'). Tokens valid 60 min and
  minting never invalidates prior tokens (streamToken.ts) — staleness ruled out.
- Gate is ready (`seamReady` true — player opens prove it).
- PRIME SUSPECT (video): capture `<video>` sets NO `crossOrigin`, so drawing
  a cross-origin frame to canvas taints it and `canvas.toBlob` throws ->
  `captureVideoFrame` returns null -> glyph. Seam DOES send
  `Access-Control-Allow-Origin: *` + OPTIONS preflight (range_seam.rs), so
  `crossOrigin='anonymous'` should un-taint it. The 20s `captureTimeoutMs`
  + serialized queue (`tail` chain) also explains why every tile waits:
  each failing video capture burns 20s before the next starts.
- PDF: `capturePdfFirstPage` uses pdf.js `getDocument({url})` + `render()` —
  should work in theory once the queue unblocks (ACAO:* allows the fetch);
  verify the pdf.js fetch path + whether capture reaches RowThumb for
  Recents/list rows.
- Fix: `crossOrigin='anonymous'` on the capture video (+ a same-origin
  fallback), keep the timeout but fail fast on taint, unit-test with a mocked
  canvas/video. Verify end-to-end with real file bytes through the bridge
  path where possible; honest note: a real-Telegram thumbnail render is only
  provable on his machine.

### Item 4 — drag-and-drop upload
Whole-page drop EXISTS in FilesPage.tsx (root `.hc-app` onDrop ->
`enqueue(Array.from(e.dataTransfer.files))`, line ~2946); folder picker with
`webkitdirectory` input EXISTS (line ~2966, triggers at 3339 + 4792).
MISSING: no `webkitGetAsEntry` traversal — folder drops cannot upload
contents/structure (DataTransfer.files flattens folders). Fix: traverse
dropped entries, build File-with-relative-path list, feed the existing
`planFolderUpload`/`onFolderPick` machinery. Tauri shell drop behaviour
unverified — check whether the WebView2 shell needs Tauri drag-drop events
or the web handler suffices (test in the .deb smoke).

### Item 5 — folder upload + auto-sync (DONE 29 Nov 2026 ~21:30 IST)
Folder upload via picker EXISTED (`onFolderPick` + `planFolderUpload` +
`webkitRelativePath`, folders created/reused by name, structure preserved)
and folder DROP now feeds it (item 4). The missing piece was AUTO-SYNC:
the engine watched `~/HCloud` only. Implemented, test-first, the minimal
honest version:
- WHAT "SYNCABLE" MEANS IN v1 (stated in the UI copy): after a folder
  upload, a banner offers "Sync this folder" — the user picks the same
  folder on disk in the native picker (the browser never exposes the
  absolute path), and the engine then watches it: new/changed files added
  afterwards upload automatically into the matching remote folder.
  Changed files re-upload as new versions (old version trashed, as
  today). Deletes/renames follow the engine's existing semantics.
  Upload-only: files added REMOTELY to that folder do NOT download into
  the watched folder — the sync root keeps owning the download direction,
  and convergence skips the watched remote subtree so a file is never
  dual-homed into `~/HCloud` too. Registration does NOT re-upload what is
  already there: the executor's "already complete and unchanged" check
  (same size + mtime) skips the just-uploaded contents.
- RUST: `watched_folders` table (`path` PK, `remote_folder_id`,
  `added_at_ms`) + `WatchedFolder` struct + `add/remove/list` in state.rs;
  `SyncWatcher::start_many` (one debouncer, many roots); engine
  `resolve_base` (longest match, component-wise), `full_scan` walks root +
  each watched folder (rows under no scanned base are left alone, never
  treated as deleted), `apply_watcher_event` resolves the base first,
  `register/unregister_watched_folder` (canonicalise path, disjointness
  from root + other watched folders, stop/persist/restart when running),
  `EngineStatus.watched_folders`; commands `sync_register_watched_folder`,
  `sync_unregister_watched_folder`, `sync_list_watched_folders`,
  `sync_pick_folder` (rfd native picker — new dep `rfd = "0.15"`, no Tauri
  plugin, no capability entry). `localio.rs`: `resolve_synced_path` —
  relative paths resolve under the root as before; absolute paths must fall
  under the root or a watched folder, component-wise, no `..` (same trust
  model as `resolve_under_root`); all six IO fns use it.
- TS: `WatchedFolder` + `SyncStatus.watched_folders` + client methods
  (`register/unregister/listWatchedFolders`, `pickFolder`) in
  desktopSync.ts; executor `resolveUploadBase` / `remoteFolderPath` (pure,
  tested) + `setWatchedFolders`, upload/delete/rename resolve the base
  (local IO gets the absolute path for watched files, root-rel for root
  files; `resolveParentChain` starts at the watched folder's remote id;
  missing remote folder refuses with a re-register error); driver state
  `watchedFolders` (onStatus + start + refreshStatus), executor fed on
  every status, `convergeRemote` skips watched remote subtrees; driver
  methods `register/unregisterWatchedFolder`, `pickFolder`.
- UI: FilesPage banner after a single-top-folder upload ("Sync this
  folder" + "Not now"; desktop only — the driver ref is null on web, so
  no offer renders there; no offer when already watched; picker cancel
  keeps the offer; success toasts, error goes to the upload-error line).
  AccountPage "Synced folders" list under the Folder sync card with a
  Remove button per folder + the plain-English note that removing stops
  future uploads and files stay in HCloud.
- TESTS: cargo lib 71/71 (6 new watched-folder engine/state/watcher tests
  + 2 new localio tests: absolute path under watched stats+reads, outside
  + `..` + lookalike-prefix refused). Vitest: 7 new executor tests
  (base resolution, remote path walk, watched upload lands in the watched
  subtree + stats the absolute path, already-complete skips re-upload,
  missing remote folder refuses, watched delete/rename), 3 client tests,
  6 driver tests (converge skip, executor handoff, register/unregister/
  pickFolder, pre-start throw), 2 Account render tests. tsc clean.
- ENV NOTE (durable): `cargo test` could not link the lib test binary
  here — only runtime GTK libs existed, no `-dev` symlinks. Fixed by
  installing the dev libs from the apt cache (`dpkg -i
  /var/cache/apt/archives/*.deb`, 115 -dev packages; the .debs were already
  cached from round 1). The runtime restarted mid-`apt-get install` once;
  the cache install is what landed. `cargo` is at `~/.cargo/bin/cargo`.
- HONEST LIMIT: folder auto-sync end to end (pick a folder on his Windows
  machine, add a file, watch it upload) is only provable on his machine
  with the v1.1 build — the engine/watcher/executor paths are unit-tested
  here, the WebView2 + real-disk loop is not. The native picker dialog
  itself is untestable headless (rfd shim, no unit test; client method
  tested with a mocked invoke).

### Item 6 — sync engine won't start (DONE 29 Nov 2026 ~22:00 IST)
Root cause PROVEN in code + test: `upsert_file` (state.rs) did `INSERT ...
ON CONFLICT(file_id) DO UPDATE` only. A file replaced on disk keeps its
path but gets a NEW OS identity, so the startup scan's upsert for the new
identity hit the STALE row holding that path and violated `path UNIQUE`
(`files.path TEXT NOT NULL UNIQUE`) — the whole `full_scan` failed, so
`engine.start()` failed and the engine never started. That is exactly the
DB state on his machine (the Maqbool duplicate is the visible candidate:
two channel files, same name -> same local path).
Fix: `upsert_file` now runs in a transaction — cancel the stale row's live
ops (same predicate as `Queue::cancel_live_for_file`: they describe bytes
of a file that no longer exists), delete the stale row, then insert/upsert.
Plus open-time dedupe in `StateDb::open` for DBs created before the UNIQUE
constraint existed: keep the newest row per path (highest rowid), cancel
its live ops; a no-op on a clean DB. Never tells him to delete his DB.
Tests (test-first, all failed before the fix): `upsert_file_replaces_stale_
row_for_same_path`, `upsert_file_cancels_stale_live_ops` (an unrelated
file's live op survives), `open_dedupes_legacy_duplicate_paths` (legacy
table without UNIQUE + a pending op for the doomed row), engine
`start_succeeds_when_a_file_was_replaced` (seeds the exact stale-row DB
state, then `engine.start()` succeeds, 1 row, new identity, 1 pending op).
Cargo lib 75/75.
PENDING ROW: Rust always sends a number (`EngineStatus.pending_ops: i64`,
`SyncStatusPayload.pending_ops`, `status()` uses `unwrap_or(0)`) and the
driver spreads over `emptyState()` (pendingOps: 0) — the undefined origin
is NOT pinnable from this tree (the live v1.0 build's exact failed-start
sequence is the remaining unknown). Fixed defensively on both sides so a
bare "operations" is impossible whatever the cause: driver `finiteCount`
coerces non-finite counts to 0 at all three status intakes (onStatus,
start, refreshStatus — pendingOps, openConflicts, floodWaitRemainingSecs),
and AccountPage renders `{pendingOps ?? 0}`. Tests: driver test feeds a
status with undefined counts and asserts state 0s; Account render test
mounts with pendingOps undefined and asserts "0 operations". The primary
fix also removes the failed-start condition that likely produced it.

### Item 7 — app icon (DONE 29 Nov 2026 ~22:05 IST)
Root cause PROVEN by pixel read: `src-tauri/icons/icon.png` is 512x512 RGBA
but corners are `(7, 11, 22, 255)` — fully opaque dark navy; the icon itself
carries the black square. The source was `resources/icon-only.png`
(1024x1024 RGB, navy corners) — `tauri icon` faithfully reproduced it into
every size. (`resources/icon-foreground.png` already had transparent corners
but the cloud only filled 60% of the frame — bbox 202–822 of 1024.)
Fix: rendered the logo from `logo-options/14-webp-vector/logo.svg` (his own
file — NOT redesigned) with `rsvg-convert -w 1024` (installed `librsvg2-bin`
from apt; the lists were populated by then), centred the 1024x854 art on a
transparent 1024x1024 canvas, replaced `resources/icon-only.png` (the
documented `tauri icon` source), and re-ran `./node_modules/.bin/tauri icon
resources/icon-only.png`. The `android/` + `ios/` icon dirs the command also
emitted were removed — this project ships Android via Capacitor, not Tauri
mobile, and they are regenerable. `rfd` was also added to the dependency
allow-list in tauriShell.test.ts (item 5's picker) — that test failed until
the list was extended with its justification, not weakened.
Verify (PIL, all 15 PNGs): every corner alpha 0; icon.png 512x512 RGBA,
opaque bbox (8, 48, 504, 452) — cloud spans 96.7% of the width, 79% of the
height; icon.ico 6 entries 16/24/32/48/64/256. Tests (test-first): minimal
PNG decoder in tauriShell.test.ts reads IHDR/IDAT + unfilters scanlines —
icon.png 512 RGBA + transparent corners + opaque box >90% wide / >70%
tall; icon-only.png RGBA + transparent corners + opaque centre; .ico 6
entries with the exact sizes. 13/13 tauriShell.
HONEST LIMIT: the taskbar rendering itself is only provable on his machine
with the v1.1 build — the files are verified here, Windows' rendering of
them is not.

## Implementation plan (test-first, in lane order)
1. Item 1: headless-Chromium repro (real dist CSS + verbatim viewer DOM via
   the hero-rig CDP pattern: cached chromium-1254 + --remote-debugging-port).
   Measure disc rect; fix layout + backdrop opacity; re-measure; add a
   regression test where the layout is unit-testable (CSS/class contract).
2. Item 2: ZoomableImage wheel handler + zoom-math unit tests.
3. Item 3: crossOrigin fix + fail-fast taint handling + tests; verify RowThumb
   wiring for Recents/list rows; bridge-path capture test with real bytes.
4. Item 4: DataTransferItem traversal (webkitGetAsEntry) + tests; wire into
   existing drop handler + onFolderPick machinery.
5. Item 5: watched-folders registration (DB + engine watcher + UI copy) +
   tests; state exactly what it covers. — DONE 29 Nov ~21:30 IST.
6. Item 6: upsert path-conflict fix + open-time dedupe migration + tests
   (duplicate-path DB fixture); Pending defensive fix + test. — DONE 29 Nov ~22:00 IST.
7. Item 7: regenerate icons from logo.svg; verify sizes/transparency/.ico. — DONE 29 Nov ~22:05 IST.
8. Verify: `npm run verify` PASS (vitest + cargo + gates), Linux .deb rebuild
   + xvfb smoke (app opens, engine opens, image renders, viewer opens
   without clipping if reproducible there).
9. Cross-compile LAST (cargo-xwin 0.24.2 + cached MSVC SDK + makensis 3.09;
   llvm-rc symlink fix in worklog): NSIS installer + portable, same
   identifier com.hcloud.app, named v1.1, copied to ~/workspace/hcloud-installers/.
   Verify artefacts: file output, sizes + sha256, 7z listing, WebView2
   bootstrapper in installer.nsi, bundled dist stamp current.

## Checkpoints
- [x] 29 Nov ~19:05 IST — diagnosis complete (above), go-ahead received, tree green (verify PASS, vitest 1667/1667, deploy 669f87f9).
- [x] 29 Nov ~19:15 IST — ITEM 8 DONE (share link dead on Windows). Root cause: `mintShareUrl` used `window.location.origin` (`https://tauri.localhost` in Tauri, `https://localhost` in Capacitor). Fix: `shareLinkOrigin()` in shareView.ts — native shells mint on `https://hcloud.pages.dev`, web unchanged. Covers Copy link AND Share via… (same mint) AND Android (same boolean). Public route verified: /app/share exists, not behind RequireSession, token parks in sessionStorage, `_redirects` serves the SPA; `s` = 22-char capability token, channel record is the authority, same-account only. R2 public links unaffected (Worker mints the URL). Tests: 5 new in shareView.test.ts, 65/65 across shareView + nativeDeepLinks + nativeShare + publicShare; tsc clean. Unproven until his test: paste the copied link into a real browser with the v1.1 build.
- [x] 29 Nov ~19:45 IST — ITEM 1 DONE (viewer clipping). Root cause proven: absolute `.hc-video-controls` over a 142px audio head covered the disc's bottom ~52% (+ monogram). Fix: audio shell is a flex column with in-flow controls (`hc-video-shell--audio`), no 60vh cap for audio; backdrop 0.55→0.8 dark, 0.26→0.72 light. Rendered verification at 1200×800 (real dist CSS, verbatim DOM): old disc-center hits controls / disc cut at controls' top; new disc-center hits the disc label / full circle in pixels; left margin brightness 32 (was up to 243 in his screenshot). Tests 49/49 (4 files). Repro in ~/workspace/hcloud-round2-scratch/ (viewer-old/new.html + .mjs + .png + .json).
- [x] 29 Nov ~19:55 IST — ITEM 2 DONE (wheel zoom). Was missing entirely. `wheelZoom()` pure math (notch ≈1.22x, trackpad-smooth, Firefox line-mode ×33, toward cursor, [1,8], fit resets pan) + native non-passive wheel listener (React wheel is passive — onWheel could not preventDefault). Tests 27/27 (8 new). Real-browser gesture only provable on his machine.
- [x] 29 Nov ~20:20 IST — ITEM 2 ADDENDUM (cleanup, no behaviour change). `wheelZoom` + ZOOM_STEP/ZOOM_MAX/roundScale moved from ViewerOverlay.tsx to `src/lib/zoomMath.ts` (the component file exported a non-component → react-refresh warning; the wheel effect's eslint-disable was unused). ViewerOverlay imports from `@/lib/zoomMath`; test imports likewise. Re-verified: 27/27 viewerOverlay, eslint 0 errors on the touched files, tsc clean.
- [x] 29 Nov ~20:25 IST — ITEM 3 DONE (video + PDF thumbnails). TWO separate root causes, both proven in a real browser against a seam-faithful CORS server (ACAO:* + OPTIONS allowing Range + 206, mirroring range_seam.rs), NOT guessed. (a) VIDEO: the capture `<video>` set no `crossOrigin`, so drawing a cross-origin seam frame (`https://hcloud-range.localhost` vs app origin) tainted the canvas and `toBlob` threw SecurityError → glyph. Playback worked because the player never touches a canvas. Fix: `video.crossOrigin = 'anonymous'` before src assignment (the seam sends ACAO:* on every response, so the canvas stays clean; harmless for same-origin sources). (b) PDF: pdf.js is v6.5.438 and in v6 `disableWorker: true` is DEAD (the string does not occur in pdf.mjs) — getDocument always builds a real module Worker and throws 'No "GlobalWorkerOptions.workerSrc" specified'. The app never set one and never bundled the worker, so every PDF capture threw at getDocument. Fix: `capturePdfPoster` sets `pdfjs.GlobalWorkerOptions.workerSrc` to the bundled `pdf.worker.min.mjs` asset (`?url` import) before getDocument; `disableWorker` removed. Wiring was verified complete (thumbCaptureFor returns video + PDF captures; thumbCaptures covers list + recents; RowThumb receives `capture` in RecentsGrid/FilesPage/DetailsPane) — the tiles were starved by the two capture failures, not by wiring. Repro (fresh Chromium profile, real 6s mp4 + real 14-page PDF, `~/workspace/hcloud-round2-scratch/thumb/`): OLD video → `SecurityError: Tainted canvases may not be exported`; NEW video → real test-pattern frame (12,269 B PNG); PDF → real first page rendered (14 pages, 17,836 B PNG, synopsis cover legible). Note: with a reused profile the OLD capture once drew a BLACK frame instead of throwing (cache-state variance) — never a real thumbnail either way. Tests: 33/33 across thumbnails (17, +3 new: crossOrigin before src, tainted-canvas null, workerSrc before getDocument) + thumbnailsBridge (9) + rowThumb.render (7). Unproven until his Windows test: thumbnails from real Telegram bytes (seam URL + real pdf.js worker in WebView2).
- [x] 29 Nov ~20:40 IST — ITEM 4 DONE (drag-and-drop upload, files + folders). TWO root causes, both proven from the vendored dependency source. (a) A dropped FOLDER never reached the folder planner: `DataTransfer.files` holds the folder itself as a zero-byte entry, which the flat planner refuses ("use Upload folder"). (b) On Windows the DOM `drop` event NEVER FIRES for OS files at all: wry 0.57.4 registers its own native `IDropTarget` over the WebView2 windows (`RevokeDragDrop` + `RegisterDragDrop`, "override!"), Tauri 2.12.7 installs that handler by default (`drag_drop_enabled: true`), and the drop only arrives as a `tauri://drag-drop` event with paths — which the app never listened to. Tauri's own doc (tauri-utils config.rs): "Disabling it is required to use HTML5 drag and drop on the frontend on Windows since we replace the drag drop handler of WebView2." Fix: new `src/lib/dropTraversal.ts` — `collectDroppedFiles` walks `webkitGetAsEntry` entries, reads directories in batches until `readEntries` returns empty (the Chrome quirk), falls back to `getAsFile` when the entry API is absent, and attaches each file's dropped path via `withRelativePath` so the existing `planFolderUpload` + `onFolderPick` consume it unchanged; the FilesPage drop handler routes folder drops to the folder flow and flat drops to `enqueue` (fallback to the flat file list when no entries are readable); `onFolderPick` refactored from `FileList` to `readonly File[]`; main window gets `"dragDropEnabled": false` in tauri.conf.json (tray window untouched). The `dragging` overlay text ("Drop to upload into …") already covers folders — no copy change. Tests: 9 new in dropTraversal.test.ts + 1 in tauriShell.test.ts; 78/78 across dropTraversal + tauriShell + uploadView. Browser proof (real Chromium, real `DataTransfer`): files come back with paths + bytes intact via the fallback (`webkitGetAsEntry` returns null for programmatically-added items — a Chromium test limitation, not a code path; the directory walk is unit-tested with faithful entry fakes). Unproven until his Windows test: a real Explorer folder drop onto the app (the config change + traversal together).
- [x] 29 Nov ~21:30 IST — ITEM 5 DONE (folder upload + auto-sync). Minimal honest v1: after a single-top-folder upload, a banner offers "Sync this folder" (desktop only — driver ref null on web; no offer when already watched); accepting opens the native picker (`sync_pick_folder`, rfd 0.15 — no Tauri plugin, no capability entry) and the engine watches the folder: new/changed files upload automatically into the matching remote folder, already-uploaded contents not re-uploaded (executor's already-complete check). Upload-only: remote additions do NOT download into the watched folder; convergence skips the watched remote subtree (no dual-homing). Rust: watched_folders table + start_many watcher + resolve_base + register/unregister (disjointness, stop/persist/restart) + 4 commands + resolve_synced_path in localio (absolute paths under a known base, no `..`). TS: resolveUploadBase/remoteFolderPath + executor base resolution + driver watchedFolders state + converge skip + register/unregister/pickFolder methods. UI: FilesPage banner + AccountPage "Synced folders" list with Remove. Tests: cargo lib 71/71 (6 new engine/state/watcher + 2 localio), vitest 7 executor + 3 client + 6 driver + 2 Account. Env note: cargo test could not link until the GTK dev libs were installed from the apt cache (`dpkg -i /var/cache/apt/archives/*.deb`, 115 -dev packages). Unproven until his Windows test: end-to-end folder auto-sync on his machine.
- [x] 29 Nov ~22:00 IST — ITEM 6 DONE (sync engine won't start). Root cause proven: `upsert_file` only handled `ON CONFLICT(file_id)` — a file replaced on disk keeps its path but gets a new OS identity, so the startup scan's upsert hit the stale row and violated `path UNIQUE`, failing `full_scan` so `engine.start()` never ran. Fix: transactional upsert (cancel stale live ops, delete stale row, insert/upsert) + open-time dedupe for pre-UNIQUE DBs (newest row per path). Never tells him to delete his DB. Tests (all failed first): 3 state + 1 engine (`start_succeeds_when_a_file_was_replaced` seeds the exact stale-row DB state). Pending row: Rust always sends a number and the driver starts at 0, so the undefined origin is not pinnable from this tree — fixed defensively both sides (driver `finiteCount` at all 3 status intakes; AccountPage `{pendingOps ?? 0}`) with a driver test (undefined counts → 0s) and an Account render test ("0 operations"). Cargo lib 75/75.
- [x] 29 Nov ~22:05 IST — ITEM 7 DONE (app icon). Root cause proven by pixel read: icon.png corners (7,11,22,255), fully opaque navy — the icon carried the black square; source `resources/icon-only.png` was RGB with navy corners. Fix: rendered the logo from `logo-options/14-webp-vector/logo.svg` (his file, not redesigned) via `rsvg-convert -w 1024`, centred on a transparent 1024 canvas, replaced icon-only.png, re-ran `tauri icon` (removed the emitted android/ + ios/ dirs — Capacitor ships Android, not Tauri mobile). Verify (PIL, all 15 PNGs): corners alpha 0; icon.png bbox (8,48,504,452) — cloud spans 96.7% width; icon.ico 6 entries 16/24/32/48/64/256. Tests: minimal PNG decoder in tauriShell.test.ts (transparency + fill + ico sizes); 13/13. Taskbar rendering itself only provable on his machine.
- [x] 29 Nov ~22:20 IST — VERIFY PASS + .deb SMOKE PASS. `npm run verify` PASS (8 executed steps). First run failed on 1 test: my banner's "Sync this folder" button reused `hc-upload-btn`, and uiShell pins exactly 2 Upload entry points — fixed by using the generic `btn-primary` (the class is reserved for the Upload trigger). Version bumped 1.0.0 → 1.1.0 (package.json, tauri.conf.json, Cargo.toml, tauriShell test, main.rs config test). Vitest 1741/1741 in 109 files (baseline 1667/1667 in 105). Cargo lib 75/75, bin 55/55, integration 3/3. Linux .deb: `HCloud_1.1.0_amd64.deb`, 6,481,194 B, sha256 c0f7542fa386ae3aaf8ee936113964d54913eb5e4026f7a41bf5226c302e0c2f. xvfb smoke: binary launched, `[hcloud] sync engine opened`, main + tray pages loaded (`tauri://localhost`), real sign-in page rendered (screenshot `~/workspace/hcloud-round2-scratch/smoke/smoke-12s.png`), stayed up the full 40 s timeout, no panic. Sign-in itself shows "Load failed" in this sandbox (environmental — no live Telegram reach from the WebView here); the viewer check is not reproducible without a signed-in session. Dist stamp in the build: 2026-11-29T15:27:53.165Z.
- [x] 29 Nov ~22:35 IST — WINDOWS v1.1 BUILT + DELIVERED. Cross-compile LAST, after verify green: `npm run tauri:build -- --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis`, CARGO_TARGET_DIR=phase3-win-target, cargo-xwin 0.24.2 + cached MSVC SDK + makensis 3.09 (llvm-rc symlink intact; `cargo` needed `~/.cargo/bin` on PATH — the Tauri CLI shells out to `cargo` and the first .deb attempt failed on `cargo metadata` without it). Version 1.1.0 (package.json, tauri.conf.json, Cargo.toml, main.rs + tauriShell version pins). Installer `HCloud_1.1.0_x64-setup.exe`: PE32 NSIS-3 Unicode, 4,612,919 B, sha256 583ab8461fad08cb4353b481c516a40daa0e83f96d7f6135e176beb9423c38d5; 7z lists 8 files incl. hcloud.exe 13,655,040 + uninstall.exe + nsis_tauri_utils.dll; installer.nsi has INSTALLWEBVIEW2MODE "downloadBootstrapper" (downloads the WebView2 bootstrapper from Microsoft at install time if missing). Portable `hcloud.exe`: PE32+ GUI x86-64, 13,655,040 B, sha256 10b15c6577d3f0cba1afb3b9c7a333622897957ebcf155f28b005ec0cfb2db7f. Delivered as `~/workspace/hcloud-installers/HCloud-Windows-Setup-v1.1.exe` and `HCloud-Windows-Portable-v1.1.exe` (hashes verified identical to the build outputs). Bundled dist stamp 2026-11-29T15:40:27Z (rebuilt by the Windows build's beforeBuildCommand). Unsigned, as before (SmartScreen "More info → Run anyway"). Same identifier com.hcloud.app — installs over v1.0, no uninstall. Linux .deb alongside: HCloud_1.1.0_amd64.deb, 6,481,194 B, sha256 c0f7542fa386ae3aaf8ee936113964d54913eb5e4026f7a41bf5226c302e0c2f.
