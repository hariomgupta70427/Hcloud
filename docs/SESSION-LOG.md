# HCloud — session log

One entry per milestone: what was done, how it was verified, what is NOT yet
verified. Newest last. (Owner asked: write down after every big achievement
how it was done.)

## 2026-11-06 — Stage A: audit + truth-in-docs + landing page + CI

**What:** Full repo audit (`docs/AUDIT-2026-11-06.md`); master plan
(`docs/PLAN-2026-11-06.md`); README/DEPLOY rewritten to describe the shipped
Telegram-MTProto app instead of the deleted Firebase one; landing page added at
`/` (downloads + open-web-app), app routes moved to `/app` and `/app/files`;
CI workflow (test + lint + build + secret scan + licence gate + npm audit);
`scripts/check-licenses.mjs` enforcing the §23 no-copyleft rule; `SECURITY.md`;
5 pre-existing lint errors fixed; `index.html`/`manifest.json` copy fixed
(no "unlimited" claims, pinch-zoom restored per WCAG 1.4.4, dead og-image refs
removed); `vercel.json` rewrite re-excludes `api/`; `package.json` renamed to
`hcloud@1.0.0`; local `.env` reduced to the two client-visible Telegram app
identifiers (stale Firebase/bot/relay values removed locally — the file is
gitignored; the old bot token must still be treated as burned, see R8);
empty `hcloud-web/` removed.

**How verified:** `npm test` / `npm run lint` / `npm run build` / `npm run
check:licenses` results below (final run 2026-11-06 ~15:05 IST).

**Verification (final run):**
- typecheck (`npm run typecheck`, `tsc --noEmit -p tsconfig.app.json`): clean, 0 errors
- tests: **528/528 passed, 21 files** (baseline was 522/20; +6 landing-page tests)
- lint: **0 errors**, 1 pre-existing warning (`ThemeProvider.tsx`
  react-refresh/only-export-components — was there before this stage, left as-is)
- build: green in 13.64 s; `check:secrets` OK (12 dist files scanned, 0 allow-listed
  secrets, forbidden patterns absent). Entry 15.71 kB; `LandingPage` lazy chunk
  10.14 kB (3.45 kB gzip); mtcute/mtproto lazy chunk ~1.24 MB; FilesPage 126.88 kB
- `npm run check:licenses`: OK — 523 installed packages scanned, no GPL/AGPL
  without a permissive grant
