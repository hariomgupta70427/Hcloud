# HCloud current state

Updated: 2026-11-30 (final handover state, v1.2.4, rounds T1–T9)

## FINAL STATE — 30 Nov 2026 (v1.2.4 handover)

**What HCloud is.** Telegram-backed cloud storage like Drive/Mega — one
synced product across website, Android APK and Windows EXE, free, no backend
server to run, no setup barrier. Files live in the user's own Telegram
account (private channel); the app talks to Telegram directly from the
device over MTProto. Public sharing runs through one Cloudflare Worker +
private R2 bucket `hcloud-shares` (30-day expiry, revocable, 100 MB per
shared file). Live at https://hcloud.pages.dev. Minor-project team: Hariom
Gupta, Tushar Yadav, Roshan Yadav; guide Dr. Savneet Kaur (GTBIT).

**Version.** v1.2.4 is the planned release version. `package.json` still
reads 1.2.3 — bump only when the v1.2.4 assets exist (T8 note).

**Final test state (confirmed by the T4 follow-up track, 30 Nov ~11:35 IST).**
Vitest **1865/1865 in 123 files**; `npm run verify` **PASS (8 steps)** —
root + core typecheck, ESLint, Vitest, production build + bundle-secret
scan, licences, generated-text scan; golden/scope/gitleaks skipped as
before. Zero failures on those runs, including the flaky
`webPlayback.test.ts` progressive-reader 5s timeout that five earlier
tracks had recorded as pre-existing (it passed on both T4 follow-up runs;
it is a flaky timeout, not a fixed bug — do not claim it fixed).

**Rounds shipped (full detail in `HCLOUD-PEAK-WORKLOG.md`).** Peak rebuild
27 Nov (670/670 baseline → 759/759; Home/Recents/Starred/Shared, density
toggle, hand-rolled CmdK, Details pane, transfer tray, FAB sheet, Settings,
30-day share expiry, stream tokens, narrowed CSP) → R2 public shares
(Worker-tested, 776/776) → Ink & Pine redesign 27 Nov (warm paper, solid
ink buttons, one pine-green accent, serif headings; no purple/lavender/
gradients; fixed all nine audit defects) → owner feedback rounds (10 + 11
items, 27 Nov) → trash rounds Batch 4I (signed-in test passed end to end
28 Nov in a fresh session; his own-browser re-test still open) → landing
phases + hero rounds 1–9 → first-run onboarding (29 Nov) → Windows round 2
(viewer, drag-and-drop, folder upload/auto-sync, sync engine, app icon;
v1.1 packaged) → Windows round 3 (watched-folder commands actually
registered; Worker CORS for native shells; public-link button in the
viewer; v1.2.0 delivered 29 Nov ~23:50 IST) → Android v1.2 (30 Nov 00:25
IST; **uninstall v1.1 first** — debug signing key changed, cert
`c42c7dbe…` vs v1.1 `05190056…`) → Android v1.2.1 responsive round (7
phone-layout fixes; APK 7,334,908 B, sha256 `a7cca99b…`, cert `6573f58a…`)
→ Android v1.2.2 viewer/playback (APK 7,339,828 B, sha256 `a183377b…`,
installs over v1.2.1) → Android v1.2.3 launcher-icon fix (logo 14,
gradient cloud + white H; APK 7,428,372 B, sha256 `944d5df9…`, installs
over v1.2.2) → handover round T1–T9 (30 Nov, below).

**Windows v1.2.0 artefacts (delivered 29 Nov ~23:23 IST).** Installer
4,623,429 B, sha256 `9d7a8068…`; portable 13,691,904 B, sha256
`9e508504…`. Links expired 2026-12-01 ~23:17 IST — re-issue from the
v1.2.4 release when it exists; do not treat the expired links as live.

**Handover round T1–T9 (30 Nov 2026).**
- **T1 — mobile landing animation — DONE.** Poster-only animation inside
  the SVG: door swings ±2.5° about hinge (129,290) on a 9s loop, clouds
  drift ±10–12px (11s/13s), motes twinkle (5s), plus the pre-existing 6px/7s
  whole-poster drift. Transform/opacity only, whole-second durations, all
  killed under `prefers-reduced-motion`. No WebGL on mobile (by design).
  Exit-band chain untouched. Headless Chromium render verified the motion
  (door 2.45°, clouds +10.3/−7.1px, no overflow, no WebGL canvas). Live
  deploy NOT done by T1 (dist rebuilt locally only; deploy 593b7309 still
  live without it). Unproven on a real phone.
- **T2 — showcase screenshots — CAPTURE BLOCKED, pipeline ready.** No
  signed-in session reachable headlessly; the probe harness is gone
  (`vite.config.probe.ts` + `probe.html` deleted before the v1.2.2 build).
  Existing screenshots inventoried — none usable (dark, seeded fixture
  data, ≤411px or empty state; none 1440px desktop, light theme, or his
  real files). Delivered: `public/shots/README.md`, runbook at
  `docs/showcase-enhancement-runbook.md`, comment-only pointer in
  `src/components/landing/Showcase.tsx`; `SHOWCASE_SHOTS` stays `[]`.
  Still needed: a signed-in browser pass at https://hcloud.pages.dev,
  light theme, 1440×900, 5 viewport captures (Home, Files list, Files
  grid, player with seek bar, share dialog) saved as `<name>-raw.png`
  into `public/shots/`, then runbook §2–§3.
- **T3 — download links — DONE, release pending.** Landing DownloadSection
  now links to the planned GitHub release v1.2.4 (exported `DOWNLOAD_URLS`):
  APK `…/releases/download/v1.2.4/HCloud-Android-v1.2.4.apk`, Windows
  installer `…/HCloud-Windows-Setup-v1.2.4.exe`, portable
  `…/HCloud-Windows-Portable-v1.2.4.exe`. Notes: APK "Installs over v1.2.x
  — no need to uninstall first"; Windows "unsigned, so SmartScreen may
  warn — choose “More info” → “Run anyway”". **The release does NOT exist
  yet — every download link 404s until it is created with the rebuilt
  assets.**
