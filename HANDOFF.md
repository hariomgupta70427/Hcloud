# HCloud handoff

## Latest — final handover v1.2.4 (30 Nov 2026, rounds T1–T9)

**Final state.** Version **v1.2.4** (planned release version; `package.json`
still reads 1.2.3 — bump only when the v1.2.4 assets exist). Vitest
**1865/1865 in 123 files**; `npm run verify` **PASS (8 steps)** — confirmed
by the T4 follow-up track 30 Nov ~11:35 IST, zero failures on those runs
(including the flaky `webPlayback.test.ts` timeout, which passed both
times; it is flaky, not fixed — do not claim it fixed). Full round history
is in `HCLOUD-PEAK-WORKLOG.md` (summary at the top) and `STATE.md`.

**Handover round outcomes.** T1 mobile landing animation implemented
(poster door swing ±2.5°, cloud drift, motes; no WebGL on mobile;
exit-band chain untouched; unproven on a real phone). T2 showcase shots
BLOCKED on capture — no signed-in session reachable headlessly; runbook at
`docs/showcase-enhancement-runbook.md`, exact signed-in pass specified
there (5 shots, light theme, 1440×900, into `public/shots/` as
`<name>-raw.png`). T3 download links wired to the planned v1.2.4 GitHub
Release — **the release does NOT exist yet; links 404 until it is created
with the rebuilt assets**. T4 Telegram copy sweep (allowed mentions only:
sign-in method, Account "Telegram account" badge, affiliation
disclaimers; stale PIN copy fixed). T5 phone OTP is now the default on
web/APK/EXE — **live OTP sign-in unproven until he tests it**. T6 this
handover-docs track. T7 security audit + SECURITY.md (defensible with
stated limits: debug signing, plaintext file content, 6-digit PIN entropy,
unauthenticated `POST /share` by design, 14 checksum-less files) + one
Worker bug fixed (X-Filename `decodeURIComponent` → `decodeFilename`
fallback) — **the deployed Worker still runs the old code; redeploy via
the established `cf_r2.py` route**. T8 GitHub prep (copy at
`~/workspace/hcloud-github/`, secrets-clean, release notes written).
T9 rotation plan (`CREDENTIALS-ROTATION-PLAN.md`; nothing rotated).

**⚠️ DECISION NEEDED before any push.** A repo named `Hcloud` already
exists on his GitHub (`hariomgupta70427/Hcloud`, public, old Firebase
version, 8 stars, 2 forks, no tags, no releases). GitHub names are
case-insensitive, so the planned `HCloud` IS this repo. He must choose:
(a) push over existing `main` (keeps stars/forks/history — including the
leaked-bot-token commit in `docs/ARCHITECTURE-V3.md` §R8), (b) a new repo
under a different name, or (c) a clean force-push (needs his explicit
call). **Do NOT push until he picks one.** Also before pushing: re-copy
live `SECURITY.md` (T7 rewrite, 30 Nov 11:05 IST) into
`~/workspace/hcloud-github/` — the copy still holds the 6 Nov version.
Rebuild assets: built by the rebuild track — sizes + SHA-256 to be
recorded in `RELEASE-NOTES-v1.2.4.md` in the GitHub copy before publishing
the release (hashes not yet available; none recorded here).

**Parked: the hero exit band.** Parked by his decision 30 Nov ~00:03 IST.
Round-9 transform-removal fix deployed and live-verified as still failing
(106px at 1.6 pages, 206px at 1.7, 406px at 1.9) — hypothesis DISPROVEN,
not a deploy error. No more attempts until a real-browser chain
measurement names the deviating link; the console snippet is in
`hero-round9-progress.md` (bottoms + transforms for `.landing-hero` /
`.landing-hero-inner` / `.landing-hero-visual` /
`.landing-hero-visual-motion` / `.landing-hero-visual-enter` /
`.hero-scene` / `.hero-scene canvas`, plus canvas `offsetTop`/
`offsetParent`, at settled ~1.7 pages).

**Credentials rotation — AFTER exams only (plan, not executed).** Delete
the unused R2 S3 key pair first (zero blast radius; never delete the
`hcloud-shares` bucket), then swap the Telegram API ID + hash with the
old app kept as rollback until all three platforms verify, then — and
only then — terminate the Telegram session server-side and sign in fresh
on web, APK, EXE. Cloudflare API token does NOT rotate (never exposed).
Earliest: after the Minor Project presentation (3 Dec 2026), ideally
after end-semester exams (last paper 26 Dec 2026). Full runbook:
`CREDENTIALS-ROTATION-PLAN.md`.

