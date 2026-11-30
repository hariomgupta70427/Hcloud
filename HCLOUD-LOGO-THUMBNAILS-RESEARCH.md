# HCloud — Logo & Thumbnails Research (Track D, 2026-11-27)

Research and reasoning behind the second-feedback-round changes to the
logomark, the real-thumbnail system, the sharing surface, and the
upload/flicker fixes. The work itself lives in `src/components/Brand.tsx`,
`public/favicon.svg`, `src/lib/thumbnails.ts`, `src/components/RowThumb.tsx`,
`src/pages/filesView.ts` (`thumbCaptureFor`), `src/components/DetailsPane.tsx`,
`src/services/accountStorage.ts`, `src/pages/uploadView.ts`, and scoped
edits in `src/pages/FilesPage.tsx`. Do not edit the peak worklog; this note
is the Track D record.

---

## 1. Logo — from a cloud-in-a-square to the rising stack

### 1.1 What the real marks do

Researched on the web, 2026-11-27 (Dropbox, Google Drive, MEGA, Proton
Drive, Internxt; iCloud / OneDrive as the contrast case):

- **Dropbox** — an open box made of five diamonds. It is a *container*,
  not a cloud, and it owns its shape: the mark survives at 16px as a
  contour, and it says "your stuff, held" rather than "weather".
- **Google Drive** — a triangle, folded paper / a delta. Three edges stand
  for Docs / Sheets / Slides: one shape, one story, no literal cloud.
- **MEGA** — a geometric "M" from two overlapping rounded bars. Pure
  geometry, no pictogram at all, and unmistakable at favicon size.
- **Proton Drive** — a proton core with an orbital ring. Swiss-minimal:
  one strong metaphor (the atom), drawn with two strokes.
- **Internxt** — a single-colour dark mark. Restraint as identity: the
  absence of decoration *is* the brand.
- **iCloud / OneDrive** — literal clouds. They can afford it only because
  they are platform-embedded; a standalone product that draws a cloud
  reads as a stock icon, not a brand.

The lesson, stated plainly: standalone products take a unique ownable
mark, not a cloud. It must read at 16–22px in monochrome, and one strong
metaphor beats a literal cloud. The old HCloud mark — a solid ink rounded
square, white cloud, pine arrow — failed exactly there: the square + cloud
is the generic-AI shape, and at tab size only the square survived.

### 1.2 The new mark — "the rising stack"

`src/components/Brand.tsx` (`LogoMark`), `public/favicon.svg`:

- Three ink bars ascending to the right (x rising, width falling) — a
  stack of files, each one higher than the last. Files rising is what the
  product does: an upload leaving the device, a sync landing.
- A pine arrow leaves the top sheet — the sync, drawn as one stroke, in
  the single accent colour. Ink + one pine accent, nothing else.
- No tile, no cloud, no gradient. The tile survives only inside the
  favicon, where it is the *background* the tab needs for legibility, not
  part of the mark (bars `#FAF8F5`, arrow `#22C55E`, on the ink tile).
- The wordmark stays Fraunces (`Logo` unchanged); the mark is the
  single source of truth (`LogoMark` used in `App.tsx` and via `Logo` in
  FilesPage / SharePage / SignInPage — no call-site changes).

Constraint kept: `src/test/designIdentity.test.ts` pins "solid ink with a
pine arrow, not a gradient tile" and was NOT modified — it passes
against the new mark. Tests: `src/test/brand.render.test.ts` (4 tests:
three ink bars + pine arrow, no tile/cloud/gradient, size respected,
bars ascend x↑/w↓, favicon geometry).

Pre-existing loose end, not touched: `public/browserconfig.xml`
references `/icons/icon-*.png`, which do not exist. Dead references from
before this track; generating PNGs was out of scope. `public/manifest.json`
already references `/favicon.svg` and needed no change.

---

## 2. Real thumbnails — video posters + PDF first pages

### 2.1 The constraint that shapes the design