- one mid-stage incident, fixed: the `streamHeaders.test.ts` edit had written the
  file double-encoded (UTF-8 bytes re-read as Windows-1252), which broke the
  U+2026 ellipsis test. Fixed by restoring the file from git and re-applying only
  the line-22 lint fix (`/^[ -~ -ÿ]*$/` -> `/^[ -~\u00A0-\u00FF]*$/`) with a
  byte-precise Node patch; a repo-wide mojibake scan (scan = "UTF-8 text that
  round-trips through cp1252 into different valid UTF-8") now shows only the two
  legitimately binary files (`bun.lockb`, `HCloud_Synopsis_GTBIT.pdf`).

**NOT verified:** nothing in this stage talks to Telegram; the landing page is
static. Routing change is covered by the updated structural test
(`path="/app/files"`) and the open-redirect guard tests, all in the suite.
CI itself has not run on GitHub yet (workflow file added, first push will
exercise it). No git commit/push was made — everything is in the working tree
on branch `stage-2-task-2.3a`, per the no-commit-unless-asked rule.

## 2026-11-06 (later) — owner review answered + Stage B start: folder upload, HCloud-first copy, native-stack decision

**What:**
- `docs/DECISION-NATIVE-STACKS.md` — the Android/Windows stack decision as a
  10-point requirement checklist (Capacitor confirmed for Android, Tauri v2 for
  Windows; RN/Flutter/Kotlin/TWA rejected with reasons; zero Kotlin/Rust owned by
  us, upgrades = npm bumps; parallel track plan; which skills guard which track).
- Folder upload shipped: "Upload folder" button + `webkitdirectory` picker in
  FilesPage; `planFolderUpload`/`splitRelativePath` in `uploadView.ts` (pure,
  tested) register every ancestor folder, dedupe, sort shallowest-first, refuse
  zero-byte and `..` paths; the page resolves chains to real folder ids and
  REUSES existing folders by name. Upload rows are labelled by relative path.
- Size-cap truth locked in code + tests: `planUpload` applies NO client-side cap
  (a 3.6 GB file is accepted — verified working on the owner's Premium account;
  2 GB free / 4 GB Premium is the account's own limit, enforced by the network,
  not by us). Landing copy now leads with "files up to 4 GB each"; the FAQ still
  states both numbers honestly.
- HCloud-first branding pass: landing page (hero, features, how-it-works, FAQ)
  and the visible FilesPage/filesView strings now say HCloud / "your private
  channel"; the underlying network is named only where it explains the mechanism
  (a new test enforces: zero mentions in titles/labels/CTAs, ≤4 in explanatory
  bodies). Sign-in still says Telegram where it IS the mechanism (QR, rate-limit
  errors) — that is honesty, not wallpaper.
- Self-review via the code-review checklist on this turn's diff; one P1 fixed
  (async folder-picker errors now surface as an upload error line instead of an
  unhandled rejection).

**How verified (run 2026-11-06 ~16:29 IST):** typecheck clean; **535/535 tests,
21 files**; lint 0 errors (1 pre-existing warning); build green + `check:secrets`
OK (12 dist files); `check:licenses` OK (523 packages).

**Incident, fixed:** two edits wrote raw NUL bytes into source (a `\u0000` in a
tool payload becomes a literal NUL). A byte-level scan replaced them with the
`\u0000` escape (identical runtime value); repo re-scanned clean.

**NOT verified:** folder upload end-to-end against a real Telegram channel (needs
a signed-in browser session); the Capacitor/Tauri shells exist only as this
decision + release-workflow plan — Stage D/E build them.

## 2026-11-06 (latest) -- chunking truth corrected, hard delete (section 16) closed, 543/543 green

**What:**
- Chunking mechanism verified in code and copy corrected: `LOGICAL_PART_SIZE = 1 GiB`
  (src/lib/fileManifest.ts:33). The network caps ONE document at 4000 x 512 KiB
  protocol parts (~1.95 GiB non-premium), and each 1 GiB logical part is posted as
  its OWN document (2048 protocol parts, invariant 7). So there is NO per-file size
  limit: a 3.6 GB file = 4 documents and was uploaded + played end-to-end on the
  owner's FREE account. Landing/upload copy now says "no per-file size limit -- files
  stream in 1 GiB chunks"; the old "2 GB per file" framing (the per-DOCUMENT cap) is
  gone. Tests pin this: uploadView.test (3.6 GB -> 4 parts, each <= 1 GiB and
  <= 2048 protocol parts) and landingView.test (no "2 GB per file" phrasing anywhere).
- Hard delete (ARCHITECTURE-V3 section 16) CLOSED: new `deleteFileDocuments` in
  accountStorage.ts deletes every posted part document via `messages.deleteMessages`,
  batched 100 per call, and throws on failure so the caller keeps the record (no
  orphan-lie). `TelegramFileIndex.purge` now deletes the documents BEFORE removing
  the record, recursively for folder subtrees (`collectManifests`), and refuses when
  the channel is unreachable in the session. filesView.ts: `RECLAIMS_STORAGE = true`;
  Trash copy still says Trash frees nothing; "Delete forever" copy now tells the
  truth. FilesPage passes `RECLAIMS_STORAGE` at both purge call sites.
- Tests: telegramFileIndex.test.ts FakeChannel records `messages.deleteMessages`;
  purge tests cover document deletion, folder subtree, and offline refusal.
  accountStorage.test.ts: 5 new deleteFileDocuments tests (250 parts -> batches
  100/100/50; unposted parts skipped; wrong-chatId refusal; failed batch propagates;
  nothing posted -> zero calls). manifestStoreMigration.test.ts purges through the
  composition root with a mocked transport and asserts the document delete
  (messageId 7) happened before the record went.

**How verified (run 2026-11-06 ~18:01 IST):** typecheck clean; 543/543 tests, 21
files; lint 0 errors (1 pre-existing ThemeProvider warning); build green +
check:secrets OK; fix-nul + mojibake scans clean (only bun.lockb and the untracked
PDF flagged, both binary). One test-ordering bug found and fixed during the run:
the telegramFileIndex test file shares one module-level IndexedDB connection, so the
new purge tests now flush/drain the op queue instead of leaking ops into the next
test's channel.

**NOT verified:** real-channel end-to-end delete (needs a signed-in browser session).

## 2026-11-06 (player) -- premium custom media player replaces native controls

**What:**
- New `src/components/MediaPlayer.tsx`: HCloud's own player for video and audio.
  Custom overlay controls on the app's design tokens (rose primary): play/pause,
  skip -10/+10s, seek bar WITH buffered indicator (a stall reads as buffering, not
  broken), current/total time, playback-rate cycle (0.5x-2x), mute + volume slider,
  picture-in-picture and fullscreen (video), double-click fullscreen, click to
  toggle, keyboard shortcuts (space/k, arrows +-5s, j/l +-10s, m, f, vol up/down),
  controls auto-hide after 2.6s idle while playing (never while paused), center
  play button with pop animation, buffering spinner, audio cover card with animated
  equalizer. The forwarded ref stays the RAW media element so the failure classifier
  (mediaFailure.ts) can still probe it.
- All decisions extracted to pure `src/components/playerView.ts` (fmtTime, skipTarget,
  pctOf, bufferedEnd, nextRate, hitPct, shouldHideControls, volumeIcon, rateLabel).
- FilesPage.tsx now renders <MediaPlayer kind=... src={plan.inlineUrl}> for video and
  audio instead of native `controls`; no stream URL is built in the page (structural
  test still green). Keyframes player-pop / player-eq added to index.css.
- Tests: src/test/playerView.test.ts (20 unit tests over the pure decisions) and
  src/test/mediaPlayer.render.test.ts (SSR smoke: control surface present for video
  AND audio, no native `controls` attribute, aria labels, no-ref render safe).

**How verified (run 2026-11-06 ~19:36 IST):** typecheck clean; 566/566 tests, 23
files; lint 0 errors (1 pre-existing warning); build green + check:secrets OK;
playwright smoke against `vite preview`: /, /app, /app/files all 200 with ZERO
console/page errors (FilesPage -> MediaPlayer graph loads clean); fix-nul + mojibake
scans clean.

**NOT verified:** real playback/seek against a live streamed file (needs a signed-in
session with a real file); PiP/fullscreen need a headed browser with a user gesture.

## 2026-11-06 (search) -- live name search in the drive

**What:**
- `filterByQuery(entries, query)` in filesView.ts: case-insensitive substring on the
  name (extension included, so "mp4" finds videos), blank query returns a COPY of the
  input in original order. `selectView` takes an optional `query`: filters after
  sorting, summary becomes "N of M match ...", and a query with zero matches returns
  a "No matches for ..." empty state -- NEVER "this folder is empty", which would read
  as data loss behind a typo.
- FilesPage: search input in the header (hidden in Trash), wired through the memoised
  selectView call.
- Tests: 7 new cases in filesView.test.ts (blank-query identity, order preservation,
  extension match, no-match wording, filterByQuery copy semantics, unicode safety).

**How verified (run 2026-11-06 ~20:23 IST):** typecheck clean; 573/573 tests, 23
files; lint 0 errors (1 pre-existing warning); build green + check:secrets OK;
fix-nul + mojibake scans clean.

**NOT verified:** search is per-folder (the loaded listing); a global search across
all folders needs an index-wide walk and is a follow-up.

## 2026-11-06 (share links, R4 same-account) -- /app/share#s=<token> ships

**What:**
- New pure module `src/pages/shareView.ts`: 128-bit base64url token (22 chars,
  fragment-only via `#s=`), `parseShareHash` (rejects anything not exactly a
  well-formed token -- a malformed fragment reads as "no link", never a lookup),
  `shareUrl`, `checkShare` (record is the authority: not-found / revoked / expired
  verdicts), and the `?open=<entryId>` deep-link param pair.
- New `src/pages/SharePage.tsx` at `/app/share` (NOT behind RequireSession): the
  token never leaves the fragment (never sent to any host -- we have none). A
  signed-out visitor gets a "Sign in to open this file" offer and the token is
  parked in sessionStorage so the post-sign-in redirect returns to the same link.
  A signed-in visitor resolves the record from the oplog-synced index, counts one
  view per mount (persisted via putShare), and can open the file in the drive or
  revoke the link (revocation is a record update, so it kills the link on every
  device at once). A `hashchange` listener re-reads the token when one share link
  is opened from another (fragment-only navigation does not remount).
- FilesPage: "Copy share link" on the open-file panel -- reuses the entry's live
  share record or mints one into the oplog, copies the full URL. A `?open=<id>`
  param deep-links straight into the viewer (same gate/plan as a double-click).
- Honest scope (R4): same-account links only. Signed-OUT public sharing needs a bot
  or operator relay -- designed in PLAN-2026-11-06.md, deliberately NOT built.
- Tests: src/test/shareView.test.ts (token shape/uniqueness, hash round-trip,
  malformed rejection incl. 23-char and injection strings, fragment-only URL,
  checkShare revoked/expired boundary, open-param encode/decode).

**How verified (run 2026-11-06 ~21:00 IST):** typecheck clean; 583/583 tests, 24
files; lint 0 errors (1 pre-existing warning); build green + check:secrets OK
(15 dist files now); fix-nul + mojibake scans clean. Playwright against vite
preview: /app/share with a valid token signed-out shows the sign-in offer; a
malformed fragment shows the no-token message; hashchange valid->malformed->valid
updates the view correctly; ZERO console/page errors. Screenshot reviewed -- card
renders on-brand.

**NOT verified:** resolving a real token while signed in (needs a live session);
public signed-out sharing (out of scope by decision).

## 2026-11-06 (thumbnails) -- client-side row thumbnails, zero extra bytes in Telegram

**What:**
- `thumbKind(entry)` + `thumbUrlFor(entry, gate)` in filesView.ts (pure, tested):
  folders -> glyph; complete image/video files -> their own inline stream URL;
  audio/docs/interrupted uploads -> glyph. thumbUrlFor goes through planClick,
  so a thumbnail URL exists only when the gate is ready AND the file is viewable;
  otherwise null (never a broken image). Classification uses name+stored MIME via
  fileTypes.ts (extension saves .mkv/.heic rows whose stored MIME is generic).
- New `src/components/RowThumb.tsx`: image rows render `<img loading="lazy">` on
  the stream URL; video rows a muted `preload="metadata"` `<video>` (browser paints
  the first frame); load failure falls back to the glyph. The URL arrives as a
  plain prop -- FilesPage still contains no direct URL-builder call (structural
  test green; one self-inflicted failure fixed where a code comment contained the
  forbidden literal).
- FilesPage: memoised `thumbUrls` map over the current listing; the row tile is
  now <RowThumb>. No thumbnail bytes are ever stored in the channel -- thumbnails
  are derived from the file's own streamed bytes, which is what keeps the
  no-own-server invariant intact.
- Tests: 8 new cases (thumbKind classification incl. extension fallback and
  interrupted upload; thumbUrlFor URL shape, null cases, gate-not-ready, never a
  download URL) + src/test/rowThumb.render.test.ts (5 SSR cases: img/video render,
  glyph fallbacks, URL ignored on non-media kinds).

**How verified (run 2026-11-06 ~21:36 IST):** typecheck clean; 596/596 tests, 25
files; lint 0 errors (1 pre-existing warning); build green + check:secrets OK;
fix-nul + mojibake scans clean.

**NOT verified:** real thumbnail pixels against a live stream (needs a signed-in
session with real media files); video first-frame painting depends on the browser.

## 2026-11-06 (R7 iOS fallback) -- media never fails silently on iOS WebKit anymore

**What:**
- New pure module `src/lib/iosFallback.ts`: `isIOSWebKit()` (UA platform check —
  on iOS ALL browsers are WebKit, so iPhone/iPad/iPod UA or Macintosh+touch-points;
  CriOS/FxiOS included, desktop Mac excluded), `MEMORY_PLAY_MAX_BYTES = 256 MiB`,
  and `memoryPlayPlan(entry, failureKind, mediaKind, onIOS)` — the decision of what
  fallback to offer: in-memory play for transport failures on media within the
  cap, AND for DECODE failures on iOS (there the fetch probe reaches the bridge
  while the media element's own request bypasses it, so "decode" is a
  misclassification of the bypass); never for decode elsewhere (same bytes would
  be refused again), never for aborts/non-media; over the cap -> download-only.
- FilesPage: the failure card now offers "Play from memory instead" when the plan
  says so — it fetch()es the inline URL THROUGH the bridge into a Blob and points
  the MediaPlayer at the blob: URL (no network request, so the iOS media bypass
  cannot touch it); old blob URLs are revoked on swap/dismiss/new file. Download
  button logic unchanged (offered exactly when it genuinely helps). A status line
  says when the memory fallback is active.
- Tests: src/test/iosFallback.test.ts (9 cases: UA matrix incl. iPadOS desktop
  mode and CriOS; plan matrix incl. the iOS-decode case, the cap boundary at
  exactly 256 MiB, abort/non-media refusals). One self-caught bug fixed: the
  iPadOS desktop-mode branch was unreachable behind an early return.

**How verified (run 2026-11-06 ~22:40 IST):** typecheck clean; 604/604 tests, 26
files; lint 0 errors, back to the 1 pre-existing warning (a new exhaustive-deps
warning introduced along the way was fixed by memoising dismiss); build green +
check:secrets OK; playwright smoke on vite preview: /, /app, /app/files,
/app/share#s=... all 200, ZERO console/page errors; fix-nul + mojibake clean.

**NOT verified:** actual playback on a physical iOS device (no device here) — the
fallback path is unit-tested at the decision layer and the fetch/blob mechanics are
standard, but the real iOS WebKit bypass can only be confirmed on hardware.

## 2026-11-06 (sync evidence) -- cross-device sync is now visible in the drive header

**What:**
- `TelegramIndexStatus` gains `lastSyncAt` (ISO of the last successful channel
  exchange) and `arrivedFromChannel` (ops read from the channel oplog this session
  that were not duplicates — i.e. changes ANOTHER device wrote). Both are set in
  hydrateFromChannel (the read returning is itself a sync event, even when the
  hydrate then refuses to replace a populated mirror) and lastSyncAt again when a
  flush drains the queue. Initial status has lastSyncAt: null, so "never synced"
  is a visible state, not a missing clock.
- New pure `syncLine(status)` in filesView.ts — the one-line evidence in the
  FilesPage header: "Synced with your Telegram channel at <time>. N changes
  arrived from your other devices - M not yet synced", or "Local only - ..." with
  the queued count when offline. Plus an explicit "Sync now" button
  (resyncIndexFromChannel -> reload listing + status; failures surface, and the
  empty-channel-vs-populated-device refusal still protects the mirror).
- Tests: 4 syncLine cases (no invented clock time, arrival+pending counts,
  singular/plural, local-only with and without queue) and a two-device test in
  telegramFileIndex.test.ts: device A writes 2 ops, device B hydrates from the
  same reflecting channel and reports arrivedFromChannel=2, lastSyncAt set,
  pending=0, mirror holds both folders.

**How verified (run 2026-11-06 ~23:09 IST):** typecheck clean; 609/609 tests, 26
files; lint 0 errors (1 pre-existing warning); build green + check:secrets OK;
fix-nul + mojibake clean.

**NOT verified:** live MTProto updates push between two real signed-in devices
(needs two sessions); the evidence here is the read-side (hydrate) which is the
part this repo can test.

## 2026-11-06 (Stage C: @hcloud/core extraction) -- one pure layer, shared by web + future native apps

**What:**
- New workspace package `packages/core` (`@hcloud/core`, private, UNLICENSED,
  exports `./src/*.ts`, own tsconfig that typechecks clean on its own). Root
  package.json gains `workspaces: ["packages/*"]` and the `@hcloud/core: "*"` dep.
- Moved verbatim into `packages/core/src/`: contentHash, fileManifest, rangeMath,
  openMode, parentId, fileTypes, destructiveOps, mediaFailure, oplog, reconcile —
  plus a NEW `channelTypes.ts` holding the channel record types
  (ChannelDocument / NonDocumentMessage / RebuiltPart / RebuiltFile) that were
  previously defined inside the web-only rebuildChannelCore.ts, because the pure
  reconciler imports them and must stay free of mtcute/IndexedDB.
- Cross-package imports rewritten to relative (`./contentHash` etc.) inside core;
  reconcile.ts now imports channelTypes instead of the web service.
- `classifyMediaFailure` takes the bridge probe as a REQUIRED argument
  (`BridgeProbe` type over a `BridgeProbeResult` structural superset of the web's
  BridgeSelfTest) — a default would import the web bridge and make core impure.
  Both call sites (FilesPage, FilesLabPage) pass `selfTestBridge`.
- Web keeps thin re-export shims at every old path (`src/lib/*.ts`,
  `src/index/{oplog,reconcile}.ts` -> `export * from '@hcloud/core/x'`), and
  rebuildChannelCore re-exports the channel types, so all existing imports and
  tests run unchanged.
- Aliases: vite.config.ts AND vitest.config.ts each map `@hcloud/core/<x>` to
  `packages/core/src/<x>.ts` via REGEX alias (the plain string alias left the
  extension off and vitest could not resolve it — 16 suites failed, fixed by the
  regex form appending `.ts`); tsconfig.app.json paths likewise. vitest uses its
  OWN config, so the alias had to be added in both.

**How verified (run 2026-11-06 ~23:28 IST):** root typecheck clean; core
`tsc -p packages/core/tsconfig.json` clean on its own; 609/609 tests across 26
files all passing THROUGH the shims (so the moved code is byte-identical in
behaviour); lint 0 errors (1 pre-existing ThemeProvider warning); vite build
green + check:secrets OK (15 dist files); fix-nul + mojibake clean on src and
packages; earlier playwright smoke (/, /app, /app/files, /app/share#s=...) all
200 with zero console/page errors still applies — no UI change in this stage.

**Why it matters:** Android (Capacitor) and Windows (Tauri) shells will import
`@hcloud/core/*` directly — same manifests, same oplog, same reconcile, same
media-failure decisions — instead of a copy that drifts.

## 2026-11-07 - Premium UI pass (landing, auth, drive header)

**Trigger:** owner review of the first landing/auth build was blunt and correct:
it looked like a template sketch, not a product. Rating: -9999/10000. Accepted
without argument; the fix is a real design system, not a repaint.

**What changed**

- `docs/DESIGN.md` added: the written visual contract (principles, light/dark
  tokens, type scale, shape/depth, component classes, motion budget, copy rules,
  platform parity for Android/Windows, and a measured contrast table). Every
  future surface, including the Capacitor and Tauri shells, is expected to obey
  it.
- Tokens reworked in `src/index.css` from the old rose/pink pair to the brand
  indigo -> violet aurora pair, with real light AND dark values (dark is not an
  inversion). Both themes share one `--radius`.
- New component kit in `src/index.css`: `.btn-primary`, `.btn-ghost`,
  `.btn-sm-primary`, `.btn-sm-ghost`, `.card-premium`, `.icon-tile`,
  `.input-premium`, `.glass-nav`, `.text-gradient`, `.aurora` + orbs,
  `.grid-overlay`, `.reveal`, `.pulse-dot`, `.eq-bar`, `.accordion-body`.
  All looping motion collapses under `prefers-reduced-motion`.
- `src/components/Brand.tsx`: `LogoMark` (custom SVG mark, gradient id via
  `useId` so nav + footer do not duplicate ids), `Logo`, `ThemeToggle`,
  `Reveal` (IntersectionObserver, once), `Aurora`.
- `src/pages/LandingPage.tsx` rebuilt as "aurora glass": fixed frosted nav with
  GitHub + theme toggle + CTA, hero with drifting orbs and grid, an interactive
  3D-tilt product mock (real row anatomy: icon, name, size, verified badge,
  equalizer for the streaming row, progress bar), floating evidence chips,
  stats band, 3-step how-it-works, bento feature grid, platform download cards
  with honest Available now / In build states, animated accordion FAQ, gradient
  final CTA, footer. Copy still comes only from `landingView.ts`.
- `src/pages/SignInPage.tsx`: split-screen shell - brand panel with three trust
  points on the left (lg+), glass sign-in card on the right. QR frame with a
  pulsing ring while the code is requested, gradient step numbers, lucide icons
  in tabs/labels, `.input-premium` fields, `.btn-primary` actions. Auth logic
  untouched.
- `src/pages/FilesPage.tsx`: sticky frosted header, logo mark, icon header
  actions (Upload files / Upload folder / New folder / Trash), icon search field,
  theme toggle. No logic changed; the structural test that forbids stream-URL
  literals still passes.
- `src/App.tsx`: route-loading screen is now a branded aurora screen with the
  mark instead of a line of text.
- `lucide-react@1.70.0` added (ISC). Licence gate passes (525 packages scanned).
- Truth fix found during the pass: `index.html` meta and `README.md` still said
  "2 GB per file". Replaced with the verified chunking truth (no per-file size
  limit; 1 GiB chunks, each its own document; 3.6 GB verified on a free
  account). No test previously guarded the HTML meta; the landing-copy test
  already guards the app copy.
- New guard test in `src/test/landingView.test.ts`: every feature and platform
  must carry one of the known icon keys, so a typo cannot silently fall back to
  a default glyph.

**Accessibility work (measured, not guessed)**

Live token pairs were computed in the browser (relative luminance, sRGB) and two
real failures were fixed:

- `--destructive` as error text was 3.62:1 (light) / 3.35:1 (dark) - both below
  AA for normal text. Retuned to `0 72% 42%` (light) and `0 84% 68%` (dark),
  with matching `--destructive-foreground` (white / near-black) so filled
  destructive buttons also pass. Now 6.18:1 and 6.72:1.
- White CTA text on the dark brand gradient was 4.02-4.12:1. Dark gradient
  tokens deepened to `234 75% 62%` / `263 75% 62%`; now 4.81:1 and 4.57:1.

Final measured range across both themes: every shipped text pair >= 4.57:1.
Details and the full table are in `docs/DESIGN.md` section 6.

**Verification (2026-11-07)**

- `npm run typecheck` clean.
- `npm test`: 610/610 across 26 files (the one new test is the icon-key guard).
- `npm run lint`: 0 errors, 1 pre-existing ThemeProvider fast-refresh warning.
- `npm run build` green; `check:secrets` OK (17 dist files).
- `npm run check:licenses` OK after adding lucide-react.
- Playwright, dark and light, zero console/page errors on `/` and `/app`:
  - no horizontal overflow at 360, 390, 768, 1024, 1440 px; nav collapses
    below md (0 visible links at 390, 4 at 768+);
  - fixed nav 65 px, hero h1 72 px at desktop, all four anchor sections present;
  - floating chips do not overlap the mock's "My Files" label (overlap area 0);
  - FAQ button toggles `aria-expanded` true -> false; theme toggle flips
    `html.light` <-> `html.dark`; 17 reveal elements become visible;
  - `/app`: glass card present, brand aside visible only at lg+, 2 tabs, no
    overflow at 360/390/768/1440, no errors.
- Encoding: fix-nul + mojibake scans clean on `src` and `packages`; the one
  double-encoded file from an earlier PowerShell round-trip
  (`rebuildChannelCore.ts`) was repaired byte-exactly (diff now only the intended
  12 insertions / 102 deletions).

**Not verified (honest limits)**

- The signed-in dashboard was NOT visually screenshot-verified: it needs a live
  Telegram session, which this environment does not have. Its header was changed
  with wrapping flex containers and every existing structural/unit test still
  passes, but a human eyeball on a real account is still owed.
- Real-device Android/iOS rendering of the new surfaces is owed with Stage D.
- The 3.6 GB stream figure in the hero chip is the earlier verified run, not a
  new measurement taken today.


## 2026-11-07 - Premium UI pass 2 (drive body + share surface)

**Trigger:** owner chose option (a) after the first pass: finish the whole
redesign before moving to native shells. The landing, auth and drive header were
done; the signed-in body and the share page were still the old utility markup.

**What changed**

- `src/pages/FilesPage.tsx` - body restyled with the existing design language,
  no behaviour touched:
  - one soft `.app-wash` behind the sticky header (operate mode: no orbs/grid);
  - storage summary is now icon chips (stored / counts / trashed / uploading)
    instead of one dot-separated line;
  - the cross-device sync line is a status pill (live dot when connected, amber
    when not) with an icon "Sync now"; pending and unverifiable counts are their
    own amber/neutral pills;
  - the upload panel is a card with per-file state icons, a gradient progress
    bar (amber, and no transition, while stalled) and a clear action;
  - breadcrumb is chips separated by `ChevronRight`; the drop ring and the
    current-folder tint are preserved;
  - every banner (manage error, undo, rename, move, delete confirm, load error,
    refused, not-ready, open error, media failure) uses the one `.notice` shape
    with a severity class and a leading icon;
  - loading shows skeleton lines; empty states use an icon tile plus a real
    "Upload" CTA (root vs folder wording kept from `emptyState`);
  - file rows: `RowThumb` plus hover/focus-revealed `.icon-btn` actions
    (Download / Rename / Move / Trash, and Resume when resumable) with explicit
    `aria-label`s; always visible on touch, hover-revealed at `md+`; folders get
    a `ChevronRight`; the in-flight row gets a spinner;
  - Trash rows now use `RowThumb` too (the folder/document emoji are gone), with
    labelled Restore / Delete forever buttons and the existing honesty copy;
  - the purge confirm is a `.modal-backdrop` + `.card-premium` dialog;
  - the viewing panel has a premium header (`RowThumb`, name, size/date, Copy
    share link, close icon).
- `src/pages/SharePage.tsx` - full render rewrite, logic identical:
  - `Aurora` + `Logo` + `ThemeToggle` shell, `card-premium` body;
  - per-state icons: `Lock` (needs same-account sign-in), `Loader2` (checking /
    resolving, with skeletons), `SearchX` / `Link2Off` / `Clock` (not found /
    revoked / expired verdicts), `SearchX` (resolution error);
  - the ok state shows `RowThumb`, name, size, shared date, view count, expiry
    or "no expiry", then Open in My Files + Revoke;
  - the no-token case renders one notice only - the duplicate generic verdict
    was suppressed because it said the same thing twice;
  - footer keeps the honest note: the token sits after `#` and is checked
    against the owner's own drive, not a server.
- `src/index.css` - new product-surface classes: `.app-wash`, `.icon-btn`,
  `.icon-btn-danger`, `.notice` (+ warn/danger/info), `.kbd`, `.modal-backdrop`,
  `.skeleton`.
- `src/test/uiPolish.test.ts` (new) - scans every product surface
  (`App`, `LandingPage`, `SignInPage`, `FilesPage`, `SharePage`) for emoji
  glyphs after stripping comments, using `\p{Extended_Pictographic}`. The
  comment red-dot convention is explicitly allowed (comments are stripped).
- `docs/DESIGN.md` - component table gained the new classes, copy rule 7 states
  share links are same-account only, and the guards list includes
  `uiPolish.test.ts`.

**Verification (run 2026-11-07)**

- `npm run typecheck` clean.
- `npm test`: 615/615 across 27 files (5 new emoji-guard tests).
- `npm run lint`: 0 errors, the same 1 pre-existing ThemeProvider warning.
- `npm run build` green; `check:secrets` OK (20 dist files).
- `npm run check:licenses`: OK.
- Playwright on the built preview (`http://localhost:4791`), zero
  console/page errors:
  - `/app/share` with no token: exactly one explanation, no duplicate verdict;
  - `/app/share#s=<22-char token>` signed out: `Lock` notice, one sign-in CTA,
    and the token parked in `sessionStorage` as `hcloud-share-token`;
  - malformed fragments (`#whatever`, a 17-char token) correctly read as "no
    link" - the token regex requires exactly 22 base64url chars;
  - theme toggle flips dark <-> light;
  - no horizontal overflow at 390 and 1440 px on the share page or `/app`;
    all icons render as SVG (5-8 per surface), no emoji text.
- Encoding: fix-nul + mojibake scans clean on `src`, `packages`, `docs`.

**Not verified (honest limits)**

- The signed-in states of the drive and of the share page (ok / revoked /
  expired / resolution error) still need a live Telegram session to see; the
  decisions behind them are unit-tested in `filesView.ts` / `shareView.ts`.
- Real-device rendering of the new row actions and dialogs is owed with the
  Capacitor/Tauri shells (Stages D and E).


## 2026-11-07 - Stage D part 1: Android (Capacitor) shell + dependency security gate

**What**

- Worker transport generalization (`packages/core/src/workerSupport.ts`, new):
  `pickWorkerMode` picks SharedWorker when the platform has one, a dedicated
  Worker only inside a single-window native shell (Capacitor `isNativePlatform()`
  or `window.__TAURI_INTERNALS__`), otherwise refuses. Rationale: one MTProto
  client per device owns the auth key; in a tabbed browser a dedicated worker
  per tab would mean N writers on one session. SharedWorker ships on Android
  WebView 148+ (July 2026), so modern Capacitor WebViews use it natively; older
  WebViews in the single-window app fall back to a dedicated worker, and a
  tabbed browser without SharedWorker gets an honest refusal.
- Web shim `src/lib/workerSupport.ts`; `src/lib/mtprotoPort.ts` now exports
  `currentWorkerMode()` / `supportsMtprotoWorker()` and constructs the
  SharedWorker or Worker per the mode. `useSession`, `FilesPage`,
  `FilesLabPage`, `StorageLabPage` switched to `supportsMtprotoWorker()`;
  `filesView` gate field renamed `sharedWorkerSupported` -> `workerSupported`,
  stage `worker-unsupported`; `signInView.NO_SHARED_WORKER` reworded. 5 new
  tests in `src/test/workerSupport.test.ts`.
- App error surface restyled to `.notice notice-danger`; `App.tsx` wires the
  native shell via dynamic import only when `window.Capacitor` exists.
- `src/lib/nativeShell.ts` (new): status bar follows theme (StatusBar plugin),
  Android back button blocks on open dialog/playing media, else `history.back()`,
  else `exitApp()` - official plugins only, zero Kotlin.
- Capacitor 8.6.0 project: `capacitor.config.ts` (appId `com.hcloud.app`,
  `androidScheme: 'https'` for a secure-context origin, splash/status-bar
  config), generated `android/`, plugins `@capacitor/app`,
  `@capacitor/splash-screen`, `@capacitor/status-bar` (all MIT).
- Privacy hardening in the manifest: `allowBackup="false"`,
  `fullBackupContent="false"`, `data_extraction_rules.xml` excluding all
  domains (the WebView IndexedDB holds the Telegram auth key), only the
  INTERNET permission.
- `android/app/build.gradle`: env-driven release signing
  (`ANDROID_KEYSTORE_PATH` + password/alias env vars) and `VERSION_NAME` /
  `VERSION_CODE` overrides; unsigned when absent.
- Assets: `resources/` icon (1024) + splash (2732) generated from the LogoMark
  SVG via Playwright, expanded by `npx capacitor-assets generate --android`
  (74 res files).
- CI: `.github/workflows/android-release.yml` - tag `android-v*` or manual;
  Node 24, Java 21, Android SDK 36, `npm ci`, `npm run build`, `npx cap sync
  android`, always a debug APK, signed release APK + AAB + GitHub Release when
  keystore secrets exist.
- Docs: `docs/STORE-ANDROID.md` (listing copy, data-safety answers, privacy
  URL pending, assetlinks pending), `docs/DESIGN.md` section 10 platform table
  updated, `docs/PLAN-2026-11-06.md` stage D row marked in progress.

**Dependency security gate (CI was failing)**

`npm audit --audit-level=high` had 39 vulnerabilities (2 critical via vitest ->
tinypool, high in vite 5.4.19 / postcss 8.5.6 / react-router-dom 6.30.1 and
transitives). Fixed by upgrading: vite `^5.4.19` -> `^7.3.7`, vitest `^3.2.4` ->
`^4.1.12`, postcss `^8.5.6` -> `^8.5.32`, react-router-dom `^6.30.1` ->
`^6.30.6`, plus `npm audit fix` for transitives. `@vitejs/plugin-react-swc`
3.11.0 already peers vite `^7`, so it stayed. Result: `npm audit
--audit-level=high` exits 0 (21 remaining are low/moderate, all from dev-only
`@capacitor/assets` -> `@trapezedev/project`/`xcode`/`uuid` and
`vite-plugin-node-polyfills`; documented, below the CI gate).

**Regression caught by inspecting dist/ (not by tests)**

The worker-mode refactor had hoisted `new URL('../workers/mtprotoWorker.ts',
import.meta.url)` into a variable. Vite only recognizes the literal
`new Worker(new URL(...))` / `new SharedWorker(new URL(...))` pattern, so the
worker was emitted as a RAW `.ts` copy with bare `@mtcute/web` imports - broken
in any production WebView, invisible in dev. Fixed by keeping the `new URL`
inlined in both constructor branches with a red-dot comment; dist now contains
a bundled `mtprotoWorker-*.js` (872 kB, no bare imports).

**Verification (run 2026-11-07)**

- `npm run typecheck` clean; `npx tsc --noEmit -p packages/core/tsconfig.json`
  clean.
- `npm test`: 620/620 across 28 files (vitest 4), exit 0.
- `npm run lint`: 0 errors, same 1 pre-existing ThemeProvider warning.
- `npm run build` green (vite 7); `check:secrets` OK (21 dist files);
  `mtprotoWorker-*.js` present and bundled.
- `npm run check:licenses`: OK (warns on dev-only `@img/sharp-*` LGPL from
  `@capacitor/assets`).
- `npm audit --audit-level=high`: exit 0.
- Playwright on the vite-7 build preview: `/`, `/app`, `/app/share`,
  `/app/share#s=<22-char>` - zero console/page errors, no horizontal overflow
  at 390 px, SharedWorker present.
- fix-nul + mojibake scans clean on `src`, `packages`, `docs`,
  `capacitor.config.ts`.

**Not verified (honest limits)**

- No Android APK build locally (no Java/Android SDK here); CI builds it. The
  gradle files are Capacitor-generated plus the two documented edits only.
- No real device/emulator run of the Capacitor shell, the back-button guard,
  or the status-bar sync.
- SharedWorker on Android WebView 148+ is asserted from the Chromium ship
  notes, not measured on a device here.
- Deep links need a real `assetlinks.json` + keystore fingerprint (pending,
  see `docs/STORE-ANDROID.md`); `/privacy` route does not exist yet.


## 2026-11-07 - Stage E: Windows (Tauri v2) shell

**What**

- `src-tauri/` project: `tauri.conf.json` (productName HCloud, identifier
  `com.hcloud.app`, `frontendDist: ../dist`, `devUrl` + beforeBuild/Dev
  commands, single 1200x800 window with `useHttpsScheme: true`, CSP mirroring
  `vercel.json`, NSIS bundle target), `Cargo.toml` (deps: `tauri` 2 +
  `tauri-build` 2 only), `build.rs`, `capabilities/default.json`
  (`core:default` only), and `src/main.rs` = the stock generated entry, no
  commands/plugins/state. Zero owned Rust logic.
- `useHttpsScheme: true` is the load-bearing setting: the app origin becomes
  `https://tauri.localhost`, a secure context, so WebCrypto, SharedWorker and
  the streaming Service Worker (`hcloud-sw.js`) all register inside WebView2.
  WebView2 inherits Chromium service-worker support; the https scheme is what
  makes SW registration work on Tauri's custom protocol (the old
  `http://tauri.localhost` failure mode). SPA fallback to index.html is built
  into Tauri's asset protocol, so BrowserRouter deep links (`/app/files`) work
  in the packaged app. Worker transport picks SharedWorker on Windows via the
  Stage D `pickWorkerMode` (`__TAURI_INTERNALS__` detection).
- Icons generated from `resources/icon-foreground.png` via `npx tauri icon`
  into `src-tauri/icons/` (32/64/128/128@2x png, ico, icns, StoreLogo etc.).
- `@tauri-apps/cli` 2.12.4 devDependency (Apache-2.0 OR MIT; licence gate
  green). npm scripts `tauri`, `tauri:dev`, `tauri:build`.
- `.github/workflows/windows-release.yml`: tag `win-v*` or manual, windows-latest
  runner, Node 24 + stable Rust, `npm ci`, `tauri-apps/tauri-action` (runs the
  secret-gated web build, bundles NSIS, attaches to the GitHub Release).
- eslint ignores `src-tauri/target`, `src-tauri/gen`, `android`, `resources`
  (build/generated output, not hand-written code).
- Docs: `docs/STORE-WINDOWS.md` (shell facts, release pipeline, distribution
  notes, honest limits), `docs/DESIGN.md` section 10 Windows row updated,
  `docs/PLAN-2026-11-06.md` stage E row marked in progress, README native
  commands + store docs links.

**Verification (run 2026-11-07, on this Windows machine)**

- `npx tauri info` parses the config (CSP, frontendDist, devUrl all read).
- `cargo check` in `src-tauri`: Finished clean (tauri 2.12.5, wry 0.57.1,
  tao 0.37.2) with the local Rust 1.97.1 + MSVC 2022 toolchain.
- `npx tauri build --debug`: full pipeline green - `hcloud.exe` (13.8 MB) and
  the NSIS installer `HCloud_1.0.0_x64-setup.exe` (3.10 MiB) produced. NSIS
  was auto-downloaded by the bundler.
- Runtime smoke: launched `hcloud.exe`, process stayed alive 8 s
  (~38 MB working set, WebView2 156 present), then killed. No crash on boot.
- Full gate after all edits: typecheck clean (root + `packages/core`);
  620/620 tests across 28 files; lint 0 errors (1 pre-existing warning);
  build green, `check:secrets` OK (21 dist files); `check:licenses` OK;
  `npm audit --audit-level=high` exit 0; fix-nul + mojibake scans clean on
  `src`, `packages`, `docs`.

**Not verified (honest limits)**

- No interactive run of the packaged app: SW registration inside the NSIS
  installer, sign-in flow, and playback on WebView2 are owed on a clean Windows
  VM. If SW ever fails there, `streamGate` shows the honest blocked card and
  downloads still work.
- Installer is unsigned (no code-signing cert yet) - SmartScreen will warn on
  first download; STORE-WINDOWS.md says so in the distribution notes.
- MSI/MSIX targets deferred until a signing cert + WiX exist.


## 2026-11-07 - Owner bug report triage: landing page removed, QR copy, upload error made actionable

**Report (owner, verbatim complaints)**: UI unchanged on the site he opened;
"chalo hatao landing page ko"; QR scan "did nothing" (no login, no 2FA prompt; he
finished via OTP); upload of `IMG_0455.mp4` failed with
`ChannelDiscoveryFailedError: Could not determine your storage channel after 3
attempts. ...` plus the "folder tree is on this device only" and "Local only — the
channel is not reachable this session" notices.

**First, the deployment fact**: every change of this session is uncommitted on
`stage-2-task-2.3a` (HEAD `ac1d0b2`); production `https://hcloud-pi.vercel.app`
still serves `origin/main`. So the site he opened shows NONE of this session's UI.
That is why it "looks the same".

**Root-cause analysis of the upload error** (no live repro yet — needs his Brave
profile; he offered to help log in):

- `src/lib/storageChannel.ts` is UNCHANGED by this session (`git diff HEAD` empty),
  so the error path is pre-existing, not a regression from this session.
- The stored channel id lives in IndexedDB (`hcloud-account-state`,
  `accountState.ts`) and the MTProto auth key in `hcloud-mtproto` — BOTH are
  per-origin. Opening a different URL than the one used before (e.g.
  `localhost:5173` vs `https://hcloud-pi.vercel.app`) means no stored id AND no
  session on that origin: fresh sign-in (matches "QR did nothing, OTP worked")
  plus a full dialog scan instead of the stored-id fast path. The scan issues
  more RPCs and any transient failure (FLOOD_WAIT under the 45 s ceiling,
  cut-short `iterDialogs`, unreadable marker read) becomes `DiscoveryIncomplete`;
  3 attempts -> `ChannelDiscoveryFailedError`. That matches his exact message.
- The two notices are the honest local-first states on an origin whose channel
  is not yet resolved/connected — correct copy, wrong moment to panic; they
  clear once resolution succeeds.

**Fixes shipped this round** (all uncommitted, branch unchanged):

1. Landing page REMOVED per owner request: `/` and `*` now `<Navigate to="/app">`
   in `src/App.tsx`; `src/pages/LandingPage.tsx`, `src/pages/landingView.ts` and
   `src/test/landingView.test.ts` deleted. Copy-rule guards preserved in the new
   `src/test/copyRules.test.ts` (no "unlimited", no per-file-limit claims on any
   product surface + manifest; `LOGICAL_PART_SIZE` is 1 GiB and a whole multiple
   of the 512 KiB protocol part). `signInView.test.ts` structural test updated
   (asserts NO `LandingPage`, `/` -> `/app`); `uiPolish.test.ts` surface list
   updated; README + `docs/DESIGN.md` file map updated.
2. QR instructions (`signInView.ts QR_INSTRUCTIONS`) now include the missing
   4th step: "Tap Confirm on your phone — sign-in finishes only after that".
   A scan without the phone-side Confirm leaves the browser sitting at
   "Scan accepted" — almost certainly what "kuch ho hi ni raha" was.
3. `ChannelDiscoveryFailedError` now names the WHY: the message appends
   `Last attempt: <step> — <raw RPC error>` (e.g. stored-id validation vs
   enumeration cut short, and FLOOD_WAIT seconds when present), by keeping the
   `DiscoveryIncomplete` (not just its cause) as the error's cause.
4. Failed upload rows get a one-click **Retry** (`onRetry` on the failed
   `UploadState`; re-queues through the same serial chain, resuming from durable
   bytes when present) instead of only an error line.

**Verification (run 2026-11-07)**: typecheck clean (root + core); **614/614
tests, 28 files**; lint 0 errors (1 pre-existing warning); `npm run build` green,
`check:secrets` OK (18 dist files — landing chunk gone); `check:licenses` OK;
`npm audit --audit-level=high` exit 0; fix-nul + mojibake scans clean on `src`,
`packages`, `docs`. Playwright smoke on the vite-7 preview: `/` redirects to
`/app`, unknown routes redirect to `/app`, QR tab + Confirm instruction render,
no horizontal overflow at 390 px, zero console/page errors.

**Open questions for the owner** (asked in chat): which exact URL did he open
(dev `localhost:5173` vs `https://hcloud-pi.vercel.app`) — per-origin IndexedDB
means a different URL explains fresh-login + full rescan + the error; and may we
drive his logged-in Brave profile with Playwright for a live repro of the
resolution path.

---

## 2026-11-22 — End-to-end visual rebuild, React port and final gate

Owner verdict that triggered this round: `-10/10`, "pathetic", with basic
features not working. The mandate was an end-to-end premium cloud-drive UI,
with whatever time and resources were needed. No commit or push was requested,
so the branch is still `stage-2-task-2.3a` at `ac1d0b2` and every change below
is uncommitted.

### Design locked before code

A standalone mockup was built at `designs/hcloud-drive/index.html` and passed
design evaluation on attempt 2. Direction: **Quiet precision** — near-neutral
instrument panels, hairline borders, 244 px sidebar, 64 px topbar, flat indigo
active/focus, gradient only on the logo tile / primary upload / mobile FAB,
per-type tinted file tiles, and no decorative aurora or grid on drive/share.
The owner override was applied verbatim on the approved copy:
`1 GiB chunks — no per-file size limit`. `docs/DESIGN.md` was rewritten to
describe this shipped system and supersede the old "Aurora glass" language.

### Presentation-only React port

Ported seven files: `src/index.css`, `src/pages/FilesPage.tsx`,
`src/pages/SignInPage.tsx`, `src/pages/SharePage.tsx`,
`src/components/Brand.tsx`, `src/components/RowThumb.tsx` and
`src/components/MediaPlayer.tsx`. Logic, handlers, state gates, derived
decisions, URL gates, named decision-function calls, test-enforced patterns and
copy stayed intact. The independent boundary review found no blocker; it did
find four presentation issues, all fixed:

1. Sign-in's left panel mapped `QR_INSTRUCTIONS` into the benefit list. It now
   shows the mockup's three real benefits; the mandatory fourth QR instruction
   remains in the QR flow only.
2. `WHY_TELEGRAM` was duplicated on stacked layouts. It now appears once.
3. PDF/archive/design rows collapsed to the generic doc tint. `RowThumb` now
   derives a presentation-only tint from `ThumbKind` plus extension; handlers
   and decisions are untouched.
4. The startup fallback still rendered aurora orbs. It is now a quiet logo and
   status line; drive, share and sign-in have no aurora DOM.

### Runtime QA

Playwright at 1440x900 and 390x844, dark and light, covered sign-in, drive and
share: 12/12 surfaces rendered with correct theme classes, zero console/page
errors. One real issue was found and fixed: drive had 48 px of horizontal
overflow at 390 px because page-head actions did not wrap. After the fix,
document width was 390/390 with zero overflowing elements. A separate
interaction smoke run passed 15/15 checks: desktop sidebar/topbar dimensions,
Trash toggle both ways, New folder input, theme toggle, search typing, mobile
sidebar/bottom-nav/FAB, mobile no-overflow, phone/QR tabs and the Confirm
instruction. Screenshots and scripts remain outside the repo in the session
temp directory.

The temporary DEV-only `/lab/drive-preview` route used for signed-in drive QA
was removed and `src/App.tsx` restored before the final cleanup. A production
preview smoke of the built `dist/` passed 14/14 checks with zero runtime errors:
root/unknown route redirect to `/app`, no preview route in production, sign-in
benefits/steps/tabs, 390 px no-overflow, share card, and no aurora DOM.

### Final gate

- Root `npm run typecheck`: clean.
- `npm run typecheck -w packages/core`: clean.
- `npx vitest run`: **614/614 tests, 28 files**.
- `npm run lint`: 0 errors; 1 pre-existing `react-refresh` warning in
  `src/components/ThemeProvider.tsx:82`.
- `npm run build`: green, 2877 modules; `check:secrets` OK, 19 dist files,
  zero forbidden identifiers.
- `npm run check:licenses`: no GPL/AGPL without a permissive grant. Two LGPL
  notices remain for optional Sharp wasm/native packages and are allowed only
  under the documented dynamic-link/relinking condition.
- `npm audit --audit-level=high`: exit 0; no high/critical advisories (only
  lower-severity mostly dev-tooling advisories remain).
- NUL/mojibake scan on `src`, `packages`, `docs`: clean after repairing nine
  legacy mojibake em dashes in this log.
- `git diff --check`: no whitespace errors; only CRLF normalization notices.

### Still pending, explicitly not claimed as done

Live Telegram repro of the owner's `IMG_0455.mp4` upload failure, the section
21.15 seek-gate live A/B, real-device Android run, `/privacy` route,
`assetlinks.json` and signed release assets. Deployment is also untouched:
production still serves `origin/main`, so none of this UI is live until an
explicit owner-approved commit/push and release.

---

## 2026-11-23 — Muse/OpenCode execution setup and deterministic gate

Installed the complete on-disk skill catalog without auto-loading it, ten selected core skills,
ten repo-local HCloud skills, six role agents, eight phase commands, `/hcloud-verify`, and
`/browser-qa`. Project-scoped OpenCode API discovery confirmed 6 role agents, 10 commands, 10
HCloud skills, and 10 selected core skills. Added the npm-based verification runner, wrappers,
encoding and scope guards, and setup regression tests.

The first full runner invocation failed immediately with `spawnSync npm.cmd EINVAL`. A focused
integration regression test reproduced that failure before the fix. Windows npm commands now run
through `cmd.exe /d /s /c`; the focused suite passed 5/5 and strict ASCII scanning passed for 34
setup files.

Final `npm run verify`: root and core typechecks clean; 619/619 tests in 29 files; ESLint 0 errors
and one pre-existing warning; production build and 19-file bundle-secret scan green; licence gate
green with the two documented Sharp LGPL warnings; 138-file text scan green. Golden comparison,
scope enforcement, and gitleaks were explicit skips (no golden directory, no allow-list, and no
gitleaks binary respectively). Node 22.11.0 produced Vite's supported-version warning.

Browser smoke began at `http://127.0.0.1:5173`: fresh signed-out routes, missing-token share state,
QR/phone tabs, and 390 px no-overflow behavior were observed, with no fresh-session console errors.
Two agent-browser waits returned `os error 10060`, while subsequent direct observations succeeded.
A separate existing authenticated state reported local-only channel discovery failure and was
closed. No live Telegram upload, download, stream, rename, delete, share, or sync result is claimed;
fresh user authentication is the next gate.

---

## 2026-11-24 — Authenticated browser QA and two live Telegram fixes

The user authenticated in the visible browser without sharing credentials, codes, passwords, QR
contents, session data, or share tokens. Testing used Chrome 155 on Windows against
`http://127.0.0.1:5173`, with the local Vite server and live Telegram MTProto transport.

Channel discovery initially failed with `messages.getHistory is missing required property
offsetDate`. A regression test now requires the complete reverse-history offset `{ id: 0, date: 0 }`;
the minimal `src/lib/storageChannel.ts` fix passed the test and real channel synchronization then
succeeded.

A disposable 184-byte text artifact was uploaded, renamed, moved into a new folder, found by positive
search, excluded by negative search, and previewed with its exact text. Its service-worker attachment
response was HTTP 200 with 184 bytes. Source and downloaded SHA-256 were both
`AE8FD53010815A96E781F5230641EE5D23579A3CD35DD423051C8949EAC69D9E`.
The local source and downloaded artifacts are in
`C:\Users\Hariom\AppData\Local\Temp\opencode\hcloud-qa-artifacts`.
A same-account share page showed the renamed file and size, and Open in My Files returned to its
preview. No share token was printed or logged here.

A disposable 260490-byte MP4 had source SHA-256
`67D46D0ACA587AAD48B8070E74BA27342EAFA5ADF35C8B3EA81A47486520922A`.
Playback advanced, duration was 6 seconds, readyState reached 4, and no media error was reported.
One seek from the end to 4.25 seconds completed in 237 ms on this local-development/live-Telegram
setup. This single observation is not a performance benchmark or a cross-device result.

Sync now, trash, restore, re-trash, and permanent purge were exercised only on QA artifacts. The
first purges appeared to complete, but sync recovered the two files and increased the visible total
from 10 back to 12. Investigation found that `deleteFileDocuments` issued raw
`messages.deleteMessages`; mtcute's `deleteMessagesById` instead selects `channels.deleteMessages`
for this storage channel, as required by the frozen section 16 design. A new helper-call regression
failed before the fix (`deleteByIdCalls` was empty) and passed after it. The focused post-fix run
passed 78/78 tests in 4 files, and root/core typechecks passed.

Only the two recovered disposable QA files were then re-trashed and permanently purged with the fix.
The live index contained no QA root entries and only the pre-existing trashed `college` folder. A
reload and forced sync showed the pre-existing 10 files and 2 folders, `all changes synced`, no QA
artifacts, and no collected browser errors. Other user files were not modified intentionally.

Native Save As is not verified because explicit capture returned `Download was canceled`; the
service-worker attachment bytes were hash-verified instead. Public signed-out sharing is unsupported
by design, share revocation was not separately tested, no dedicated settings surface was found, and
no cross-device, production deployment, Android, or packaged Windows test was performed.
Agent-browser intermittently returned `os error 10060`, although direct follow-up observations
usually succeeded.

The earlier 619-test full gate predates both live fixes. The first fresh full gate stopped at Vitest
with 620 passed and 1 failed (621 total): the existing `manifestStoreMigration.test.ts` transport
fake lacked `deleteMessagesById`, producing `TypeError: tg.deleteMessagesById is not a function`.
The fake was updated to the channel-aware interface without changing its assertions. The focused
rerun then passed 88/88 tests in 5 files.

Focused final diff inspection found no weakened assertions, golden/snapshot edits, credentials,
share tokens, or new in-repo QA artifacts. `git diff --check` reported no whitespace errors (only
line-ending notices). An independent reviewer subagent could not start (`Invalid request`), so the
parent performed the focused review directly.

The subsequent complete `npm run verify` passed all 8 executed steps: root/core typechecks;
621/621 tests in 29 files; ESLint with zero errors and the same pre-existing warning; the
2877-module production build and 19-file bundle-secret scan; the 670-package licence gate; and the
140-file NUL/mojibake scan. Golden comparison and scope enforcement were skipped because their
inputs were absent, and gitleaks was skipped because its binary is not installed. Node 22.11.0 again
produced Vite's supported-version warning.

---

## 2026-11-24 - Stale-session authority fix and localhost reproduction

The owner's later log combined `AUTH_KEY_UNREGISTERED`, `DiscoveryIncomplete`, `index is LOCAL-ONLY`,
and a drive that could not upload. Investigation of @mtcute/web 0.32.1 showed why: the WorkerPort
`storage.self.fetch()` can return a cached user without any RPC, so a revoked auth key still passed
the existing session guard until a channel call failed.

A fail-first regression file `src/test/mtprotoPort.test.ts` was added. RED: all 3 tests failed
because `ensureAuthorized` and `handleSessionRevocation` were missing. GREEN after implementation:
3/3 passed. The implementation adds a live `getMe()` assertion when a cached user exists, skips it
for the pre-login client, resets once through an idempotent helper, and dispatches
`hcloud-session-revoked` so every mounted session guard re-reads storage. Channel discovery, file
upload/open/download, stream readiness, and the guard now share that revocation path.

The fresh full gate passed: root and core typechecks; Vitest 624/624 tests in 30 files; ESLint 0
errors with the same one pre-existing warning; production build and 19-file bundle-secret scan; the
670-package licence gate; and the 141-file text scan. Golden, scope, and gitleaks remained explicit
skips. Vitest printed Windows worker-termination EPERM/timeout notices after reporting the pass;
the runner still exited green.

Browser reproduction used `http://localhost:5173` with no credentials, codes, QR contents, session
bytes, or share tokens. A disposable fake cached user was written over an unauthenticated MTProto
key; after reload the app remained at `/app` sign-in, the raw `current_user` row was absent, and the
key had been replaced. A direct call saw the real `AUTH_KEY_UNREGISTERED` error and
`handleSessionRevocation` returned true, with the persisted key measuring false afterward. This is
live browser evidence for the reset path, not a new authenticated transfer test.

Origin scoping is now explicit in the record: IndexedDB and SharedWorker state do not carry between
`localhost` and `127.0.0.1`, so earlier QA at `127.0.0.1` would not be visible in the owner's
`localhost` tab. A transient React hook-order error appeared during Vite hot reload; a clean reload
removed it and no such error appeared in the fresh console afterward. The extension-style
`runtime.lastError` message was not traced to application source. No new UI redesign was attempted
because the owner's "poor UI" report has no specific screen, action, or expected result; ask for
those before changing visual behavior.

---

## 2026-11-24 - Drive usability repair: open/play and the file-manager UI

The owner's drive complaints gained a screenshot (dense rows, invisible row actions, dominant
sidebar, small upload tray) and the standing report that files other than images — including long
files — do not open or play. Treated as product repair, decided in code, with fail-first tests.