**UNPROVEN until his test.** Live phone-OTP sign-in; mobile landing
animation on a real phone; v1.2.3 icon on his home screen; v1.2.4
binaries once built; Windows v1.2 items still untested (folder picker,
public preview per media type, 100 MB cap, NSIS install, tray icon,
Explorer drop, folder auto-sync); showcase shots; trash re-test in his
own browser. A fix is not done until he confirms it in his own browser.

**Open items, in order:** (1) his GitHub repo decision; (2) v1.2.4 assets
built + hashes recorded in `RELEASE-NOTES-v1.2.4.md` + release created
(until then landing download links 404); (3) re-copy `SECURITY.md` into
the GitHub copy; (4) Worker redeploy (T7 fix) + bucket-private check;
(5) signed-in showcase pass; (6) his tests listed above; (7) hero band
only via the real-browser chain measurement; (8) credentials rotation
after exams.

No git mutation was performed. Preserve the extensive pre-existing dirty
working tree and never request or record credentials, codes, passwords,
QR contents, session data, or share tokens. Resume with `npm run verify`
from the repository root.

## Previous — visible shell pass (2026-11-27)

The owner asked for the visible redesign after Phase 1 proved deliberately invisible. This pass
implements the shell slice of the frozen P2 allow-list. RED first: `src/test/uiShell.test.ts`
failed 14/16, now 16/16. Visible: 244 px sidebar with 38 px nav rows; the gradient Upload CTA moved
from the sidebar to the page header; the sidebar "This device" sync/upload duplicates removed and
one static-dot sync line under the page head; the storage card anchored at the sidebar bottom; a
20 px/600 page title; a 36 px sentence-case sortable list header; 56 px rows with 40 px tiles and
14 px medium names; 12 px metadata; always-visible but quiet row actions; ghost Open; 8 px card
radius; the selected row without the banned side-tab bar; six skeleton rows with `aria-busy`
instead of the logo loader; a query-aware "Clear search" empty state; a phone-only metadata line
and eye-only Open; the header Upload hidden at ≤820 so the FAB is the only gradient.
`docs/DESIGN.md` now states 244 px sidebar, 56 px rows, 40 px tile and 14 px medium names.

Fresh evidence: `uiShell.test.ts` 16/16; root typecheck PASS; ESLint 0 errors (one pre-existing
ThemeProvider warning); `npm test` 670/670 in 32 files; `npm run verify` PASS, 8 executed steps
(production build + 19-file bundle-secret scan, licence gate 670 packages with the two pre-existing
optional @img/sharp LGPL warnings, encoding scan, golden/scope/gitleaks skips unchanged). The
`mtprotoPort.test.ts` module import was hoisted to a static import (same assertions) to remove the
pre-existing 5 s dynamic-import timeout under default concurrency; no threshold changed.

Live signed-out `/app` at 1440×900 / 768×900 / 390×844: screenshots outside the repo in
`%TEMP%\opencode\hcloud-signin-*.png`; at 390 px `scrollWidth=382` vs `innerWidth=390` (no
horizontal overflow), no page errors. The authenticated drive at 1440/768/390 with real data, row
hover/selection, toasts, the trash modal, the share page, and Telegram behaviour are NOT VERIFIED —
the agent-browser session is signed out and the owner's signed-in browser was not read. No
credentials, codes, passwords, QR contents, session data, or share tokens were requested or
recorded. No git mutation was performed.

## Previous — UI rebuild Phase 1 (2026-11-26)

Phase 1 (tokens + pruning) is complete and verified. `src/test/designTokens.test.ts` went RED first
(12 guards) and is now 12/12 GREEN. The app now has one §2 token set: exact dark/light hex values
plus a single HSL bridge computed from those hexes, `--radius: 8px`, and no top-of-file
`--background` duplicate. Removed: aurora CSS/tokens/`AuroraCanvas.tsx`, `three`/`@types/three`,
row stagger, toast progress, gradient storage/legend/avatar surfaces, the `designs/hcloud-drive`
mockup tokens, `Inter`, dead `.hc-*`/PWA/glass/gradient rules, and unused Tailwind
glow/gradient/sidebar options. Motion is 150–200 ms ease-out only; reduced motion still forces the
final state.