The old defence in `RowThumb.tsx` / `filesView.ts` (`thumbUrlFor`) exists
for a reason: N rows × one streaming video each meant N concurrent
full-bridge reads. Any thumbnail system that mounts a `<video>` per row,
or reads a whole file per tile, re-introduces exactly that. So the design
is:

- **One capture at a time**, via a module-level promise-chain tail, in
  request order (`src/lib/thumbnails.ts`, `requestThumbnail`).
- **Only for visible rows**: `RowThumb` starts a capture only once the
  tile is actually visible (IntersectionObserver, 200px rootMargin).
  No observer (SSR / old browsers) = no capture, glyph stays.
- **Small seek target**: `thumbnailSeekTarget(duration)` = 10% of the
  duration, clamped to [0.1s, 2s] — a poster frame, never a full read.
  The video element is detached (never mounted in a row),
  `preload="metadata"`, muted, one seek, one frame drawn to canvas
  (max 192px wide), then unloaded (src removed, `load()` called),
  20s timeout. A `url` on a video row is still ignored (defence in
  depth); a row never mounts a `<video>` (the existing 🔴 test in
  `rowThumb.render.test.ts` is untouched and passing).
- **Per-file in-memory cache**, capped at 64 entries (oldest evicted,
  object URL revoked). Concurrent duplicate requests coalesce.
  Failures and nulls are never cached, so a retry is always allowed.
- **PDF first page only**, at thumbnail scale (≤192px wide), range-fetched
  through the file's own stream URL. The stream bridge supports Range
  (`Accept-Ranges: bytes`, `serveRange` in `src/lib/streamBridge.ts`), so
  neither the video seek nor the PDF range-fetch reads the whole file.
- **Audio keeps a glyph.** There is no meaningful visual thumbnail for
  sound, and inventing one (a waveform, a fake cover) would be decoration
  pretending to be content. Said plainly, not shipped as a fake.

### 2.2 Why pdfjs-dist (the only new dependency)

First-page PDF rendering has no browser-native capture path: `<object>` /
`<embed>` are blocked by `object-src 'none'` (see the PDF note in
`src/lib/openMode.ts`), and drawing a PDF to canvas needs a PDF renderer.
pdfjs-dist 6.5.438 (Apache-2.0) is that renderer, and it is the standard
one — no smaller maintained alternative renders real PDFs to canvas.

It is kept out of the initial bundle by a lazy dynamic import
(`await import('pdfjs-dist')` inside `capturePdfPoster`, the only
reference; no static import anywhere), with `disableWorker: true` — one
first page at thumbnail scale needs no worker, which also keeps the worker
file out of the CSP surface. No CSP change was needed: stream URLs are
same-origin (`connect-src 'self'`), poster blob: URLs are covered by
`img-src blob:`.

### 2.3 Measured bundle impact (`npm run build`, 2026-11-27)

Build passes: typecheck + vite build + secrets scan OK.

| | Baseline (worklog §2) | Now |
|---|---|---|
| Modules transformed | 2,878 | 2,889 (+11) |
| dist total | 2.7 MB | 3.3 MB |
| pdf.js chunk | — | `dist/assets/pdf-l9J26COE.js`, **451.90 kB / 135.92 kB gzip** |
| mtprotoPort | 1,202.02 kB | 1,202.02 kB (unchanged) |
| mtprotoWorker | 872.69 kB | 872.69 kB (unchanged) |
| vendor-react | 161.63 kB | 161.63 kB (unchanged) |

The pdf chunk appears only inside Vite's `__vite__mapDeps` (the
dynamic-import dependency map) in the filesView chunk — it is fetched on
demand at the first PDF thumbnail capture, never in the initial bundle.
`FilesPage` (140.08 kB, was 91.90) and `filesView` (87.83 kB, was 78.82)
grew during this round from all four tracks' concurrent edits; the delta
is not attributed to any single track here.