Root cause of the open/play failure, strongest code-level explanation: every video row mounted a
muted metadata-only `<video>` pointed at the file's own stream URL, so a folder of N videos fired N
concurrent full-bridge reads through the single page client; opening a file queued behind the very
thumbnails it had asked for — worst for long files. Images kept working because an `<img>` read is
bounded and small.

Fixes: (F1) `thumbUrlFor` is images-only and `RowThumb` never mounts a video element, so the player
is the only thing that streams a video; (F2) `MediaPlayer` gained `autoPlay` and a loading pill
("Loading file from Telegram…"), audio head now says "Loading…" instead of "Ready", and `/files`
passes `autoPlay` on open; (F3) the desktop `opacity: 0` hover rule on row actions was removed and
every row gained a labelled one-click Open button; (F4) rows and the new `.hc-list-head` share one
`Name | Size | Modified | Actions` grid with 54 px rows and 34 px tiles (columns collapse on phones);
(F5) the upload tray is 380 px with a head row and a minimize control; (F6) sidebar 244 → 232 px.

Tests were written first: RED 3 failed / 150 passed, then focused GREEN 153/153, then 213/213 across
the edited and guard files (including `uiPolish`, `playerView`, `uploadView`). Root/core typechecks
and ESLint passed (0 errors, one pre-existing warning).

