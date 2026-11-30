# Android Responsive Round — v1.2.1 — progress

Scope: fix the phone layout issues the user found testing the v1.2 APK (screenshots 30 Nov 2026 12:30–12:32 IST), verify by headless render at 390×844/360px, full gate, rebuild APK v1.2.1. Layout/responsive + minor polish ONLY. No landing (PARKED), no Windows/Tauri/Worker, no new features.

## Baseline

- Vitest at round start: **1775 passed (1775)** in 112 files (run 30 Nov ~19:06 UTC? — see timestamps; baseline confirmed).
- Version at start: 1.2.0 (package.json). Target: 1.2.1.
- Running as root, HOME=/home/hatch. Gradle state under /home/hatch/.gradle.

## ⚠️ SIGNING KEY — KEYSTORE WIPED AGAIN (confirmed 30 Nov ~00:40 IST)

- `~/.android/debug.keystore` does NOT exist; `/root/.android/` does not exist either.
- Full-filesystem `find / -name "debug.keystore"` (run as root): **nothing found**. No `*.keystore` under workspace/.android/root either.
- The v1.2 private key (cert SHA-256 c42c7dbeee59…) is **unrecoverable from disk** — the APK only carries the public cert.
- DECISION (per the brief's CRITICAL stop rule): do the layout fixes + verification + build, but **DO NOT upload/ship a key-mismatched APK silently**. The Gradle build will generate a FRESH debug keystore (new cert ≠ c42c7dbeee59…), so v1.2.1 will NOT install over v1.2 — the user would have to uninstall v1.2 first and re-sign-in. The final report must state this plainly with the apksigner evidence and let the parent/user decide (uninstall again vs. wait for a release keystore).
- After the build, back up the newly generated keystore into ~/workspace/hcloud-installers/ (NOT the repo) so this never happens a third time, and record the lesson in AGENTS.md.

## Diagnosis (in progress)

- App shell lives in src/pages/FilesPage.tsx (5301 lines, CRLF). AccountPage.tsx 622 lines. index.css 2904 lines.
- index.html viewport already has `viewport-fit=cover`; safe-area-inset IS used in index.css (body padding line 78; .hc-content bottom padding; tab bar height/padding-bottom; .hc-tray/.hc-toasts) — so the status-bar overlap is not a missing viewport-fit; need to find why the header still underlaps on Account.
- Capacitor StatusBar config: overlaysWebView false, style DARK, bg #070b16; nativeShell.ts syncs style/bg on theme flip. targetSdk 36 → Android 15 edge-to-edge enforcement is a suspect for the overlap.
- AccountPage.tsx contains NO "grid" string — the two-column layout is not a grid class in that file; find where it comes from (flex row? index.css rule? inline style?).

## Checkpoints

- [ ] Issue 1: Account grid collapses to 1 column on phones (root cause in code, fix, test).
- [ ] Issue 2: bottom tab bar fits all 5 tabs (flex/min-width 0/safe-area).
- [ ] Issue 3: header fits phone width + status-bar safe area on every page.
- [ ] Issue 4: stray white button bottom-right — find + remove/fix.
- [ ] Issue 5: Home scattered — onboarding card + empty state dedupe, vertical rhythm.
- [ ] Issue 6: responsive audit of every page at 390px + 360px (render evidence).
- [ ] Issue 7: count check — Home 0 files vs Account 1 file (stale vs timing) with evidence.
- [ ] Full gate: npm run verify PASS; vitest green.
- [ ] APK v1.2.1 built; cert checked vs c42c7dbeee59…; keystore backed up; upload WITHHELD (key mismatch) — report to parent.

## Diagnosis complete (30 Nov ~01:05 IST) — root causes

1. **Account 2-col (cascade-order bug, CONFIRMED).** Base rules `index.css:2209-2210`
   (`.hc-account-profile span 7`, `.hc-account-sync span 5`) come AFTER the
   ≤900px override at 1638 (all four cards `span 12`). Same specificity → later
   wins → 2 columns at every phone width. Same for storage rows: 640px `1fr`
   at 1624 loses to base 3-col at 2215. Fix: move both overrides after the
   base rules (delete from early position, re-assert after 2217).
2. **Tab bar clip.** The 5-col rule at 2260 already wins over the 4-col at 1561
   (≤820px) — the nav IS 5 columns. The clip is a consequence of the header
   overflow (see 3): the layout viewport is wider than the screen, so the
   fixed nav (inset: 0 of the wider viewport) puts the 5th tab off-screen.
   Fix the overflow; pin the 5-col rule + safe-area padding in tests; verify
   geometry in the harness.
3. **Header overflow (~108px at 390px, CONFIRMED by arithmetic).** Top-actions
   ≈474px fixed (view-toggle 66 + Search ~105 + Density ~155 + Settings 36 +
   ThemeToggle 36 + Profile 36 + gaps 40) + 24px padding = ~498px vs 390px
   viewport; search shrinks to 0, actions paint past the right edge →
   document.scrollWidth ≈ 498 → horizontal scroll. Fix: at ≤640px hide the
   Density button (density lives in SettingsDialog, `hcloud-density-v1`) and
   the ⌘K chip → actions ≈289px, search gets ~90px at 390px, no overflow.
   Status-bar overlap: topbar is `position: sticky; top: 0` — once scrolled
   it sticks at viewport y=0, under the status bar in edge-to-edge mode.
   Fix: `top: env(safe-area-inset-top)` (sticks below the status bar, no
   double offset when unstuck).
4. **White pill = the FAB itself (CONFIRMED).** `.hc-fab` 50×50, 15px radius,
   `<Upload>` arrow, `background: var(--hc-ink)`; dark-theme `--hc-ink` is
   `#F2EFE9` (light) → white rounded square with dark arrow in dark mode.
   The "centred cloud FAB" the user saw is the empty-state icon
   (`.hc-empty-icon`, 72px, UploadCloud) — scrolling content, not a FAB.
   Both misreadings come from the broken layout: fix = correct positioning
   (no overflow → FAB at right:18px, fully visible) + tighten the empty
   state so its icon no longer reads as a second FAB. No colour redesign.
5. **Home scattered.** Onboarding card (4049) + empty state (4211) both render
   on an empty account, each with an "Upload your first file" button; the
   empty state adds 56px top padding + 72px icon before its title → the
   "dead gap". Fix: when onboarding is visible, suppress the empty state's
   duplicate primary button (root only) and render it compact
   (`.hc-empty.is-compact`, padding-top 8px).
6. **Audit.** Harness will measure Home/Files/Starred/Shared/Trash/Account/
   Settings at 390/360/411px.
7. **Count check — TIMING (with a real latent bug).** `pageMeta`'s last branch
   returns `'0 folders · 0 files · 0 B'` unconditionally for an empty listing
   — NO `totalsUnconfirmed` guard, unlike the account branch (which hides
   counts until settled). So Home CAN claim zeros while syncing. But the
   screenshots are most consistent with timing: onboarding was visible at
   12:30, and eligibility requires settled totals (`onboardingEligible`
   needs `syncSettled` + 0/0), so the totals were confirmed 0 at 12:30; the
   12:31 sync then delivered 2 real channel changes → 1 file (1.78 MB).
   Fix the latent guard anyway (empty listing + (!totals || totalsUnconfirmed)
   → 'Syncing…', and don't append the stored suffix while unconfirmed), so
   this confusion cannot recur. Open question (NOT this round): the channel
   showed 11 files / 9.39 GB on web 27 Nov but the APK shows 1 file after
   the 12:31 sync — watch whether the count grows on later syncs.

## Harness plan
Real-component browser mount: temporary vite probe config aliasing
`@/index/index` to a stub (empty / one-file states, syncing flag) +
`probe.html`/`src/probe-mount.tsx` rendering the real FilesPage behind
ThemeProvider, driven by the hero-rig CDP pattern (cached Chromium 1254)
at 390×844 / 360×800 / 411×914. Probe files deleted before the final
build. jsdom mount tests (below) assert structure; the harness measures
real geometry (scrollWidth, tab/FAB rects, account stacking).

## BEFORE harness — measured 30 Nov ~19:35 IST (390px, real FilesPage, stubbed index)
- Account 2-col REPRODUCED pixel-perfect: profile w=212 x=8, sync w=147
  x=236 side by side; "Last synced Nov 30, 2026, 12:31 PM" one word per line;
  Status text cut at the right edge. Screenshot before-390-account.png =
  the user's shot 3.
- Header overflow CONFIRMED: search field w=0 (only the magnifier sliver at
  x=8); top-actions w=391 (x 14→405) past the 390px topbar; theme toggle cut
  at the right edge. Viewport EXPANDS to fit the overflowing header
  (innerWidth 405–411 vs 390 layout) — this is the mechanism that shifts the
  fixed nav/FAB right on the phone, clipping the 5th tab and the FAB.
- FAB: x=337 right=387 in a 405 viewport = right:18px honoured vs the
  EXPANDED viewport — so the phone's half-off FAB is the viewport expansion,
  not a FAB rule. Fix = kill the overflow.
- Home scattered CONFIRMED: onboarding y178–652 + empty y715–1030, TWO
  "Upload your first file" buttons (y287, y938); the dark cloud circle is the
  empty-state icon (`.hc-empty-icon`, UploadCloud) — what the user read as a
  second centred FAB.
- Tab bar: all 5 tabs fit in the emulation (nav 0→405) because the viewport
  expanded; the phone's clip follows from the same expansion at a narrower
  (likely ~360px CSS) width. The 5-col rule itself was already correct.
- Settings dialog fits (x16–389, w373). Sticky topbar sticks at y=0 when
  scrolled (top: 0px) — the status-bar overlap, fixed by
  `top: env(safe-area-inset-top)`.
- Home meta (settled empty) honestly reads '0 folders · 0 files · 0 B'.

## Fixes applied (30 Nov ~19:45 IST) — all 14 new tests pass
1. index.css: moved the ≤900px account `span 12` override + the ≤640px
   storage-rows `1fr` override to AFTER the base rules (were dead at
   1638/1624, losing to base span 7/5 at 2209–2210 and 3-col at 2215).
2. index.css: `.hc-topbar` `top: 0` → `top: env(safe-area-inset-top)` (sticky
   bar sticks below the status bar; inset 0 = old behaviour).
3. index.css + FilesPage.tsx: at ≤640px hide the header Density button
   (new `hc-density-btn` class; density lives in Settings) and the ⌘K chip
   (`.hc-kbd-inline`) — header actions drop ~391px → ~206px, search gets
   ~160px at 390px.
4. FilesPage.tsx: `onboardingVisible` const; empty state renders
   `hc-empty is-compact` (padding-top 8px) and suppresses its duplicate
   primary button when onboarding is visible (root, unfiltered only).
5. FilesPage.tsx pageMeta: empty listing + (!totals || totalsUnconfirmed)
   → 'Syncing…' (was an unconditional '0 folders · 0 files · 0 B'); the
   Home stored suffix is not appended while unconfirmed.
- AFTER harness running (7 scenarios × 390/360/411): session proc_55a82b7d2f5c.

## AFTER harness — verified 30 Nov ~19:50 IST (real FilesPage, all widths)
- overflowX=false in ALL 21 scenarios (390/360/411 × home-empty/home-syncing/
  account/files/starred/trash/settings). scrollWidth == innerWidth everywhere;
  the viewport no longer expands (before: innerWidth 405–411 vs 390 layout).
- Account: profile/sync/storage all full-width and stacked at 360 (w344),
  390 (w374), 411 (w395). "Last synced" on one line.
- Header: search field w=0 → 92px (360) / 122px (390) / 171px (411); actions
  391px → 218px (Density + ⌘K hidden); all controls fit, right edge = the
  content edge. Profile button restored: 28×28 visible (was 0×0 — the 640px
  `.hc-avatar { display: none; }` hid the only profile-menu entry point on
  phones; removed, + regression pin).
- Tab bar: all 5 tabs fully visible at 360 (Account 288–360), 390 (312–390),
  411 (329–411). FAB fully visible, 18px from the right edge at every width
  (360: 292–342; 390: 322–372; 411: 343–393).
- Home: onboarding + compact empty state (h 315→207), exactly ONE "Upload your
  first file" button. Syncing meta reads 'Syncing…' at all widths; settled
  empty still honestly reads '0 folders · 0 files · 0 B'; account reads
  '1 file · 1.70 MB stored'. Settings dialog fits at all widths.
- Screenshots: ~/workspace/hcloud-responsive-evidence/shots/ (41 PNGs);
  measurements: ~/workspace/hcloud-responsive-evidence/results/ (35 JSONs).
  Probe files (probe.html, vite.config.probe.ts, src/probe/,
  src/probe-mount.tsx, .probe/) deleted before the build; probe server stopped.

## Audit extra (found by the harness, fixed in this round)
- Header profile button invisible on phones (pre-existing, not a regression):
  the 640px `.hc-avatar { display: none; }` hid the only `.hc-avatar` in the
  app — the HeaderProfileMenu button. Removed; +15th test pin.

## Verify failure + fix (30 Nov ~20:00 IST)
- Full `npm run verify` failed on ONE pre-existing test:
  `desktopSyncCardLayout.test.ts` — its `mediaBlock` helper reads the FIRST
  `@media (max-width: 900px)` block and asserts it contains
  `.hc-account-desktop-sync` + `span 12`. Moving the override to a later
  block broke it. Per repo rules the test was NOT weakened.
- Fix: the stacking rule is back in the FIRST 900px block, but with a
  higher-specificity selector (`.hc-account` ancestor, 0,2,0) so it beats the
  base `span 7/5` (0,1,0) regardless of source order. The separate later
  900px block was removed. Storage rows keep the source-order fix (no test
  pins their location). My pin was updated to assert the specificity mechanism.
- Focused harness re-check (after3, 390px, real FilesPage): computed
  `gridColumn` = "span 12" for Profile and Sync; storage rows a single 340px
  track; overflowX=false; profile avatar "H" now visible in the header;
  screenshot after3-390-account.png in the evidence dir.

## Build v1.2.1 — DONE 30 Nov ~20:15 IST
- `npm run verify` PASS (8 steps, exit 0). Vitest 1790 passed in 113 files
  (1775 baseline + 15 new androidResponsive tests; desktopSyncCardLayout 9/9).
- `npm run build` (dist 20:08, fixes present) + `npx cap sync android` (6 plugins)
  + `./gradlew assembleDebug` VERSION_NAME=1.2.1 — BUILD SUCCESSFUL in 2m 36s.
- APK: ~/workspace/hcloud-installers/HCloud-Android-v1.2.1.apk, 7,334,908 B,
  sha256 a7cca99bc22a5a3748cbb6008d0b2e06f107be26cf2220de980167d6259d19f1.
  aapt: com.hcloud.app, versionName 1.2.1, versionCode 1, minSdk 24, targetSdk 36.
- Bundled dist verified inside the APK (assets/public/): hc-density-btn,
  hc-empty is-compact, Syncing…, `.hc-account .hc-account-profile` span-12,
  `.hc-topbar{...top:env(safe-area-inset-top)...}`, `.hc-empty.is-compact{padding-top:8px}`.
- SIGNING — MISMATCH vs v1.2 (expected, keystore was wiped): v1.2.1 cert
  SHA-256 6573f58a9d92971ced7ba3c930e1ae30d8ea5099e97961fd1d7ae0d65e446019
  (keytool confirms /root/.android/debug.keystore, created 29 Nov 20:11 UTC)
  vs v1.2 cert c42c7dbeee59…. The user MUST uninstall v1.2 first, then install
  v1.2.1 and sign in again. Keystore backed up to
  ~/workspace/hcloud-installers/android-debug.keystore.v1.2.1 AND copied to
  /home/hatch/.android/debug.keystore (so the next build reuses it whichever
  HOME it runs with). Lesson recorded in ~/AGENTS.md.
- UPLOAD WITHHELD per the task's stop rule (key mismatch): the APK is in
  ~/workspace/hcloud-installers/ but NOT uploaded. Parent/user decide whether
  to ship it (uninstall v1.2 first) or wait for a release keystore.