Install route (the only `package.json` / `package-lock.json` change in
this round): the documented nobody-copy route — plain `npm install` as
root fails with EPERM chown in this VM. `package.json` gained one line
(`"pdfjs-dist": "^6.5.438"`); `package-lock.json` is purely additive
(0 lines removed). An optional dependency, `@napi-rs/canvas`, came with
it (MIT); it is not imported by the app.

Tests: `src/test/thumbnails.test.ts` (13 tests: seek target, one-at-a-time
ordering, cache, coalescing, failure/null not cached, kind dispatch,
cache-cap eviction + revoke, video poster metadata-only/seek/unload/
error-timeout, pdf.js lazy-import source check, PDF first-page-only at
thumbnail scale, PDF failure → null), `src/test/filesView.test.ts`
additions (`thumbCaptureFor`: mp4/PDF hand inline URL with valid stream
token, nulls for image/audio/folder/txt/zip, null when
interrupted/no-manifest/gate-not-ready, PDF by extension),
`src/test/rowThumb.render.test.ts` additions (capture prop renders glyph
on first paint in SSR, no `<img>` / `<video>`).

---

## 3. Sharing without an account — verified live, then surfaced

R2 public links already existed (Worker `hcloud-share` at
`https://hcloud-share.guptahariom049.workers.dev`, client
`src/lib/publicShare.ts`, "Public link" button in the file preview).
Verified end-to-end by live curl, 2026-11-27 ~14:50–14:51 UTC:

1. Unknown key GET → 404.
2. POST `/share` tiny `probe.txt` → 201, key `MYmtvSxV4SlY_fG2Fekqpg`,
   `expiresAt` `2026-12-27T14:50:58.263Z`.
3. Signed-out GET `/f/<key>` (no Origin) → 200 with body,
   `Cache-Control: no-store`, `X-HCloud-Expires`.
4. Revoke with wrong token → 403 `{"error":"Wrong revoke token."}`.
5. Revoke with real token → `{"ok":true}`.
6. GET after revoke → 404. Re-revoke → 404 `{"error":"Not found."}`.

No gap found in the Worker flow (`workers/hcloud-share.js` read: R2
binding only, no S3 keys anywhere; 128-bit random keys, no list endpoint,
100 MB cap, CORS allow-listed origins). The probe file was revoked and
deleted. No second system was built.

Surfacing added in this track (the part that was missing):

- **Row actions** (`FilesPage.tsx`): a Share button (Link2 icon) on every
  non-folder row — `onClick={() => void activate(entry)}`, opening the
  preview where sharing lives.
- **Details pane** (`src/components/DetailsPane.tsx` + `FilesPage.tsx`
  wiring): a public-link section in the Details tab under `!isFolder`,
  after the same-account share links. Props: `publicShare`,
  `onCreatePublicLink`, `onRevokePublicLink`, `onCopyPublicLink`,
  `publicShareBusy`, `publicShareError`; omitted when `publicShare` is
  undefined. Copy: "Anyone with the link can open this file — no HCloud
  account needed. The link expires after 30 days and can be revoked at
  any time." The Details pane has its own details-scoped state and
  create/revoke/copy handlers operating on `detailsEntry` (create plans a
  click through the same gate Download uses, reuses a live stored link,
  same 100 MB cap and error text as the preview). The preview flow is
  untouched.
- Tests: `src/test/detailsPane.render.test.ts` (4 tests: live link, create
  offer, busy/error, folders get no section).

Never use, copy, or store any pasted R2 S3 keys — none are in the repo,
and the Worker uses an R2 binding only.

---

## 4. Uploads — cancel and pause actually work now

### 4.1 Root cause (evidence, not guess)

Three compounding gaps, all read in code:

1. **No transport AbortSignal.** `runUpload` in
   `src/services/accountStorage.ts` had no signal to watch; the mtcute
   senders were never told to stop.
2. **Pause only ever held the NEXT file.** `waitForResume` in
   `FilesPage.tsx` gated only the start of a run; a running upload
   finished, then the chain waited. Nothing held a running upload.