Gate evidence is honest: full `npm run verify` was attempted three times plus once by an independent
verifier subagent, and each stopped at Vitest with 624 passed / 1 failed. The one failure is
`mtprotoPort.test.ts` "proves a cached self row is still authorised with a live getMe call", a
mocked test whose `await import('@/lib/mtprotoPort')` exceeds the 5000 ms timeout only under
full-suite load (file ~8–9 s in-suite vs ~4.5 s in isolation, where it passes 3/3). It is untouched
by this repair and is recorded as an environment/load flake. The skipped verify stages were run
explicitly: `npm run build` PASS (37.48 s) and `npm run check:licenses` PASS (670 packages, two
pre-existing optional @img/sharp LGPL warnings).

Honest limitation: no authenticated browser session exists now, so the repaired open/play paths were
not re-exercised live. The earlier 127.0.0.1-origin MP4 playback + one seek + hash-verified transfer
evidence predates this repair and is transport evidence, not a test of these fixes. No git mutation
was performed; the extensive pre-existing dirty tree is preserved.

## 2026-11-25 - Premium drive shell, motion layer and the three.js aurora

Round two of the drive rebuild, fail-first, on top of the usability repair. Goal: make the drive
read as a premium cloud-storage product — correct dashboard-to-navigation-to-files structure, modern
motion, confirmation messages, and drag-and-drop polish — without shipping anything the code cannot
honestly claim.