Fresh evidence: focused 12/12; root + core typecheck PASS; ESLint 0 errors (one pre-existing
ThemeProvider warning); `npm test` 654/654 in 31 files; `npm run build` PASS (2,878 modules, 19-file
bundle-secret scan); `npm run check:licenses` PASS (670 packages, two pre-existing optional
@img/sharp warnings); `npm run verify` PASS (8 steps; golden/scope/gitleaks skips unchanged).

Live signed-out sign-in page checked at `http://localhost:5173`: dark 1440×900 / 768×1024 / 390×844
and light 1440×900, screenshots outside the repo in `%TEMP%\opencode\phase1-signin-*.png`. Dark
`--hc-bg` resolved to `rgb(11, 13, 16)` and light to `rgb(247, 248, 249)`; 390 px had
`scrollWidth=382` vs `innerWidth=390` (no horizontal overflow); the console had only Vite/React
Router notices. The authenticated Files view with real data, toasts, trash modal, share page, and
Telegram behaviour are NOT VERIFIED — no signed-in session exists. Do not request credentials,
codes, passwords, QR contents, session data, or share tokens. No git mutation was performed.

## Historical — premium drive round (superseded in Phase 1)

The aurora, row stagger, toast progress bar, and gradient surfaces described below were removed in
Phase 1; the sort/view/storage/toast/modal features that remain spec-compatible are still shipped.

Premium drive round landed this session, fail-first on top of the repair: a decision layer for
ordering and storage (`sortEntriesBy`, `nextSort`, `storageSegments`, `ViewInput.sort`), plus a
shell that uses it — list/grid toggle persisted per browser, sortable Name/Size/Modified/Kind
headers (Modified = `updatedAt`; folders always above files), row stagger, sidebar storage bar
(stored vs trash, widths sum to 100), display-only avatar chip (no profile is read, so the brand
letter "H", never invented initials), search `/` shortcut, transient toasts for created / renamed /
moved / drag verdicts / deleted forever / share link, and a centred trash confirmation modal. The
original screenshot defect is fixed at the root: `.hc-file-row > button` is now flex, so names no
longer wrap below the tile. `AuroraCanvas` (three.js 0.187, dynamically imported into its own chunk,
DPR capped, reduced-motion static frame, CSS fallback) now sits behind the SignIn and Share cards
only; the drive never imports three. Share-copy toasts only claim the clipboard when `writeText`
resolved. RED was confirmed at 159/2; focused GREEN 161/161; full `npm test` 642/642 in 30 files;
root typecheck, ESLint (0 errors, one pre-existing warning), production build + bundle-secret scan,
and licence gate all pass.

Fresh full `npm run verify`: PASS, 8 executed steps. That supersedes the earlier gate caveat below
about a `mtprotoPort.test.ts` load flake; it passed in this run. Live visual verification of the
signed-in shell and the aurora is still NOT performed — no authenticated session exists now and
`/app/files` redirects when signed out. Structural guards, unit tests, lint, and the build are the
evidence, not a browser walk. Do not request credentials, codes, or session data.

Drive usability repair (task 2.3a) landed earlier, fail-first, as product repair rather than a
reskin: (F1) video rows stop mounting their own metadata `<video>` stream — a folder of N videos was
firing N concurrent full-bridge reads through the single page client, which is the strongest
code-level cause of the "non-image and long files do not open/play" report; `thumbUrlFor` is now
images-only and the player is the only element allowed to open a video's stream. (F2) `MediaPlayer`
autoplays on open (a user gesture) and shows a "Loading file from Telegram…" state instead of a dead
black surface while long files open. (F3) Row actions are always visible and every row has a labelled
one-click Open button. (F4) The list gained a Name/Size/Modified/Actions column header on a shared
row grid, 54 px rows, 34 px tiles. (F5) The upload tray is wider, has a proper head row, and can be
minimized. (F6) The sidebar slimmed 244 → 232 px with tighter paddings. RED was confirmed (3/150),
then GREEN: focused 153/153, then 213/213 including the uiPolish/structural guards, plus root/core
typechecks, ESLint (0 errors, one pre-existing warning), a production build, and the licence gate.