3. **`cancelQueuedUpload` only dropped QUEUED rows** (`uploadView.ts`),
   and the tray's Cancel button rendered only for queued rows with an
   id — folder-upload queued rows carry no id at all, so they could not
   even be cancelled while queued.

Verified from mtcute's own types before building: `RpcCallOptions` in
`node_modules/@mtcute/core/network/network-manager.d.ts` carries
`abortSignal?: AbortSignal` — `tg.call` accepts it. `sendMedia` has NO
abortSignal in CommonSendParams (posting is short/bounded), so abort is
enforced before/after posting instead.

### 4.2 What was built

- `src/services/accountStorage.ts`: `isAbortError()`, `PauseGate`
  interface (`waitIfPaused(signal?)`), `UploadOptions`
  (`{signal?, pauseGate?}`), `throwIfAborted()`. `runUpload` takes a
  trailing `opts`; it checks abort + awaits the gate at the top of every
  block before reading, passes `abortSignal` into every
  `upload.saveBigFilePart` call (omitted when no signal, so the existing
  exact-options audit test still passes), folds aborts into `failure`
  (abort wins over an earlier send failure) so persist-on-failure still
  runs and the interrupted upload stays resumable, and checks abort
  before final `postCompletedParts()` so a cancel during final posting
  never marks the file complete. In-flight sends abort via their own
  signal, so the semaphore drain cannot hang.
  `startUpload` / `resumeUpload` take trailing `opts?: UploadOptions`.
- `src/pages/uploadView.ts`: `UploadState` gains a `paused` variant;
  `createPauseGate()` (`pause()` / `resume()` releases every waiter /
  `isPaused` / `waitIfPaused(signal?)` — resolves at once unpaused,
  holds while paused, rejects AbortError on abort while held);
  `cancelUploadRow(states, id)` drops queued OR paused rows and leaves
  running rows (their removal is the transport abort, not a list edit);
  `cancelQueuedUpload` keeps its queued-only contract; totals / summary /
  sort treat paused as active.
- `src/pages/FilesPage.tsx` (scoped edits): an `uploadControls` ref
  (Map keyed by `uploadFileKey(file)` → `{abort, gate}`); `runOne`
  creates the controls before the queue wait, passes
  `{signal, pauseGate}` to `startUpload` / `resumeUpload`, deletes them
  in every exit path; `waitForResume` takes the run's signal and rejects
  on abort while queue-paused (the waiter is removed from the list on
  abort, so a later Resume cannot resolve a dead waiter); `setRow`
  stamps `id: uploadFileKey(file)` on running/done/failed states, so
  folder-upload rows — which arrive queued without an id — gain one the
  moment they start; the abort catch removes the row with no failed state
  and no retry (the partial manifest stays resumable and the load shows
  it); the beforeunload guard covers paused rows too. Tray: stable keys
  (see §5), Pause + Cancel on running rows, Resume + Cancel + "Paused"
  on paused rows.
- One test-assertion subtlety, recorded because it is the kind of thing
  that looks like a bug on re-read: with `failAtSend = 1` in the resume
  test, exactly one part is sent-and-acknowledged before the failure
  lands — the rejection propagates one `await` level per microtask tick,
  so the loop schedules the second part of the block before the IIFE's
  catch runs. Deterministic state: 1 attempted send failed, 1 acked,
  frontier still part 0, `durableBytes` 0. The test asserts exactly that.

Tests: `src/test/uploadView.test.ts` (PauseGate incl. abort-while-waiting,
`isAbortError`, `cancelUploadRow`, paused totals/summary/sort),
`src/test/accountStorage.test.ts` (abort: signal passed to every
`saveBigFilePart`, abort mid-upload freezes sends at the 4-sender window,
already-aborted signal refuses with 0 sends; pause: mid-upload freeze
then resume completes with the same root as `hashBlob`, abort while
paused rejects promptly, resume honours signal+gate),
`src/test/filesView.test.ts` (structural test updated: the old comment
"running cannot — no transport abort" is now false, so the test pins the
new contract — `waitForResume(controls.abort.signal)`,
`signal: controls.abort.signal`, `pauseGate: controls.gate`,
`cancelUploadRow(prev, id)`, `isAbortError(err)`, `key={u.id ?? u.name}`).

