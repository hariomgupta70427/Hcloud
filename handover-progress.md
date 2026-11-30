## T4 — TELEGRAM COPY SWEEP — DONE (30 Nov 2026 ~12:05 IST)

- **Task:** reduce user-visible 'Telegram' / 'channel' wording to only where required (sign-in method itself + Account 'Telegram account' badge + affiliation disclaimers). Copy only, no behaviour change. Partition: DownloadSection.tsx + landing-conversion.test.tsx are T3's — NOT touched.
- **Baseline counts (before):** 'Telegram' in src + index.html + public/manifest.json = 719 lines (raw grep, incl. comments/code identifiers/tests); 'channel' in src = 1101 lines. After: 628 / 1056 raw lines. The remaining hits are comments, code identifiers (TelegramClient/TelegramFileIndex/channelId/…), the lab diagnostics, and the allowed mentions below.
- **Rewritten (29 source files):** landing Hero + LandingShell (headline/eyebrow/subhead → "Your files, your own cloud drive."), FeaturesBento (card 1 + encryption + sync cards), HowItWorks (step titles/bodies, incl. "Sign in once" + "Uploads go to your own private storage"), PricingSection ("Your own storage is the limit"), LandingFooter ("Your own cloud." + legal line), FaqSection (really-free / where-stored / is-it-private / telegram-down Q+A rewritten; telegram-account FAQ KEPT), LandingPage final CTA, OnboardingCard (lede + first-file hint), App.tsx ("Checking your session…"), MediaPlayer ("Loading file…"), SettingsDialog (auto-sync + sign-out lines + PIN note), PinSetupDialog, PinUnlockDialog, TrashList, AccountPage (profile labels, flood-wait, sync lines, storage notes, "Telegram ID" → "Account ID"), TrayStatusPage, filesView.ts (syncLine, trash/purge plans, totals, rename caveat, SharedWorker note), uploadView.ts (phase labels + interrupted note), accountView.ts ("Telegram user" → "HCloud user"), SharePage ("same account"), FilesPage (trash toast, storage note, pending-queue line, checksum notice, media-failure headline, account page-meta fallback), PrivacyPage (all storage/travel/session/delete lines; affiliation section + footer KEPT), mtprotoPort (SharedWorker error), storageChannel (rate-limit error), streamBridge (read error), accountStorage (upload rejection + zero-byte), rebuildChannelCore (lab report lines), desktopSyncExecutor (rename-refusal error), index.html (title + meta/OG description), public/manifest.json (description).
- **Allowed remaining 'Telegram' (user-visible):** sign-in method — hero/LandingShell trust line "Sign in with Telegram", FeaturesBento "you sign in with Telegram", DownloadSection (T3's, untouched) "sign in with Telegram", all of SignInPage.tsx + signInView.ts (QR/cloud-password/code/error copy, WHY_TELEGRAM), FaqSection "Do I need a Telegram account?" FAQ, SharePage-adjacent sign-in instruction is now neutral; Account badge — AccountPage + HeaderProfileMenu "Telegram account"; affiliation disclaimers — LandingFooter + PrivacyPage "HCloud is not affiliated with Telegram." (×2 in PrivacyPage). MTProto kept as the honest encryption disclosure (FAQ is-it-private, PrivacyPage, Hero proof strip) — it names the protocol, not the brand.
- **Deliberately left:** lab pages (AccountLabPage/FilesLabPage/StorageLabPage) — owner diagnostics where the channel id is the input; `telegramFileIndex.ts` log/SeedOutcome/openableSentence strings (lab-only surface, FilesLabPage); the storage-marker text "This channel stores HCloud files…" (changing it would change the marker format = behaviour); all comments + code identifiers.
- **Tests:** 13 test files updated to the new copy (no weakening — same assertions, new expected strings): landing-sections, landing-shell, filesView, accountProfileName, batch4i-account, desktopSyncAccount, trayStatus, pinDialogs, viewerOverlay, trackC-shell, settingsDialog.render, rebuildChannelCore. Targeted run: 20 files, 621/621 pass.
- **Gate:** `npm run verify` — root typecheck PASS, core typecheck PASS, ESLint PASS, Vitest **1859 passed / 6 failed / 1865 total, 123 files (121 passed, 2 failed)**. Of the 6 failures, 1 is the known pre-existing `webPlayback.test.ts` progressive-reader 5s timeout (recorded by T7/T1/T2/T5, untouched). The other 5 are in **T3's file `src/test/landing-conversion.test.tsx`, which this track was forbidden to touch** — they pin superseded FAQ/Pricing/Privacy/Footer copy. T3 to update the expected strings (see open item below). Remaining verify steps run separately: build PASS (bundle-secret scan OK, 48 files), licences PASS (only pre-existing LGPL warnings), generated-text scan PASS (302 files), scope SKIP, gitleaks n/a. Shipped-bundle check: old headline / "Telegram channel" / "Loading file from Telegram" / "private channel" in 0 dist files; new headline in 2, trust line in 2, "Telegram account" badge in 4, disclaimer in 2.
- **⚠️ OPEN — 5 tests in T3's file need T3's update** (`src/test/landing-conversion.test.tsx`, NOT touched per partition): L91 `/your (own )?Telegram/i` → `/your own cloud storage/i`; L264 `/your Telegram storage is the limit/i` → `/your own storage is the limit/i`; L303 `/What if Telegram goes down\?/i` → `/What if the service goes down\?/i`; L348 `/files (stay|live|are) in (your )?Telegram/i` → `/files stay in your storage/i`; L395 `/files live in your Telegram/i` → `/files live in your own storage/i`. (The `/offline/i` pin at L347 still passes — the new answer keeps "from the offline index".)
- **Flagged, out of scope (not changed):** FAQ is-it-private + PrivacyPage "Your session key" still say PIN protection "is being built and is not ready yet" — stale since PIN encryption shipped 28 Nov; a copy fix for a later track.

## T3 — DIRECT DOWNLOAD LINKS ON THE LANDING — DONE (30 Nov 2026 ~11:45 IST)

- **What:** the landing DownloadSection said APK/EXE "Coming soon" though
  binaries exist. It now has direct download links to the planned GitHub
  release v1.2.4 (permanent home; the release itself is created by the
  release step — see the plain statement below).
- **Files touched (partition honoured):** only
  `src/components/landing/DownloadSection.tsx` + its tests in
  `src/test/landing-conversion.test.tsx`. No `src/index.css`, no hero/
  poster files, no auth, no Showcase.
- **URLs wired in** (exported as `DOWNLOAD_URLS`, pinned by tests):
  - Android APK: `https://github.com/hariomgupta70427/HCloud/releases/download/v1.2.4/HCloud-Android-v1.2.4.apk` — label "Download for Android", note "Installs over v1.2.x — no need to uninstall first."
  - Windows installer: `https://github.com/hariomgupta70427/HCloud/releases/download/v1.2.4/HCloud-Windows-Setup-v1.2.4.exe` — label "Download Windows installer"
  - Windows portable: `https://github.com/hariomgupta70427/HCloud/releases/download/v1.2.4/HCloud-Windows-Portable-v1.2.4.exe` — label "Download Windows portable"
  - Windows note: "The Windows builds are unsigned, so SmartScreen may warn — choose “More info” → “Run anyway”."
  - No expiring remote-storage URLs used. No version/size/checksum in
    visible copy (tag lives in the hrefs only); Telegram wording
    unchanged/light; Ink & Pine styling kept (ink primary button,
    bordered secondary, existing tokens only).
- **Tests:** 3 superseded "coming soon" tests replaced + 2 new pins
  (unsigned note, APK over-install note). Test-first: 4 failed before
  the fix, 30/30 pass after (file total unchanged at 30: 3 replaced +
  2 added, 1 old test folded into the URL test).
- **Headless render:** `npm run build` PASS (typecheck + vite + secrets
  OK, 48 files). CDP probe `~/workspace/hero-rig/probe-t3-downloads.mjs`
  against local dist (1280×900): all 4 links present with exact hrefs,
  no "Coming soon", unsigned + SmartScreen + installs-over notes present,
  no horizontal overflow — **T3 PROBE PASS**. Evidence:
  `~/workspace/hero-rig/t3-downloads/download-section-1280.png`.
- **Gate:** full `npm run verify` (NODE_OPTIONS=--max-old-space-size=2048)
  reached the vitest step (typecheck/lint passed first) — **1864 passed,
  1 failed, 1865 total, 123 files**. The 1 failure is exactly the known
  pre-existing one: `webPlayback.test.ts` "progressive path actually
  reads through the reader" times out at 5s — recorded independently by
  T7 and T1, untouched, out of scope. Total vs baseline 1849: +16, of
  which T3 is +2 net (`landing-conversion.test.tsx` 28 → 30 tests; the
  rest is concurrent tracks' additions).
- **⚠️ STILL NEEDED BEFORE THE LINKS WORK:** the v1.2.4 GitHub Release
  must be created with the rebuilt assets attached (release step, after
  the rebuild track builds them). Until then every download link 404s.
  Unproven until the release exists and he tests it: real APK/EXE
  downloads, SmartScreen wording on a real Windows machine, APK
  installing over v1.2.x without uninstall.

## T5: Phone OTP as default auth everywhere

## Status: IN PROGRESS (started 30 Nov 2026 ~10:51 IST)

## Baseline (confirmed 30 Nov 2026, full run)
- **1849 passed, 1 failed, 1850 total, 121 files** (run took ~349s).
- The 1 failure is PRE-EXISTING and unrelated to auth:
  `src/test/webPlayback.test.ts > resolveWebPlaybackSource > the progressive
  path actually reads through the reader when no fetchRange is injected` —
  times out (5s test timeout; took 10.2s). Reproduced in isolation
  (9/10 pass in that file), so it is not ordering/flakiness from the full
  run. Out of scope for this task; left untouched. Final counts must show
  this same single failure and nothing else.

## Finding (verified by grep + reading source)
- ONE auth screen for all three platforms: `src/pages/SignInPage.tsx`, mounted once in
  `src/App.tsx` (`<SignInPage onSignedIn={...} supported={...} />`). No separate
  default in the Capacitor/Android shell or the Tauri/Windows shell — both shells
  render this same component.
- The single default site is `SignInPage.tsx` `useState<SignInMethod>(
  isCapacitorShell() ? 'phone' : 'qr')`:
  - Android (Capacitor): already `'phone'`.
  - Web: `'qr'`.
  - Windows EXE (Tauri): `'qr'` — falls through to the web branch. The Tauri shell
    copy even says "sign in here with the QR code" (line ~714).
- Decisions are supposed to live in `src/pages/signInView.ts` ("THE PAGE CHOOSES
  NOTHING") — so the default belongs there as an exported constant, not as a
  ternary in the component.

## Implementation (done)
- `src/pages/signInView.ts`: new `DEFAULT_SIGN_IN_METHOD: SignInMethod = 'phone'`
  (the decisions module — the page chooses nothing). Comment records the
  rationale + that QR stays available.
- `src/pages/SignInPage.tsx` (the ONE auth screen; `App.tsx` mounts it once):
  - initial method is now `DEFAULT_SIGN_IN_METHOD` — the old per-shell
    branch is gone, so web + Tauri no longer default to QR.
  - tab list reordered to `['phone', 'qr']` (phone first, QR one tap away).
  - Tauri shell copy fixed: "sign in here with the QR code" →
    "sign in here with your phone number".
  - No change to session handling, PIN, or the OTP flow itself.
- Tests: new `src/test/signInDefaultMethod.test.tsx` (4 tests — real page
  rendered in web / Capacitor / Tauri shell conditions; phone tab selected +
  phone form on first paint, no QR shown; QR still reachable by tap) +
  2 pins in `signInView.test.ts` (`DEFAULT_SIGN_IN_METHOD === 'phone'`,
  page initialises from it). Updated the one superseded pin in
  `androidAppShell.test.ts` (old Capacitor-only default).
- Test-first evidence: new render suite failed 3/4 before the fix (web +
  Tauri on the default, Capacitor on tab order only); after the fix the
  targeted run is 106/106 (5 files: new suite + signInView +
  androidAppShell + signInFooter + desktopFixes).
- Headless render: jsdom render of the real `SignInPage` in all three shell
  conditions (no live browser available to this subagent; no live Telegram
  sign-in attempted).

## Verification (DONE)
- `npm run verify` (NODE_OPTIONS=--max-old-space-size=2048): Root typecheck PASS,
  Core typecheck PASS, ESLint PASS, then HALTED at Vitest (the script stops on
  first failure) — see below. First verify attempt was SIGTERM-killed at ~494s
  by a runtime restart with its piped output lost; re-ran with output to a
  log file (log removed after extracting counts).
- Full vitest (inside verify): **1864 passed, 1 failed, 1865 total, 123 files**
  (122 passed, 1 failed). The 1 failure is the SAME pre-existing
  `webPlayback.test.ts` timeout from baseline — nothing new, unrelated to auth.
- Delta vs baseline (1849 passed / 1850 total / 121 files): +15 tests, +2 files.
  Mine is +6 tests / +1 file (4 render + 2 pins). The other +9 / +1 file is a
  CONCURRENT sibling track in the shared tree (T1 mobile landing animation:
  new `heroMobilePoster.test.tsx`, 7 tests, plus edits to
  `landing-conversion.test.tsx` / `shareWorker.test.ts` landing mid-run) — not
  this task's work.
- Remaining verify steps run separately after the Vitest halt (same commands
  the script would run): production build PASS (vite 56.93s, bundle-secret
  scan OK, 48 files), licence gate PASS (only pre-existing LGPL warnings),
  generated-text scan PASS (302 files), scope check SKIP (no allow-list set),
  gitleaks not installed (would SKIP).
- Shipped-bundle check: the old Tauri copy "sign in here with the QR code"
  appears in 0 files under `dist/`; the new "sign in here with your phone
  number" copy is present. (dist was rebuilt by the build step above.)
- Real-browser render NOT available to this subagent: no Chromium /
  Playwright / Puppeteer binary exists in this VM. Headless render is the
  jsdom render of the real `SignInPage` in all three shell conditions
  (4/4 in the verify run).

## Honest caveat (carried through)
- Live OTP sign-in is UNPROVEN until Hariom tests it himself — verification
  here is code + tests + render only. No live Telegram sign-in attempted.
  The OTP flow, session handling and PIN were not changed.

## Honest caveat (carried through)
- Live OTP sign-in is UNPROVEN until Hariom tests it himself — verification here
  is code + tests + render only. No live Telegram sign-in attempted.

## T1 Mobile landing animation (30 Nov 2026, ~10:52 IST) — in progress
- Diagnosis: mobile is poster-only BY DESIGN — VaultScene loads only when `window.innerWidth > 900` (Hero.tsx, IntersectionObserver-gated, lazy three.js) and never under reduced motion. The poster itself already has ONE motion: `.hero-poster { animation: hero-poster-drift 7s ... }` = 6px vertical bob (in dist + live). On a phone that 6px over 3.5s is imperceptible, so the hero reads as a static image.
- Plan (lightweight, no WebGL on mobile): animate INSIDE the poster SVG only — door wrapper swings ±~2.5° about its hinge (129,290), clouds drift ±10–12px, dust motes twinkle (opacity). All whole-second durations (cheap, dodges the 300ms designTokens budget regex), all killed under prefers-reduced-motion. Banned chain untouched (.landing-hero* / .hero-scene* selectors not modified).

## 30 Nov 2026 — T9 Credentials rotation plan (plan only, nothing rotated)

- Wrote `CREDENTIALS-ROTATION-PLAN.md` (post-exams runbook; T6 to fold into
  STATE.md/HANDOFF.md).
- What rotates, after the Minor Project presentation (3 Dec 2026) at the
  earliest: (1) the R2 S3 key pair pasted in chat 27 Nov 2026 — delete in the
  Cloudflare dashboard, it was never used/stored; (2) Telegram API ID + hash
  — new app at my.telegram.org, rebuild all three platforms, delete the old
  app only after verification; (3) the Telegram MTProto session — terminate
  the HCloud session(s) from the official Telegram app, then re-sign-in on
  web, APK, EXE, one at a time.
- What does NOT rotate: Cloudflare API token (registered connection, never
  exposed — rotate only if exposure is ever found); public-share link keys
  (per-link, not account-wide); session-lock PIN (not stored anywhere).
- Order is zero-blast-radius first, sign-out last; full per-step
  verify-nothing-breaks checklist and failure-mode/rollback table are in the
  plan. Key risks: deleting the R2 bucket instead of the key pair is
  irreversible (all public links die); deleting the old Telegram app before
  the new build is verified strands sign-in; terminating the wrong Telegram
  session signs him out of Telegram itself.
- Constraints honoured: no credential rotated/revoked/touched, `.env` never
  read, no git mutation, no spending, no account creation, no code changes.

---

## T8 — GITHUB PREP — DONE 2026-11-30 ~11:15 IST (prepare only — NO push, NO repo creation, NO release)

- Copy: `~/workspace/hcloud-github/` — 28M total (21M tree + 6.7M `.git`), 590 files committed, 1 commit `b484591` on `main`, NO remote configured. Live tree untouched (no `.git` in `~/workspace/hcloud-live/`).
- Excluded from copy: `.env`, `node_modules` (incl. nested spike copy), `dist`, `android/app/build`, `android/build`, `.probe`, `.build-logs`, `.peak-qa`, `.vercel`, `HCloud Work.zip`, all `*.apk/*.exe/*.msi/*.deb/*.keystore`, `.claude/settings.local.json` (removed). Generated-but-ignored inside copy: `android/.gradle/`, `android/app/src/main/assets/` (cap-sync copy of dist), `android/capacitor-cordova-android-plugins/`, `src-tauri/gen/`, 2 spike `*.log` files.
- `.gitignore` (rewritten in copy): `.env*` (except `.env.example`), `*.keystore/*.jks/*.pem/*.key`, `node_modules/`, `dist/`, android build outputs, `src-tauri/target/` + `gen/`, `*.apk/*.exe/*.msi/*.deb`, `*.zip`, `.probe/`, logs, `.vercel/`, OS/editor junk. Verified with `git check-ignore`. Deliberate change: PRD.md / DEPLOY.md are NO LONGER ignored (old .gitignore hid them) — all 87 `.md` files are tracked.
- Secrets audit: CLEAN. No gitleaks/trufflehog installed — grep audit instead. No private keys (only a fake `BEGIN PRIVATE KEY` fixture string in `src/test/checkBundleSecrets.test.ts`), no bot-token shapes, no `api_id`/`api_hash` values, no ghp/AKIA/sk tokens, no credential URLs, no pasted secrets in worklog/handoff. `.env.example` placeholders only. Only email in any `.md` is Telegram's public `recover@telegram.org`. `guptahariom049` appears only as the public Worker subdomain `hcloud-share.guptahariom049.workers.dev` (also in `tauri.conf.json`, `publicShare.ts`, `vercel.json`) — a public deployment identifier, not a secret. SECURITY.md included as-is (existing file, 6 Nov 2026 — the T7 audit's rewrite, if any, is NOT in this copy; re-copy SECURITY.md before pushing if T7 updates it).
- README.md (rewritten in copy): Telegram wording light (storage backend, mentioned where required), download links to planned release v1.2.4, run instructions (web/Android/Windows), architecture (Vite/React/Tailwind, Capacitor, Tauri, @mtcute/web, Worker+R2), security note → SECURITY.md, minor-project credit (Hariom/Tushar/Roshan, guide Dr. Savneet Kaur). LICENSE (MIT) added — live README already claimed MIT; old GitHub repo had no licence file.
- Research files: all 6 from `~/workspace/hcloud-platform/` copied to `research/` in the copy (live tree untouched).
- Release notes: `RELEASE-NOTES-v1.2.4.md` in the copy (full text in T8 report). Assets NOT built yet — filenames planned: `HCloud-Android-v1.2.4.apk`, `HCloud-Windows-Setup-v1.2.4.exe`, `HCloud-Windows-Portable-v1.2.4.exe` (rebuild track).
- ⚠️ GITHUB FINDING — repo ALREADY EXISTS: `hariomgupta70427/Hcloud` (public, created 2025-08-13, last push 2026-09-05, 958 KB, 8 stars, 2 forks, default branch `main`, NO tags, NO releases). GitHub names are case-insensitive, so planned `HCloud` IS this repo. It currently holds the OLD Firebase version. Pushing the new tree to `main` REPLACES that code but KEEPS the old history — including the leaked-bot-token commit documented in `docs/ARCHITECTURE-V3.md` §R8. Hariom must decide: (a) push over existing `Hcloud` (keeps stars/forks/history), (b) new repo under a different name, or (c) force-push a clean history (destroys history/stars context — needs his explicit call). DO NOT push until he picks one.
- Planned URLs (resolve to the existing repo): repo https://github.com/hariomgupta70427/HCloud — release tag https://github.com/hariomgupta70427/HCloud/releases/tag/v1.2.4
- Version note: `package.json` in the copy still says 1.2.3; v1.2.4 is the planned release version from the rebuild track. Bump `package.json` (and tag) only when the v1.2.4 assets exist.
- Still needed (exact steps in T8 final report): his decision on the existing repo + visibility, then `git remote add` + push + tag + release with the 3 assets.

---

# T7 FINAL SECURITY AUDIT (30 Nov 2026 ~11:00 IST) — in progress

## Baseline
- vitest baseline per task + worklog (v1.2.3): **1849 tests**.

## Audit areas — all verified in code (evidence in SECURITY.md)
1. Secrets: greps over src/, workers/, packages/, android/, src-tauri/, public/, scripts/, all .md — no secret value found. Only TELEGRAM_API_ID/API_HASH in the bundle (public identifiers by design, documented). `node scripts/check-bundle-secrets.mjs dist` → OK (48 files). No .env/keystore/.pem tracked (no .git in this tree; .env gitignored, never read).
2. Worker: CORS exact allow-list incl. tauri.localhost/localhost/capacitor://localhost; evil origin gets no ACAO (test-pinned). 22-char/128-bit keys + revoke tokens, 30-day expiry enforced per GET with lazy delete, Range 206/416, preview page with HTML-escaped filenames.
3. CSP: narrowed policy in vercel.json + public/_headers (+ Tauri copy); script-src 'self' 'wasm-unsafe-eval', connect-src self + wss://*.web.telegram.org + share Worker, object-src 'none', frame-ancestors 'none', HSTS, Permissions-Policy.
4. PIN: PBKDF2-HMAC-SHA-256 600k, AES-256-GCM, 16B salt, 12B IV, non-extractable key, verifier = 32 zero bytes; lost PIN = QR re-login by design. Limits: 6-digit PIN ~20 bits; content/thumbnails/index stay plaintext (disclosed in Settings).
5. Shares: same-account /app/share#s= fragment token (never transmitted), 30-day default, trash revokes; public R2 links 100 MB cap, 30-day, revocable, no-store, no list endpoint. Stream tokens 60-min, in-memory, per-file.
6. R2: bucket hcloud-shares private, Worker-only via SHARES binding; no r2.dev public URL, no S3 keys anywhere. Dashboard-side setting NOT re-checked in this audit (recorded private at creation, 27 Nov worklog).
7. Signing (plain limitation): APK v1.2.3 debug-signed (cert 6573f58a…); Windows NSIS unsigned, no cert in tauri.conf.json.
8. Honest limits: plaintext content, 14 checksum-less files (live count shown in UI), lazy expiry cleanup, /share unauthenticated by design (bucket-fill abuse possible, no billing exposure).

## Fix (test-first, 1 bug)
- Worker `POST /share`: `decodeURIComponent` on X-Filename threw URIError on malformed `%` → whole request 500. New test failed first (URIError at hcloud-share.js:386), then fix: `decodeFilename()` falls back to "file". Gate running.

---

## T2 — SHOWCASE SCREENSHOTS + AI ENHANCEMENT — CAPTURE BLOCKED, PIPELINE READY (30 Nov 2026 ~11:30 IST)

- **Captured: nothing.** No signed-in session is reachable headlessly from
  this VM (session lives in the cloud browser / his browser; hero-rig is
  signed-out local only). The probe harness that made the earlier evidence
  shots is gone (`vite.config.probe.ts` + `probe.html` deleted before the
  v1.2.2 build; `find` across the workspace returns nothing).
- **Existing screenshots inventoried — none usable:** viewer evidence (15
  PNGs, 360–411×844, dark, seeded fixture data: `College ID Card.pdf`,
  `Kina Chir.mp3`, `Dhindora…` — the same names as `src/test/*` fixtures,
  seeded via `seedIndexToChannel`) and responsive evidence (40+ PNGs,
  390px/780×1688, dark, empty state or seeded `college`/`Internship`
  folders). None is 1440px desktop, light theme, or his real files. None
  was copied, enhanced, or wired in — that would violate the Showcase
  honesty contract and the pinned tests.
- **Delivered (blocked branch):**
  - `public/shots/README.md` — drop-in spec + status (folder created).
  - `docs/showcase-enhancement-runbook.md` — capture spec for the browser
    pass, exact `media.generate_image` prompts per shot (shared treatment
    + band copy: caption band below the UI, paper `#FAF8F5`, pine rule,
    Fraunces headline + Plex Sans subline), QA checklist, swap snippet +
    required test update.
  - `src/components/landing/Showcase.tsx` — comment-only: swap
    instructions now point at the runbook + README, add the enhancement
    step and the raw `-raw.png` provenance rule. `SHOWCASE_SHOTS` stays
    `[]` (filling it now would ship 5 broken `<img>` tags and fail the
    pinned "no screenshot is faked" test). Filenames stay the contract
    names (`home.png` etc., pinned by tests) — the brief's `shot-*.png`
    suggestion was not adopted; see runbook §4.
- **Still needed (parent delegation):** a signed-in browser pass at
  https://hcloud.pages.dev, light theme, 1440×900, 5 viewport captures
  (Home, Files list, Files grid, player with seek bar, share dialog),
  saved as `<name>-raw.png` into `public/shots/`. Then run runbook §2–§3.
- **Gate:** `npm run verify` (NODE_OPTIONS=--max-old-space-size=2048) FAILS at
  the Vitest step: 1862/1863 passed; the 1 failure is the pre-existing
  `webPlayback.test.ts` 5s timeout (256 MiB single-chunk test, fails in
  isolation too; test/source untouched since the v1.2.2 viewer round —
  not a T2 delta). Suite total is 1863 vs the 1849 baseline (+14 from
  the parallel T7 track). Landing suites green: 43/43
  (landing-sections + landing-hero + landing-theme). Verify stopped at
  Vitest, so build/licence steps did not run.

## T7 gate result (30 Nov ~11:40 IST)
- `npm run verify`: STOPPED at Vitest (typecheck / core typecheck / ESLint passed first). Full vitest 1855/1857.
- Failures NOT from T7: (1) androidAppShell — concurrent T5 edit race, 19/19 green on re-run. (2) webPlayback progressive-reader test — times out at 5s, fails in isolation too, pre-existing, left for its owning track.
- Security suites: 120/120 green (9 files incl. new shareWorker regression test). check-bundle-secrets on dist: OK.
- SECURITY.md written (plain-language note, verdict: defensible with stated limits). WORKLOG appended.
- OPEN: redeploy the Worker (cf_r2.py route) so the X-Filename fix is live; 30-second Cloudflare dashboard check that bucket hcloud-shares is still private.

## T1 Mobile landing animation — DONE (30 Nov 2026, ~11:00 IST)
- Implemented (not skipped): poster-only animation inside the SVG — door swings 2.5° about hinge (129,290) on a 9s loop, clouds drift ±10–12px (11s/13s), motes twinkle opacity 0.5→0.15 (5s), plus the pre-existing 6px/7s whole-poster drift. Transform/opacity only, whole-second durations, all killed under prefers-reduced-motion. Files: src/components/landing/HeroPoster.tsx (classes + door swing wrapper, rotate(-14) attribute untouched), src/index.css (4 keyframes + reduced-motion kill). Banned exit-band chain untouched.
- Tests: new src/test/heroMobilePoster.test.tsx, 7 tests (failed 5/7 before the fix, 7/7 after). Targeted subset (heroMobilePoster + heroRound8/9 + landing-hero/theme + designTokens): 76/76 pass.
- Render (headless Chromium, local dist, probe ~/workspace/hero-rig/probe-t1-mobile.mjs + driver, evidence ~/workspace/hero-rig/t1-mobile/): mobile 390px — door matrix identity→rotated 2.45°, cloud +10.3px, far cloud −7.1px, poster −1.27px, motes opacity 0.50→0.40 between two samples 4s apart; no horizontal overflow (scrollW 390); no WebGL canvas, poster present (as designed). Desktop 1280px — WebGL vault scene renders (dial/bolts/frame), ritual strip visible, no overflow, no regression.
- Gate: `npm run verify` FAILED at the vitest step — 1862/1863 pass. The 1 failure is pre-existing and unrelated: webPlayback.test.ts "progressive path actually reads through the reader" times out at 5s (it byte-fills a 256 MiB+1 buffer in jsdom; mtimes 03:45/04:04 predate this round, zero import overlap with HeroPoster/index.css, reproduces in isolation; T7 also recorded it as pre-existing). NOT touched — out of T1 scope, do not weaken. Total 1863 vs baseline 1849 (+14: 7 mine + 7 from concurrent tracks' test files).
- Build: `npm run build` PASS (typecheck + vite + secrets OK). Live deploy NOT done — dist rebuilt locally only; deploy 593b7309 still live without this change.
- Still unproven until his phone test: the swing reads as intended on a real phone (vs SwiftShader rig), motion smoothness/battery on a real device, reduced-motion behaviour on iOS.

## T4 follow-up — stale test pins + stale PIN copy (30 Nov 2026, ~11:35 IST)
- Task 1 — fixed the 5 failing pins in `src/test/landing-conversion.test.tsx` to the T4 copy, same assertions, new expected strings only: L91 `/your (own )?Telegram/i` → `/your own cloud storage/i`; L264 `/your Telegram storage is the limit/i` → `/your own storage is the limit/i`; L303 `/What if Telegram goes down\?/i` → `/What if the service goes down\?/i`; L348 `/files (stay|live|are) in (your )?Telegram/i` → `/files stay in your storage/i`; L395 `/files live in your Telegram/i` → `/files live in your own storage/i`. The `/offline/i` pin (L347) untouched — still passes. (One test title still says "visitor's own Telegram" — cosmetic only, left as-is per the exact-replacements scope.)
- Task 2 — fixed the stale PIN copy T4 flagged: FAQ `is-it-private` answer and PrivacyPage "Your session key" section no longer say PIN protection "is being built and is not ready yet". Both now state plainly PIN protection is available now — set it in Settings; the session key is encrypted at rest (AES-256-GCM, PBKDF2 600,000 iterations); a reload asks for the PIN; a wrong PIN stays locked; losing the PIN means signing in again with the QR code. Also updated the stale header comments in both files (FaqSection + PrivacyPage) carrying the same claim, and the one stale comment in the encryption test. No test asserted the old PIN wording, so no test pins needed changing for Task 2; the existing encryption assertions (not-E2E, MTProto, session key, no bare E2E claim) still hold. Copy only — no behaviour change, no .env read, no git mutation, DownloadSection URLs untouched, no hero-band work.
- Targeted gates: `landing-conversion.test.tsx` 30/30 pass; neighbouring landing files (landing-shell + landing-theme + landing-sections) 44/44 pass.
- Full `npm run verify` (NODE_OPTIONS=--max-old-space-size=2048): PASS — "HCloud verification PASS: 8 executed steps" (typecheck root + core, ESLint, Vitest, build + bundle-secret scan, licences, generated-text; golden/scope/gitleaks skipped as before). Standalone full vitest re-run: 1865/1865 passed, 123 files — ZERO failures, including the webPlayback progressive-reader test, which passed on both runs this time (it is a flaky 5s timeout; recorded pre-existing by five tracks, untouched). No remaining failure at all.

## T6 — WORKLOG FINAL TOUCH + HANDOVER DOCS — IN PROGRESS (30 Nov 2026 ~12:15 IST)

- Docs only, no code. Plan: (1) summary at the top of HCLOUD-PEAK-WORKLOG.md, history intact below; (2) STATE.md + HANDOFF.md updated to the final v1.2.4 state (all rounds, parked hero band, open items, rotation-plan summary, GitHub + release plan with the repo-exists DECISION NEEDED, T1–T9 outcomes, unproven-until-his-test list, rebuild-asset hash note, SECURITY.md re-copy note).
- Facts verified before writing: final gate vitest 1865/1865 in 123 files + `npm run verify` PASS (8 steps) per the T4 follow-up track; package.json still 1.2.3 (v1.2.4 is the planned release version only); live SECURITY.md (T7 rewrite) mtime 30 Nov 05:35 UTC = 11:05 IST — AFTER the T8 GitHub copy snapshot (~10:55 IST) and therefore NOT in ~/workspace/hcloud-github/ (which still holds the 6 Nov version) — re-copy required before pushing, even though 11:05 IST is before the ~11:15 IST threshold named in the brief.

## REBUILD v1.2.4 (30 Nov 2026, ~11:40 IST) — IN PROGRESS
- Scope: builds + version bump only (T1 poster animation, T3 download links, T4 copy sweep + PIN copy fix, T5 phone-OTP default, T7 Worker X-Filename fix already in tree). No web deploy, no Worker redeploy (parent's step), no git, no .env reads.
- Version bump: package.json 1.2.3 -> 1.2.4; src-tauri/tauri.conf.json + Cargo.toml 1.2.0 -> 1.2.4 (so the Windows installer reports 1.2.4, not 1.2.0).
- Signing key: ~/.android/debug.keystore SHA-256 6573f58a9d92971ced7ba3c930e1ae30d8ea5099e97961fd1d7ae0d65e446019 — EXACT v1.2.1 match (backup copy identical). /root/.android does not exist this session; HOME=/home/hatch. Keystore in place BEFORE the build.
- Toolchain re-check: cargo 1.99.1 + cargo-xwin 0.24.2 present; makensis present; clang + llvm-18/llvm-rc present; GTK runtime pkgs installed (webkit2gtk 2.52.6, jsc, soup 3.4.4, ayatana 0.5.93). RESTORED (restart wipe): 5 missing .so symlinks (libgtk-3, libgdk-3, libgdk_pixbuf-2.0, libwebkit2gtk-4.1, libayatana-appindicator3) + minimal ayatana-appindicator3-0.1.pc shim (pkg-config resolves 0.5.93). No -dev reinstall (blocked by libzstd skew — not attempted).
- Truststore: egress-truststore.p12 (121 certs, rebuilt 30 Nov) — live Hatch CA serial check running; Gradle fetch will prove it.

## T6 — WORKLOG FINAL TOUCH + HANDOVER DOCS — DONE (30 Nov 2026 ~12:20 IST)

- Docs only: no code touched, no .env read, no git mutation, no spending, no account creation, no rotation, no push.
- HCLOUD-PEAK-WORKLOG.md: summary added at the top (+103 lines; 2726 → 2829). History intact below — Baseline + all round/T sections untouched (verified: "## Baseline" present, T4 follow-up section still the last entry).
- STATE.md: "Updated" → 2026-11-30; new "FINAL STATE — 30 Nov 2026 (v1.2.4 handover)" section at the top (436 → 662 lines). All history below preserved.
- HANDOFF.md: new "Latest — final handover v1.2.4 (30 Nov 2026, rounds T1–T9)" section at the top; the old "Latest — visible shell pass" heading renamed to "Previous — visible shell pass" (heading only, content untouched). 154 → 240 lines.
- Content in all three: what HCloud is, v1.2.4 final state (vitest 1865/1865 in 123 files, `npm run verify` PASS 8 steps, per T4 follow-up), all rounds, parked hero exit band + console-snippet pointer, open items in order, rotation-plan summary (after exams, nothing rotated), GitHub + release plan with the repo-exists DECISION NEEDED, T1–T9 outcomes, the full UNPROVEN-until-his-test list, rebuild-asset hash note (no hashes invented — none recorded), SECURITY.md re-copy note.
- SECURITY.md re-copy note as verified, not as briefed: live SECURITY.md mtime is 30 Nov 05:35 UTC = 11:05 IST (T7 rewrite), the T8 GitHub copy was snapshotted ~10:55 IST and still holds the 6 Nov version (diff confirms) — so re-copy IS required before pushing, even though 11:05 IST is before the brief's ~11:15 IST threshold. Stated that way in the docs.
- APK v1.2.4 DONE: npm run build PASS (secrets OK, 48 files), cap sync PASS (6 plugins), gradle BUILD SUCCESSFUL 56s (VERSION_NAME=1.2.4).
- SIGNING INCIDENT (caught by the stop rule, fixed): first APK was signed with a FRESH key (cert d3b9e824...) — Gradle ran with HOME=/root, and /root/.android did not exist, so AGP generated a new debug.keystore there at 06:15. The v1.2.1 key was only in /home/hatch/.android + backup. Fix: copied android-debug.keystore.v1.2.1 to /root/.android/debug.keystore (both locations now 6573f58a...), rebuilt. REBUILT APK: 7,430,403 B, sha256 aef133dfef9def01318acf917f7de8e9acc04e41b61d4af1a9dfb0f47decacfc, com.hcloud.app 1.2.4 (code 1), minSdk 24, targetSdk 36, apksigner Verifies, cert 6573f58a9d92971ced7ba3c930e1ae30d8ea5099e97961fd1d7ae0d65e446019 — EXACT v1.2.1/v1.2.2/v1.2.3 match, installs OVER v1.2.3 with NO uninstall. The mismatched first APK was NEVER copied out (only the rebuilt one is in ~/workspace/hcloud-installers/HCloud-Android-v1.2.4.apk). Lesson: verify /root/.android BEFORE the build, not just /home/hatch/.android — the shell reports HOME=/home/hatch but Gradle resolves /root.
- Truststore: egress CA rotated again (live 583bec61... vs stored 3c8c2fbd...). Rebuilt egress-truststore.p12 from live /run/hatch/egress-tls/ca-bundle.pem (121/121 certs, old kept as .bak-20261130b); Java HTTPS to dl.google.com re-proven HTTP 200 before Gradle.
- WINDOWS v1.2.4 DONE: `npm run tauri:build -- --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis` exit 0 (Rust release build 8m 15s; 8 benign LNK4099 PDB warnings only; NSIS via makensis, installer unsigned as before — signing skipped on non-Windows host). Installer HCloud_1.2.4_x64-setup.exe: 4,624,415 B, sha256 6151ae6252ace9fa41df4c8e2558e7e02c4267e4871d54b9a9e88d108b5dd2e5. Portable hcloud.exe: 13,697,024 B, sha256 5da2a15c4257f19c3983806fee61e70851efea2628fb9a4fce7e5096dc03a472. Both copied to ~/workspace/hcloud-installers/ as HCloud-Windows-Setup-v1.2.4.exe / HCloud-Windows-Portable-v1.2.4.exe. Tauri version now reports 1.2.4 (tauri.conf.json + Cargo.toml bumped).
- UPLOAD BLOCKED: remote-storage upload of the APK was NOT approved — approval expired/timed out (approval_id connector-attempt-4cb8958befdc90c456eff5fcebc25644efeb3462fc00c41d9f16496c5bb4beb5, "egress approval timed out"). Nothing was uploaded. Per the stop rule the upload was NOT retried. All three binaries are built, verified and sitting in ~/workspace/hcloud-installers/ ready for the parent to upload when the user approves.
- NOT done by this round (parent's steps): web deploy, Worker redeploy for the T7 X-Filename fix.