Historical gate caveat (superseded by the fresh PASS above): an earlier full `npm run verify` stopped
at Vitest on one environmental flake —
`mtprotoPort.test.ts`'s mocked `getMe` test exceeds the 5000 ms test timeout only in full-suite load,
because its `await import('@/lib/mtprotoPort')` (mtcute graph) takes ~8–9 s in-suite vs ~4.5 s alone;
it passes 3/3 in isolation and is untouched by this repair. All 624 other tests pass (625 total).
Live open/play of the repaired paths is NOT re-verified: no authenticated session exists now; the
earlier hash-verified transport evidence predates the repair and is transport evidence only.

The Muse/OpenCode execution setup is installed and discovered by the project-scoped API. The Windows
verification-runner bug was reproduced, covered by a failing regression test, and fixed by invoking
npm through `cmd.exe` on Windows. Strict ASCII checks passed for the 34 generated setup files.

Authenticated browser QA ran at `http://127.0.0.1:5173` in Chrome 155 on Windows with live Telegram
transport. It covered disposable upload, exact-text preview, rename, folder/move, positive and
negative search, same-account sharing, attachment download with matching source/download SHA-256,
MP4 playback and one measured seek, sync, trash, restore, and QA-only permanent deletion. Exact
hashes, byte counts, timing, and cleanup evidence are in `STATE.md` and `docs/SESSION-LOG.md`.

Two live blockers were fixed narrowly with fail-first regression coverage: channel discovery now
passes the complete reverse-history offset `{ id: 0, date: 0 }`, and permanent deletion now uses
mtcute's channel-aware `deleteMessagesById` instead of raw `messages.deleteMessages`. The first purge
allowed the QA files to reappear after sync; after the fix, both recovered QA files were purged again
and stayed absent through reload and forced sync. Pre-existing user files and the pre-existing
trashed `college` folder were left intact.

Focused post-fix verification passed 88/88 tests in 5 files plus root/core typechecks. The first
full gate attempt caught one stale migration-test transport fake (`tg.deleteMessagesById` missing);
the fake was updated without weakening its assertions and the focused rerun passed. The earlier full
gate passed 619/619 tests in 29 files, but it predates these fixes. The fresh full `npm run verify`
then passed 621/621 tests in 29 files, root/core typechecks, the production build and bundle-secret
scan, licence gate, and 140-file text scan. ESLint retained one pre-existing warning. Golden, scope,
and gitleaks skips are explicit in `STATE.md`.

A later owner log reported `AUTH_KEY_UNREGISTERED`, `DiscoveryIncomplete`, and a local-only drive.
Root cause: mtcute restores `self` from IndexedDB without a round trip, so a revoked key still looked
signed in until a channel call failed. The fix adds a live `getMe()` assertion for cached users,
skips that assertion for the pre-login client, and routes every terminal revocation through one
idempotent reset plus a `hcloud-session-revoked` event that refreshes all session guards. The
fail-first `src/test/mtprotoPort.test.ts` went RED 3/3 then GREEN 3/3. After the implementation the
full gate passed again: 624/624 tests in 30 files, root/core typechecks, build, licence and text
checks, with the same explicit skips and warnings.

A disposable fake cached user was used at `http://localhost:5173` to reproduce the stale-session
path without credentials. After reload the app stayed at `/app` sign-in, the fake `current_user` row
was gone, and the persisted key had been replaced. A direct check saw the real
`AUTH_KEY_UNREGISTERED` error, `handleSessionRevocation` returned `true`, and the key measured false
after that call. The same-origin warning matters: IndexedDB and SharedWorker state are scoped to
`localhost` versus `127.0.0.1`. No authenticated transfer was repeated after this fix.

Native Save As remains unverified because capture was canceled; the service-worker attachment bytes
were hash-verified before this fix. Public signed-out sharing is unsupported by design, share
revocation was not separately tested, no dedicated settings surface was found, and no cross-device or
packaged-app test was performed. The `runtime.lastError` extension-style message was not traced to
`src`. The "poor UI" complaint still needs a specific screen, action, and expected result; no
speculative redesign was made. Agent-browser intermittently reported `os error 10060`, although
direct follow-up observations generally succeeded.

No git mutation was performed. Preserve the extensive pre-existing dirty working tree and never
request or record credentials, codes, passwords, QR contents, session data, or share tokens. Resume
with `npm run verify` from the repository root.