---

## 5. Details flicker — root cause and fix

### 5.1 Root cause (evidence in code)

Two contributors, both read in code:

1. **`advanceCalm` rebuilt the `detail` string on every raw phase
   report** (`uploadView.ts`): `${p.phase} · ${p.bytes}/${p.total} ·
   ${p.detail}` — up to ~8/s, alternating hashing/uploading with changing
   byte counts and "logical part N/M". The number and the label were
   already calm (monotonic percent, 1s label hold); the detail text was
   not. So the mono detail line under a running row (tray "Details"
   toggle, `u.calm.detail`, FilesPage) re-laid-out several times a
   second. That is the flicker.
2. **Tray list keys were index-based**: `key={`${u.name}-${i}`}`.
   `sortUploads` re-sorts every render, so a row changing position
   remounted — a blink on top of the text churn.

### 5.2 Fix

- `advanceCalm`: the detail text is held on the same `LABEL_HOLD_MS`
  (1000ms) cadence as the label, via a new `detailAt` field on
  `CalmProgress` (set in `newCalmProgress`). The first detail is never
  held (an empty line for the first second would be worse); `done`
  refreshes at once. Bytes/percent still move unheld.
- Tray keys are now stable: `key={u.id ?? u.name}` — the same stable id
  the cancel/pause wiring uses, falling back to the name for rows that
  arrived without one (folder-upload queued rows).
- Tests: `src/test/uploadView.test.ts` (detail held under a report flood
  while bytes move; refresh after hold; done refreshes at once).

---

## 6. Follow-up fixed in the same round — `syncLine()` honesty

(Track A report, 2026-11-27 20:27 IST; fixed in `src/pages/filesView.ts`
only.) `syncLine()` could still read "Synced with your Telegram channel"
before the first sync had landed. It now accepts optional
`syncing?: boolean` (absent = not syncing, same contract as
`TelegramIndexStatus`): while syncing →
`Syncing with your Telegram channel…` (plus ` · N not yet synced` if
pending; no arrival count, no stale timestamp); connected with
`lastSyncAt` null → `Not synced yet — nothing has been exchanged with
your Telegram channel yet.` (+ pending clause); synced case unchanged;
local-only branch unchanged. No call-site change was needed:
`src/pages/AccountPage.tsx:186` passes the whole `TelegramIndexStatus`
object to `syncLine(sync)`, and that type already carries
`syncing?: boolean` (set true/false around the background reconcile in
`open()`). Tests: the existing test in `src/test/filesView.test.ts` that
pinned the dishonest wording was rewritten, plus 3 new tests
(never-synced with queue, syncing incl. stale `lastSyncAt` precedence,
syncing with queue). 200 tests pass in that file (195 at the
follow-up, +5 from the `thumbCaptureFor` additions in this round).

---

## 7. Verification summary

- Own test files (7): `accountStorage`, `uploadView`, `thumbnails`,
  `brand.render`, `filesView`, `detailsPane.render`, `rowThumb.render` —
  **330 passed, 0 failed** (final run, after the FilesPage edits and the
  structural-test update).
- `npx tsc --noEmit -p tsconfig.app.json` — clean.
- `npm run build` — passes (typecheck + vite build + secrets scan OK);
  pdf.js in its own lazy chunk, §2.3.
- Worker flow verified live by curl (§3); signed-in behaviour is
  code-verified + unit-tested, never claimed as live — the cloud browser
  holds no signed-in session.
- Not run: the full `npm run verify` gate (the coordinator runs it).
- Not deployed: no `cf_pages.py` deploy was run, per the assignment.