Decisions were pushed into pure functions in `filesView.ts` so they could be pinned by tests:
`sortEntriesBy` (folders always above files; the direction applies within each group; Modified means
`updatedAt`; an unparseable date parks last in both directions so a direction flip never bounces a
broken row to the top; every comparison ends on name then id), `nextSort` (same key toggles, new
modified/size start desc, new name/kind start asc), `storageSegments` (only bytes that exist are
drawn; the last segment absorbs the rounding remainder so widths sum to exactly 100; empty drive
returns no segments), and `ViewInput.sort` through `selectView`. Without `sort`, `selectView` keeps
the old `sortEntries` order, which is why every pre-existing test stayed green.

The shell that uses them: a list/grid toggle persisted per browser (`data-view`), sortable column
headers including the new Kind column, `updatedAt` for Modified, a first-paint row stagger capped at
16 rows so a large folder still opens instantly, a sidebar storage card (stored vs trash) built only
from `IndexTotals` bytes, a display-only avatar chip (no user profile exists anywhere in `src`, so
the brand letter "H" sits in it — never invented initials), a `/` search shortcut with an on-screen
kbd hint, a `ToastStack` for already-landed confirmations (created, renamed, moved including drag
verdicts, deleted forever, share link) while the undo bar keeps owning reversible work, and a centred
trash confirmation modal that keeps the row being lost visible behind it (`trashPlanMany` wording,
tested not to claim storage was reclaimed). The share-copy toast only claims the clipboard when
`writeText` actually resolved; the fallback says to copy the link from the panel.