- **T4 — Telegram copy sweep — DONE.** User-visible "Telegram"/"channel"
  wording reduced to allowed mentions only: sign-in method, Account
  "Telegram account" badge, affiliation disclaimers ("HCloud is not
  affiliated with Telegram."). MTProto kept as the honest encryption
  disclosure. The T4 follow-up also fixed the 5 stale pins in
  `src/test/landing-conversion.test.tsx` and the stale PIN copy (FAQ +
  PrivacyPage no longer say PIN protection "is being built" — it shipped
  28 Nov).
- **T5 — phone OTP default — DONE.** `DEFAULT_SIGN_IN_METHOD = 'phone'`
  in `src/pages/signInView.ts`; the one auth screen (`SignInPage.tsx`,
  mounted once in `App.tsx`) now defaults to phone on web, Android
  (Capacitor) and Windows (Tauri); QR stays one tap away. Live OTP
  sign-in UNPROVEN until he tests it.
- **T6 — worklog final touch + handover docs — THIS TRACK (docs only).**
- **T7 — security audit + SECURITY.md — DONE (audit), one redeploy open.**
  Verdict: defensible with stated limits — debug signing (APK cert
  `6573f58a…`; Windows NSIS unsigned), plaintext file content, 6-digit PIN
  entropy (~20 bits), unauthenticated `POST /share` by design, 14
  checksum-less files. One Worker bug fixed test-first: `POST /share`
  `decodeURIComponent` on X-Filename threw URIError on malformed `%` →
  whole request 500; fix is `decodeFilename()` with fallback to "file".
  **NOTE: the deployed Worker still runs the old code — redeploy via the
  established `cf_r2.py` route** (`cf_r2.py upload-worker <account-id>
  hcloud-share workers/hcloud-share.js hcloud-shares`). Also open: a
  30-second Cloudflare dashboard check that bucket `hcloud-shares` is
  still private. Security suites 120/120 green.
- **T8 — GitHub prep — DONE (prepare only; NO push, NO repo creation, NO
  release).** Copy at `~/workspace/hcloud-github/` — 28M total, 590 files,
  1 commit `b484591` on `main`, NO remote configured. Excluded: `.env`,
  `node_modules`, `dist`, android build outputs, `*.apk/*.exe/*.msi/*.deb/
  *.keystore`, `HCloud Work.zip`. Secrets audit CLEAN (grep audit; no
  gitleaks/trufflehog installed). README rewritten (Telegram wording
  light, download links to planned v1.2.4); LICENSE (MIT) added; release
  notes at `RELEASE-NOTES-v1.2.4.md` in the copy. **SECURITY.md WARNING:
  the copy holds the 6 Nov version; live `SECURITY.md` was rewritten by
  T7 (mtime 30 Nov 11:05 IST, after the T8 copy snapshot ~10:55 IST) —
  re-copy `SECURITY.md` into `~/workspace/hcloud-github/` before
  pushing.**
- **T9 — credentials rotation plan — PLAN ONLY, nothing rotated.**
  `CREDENTIALS-ROTATION-PLAN.md` (summary below, under "Credentials
  rotation — after exams").

**Parked: the hero exit band.** Parked by his decision 30 Nov ~00:03 IST
("Park it, focus on the APK"). Round-9 diagnosis + transform-removal fix
were deployed (cea51cbc) and live-verified as still failing: 106px band at
1.6 pages, 206px at 1.7, 406px at 1.9 pages, no shrinkage after 6+s; the
live-CSS check confirms the fix IS deployed, so the transform-removal
hypothesis is DISPROVEN, not a deploy error. Fingerprint (re-derived):
facts top = 2560 − scrollY; amber bottom = 4071 − 2.01×scrollY; onset
~1529 (p≈0.98), just before pin release 1562. **No more fix attempts until
a real-browser chain measurement names the deviating link.** Console
snippet (in `hero-round9-progress.md`): at settled ~1.7 pages, read
bottoms + computed transforms for `.landing-hero` / `.landing-hero-inner` /
`.landing-hero-visual` / `.landing-hero-visual-motion` /
`.landing-hero-visual-enter` / `.hero-scene` / `.hero-scene canvas`, plus
canvas `offsetTop`/`offsetParent`. Rig gate note: the rig's SwiftShader
compositor never reproduced the drift on any code version, so rig passes
do not prove the band gone live.

**GitHub + release plan (T8).** Copy: `~/workspace/hcloud-github/`
(590 files, commit `b484591`, no remote). Release notes:
`RELEASE-NOTES-v1.2.4.md` in the copy; assets to attach once built by the
rebuild track: `HCloud-Android-v1.2.4.apk`,
`HCloud-Windows-Setup-v1.2.4.exe`, `HCloud-Windows-Portable-v1.2.4.exe`.
**Rebuild assets: built by the rebuild track — sizes + SHA-256 to be
recorded in `RELEASE-NOTES-v1.2.4.md` in the GitHub copy before publishing
the release. No hashes are recorded here; none were available to this
track — do not invent them.** Planned URLs: repo
https://github.com/hariomgupta70427/HCloud, release tag
https://github.com/hariomgupta70427/HCloud/releases/tag/v1.2.4.
**⚠️ DECISION NEEDED before any push:** a repo named `Hcloud` already
exists on his GitHub (`hariomgupta70427/Hcloud`, public, created
2025-08-13, last push 2026-09-05, 958 KB, 8 stars, 2 forks, default
branch `main`, NO tags, NO releases) holding the OLD Firebase version.
GitHub names are case-insensitive, so planned `HCloud` IS this repo. He
must choose: (a) push over existing `main` (keeps stars/forks/history —
including the leaked-bot-token commit documented in
`docs/ARCHITECTURE-V3.md` §R8), (b) a new repo under a different name, or
(c) a clean force-push (destroys history/stars context — needs his explicit
call). **Do NOT push until he picks one.** Steps after his decision:
`git remote add` + push + tag v1.2.4 + release with the 3 assets (exact
steps in the T8 final report).

**Credentials rotation — AFTER EXAMS (plan only; nothing rotated, revoked,
re-authenticated, or touched; `.env` never read).** Full runbook:
`CREDENTIALS-ROTATION-PLAN.md`. Earliest: after the Minor Project
presentation (3 Dec 2026); ideally after end-semester exams (last paper
26 Dec 2026). Never the day before a demo — Step 3 signs every device out.
Order (zero-blast-radius first, sign-out last, never delete the old thing
until the new thing is verified): Step 0 prep (note known-good file counts;
remove any session-lock PIN first to avoid an orphaned lock screen; list
public-share links that matter). Step 1 — delete the R2 S3 key pair in the
Cloudflare dashboard (pasted in chat 27 Nov, never used/stored; nothing
uses it, so nothing can break; **do NOT delete the `hcloud-shares`
bucket** — that is irreversible and kills every public link). Step 2 —
rotate the Telegram API ID + hash (new app at my.telegram.org, rebuild all
three platforms, verify, only then delete the old app; existing sessions
are expected to survive). Step 3 — rotate the Telegram MTProto session
(terminate only the HCloud session(s) from the official Telegram app —
never his main session, never "Terminate all other sessions" — then
re-sign-in one platform at a time: web, APK, EXE; re-enable the PIN).
Does NOT rotate: Cloudflare API token (registered connection, never
exposed — rotate only if exposure is ever found); public-share link keys
(per-link, not account-wide); session-lock PIN (not stored anywhere).
Full per-step verify-nothing-breaks checklist and failure-mode/rollback
table are in the plan.

**UNPROVEN until his test (do not claim as done).**
- Live phone-OTP sign-in (T5 — code + tests + render only).
- The mobile landing animation on a real phone (T1 — rig only).
- The v1.2.3 launcher icon on his home screen.
- The v1.2.4 binaries once built (and the APK installing over v1.2.x
  without uninstall; SmartScreen wording on a real Windows machine).
- The Windows v1.2 items still untested: folder picker opening on his
  machine, public preview rendering per media type from a signed-out
  browser, 100 MB cap behaviour at share time, NSIS install + WebView2
  bootstrap on a clean machine, tray icon, real Explorer folder drop,
  folder auto-sync end to end.
- The showcase shots (T2 — nothing captured yet).
- The trash re-test in his own browser (signed-in test passed 28 Nov in a
  fresh session; he has still not confirmed it himself).
- The Worker X-Filename fix live (T7 — deployed Worker still runs old
  code until redeployed).

**Open items (in order).**
1. His decision on the existing GitHub repo (push over / new name /
   clean force-push) — blocks any push and the v1.2.4 release.
2. Rebuild track builds the v1.2.4 assets; record sizes + SHA-256 in
   `RELEASE-NOTES-v1.2.4.md` in the GitHub copy; then create the GitHub
   Release v1.2.4 with the 3 assets (until then the T3 landing download
   links 404).
3. Re-copy live `SECURITY.md` (T7 rewrite) into `~/workspace/hcloud-github/`
   before pushing.
4. Redeploy the Worker with the T7 X-Filename fix (`cf_r2.py` route);
   30-second dashboard check that bucket `hcloud-shares` is still private.
5. Signed-in browser pass for the 5 showcase shots (runbook
   `docs/showcase-enhancement-runbook.md`).
6. His tests: live OTP sign-in, mobile landing animation on a real phone,
   v1.2.3 icon on his home screen, trash re-test in his own browser,
   Windows v1.2 untested items (above).
7. Hero exit band: only a real-browser chain measurement (snippet in
   `hero-round9-progress.md`) — no blind fix attempts.
8. Credentials rotation after exams (`CREDENTIALS-ROTATION-PLAN.md`) —
   nothing before 3 Dec 2026 at the earliest.

## Repository

- Branch: `stage-2-task-2.3a`
- HEAD: `ac1d0b2`
- The working tree contains extensive pre-existing, uncommitted product changes. Nothing was
  committed, pushed, reset, rebased, restored, cleaned, or reverted during this work.
- Runtime observed: Node `22.11.0`; `package.json` declares Node `24.x`. Vite warns that this
  Node build is below its supported `20.19+` or `22.12+` range, but the earlier gate and live
  Telegram synchronization completed.

## UI rebuild Phase 1 — one token set + pruning (2026-11-26)

Frozen pack: `Muse/03-DESIGN-SYSTEM.md` §2/§4/§7, `Muse/09-DECISIONS.md` D10 and the three
APPROVED 2026-11-25 amendment rows. This phase changes tokens and deletes the superseded systems;
it does not redesign layout or behaviour.

- RED first: `src/test/designTokens.test.ts` (12 guardrail tests) failed as designed. It pins the
  exact §2 dark/light hex palette, the pruned token names, `--radius: 8px`, no top-of-file
  `--background`, no `Inter`, gradient use only by `.hc-upload-btn` and `.hc-fab`, flat
  storage/legend/avatar, 150–200 ms ease-out toast/backdrop/dialog, no toast-progress or row-stagger,
  and no `three`/`AuroraCanvas`.
- One token block now carries the §2 hex values plus a single HSL bridge derived exactly from those
  hexes (computed, not rounded from the old palette). In the live browser dark `--hc-bg` resolves to
  `rgb(11, 13, 16)` (`#0B0D10`) and light to `rgb(247, 248, 249)` (`#F7F8F9`). The old top-of-file
  duplicate is gone; the single authored block sits once at the end of `src/index.css` so the
  guardrail's no-top-of-file-`--background` rule is satisfied without a second token set.
- Removed: duplicate token/utility layers and dead PWA/glass/gradient classes; the aurora CSS,
  tokens and `AuroraCanvas.tsx`; `three`/`@types/three`; `Reveal`/`Aurora` exports in `Brand.tsx`;
  row stagger (`hc-row-in`); the toast progress element/CSS/keyframes; gradient storage segment,
  legend dot and avatar chip (now flat indigo); dead `.hc-player*`/`.hc-seek*`/`.hc-drag-*`/
  `.hc-video-row`/`.hc-field`/`.hc-hide-mobile`/`.hc-share-small` rules; `--sidebar-*`, glow and
  gradient Tailwind tokens; the `designs/hcloud-drive` mockup token set; the `Inter` reference.
  `docs/DESIGN.md` now names the frozen Muse token set as the visual source.
- Motion: toast/dialog `.20s ease-out`, backdrop `.16s ease-out`, every surviving transition
  `.15s ease-out`; `prefers-reduced-motion` remains unchanged.

Verification (fresh, after the final edit):

- `src/test/designTokens.test.ts`: PASS, 12/12.
- Root and core typecheck: PASS. ESLint: PASS, 0 errors, the same one pre-existing ThemeProvider
  fast-refresh warning.
- Full `npm test`: PASS, 654/654 tests in 31 files.
- `npm run build`: PASS, 2,878 modules; bundle-secret scan OK (19 dist files).
- `npm run check:licenses`: PASS, 670 packages; only the two pre-existing optional @img/sharp LGPL
  warnings.
- `npm run verify`: PASS, 8 executed steps; golden/scope/gitleaks skips unchanged.
- Live signed-out sign-in page at `http://localhost:5173` (Chrome via agent-browser): dark
  1440×900 / 768×1024 / 390×844 and light 1440×900 captured outside the repo in
  `%TEMP%\opencode\phase1-signin-*.png`. At 390 px `innerWidth=390`, `scrollWidth=382`, no horizontal
  overflow. Console showed only Vite/React Router notices, no errors.

Not verified live: the authenticated Files view. The session is signed out (`/app` renders the
sign-in card), so the required 1440/768/390 captures with the real `college`/`Internship` folders and
`College ID Card.pdf` / `dankstory-20250421-0001.jpg` / `hcloud-gate-*.txt` / `hcloud-qa-*.txt` files
are NOT VERIFIED, as are toasts, the trash modal, the share page, and all Telegram behaviour. No
credentials, codes, session data, or share tokens were requested or recorded. No git mutation was
performed.

## UI rebuild — visible shell pass (2026-11-27)

The owner reported that Phase 1 was not visibly different and asked for the visible redesign. This
pass is the **shell slice** of the frozen P2 allow-list: layout, type, row density, actions,
loading/empty states and the mobile row. It does not claim the full P2 — the 2,900-line
`FilesPage.tsx` split, the share rebuild, and the complete component/wiring suite remain open.

- RED first: `src/test/uiShell.test.ts` (16 guards) failed 14/16 as designed, then went 16/16
  GREEN. It pins the 244 px sidebar / 64 px topbar, toasts at `calc(244px + 20px)`, 20 px/600
  page title, 56 px rows, 40 px tiles, 14 px names, 8 px card radius, 36 px list header, one
  gradient Upload CTA in the page header (none in the sidebar), no sidebar "This device"/sync
  duplicate, no duplicate summary line, no stagger, no hover-hidden actions, a phone metadata
  line, skeleton rows with `aria-busy`, a real "Clear search", the four sort headers, and the
  docs phrases.
- Shell: sidebar 232 → 244 px, 38 px nav rows, brand spacing; the gradient Upload CTA moved from
  the sidebar to the page header; the sidebar sync block was deleted and the one sync line now
  sits under the page head with a static status dot and a quiet "Sync now"; the storage card is
  anchored at the sidebar bottom; the duplicate `view.summary` line under the page head is gone;
  the topbar search is 36 px and the view toggle 32 px.
- List: 36 px sentence-case sortable header; 56 px rows; 40 px tiles with 19 px glyphs; 14 px
  medium names; 12 px metadata cells; secondary row actions are always visible but quiet
  (transparent at rest, one surface on hover); Open is a ghost control. The selected row lost the
  banned side-tab accent bar and keeps the flat accent-soft fill.
- Loading/empty: six exact-dimension skeleton rows with `aria-busy="true"` and an sr-only
  `role="status"` replace the old logo loader; a filtered empty folder uses `selectView`'s
  query-specific title/detail and offers "Clear search"; a genuinely empty folder keeps the
  upload copy.
- Mobile: rows stay 56 px; Size/Modified/Kind collapse into a `.hc-row-meta` second line; Open
  becomes the eye icon; the header Upload CTA hides so the FAB is the only gradient. No
  horizontal overflow at 390 px on the signed-out page.
- Docs: `docs/DESIGN.md` now states 244 px sidebar, 56 px rows, 40 px tile, 14 px medium names,
  and the page-header Upload / single-sync / mobile-row behaviour.

Verification (fresh, after the final edit):

- `src/test/uiShell.test.ts`: PASS, 16/16.
- Root typecheck: PASS. ESLint: PASS, 0 errors, the same one pre-existing ThemeProvider warning.
- Full `npm test`: PASS, 670/670 tests in 32 files.
- `npm run verify`: PASS, 8 executed steps; production build + bundle-secret scan, licence gate
  (670 packages, two pre-existing optional @img/sharp LGPL warnings), encoding scan, and the
  unchanged golden/scope/gitleaks skips.
- `src/test/mtprotoPort.test.ts` now imports `@/lib/mtprotoPort` statically (same assertions) after
  the default-concurrency gate hit the pre-existing 5 s dynamic-import timeout; the suite then
  passed 670/670 at default concurrency. No timeout, assertion, snapshot, golden, or threshold was
  changed.
- Live signed-out checks: `/app` at 1440×900, 768×900, 390×844, screenshots outside the repo in
  `%TEMP%\opencode\hcloud-signin-*.png`. At 390 px `innerWidth=390`, `scrollWidth=382`, no
  horizontal overflow, no page errors (console only Vite HMR logs).

Not verified live: the authenticated drive at 1440/768/390 with the real `college`/`Internship`
folders and named files; row hover/selection, the skeleton in a real load, the mobile metadata line
on real rows, toasts, the trash modal, the share page, and all Telegram behaviour. The agent-browser
session is signed out at `/app`; the owner's own signed-in browser is separate and was not read. No
credentials, codes, passwords, QR contents, session data, or share tokens were requested or recorded.
No git mutation was performed.

## Completed setup and fixes

- Read the Muse rebuild pack and installed its execution setup: six role agents, eight phase
  commands, `/hcloud-verify`, `/browser-qa`, and ten repo-local HCloud skills.
- Ten selected core skills are globally installed. The separate on-disk catalog contains 139
  skills and is not auto-loaded. Project-scoped API discovery confirmed the installed setup.
- Added deterministic `npm run verify`, shell wrappers, encoding checks, and optional scope and
  gitleaks gates.
- Fixed Windows npm invocation after reproducing `spawnSync npm.cmd EINVAL`. The runner now uses
  `cmd.exe /d /s /c npm.cmd ...` on Windows. Its regression failed before the fix and passed after;
  the focused setup suite passed 5/5 and 34 generated setup files passed strict ASCII checks.
- Fixed live channel discovery by passing mtcute's complete reverse-history offset
  `{ id: 0, date: 0 }`. The previous request produced
  `messages.getHistory is missing required property offsetDate`; the regression covers the complete
  offset and real channel synchronization subsequently succeeded.
- Fixed live permanent deletion by replacing raw `messages.deleteMessages` with mtcute's
  channel-aware `deleteMessagesById`, which resolves the storage peer and issues
  `channels.deleteMessages`. The new regression failed with no helper call before the fix and passed
  after it. This matches the frozen section 16 design.
- Fixed stale-session authority: a persisted auth key and a cached `self` row are no longer enough to
  render the drive. `getMtprotoClient()` now proves a cached user with a live `getMe()`, and any
  terminal revocation from readiness, channel discovery, upload, open, download, or stream resets the
  session once and notifies every mounted session guard. The pre-login sign-in client skips the
  assertion when there is no cached user. This addresses the reported
  `AUTH_KEY_UNREGISTERED` + `DiscoveryIncomplete` + local-only drive combination.

## Verification evidence

Earlier full gate after the Windows runner fix, before the two live fixes:

- Root and core typechecks: PASS.
- ESLint: PASS with 0 errors and the pre-existing ThemeProvider fast-refresh warning.
- Vitest: PASS, 619/619 tests in 29 files.
- Production build and bundle-secret scan: PASS; 2877 modules, 19 dist files scanned.
- Licence gate: PASS; 670 packages scanned, with the two documented optional Sharp LGPL warnings.
- Generated-text scan: PASS, 138 files.
- Golden comparison: SKIP, no `golden/` directory.
- Scope check: SKIP, no `HCLOUD_PLAN_ALLOW_LIST` set.
- Gitleaks: SKIP, binary absent; the bundle-secret gate ran. `HCLOUD_REQUIRE_GITLEAKS=1` remains
  available for release/CI enforcement.

Post-fix focused evidence:

- Initial focused run: PASS, 78/78 tests in 4 files.
- The first full gate attempt stopped at Vitest with 620 passed and 1 failed (621 total):
  `manifestStoreMigration.test.ts` still exposed only the old raw-call fake, producing
  `TypeError: tg.deleteMessagesById is not a function`. Updating that existing fake without changing
  its assertions was the minimal compatibility fix.
- Focused rerun including `manifestStoreMigration.test.ts`: PASS, 88/88 tests in 5 files.
- Root `npm run typecheck` and `npm run typecheck -w packages/core`: PASS.
- Focused final diff review found no weakened assertions, golden/snapshot edits, credentials, share
  tokens, or new in-repo QA artifacts. `git diff --check` reported no whitespace errors (only line-
  ending notices); the NUL/mojibake scan passed 140 files and a strict ASCII spot-check passed 9
  durable/setup files. No git mutation was used to make the tree appear clean.
- The independent reviewer subagent could not start (`Invalid request`), so it supplied no review
  evidence; the parent performed the focused review directly.
- Full `npm run verify` after both live fixes and the migration-fake update: PASS, 8 executed
  steps. Root/core typechecks passed; Vitest passed 621/621 tests in 29 files; ESLint passed with
  the same single pre-existing warning; the 2877-module production build and 19-file bundle-secret
  scan passed; the 670-package licence gate and 140-file text scan passed. Golden, scope, and
  gitleaks skips remained explicit as described above.

Post-revocation-fix evidence:

- `src/test/mtprotoPort.test.ts` was written first. RED: 3/3 failed because `ensureAuthorized` and
  `handleSessionRevocation` did not exist. GREEN after the minimal implementation: 3/3 passed.
- Root `npm run typecheck` passed after the implementation.
- Full `npm test` after the implementation: PASS, 624/624 tests in 30 files.
- Full `npm run verify` after the implementation: PASS, 8 executed steps. Root/core typechecks,
  ESLint (0 errors, the same one pre-existing ThemeProvider warning), Vitest 624/624 in 30 files,
  the 2877-module production build with its 19-file bundle-secret scan, the 670-package licence gate,
  and the 141-file NUL/mojibake scan all passed. Golden, scope, and gitleaks skips were unchanged.
  Vitest emitted Windows worker-termination EPERM/timeout notices after reporting the pass; they did
  not fail the gate. Vite again warned that Node 22.11.0 is below its supported range.

## Drive usability repair (task 2.3a — open/play + uploader/menu/row/action UI)

The owner's drive complaints came with a screenshot (dense rows, invisible row actions, dominant
sidebar, small upload tray) plus the standing report that files other than images — including long
files — do not open or play. This was treated as product repair, decided in code, with fail-first
tests. Changes and evidence:

- F1 — Video rows no longer open their own media stream. `thumbUrlFor` (filesView.ts) previously
  returned a stream URL for video rows, and `RowThumb` mounted one `<video preload="metadata">` per
  row, so a folder of N videos fired N concurrent full-bridge reads through the single page client
  and opening a file queued behind the very thumbnails it had asked for. `thumbUrlFor` now returns
  null for videos (images keep thumbnails — an `<img>` read is bounded), and `RowThumb` renders the
  glyph for videos even if a URL were passed (defence in depth). The player is the only element
  allowed to open a video's stream. Tests in `filesView.test.ts` and `rowThumb.render.test.ts` were
  rewritten to pin the new behaviour.
- F2 — `MediaPlayer` gained `autoPlay` and a loading state: `loading` is true until metadata arrives,
  a "Loading file from Telegram…" pill shows on the video surface while it is true, the audio head
  shows "Loading…" instead of "Ready", and `autoplay` is threaded to the media element. `FilesPage`
  passes `autoPlay` to both player usages (the open is a user gesture). New test in
  `mediaPlayer.render.test.ts` pins that the attribute is threaded.
- F3 — Row actions are always visible: the desktop `opacity: 0` hover rule was removed, and each row
  now has a labelled one-click Open button in its actions.
- F4 — Column-header list: `.hc-files` rows and the new `.hc-list-head` share one grid
  (`Name | Size | Modified | Actions`), tile size raised 28 px → 34 px, rows 46 px → 54 px; Size and
  Modified moved out of the name caption into their own cells; the header collapses to Name+Actions
  under 640 px.
- F5 — Upload tray: width 360 → 380 px, a head row (`hc-tray-head`), and a minimize control
  (`hc-tray.is-minimized` hides the list; summary + controls stay).
- F6 — Shell polish: sidebar 244 → 232 px with tighter paddings, keeping the collapsed 68 px rail at
  821–1100 px and the hidden sidebar under 820 px.

Verification for this repair:

- RED confirmed before implementation: 3 failed / 150 passed across the three edited test files.
- Focused GREEN: 153/153 across `filesView`, `rowThumb.render`, `mediaPlayer.render`; then 213/213
  across those plus `uiPolish`, `playerView`, `uploadView`.
- Root + core typechecks: PASS. ESLint: PASS, 0 errors, the same single pre-existing ThemeProvider
  fast-refresh warning.
- Full `npm run verify` (3 attempts) and an independent fresh verifier subagent run: each stopped at
  Vitest with 624 passed / 1 failed (625 total, 30 files). The sole failure is
  `mtprotoPort.test.ts > proves a cached self row is still authorised with a live getMe call`, whose
  `await import('@/lib/mtprotoPort')` (the mtcute module graph) exceeds the 5000 ms test timeout only
  under full-suite load (the file takes ~8–9 s in-suite vs ~4.5 s alone). It passes 3/3 in isolation
  and is untouched by this repair. Recorded as an environment/load flake, not as test evidence for or
  against the repair.
- `npm run build` (the next verify stage) run explicitly: PASS, built in 37.48 s (Node 22.11.0 below
  Vite's supported range, pre-existing). `npm run check:licenses`: PASS, 670 packages, only the two
  pre-existing optional @img/sharp LGPL warnings.

## Premium drive shell + motion layer (task 2.3a round 2) — historical, superseded 2026-11-26

The aurora/three.js, row stagger, toast progress bar, and gradient storage/avatar described below
were removed in UI rebuild Phase 1. The sort/view/storage/toast/modal features that remain
spec-compatible are still in the tree.

Built fail-first on top of the drive repair. A decision layer plus a shell:

- Decision layer (`filesView.ts`, RED then GREEN): `sortEntriesBy` (folders always
  above files; direction applies within each group; Modified means `updatedAt`;
  an unparseable date parks last in both directions; ties end on name then id),
  `nextSort` (same key toggles; modified/size start desc; name/kind start asc),
  `storageSegments` (omits zero segments, last segment takes the rounding
  remainder so widths always sum to 100, empty drive returns `[]`), and
  `ViewInput.sort` wiring through `selectView`. `selectView` without `sort` keeps
  the old `sortEntries` order, so pre-existing tests stayed green.
- Shell (RED structural guards in `filesView.test.ts`, then page work): list/grid
  view toggle persisted per browser (`data-view`), sortable column headers with a
  new Kind column and clickable `hc-sort`, `updatedAt` shown for Modified, row
  stagger on first paint (≤16 rows), storage card in the sidebar (stored vs
  trashed bar from `storageSegments`), display-only avatar chip (no profile
  exists in `src`, so the brand letter "H", never invented initials), search `/`
  shortcut with a kbd hint, toast confirmations (`Toast.tsx`: created, renamed,
  moved incl. drag verdicts, deleted forever, share-link), a centreed trash
  confirmation modal (`confirming` state, `trashPlanMany` wording), and modal/
  toast/tray-scale animations gated by `prefers-reduced-motion`.
- The one flex defect from the user's original screenshot is fixed at the root:
  `.hc-file-row > button` is now `display:flex; align-items:center`, so the tile
  and name sit on one line and names no longer wrap below the tile.
- Aurora: `AuroraCanvas.tsx` (three.js 0.187 dynamically imported into its own
  chunk — 753 KB split out of the drive bundle; DPR capped 1.75; pointer parallax;
  live theme re-read; static frame under reduced motion; CSS aurora fallback)
  mounted behind the SignIn and Share cards, with `--hc-aurora-a/b` tokens in
  both themes. The drive itself never imports three.
- Honest confirmation copy: the share toast only claims the clipboard when
  `writeText` actually resolved, the clipboard fallback says "copy it from the
  panel", and no toast claims storage was reclaimed.

Verification for this round (fresh):

- RED: 159 passed, 2 failed (the two new shell guards, before page work).
- Decision layer GREEN: 161/161 in `src/test/filesView.test.ts`.
- Root `npm run typecheck`: PASS. `npm run lint`: PASS, 0 errors, the same single
  pre-existing ThemeProvider fast-refresh warning.
- Full `npm test`: PASS, 642/642 tests in 30 files (625 + 17 new: 12 decision
  tests, the sort/storage import guard, and the premium-shell structural guard,
  the rest from earlier rounds).
- `npm run build` (typecheck + vite + `check:secrets`): PASS — 2881 modules;
  `three.module` is its own lazy chunk and never enters the drive entry.
- `npm run check:licenses`: PASS, 678 packages, only the two pre-existing
  optional @img/sharp LGPL warnings.
- Full `npm run verify`: PASS, 8 executed steps; golden, scope, and gitleaks
  skips unchanged and still explicit below.

Live limitations from this round: no authenticated browser session exists, so the
signed-in drive (sorting, grid, toasts, storage bar, modal) and the aurora were
NOT visually verified live; `/app/files` redirects when signed out. Structural
guards and the full unit/lint/build gates are the evidence, not a browser walk.

## Authenticated browser QA

Environment: `http://127.0.0.1:5173`, Chrome 155 on Windows, local Vite development server with
live Telegram MTProto transport. No credentials, login codes, passwords, QR contents, session data,
or share tokens were requested or recorded.

- Signed-out checks covered `/app`, protected `/app/files`, missing-token `/app/share`, unknown-route
  redirect, phone/QR tabs, console output, and 390 x 844 layout. The mobile page reported no
  horizontal overflow (`scrollWidth: 382`, viewport width 390).
- After user authentication and the discovery fix, real channel synchronization succeeded.
- Uploaded a disposable 184-byte text file, renamed it, created a folder, moved it into that folder,
  verified positive and negative search, and previewed its exact text.
- Fetched the attachment through the service-worker stream: HTTP 200, 184 bytes. Source and
  downloaded SHA-256 both equal `AE8FD53010815A96E781F5230641EE5D23579A3CD35DD423051C8949EAC69D9E`.
  Artifacts are under `C:\Users\Hariom\AppData\Local\Temp\opencode\hcloud-qa-artifacts`.
- Created and opened a same-account share link without printing its token. The share page showed the
  renamed filename and 184-byte size; Open in My Files returned to the file preview.
- Uploaded a disposable 260490-byte MP4 with SHA-256
  `67D46D0ACA587AAD48B8070E74BA27342EAFA5ADF35C8B3EA81A47486520922A`.
  Playback advanced normally with duration 6 seconds, readyState 4, and no media error. One seek
  from the end (6 seconds) to 4.25 seconds completed in 237 ms on this local-development/live-Telegram
  setup; this is one observation, not a benchmark.
- Exercised Sync now, trash, restore, re-trash, and permanent purge only for disposable QA artifacts.
  The first purge exposed the raw-request defect: the two files reappeared after channel sync.
- After the channel-aware deletion fix, re-purged only those two recovered QA files. Reload plus a
  forced sync retained the pre-existing 10 files and 2 folders, showed `all changes synced`, and left
  only the pre-existing trashed `college` folder. No `hcloud-qa-` artifact remained visible.
- Final browser error collection was empty. Agent-browser intermittently returned Windows
  `os error 10060`; subsequent direct observations generally succeeded.

## Stale-session reproduction (localhost origin)

This check used `http://localhost:5173`, not the earlier `http://127.0.0.1:5173`. IndexedDB and
SharedWorker state are origin-scoped, so a session seen on one hostname is not visible on the other;
that difference is a likely reason the owner saw no change after a fix verified on `127.0.0.1`.

- No credentials, codes, passwords, QR contents, session bytes, or share tokens were used. A
  disposable fake cached `self` row was written through the page's mtcute port over an existing
  unauthenticated MTProto key.
- Before reload the fake row was present in IndexedDB and the page reported it as cached. After a
  clean reload the app stayed at `/app` sign-in; the raw `current_user` row was absent and the
  persisted key had been replaced by a fresh sign-in key. That is the observable signature of the
  revocation reset: a stale user row cannot survive it.
- A direct check against the real live error returned
  `Telegram API error 401: AUTH_KEY_UNREGISTERED` with `text: AUTH_KEY_UNREGISTERED`, and
  `handleSessionRevocation(err)` returned `true`; the persisted key measured `true` before and
  `false` immediately after that direct call.
- Vite hot reload during the edit produced a React hook-order error in the browser console. A clean
  reload removed it, and no hook-order error appears in the fresh console after the final code. It is
  recorded as an HMR artifact, not claimed as a source-level defect or a full E2E pass.

## Explicit limitations

- Native browser Save As is NOT VERIFIED: explicit download capture returned `Download was canceled`.
  The attachment bytes were instead downloaded through the service-worker route and hash-verified.
- Public signed-out sharing is unsupported by design. Only same-account sharing was verified; share
  revocation was not separately tested.
- No dedicated settings surface was found, so no settings flow is claimed.
- No cross-device test, production deployment test, Android run, or Windows packaged-app run was
  performed. Browser observations are not the repository's automated E2E suite.
- No authenticated upload/download/stream run was repeated after the revocation fix because no new
  sign-in was performed. The earlier live hash-verified transfer evidence predates this change and
  is not claimed as a test of the new guard.
- The user's repeated browser message
  `Unchecked runtime.lastError: Could not establish connection. Receiving end does not exist.` was
  not reproduced in the clean signed-out session and was not traced to `src`; `grep` found no
  `runtime.sendMessage`/`chrome.runtime` use in application code. An extension or browser-side
  source remains likely but unverified.
- The earlier "poor UI" complaint (no screenshot, no action named) predates this repair. The owner
  has since supplied a drive screenshot and specific complaints — dense rows, invisible actions,
  dominant sidebar, small upload tray — and the drive-repair work above addresses exactly those. A
  fresh visual inspection of the repaired drive (and of the sign-in screen, whose accessibility
  snapshot still shows only the heading and QR/phone tabs) still requires a new sign-in, which has
  not been performed; no request for credentials, codes, or session data was or will be made.
- Live open/play of the repaired paths is NOT re-verified: fixing the video-row stream storm, the
  paused-on-open player, and the hidden actions is unit- and structurally tested, but the transport
  itself was last exercised hash-verified in the earlier pre-repair session, and no authenticated
  browser session exists now. The earlier live evidence (127.0.0.1 origin MP4 playback + one seek +
  hash-verified downloads) stands as transport evidence only, not as a test of this repair.
- The premium shell and aurora from this round are NOT visually verified live: no authenticated
  session exists, `/app/files` redirects when signed out, and the sign-in/share aurora needs a page
  load over a real browser. Structural guards, unit tests, lint, and the production build are the
  evidence; a fresh sign-in is required for a visual pass (the owner performs the sign-in; no
  credentials, codes, or session data are ever requested).
- The pre-existing trashed `college` folder and all non-QA user files were left intact.

## Pending in execution order

1. The visible shell pass is done; the full P2 is not. `FilesPage.tsx` is still ~2,900 lines (P2.1
   split open), the share rebuild (P2.4) is open, and the full component/wiring suite (P2.2) is not
   complete.
2. The authenticated Files-view captures with real data remain NOT VERIFIED: no signed-in session
   exists. A user-performed sign-in at `http://localhost:5173` is required; no credentials, codes,
   passwords, QR contents, session data, or share tokens are ever requested or recorded.
3. The live checks that were possible are done: the signed-out sign-in page at 1440/768/390 (dark),
   with no horizontal overflow at 390. Screenshots are outside the repo.
4. Run `npm run verify` again after any further file edit; live limitations above remain explicit
   rather than being converted into implied passes.

## Changed files from this work

- Setup: `.opencode/`, `AGENTS.md`, `scripts/hcloud-verify.mjs`,
  `scripts/check-generated-text.mjs`, `scripts/scope-check.mjs`, `hcloud-verify.sh`,
  `hcloud-verify.ps1`, `src/test/opencodeSetup.test.ts`, and `package.json` (`verify` script).
- Discovery fix: `src/lib/storageChannel.ts`, `src/test/storageChannel.test.ts`.
- Channel-aware purge fix: `src/services/accountStorage.ts`, `src/test/accountStorage.test.ts`,
  `src/test/telegramFileIndex.test.ts` and `src/test/manifestStoreMigration.test.ts`
  (transport fakes).
- Stale-session fix: `src/lib/mtprotoPort.ts`, `src/lib/useSession.ts`, `src/index/index.ts`,
  `src/pages/FilesPage.tsx`, `src/lib/streamBridge.ts`, and new
  `src/test/mtprotoPort.test.ts`.
- Drive usability repair: `src/pages/filesView.ts`, `src/components/RowThumb.tsx`,
  `src/components/MediaPlayer.tsx`, `src/pages/FilesPage.tsx`, `src/index.css`, and tests
  `src/test/filesView.test.ts`, `src/test/rowThumb.render.test.ts`, `src/test/mediaPlayer.render.test.ts`.
- Premium drive shell + motion: `src/pages/filesView.ts` (sort/storage decisions),
  `src/pages/FilesPage.tsx` (view toggle, sortable headers, storage card, toasts, trash modal,
  `/` shortcut), `src/index.css` (row flex fix, 5-column grid, grid view, toasts, modal/aurora
  motion, tokens), new `src/components/Toast.tsx`, new `src/components/AuroraCanvas.tsx`,
  `src/pages/SignInPage.tsx`, `src/pages/SharePage.tsx`, `src/test/filesView.test.ts`,
  `package.json`/`package-lock.json` (`three@0.187.0`, `@types/three`), and
  `docs/DESIGN.md`.
- UI rebuild Phase 1: `src/index.css`, `tailwind.config.ts`, `src/components/Brand.tsx`,
  `src/components/Toast.tsx`, `src/pages/SignInPage.tsx`, `src/pages/SharePage.tsx`,
  `src/pages/FilesPage.tsx`, deleted `src/components/AuroraCanvas.tsx`, deleted
  `designs/hcloud-drive/`, `package.json`/`package-lock.json` (`three`/`@types/three` removed),
  `src/test/designTokens.test.ts`, `docs/DESIGN.md`, `STATE.md`, `HANDOFF.md`,
  `docs/SESSION-LOG.md`.
- Durable evidence: `STATE.md`, `HANDOFF.md`, `docs/SESSION-LOG.md`.
- Many other modified and untracked files predate this work and must be preserved.

## Resume command

```sh
npm run verify
```