The original screenshot defect was also fixed at its root: `.hc-file-row > button` had no `display`,
so the tile and name stacked and file names wrapped below the tile; it is now flex, and names sit
beside their tile. The row grid became five columns (Name | Size | Modified | Kind | Actions) with 86/
132/78 px fixed columns; grid view recomposes the same rows as cards — no duplicated DOM, identical
selection and ordering.

Motion: rows stagger in, toasts slide in with a progress bar, modal dialogs fade/scale in, all
neutralised under `prefers-reduced-motion`. The one three.js moment is `AuroraCanvas` behind the
SignIn and Share cards only: dynamically imported (three lands in its own 753 KB lazy chunk, never in
the drive bundle), WebGL-probed before constructing a renderer, DPR capped at 1.75, pointer parallax,
live theme re-read via `--hc-aurora-a/b`, a static frame under reduced motion, and a CSS aurora
fallback when WebGL is unavailable. The drive itself never imports three.

Tests were written first (`filesView.test.ts`): RED confirmed at 159 passed / 2 failed (the new
shell structural guards), then GREEN 161/161. Full `npm test` passed 642/642 in 30 files. Root
`npm run typecheck` and `npm run lint` passed (0 errors, the single pre-existing ThemeProvider
fast-refresh warning). `npm run build` passed (typecheck + 2881-module vite build + bundle-secret
scan) and `npm run check:licenses` passed (678 packages, two pre-existing optional @img/sharp LGPL
warnings). Fresh full `npm run verify` PASSED all 8 executed steps — this also cleared the earlier
`mtprotoPort.test.ts` load flake that had stopped every previous full gate.

Honest limitations: no authenticated browser session exists, so the signed-in drive (sorting, grid,
toasts, storage bar, trash modal) and the aurora were not visually verified live; `/app/files`
redirects when signed out, and structural guards + unit tests + lint + build are the evidence, not a
browser walk. A fresh sign-in is required (performed by the owner; no credentials, codes, or session
data are ever requested). No git mutation was performed; the extensive pre-existing dirty tree is
preserved.

## 2026-11-26 - UI rebuild Phase 1: one token set and pruning

Phase 1 of the frozen eight-phase UI rebuild: replace the competing token systems with the single
`Muse/03-DESIGN-SYSTEM.md` §2 palette and delete the superseded aurora/glass/stagger/gradient systems
before adding anything new. The approved 2026-11-25 D10 amendment widened the allow-list to the
sign-in/share/brand/files files, `designs/**`, and the package manifests so the previous round's
violations could be removed in the same pass.

RED first: `src/test/designTokens.test.ts` added 12 guardrail tests, all failing as designed. They
pin the exact §2 dark and light hex values, the removed token names (`--hc-surface-1/-3`, `--hc-warn*`,
`--hc-aurora-*`, `--gradient-*`, `--glass-*`), `--radius: 8px`, no top-of-file `--background`,
no `Inter`, the brand gradient used only by the Upload button and the FAB, flat storage segment /
legend dot / avatar, 150–200 ms ease-out toast/backdrop/dialog, and the absence of
`hc-row-in`/`hc-toast-progress`/`three`/`AuroraCanvas`.

The implementation deleted the old top token/utility layers, the aurora CSS and tokens, and
`AuroraCanvas.tsx` (plus its `three`/`@types/three` dependencies and the `Reveal`/`Aurora` exports in
`Brand.tsx`); removed the row stagger and the toast progress element; flattened the storage segment,
legend dot, and avatar chip to flat indigo; removed the dead `.hc-player*`, `.hc-seek*`, `.hc-drag-*`,
`.hc-video-row`, `.hc-field`, `.hc-hide-mobile`, and `.hc-share-small` rules; removed `--sidebar-*`,
glow/gradient Tailwind options, the `designs/hcloud-drive` mockup token set, and the `Inter` font
reference; retimed toast/dialog to `.20s ease-out`, backdrop to `.16s ease-out`, and every surviving
transition to `.15s ease-out`.

Live inspection caught a bridge defect the hex-only guard could not see: the HSL triplets still held
rounded/old values, so `--hc-bg` read `#0B0D10` while Tailwind's body background computed to
`rgb(10, 12, 15)`. The HSL bridge was recomputed exactly from every §2 hex. In the browser, dark
`--hc-bg` now resolves to `rgb(11, 13, 16)` and light to `rgb(247, 248, 249)`, and `--primary`
resolves to the exact `#6366F1` triplet (`238.7 83.5% 66.7%`).

Verification (fresh, after the final edit): focused `designTokens.test.ts` PASS 12/12; root and core
typechecks PASS; ESLint PASS with 0 errors and the same one pre-existing ThemeProvider warning; full
`npm test` PASS 654/654 in 31 files; `npm run build` PASS (2,878 modules, bundle-secret scan 19
files); `npm run check:licenses` PASS (670 packages, only the two pre-existing optional @img/sharp
LGPL warnings); `npm run verify` PASS with 8 executed steps (golden/scope/gitleaks skips unchanged).

Live signed-out checks at `http://localhost:5173` via agent-browser: the sign-in page captured in dark
at 1440×900, 768×1024, and 390×844, and in light at 1440×900. Screenshots are outside the repo in
`%TEMP%\opencode\phase1-signin-*.png`. At 390 px, `innerWidth=390` and `scrollWidth=382`, so there is
no horizontal overflow. The aurora is gone and the flat indigo palette is visible; the console showed
only Vite/React Router notices, no errors.

Honest limitations: the session is signed out, so `/app` renders the sign-in card and the required
authenticated Files captures with the real `college`/`Internship` folders and named files are NOT
VERIFIED. Toasts, the trash confirmation modal, the share page, and all Telegram behaviour are also
NOT VERIFIED live. Structural guards, the focused suite, the full suite, lint, the production build,
and the signed-out visual checks are the evidence. No credentials, codes, passwords, QR contents,
session data, or share tokens were requested or recorded. No git mutation was performed; the
extensive pre-existing dirty tree is preserved. Phase 2 is not started; it begins only after human
review of Phase 1.

## 2026-11-27 - Visible shell pass: the redesign the owner can see

The owner reported that the Phase 1 token/pruning pass was invisible and asked for the actual
visible redesign. This pass is the shell slice of the frozen P2 allow-list, not the whole of P2:
the 2,900-line `FilesPage.tsx` split, the share rebuild, and the complete component/wiring suite
remain open.

RED first: `src/test/uiShell.test.ts` added 16 guards; 14 failed as designed, then all 16 passed.
They pin the measurable shell (244 px sidebar, 64 px topbar, toasts clear of the sidebar, 20 px/600
title, 56 px rows, 40 px tiles, 14 px names, 8 px card radius, 36 px list header), one gradient
Upload CTA in the page header and none in the sidebar, no sidebar "This device"/sync duplicate, no
duplicate summary line, no stagger, no hover-hidden actions, a phone metadata line, skeletons with
`aria-busy`, a real "Clear search", the four sort headers, and the docs phrases.

Visible changes: the sidebar is 244 px with 38 px nav rows; the gradient Upload CTA moved from the
sidebar to the page header; the sidebar sync/upload duplicates were removed and one static-dot sync
line sits under the page head; the storage card is anchored at the sidebar bottom; the duplicate
`view.summary` line is gone; the page title is 20 px/600; the topbar search is 36 px and the view
toggle 32 px; the list header is a 36 px sentence-case sortable row; rows are 56 px with 40 px
tiles and 14 px medium names; metadata cells are 12 px; secondary actions are always visible but
quiet and Open is a ghost; cards use the 8 px radius; the selected row lost the banned side-tab
accent bar; loading is six skeleton rows with `aria-busy` and an sr-only status instead of the logo
loader; a filtered empty folder uses `selectView`'s query-specific copy and offers "Clear search";
phones keep 56 px rows, gain a metadata line, use the eye-only Open, and hide the header Upload so
the FAB is the only gradient. `docs/DESIGN.md` now states 244 px sidebar, 56 px rows, 40 px tile and
14 px medium names.

Verification (fresh, after the final edit): `uiShell.test.ts` PASS 16/16; root typecheck PASS;
ESLint PASS with 0 errors and the same one pre-existing ThemeProvider warning; full `npm test` PASS
670/670 in 32 files; `npm run verify` PASS with 8 executed steps (production build + 19-file
bundle-secret scan, licence gate 670 packages with the two pre-existing optional @img/sharp LGPL
warnings, encoding scan, golden/scope/gitleaks skips unchanged). `src/test/mtprotoPort.test.ts` now
imports `@/lib/mtprotoPort` statically (same assertions) after the default-concurrency gate hit the
pre-existing 5 s dynamic-import timeout; the suite then passed 670/670 at default concurrency. No
timeout, assertion, snapshot, golden, or threshold was changed.

Live signed-out checks at `http://localhost:5173`: `/app` captured at 1440×900, 768×900 and
390×844; screenshots are outside the repo in `%TEMP%\opencode\hcloud-signin-*.png`. At 390 px
`innerWidth=390` and `scrollWidth=382`, so there is no horizontal overflow; the console had only
Vite HMR logs, no page errors.

Honest limitations: the authenticated drive at 1440/768/390 with the real `college`/`Internship`
folders and named files is NOT VERIFIED, nor are row hover/selection, the skeleton in a real load,
the mobile metadata line on real rows, toasts, the trash confirmation modal, the share page, or any
Telegram behaviour. The agent-browser session is signed out at `/app`; the owner's own signed-in
browser is a separate session and was not read. No credentials, codes, passwords, QR contents,
session data, or share tokens were requested or recorded. No git mutation was performed; the
extensive pre-existing dirty tree is preserved.

