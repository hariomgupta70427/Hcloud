# HCloud three-platform program — Build Plan

**Date:** 27 November 2026. **Status:** plan only — nothing has been built. Building starts after Hariom reacts to this plan.
**Evidence:** `RESEARCH.md` in this folder (same date). Every recommendation below points at the research behind it; nothing here is asserted without a source there.

---

## In plain language — what this is

Today HCloud is a website. The goal is to make it one product you can reach three ways — in the browser, as an Android app, and as a Windows app — all from one beautiful landing page that is the front door.

The trick that makes this affordable is that **the same app is reused everywhere**. The website you already have *becomes* the Android app (wrapped in a thin native shell) and *becomes* the Windows app (same web code inside a desktop window). Only the truly native parts are built per platform: the Android app needs a way to stream video inside a phone's web view, and the Windows app needs a small engine that watches a folder and syncs it in the background. Everything else — the design, the file list, the player, the sharing — is written once.

The order matters more than the speed. Before building anything, we run three half-day tests that can change the plan (Phase 0). Then the landing page, then Android, then Windows, then the features that make HCloud different from Drive and Dropbox. The "most premium app imaginable" version of mobile is real, but it is a second-phase decision, not the first build — the research is honest about why, and the plan keeps that door open.

**What it costs:** $0, except for the four decisions in §5 that only Hariom can make (Play Store's $25, Spline's watermark, code signing, open-source-or-not). Nothing in this plan spends money without his say-so.

---

## Recommended decisions

| # | Decision | Recommendation | Why (one line) | Research |
|---|---|---|---|---|
| D1 | Mobile stack | **Capacitor 8.6** (stay on 8.6.x for v1; move to 9 after it goes stable) | Only option that reuses the whole app and its engine untouched; weeks, not months | RESEARCH §1 |
| D2 | Mobile animation ceiling | Accept "good, not premium" for v1; keep Flutter + `mtflute` as a tracked Phase-5 spike | Capacitor cannot do 120 Hz gesture-native feel; Flutter can, but costs a full rewrite and a re-login for users | RESEARCH §1.4–1.5 |
| D3 | Desktop stack | **Tauri 2.12.7** (pin ≥2.12.7) | 7 MB installer vs 269 MB for Electron; plugin set covers tray/autostart/updater | RESEARCH §2.1 |
| D4 | Desktop streaming | **Native Rust Range seam**, not the Service Worker | SW support in WebView2 on Tauri's custom scheme is unverified; the native seam works regardless | RESEARCH §2.2 |
| D5 | Desktop sync core | Rust: `notify` watcher + SQLite state DB + channel oplog; **Mirror + selective sync in v1, Cloud Files placeholders (VFS) in v2** | The incumbents' architecture, adapted to a chat log as the source of truth | RESEARCH §2.6 |
| D6 | Auth across devices | **One sign-in per device** (web, desktop and mobile each sign in separately with QR; keys encrypted per device) | Sharing one session between two live processes risks `AUTH_KEY_DUPLICATED` and a killed session | RESEARCH §2.7 |
| D7 | Conflicts | **Never silently overwrite** — loser's version becomes a named "conflicted copy", both kept | This is what Dropbox/OneDrive/Nextcloud all do; it is the only scheme that can't lose data | RESEARCH §2.6 |
| D8 | Landing page | Root `/` becomes the landing page; app stays at `/app` | Reverses the 2026-11-07 "no landing page" decision — needs his explicit confirmation | RESEARCH §3.6, §5.2 |
| D9 | Landing 3D | **Spline only on desktop, lazy-loaded, with a static poster on mobile** — and only if the watermark question is settled (Hobby $12/mo) or the scene is rebuilt in Three.js | Free-tier watermark on a premium page is fatal; runtime is ~561 KB gzipped before the scene | RESEARCH §3.1 |
| D10 | Landing components | **~8 named components max** (see §2 below), one animation engine (Motion), one easing, one accent | More than that and the page becomes a demo reel — the exact look he already rejected | RESEARCH §3.2–3.6 |
| D11 | Windows distribution | **GitHub Releases first → winget → Microsoft Store MSIX as the primary public channel** | Store registration is free and Microsoft re-signs the MSIX — no certificate to buy, no SmartScreen warning | RESEARCH §2.8 |
| D12 | Android distribution | **Sideloaded APK from the landing page / GitHub Releases first**; Play Store only if he approves the $25 developer fee | $0 now; Play needs the fee + a 14-day closed test with ≥12 testers | RESEARCH §1.6 |

---

## 1. Phase 0 — Gates and spikes (do this first; ~1 week of elapsed work)

Nothing in Phase 1–3 is safe to start until these pass. Each is a small test with a written result; a fail changes the plan instead of being worked around silently.

| Spike | What it proves | Pass means | If it fails |
|---|---|---|---|
| S0 | **Session encryption at rest** (audit Critical #1): PIN-derived encryption of the mtcute session | A stolen device copy can't hand over the Telegram session | Do not ship installable apps until this is built — it is the gate for mobile/desktop, not a nice-to-have |
| S1 | **Android streaming spike** (half a day, real Android device, not an emulator): Capacitor 8.6 shell; does the Service Worker Range path work with `resolveServiceWorkerRequests` and does the bridge survive? Does the app work with a dedicated-Worker fallback where SharedWorker is absent? | Capacitor is confirmed; build proceeds | Don't jump stacks — replace the SW with a native local-HTTP range server inside the Capacitor shell. Only if that also fails, spike Flutter + `mtflute` (login → list channel history → 1 GB upload/download with ranges) |
| S2 | **Tauri streaming prototype** (half a day): minimal Tauri 2.12 app, `useHttpsScheme: true`; does `navigator.serviceWorker.register()` succeed and does a `fetch` event fire for a same-origin Range request? | SW can stay as a fallback | Design already assumes the Rust Range seam (§2.2) — no plan change, just confirmation |
| S3 | **mtcute-in-Tauri spike**: MTProto layer runs in the Tauri WebView, Rust sync core talks to it over Tauri IPC/events; a folder upload + download round-trips through the channel | Desktop sync engine has a working MTProto path | Spike TDLib behind a Rust FFI in parallel; do **not** start porting MTProto to Rust |
| S4 | **mtflute evaluation** (desktop research, no build): read the library's upload/history paths, check its issue tracker and last commit date | A go/no-go note for the Phase-5 premium-mobile decision | Flutter stays a "maybe later" — Capacitor remains the only mobile path |

**Exit criteria for Phase 0:** S0 built; S1–S3 have written pass/fail results; S4 has a dated note. If S1 fails, the plan is re-discussed with Hariom before a single platform is built.

---

## 2. Phase 1 — Landing page (the front door)

**Goal:** `https://hcloud.pages.dev/` becomes the landing page; the app stays at `/app`. One page, one accent (pine green), one easing, one type system — Ink & Pine throughout.

**Routing (the structural change):** today `App.tsx` redirects `/` → `/app` and sends unknown paths to `/app` (a 2026-11-07 owner decision: "no landing page"). Change to: `/` renders the landing page; `/app/*` renders the app; unknown paths render the landing page (or a small 404 that links back to it). `BrowserRouter` and the `/* /index.html 200` redirect already exist, so reloads and deep links keep working. **New routes to add:** `/privacy` (required before any Play Store submission; states plainly: no data collection by us, MTProto in transit, session key on-device only, backup disabled, hard delete, Telegram affiliation disclaimer). **Later, when Android exists:** `/.well-known/assetlinks.json` for App Links (needs the signing-key fingerprint, so it's blocked until the first signed AAB exists — not required for v1).

**Sections (in order):** sticky nav → hero (one outcome, two CTAs: "Open Web App" + "Download for Windows / Android") → honest proof strip (real numbers only, CountUp) → product showcase (real app screenshots in a browser frame) → features bento grid (6 max) → how-it-works in 3 steps (Magic UI Animated Beam: Phone → Telegram → Devices) → Platforms/Download (three cards: Web / Android APK / Windows EXE, each with version + size + SHA-256 checksum; auto-detect the visitor's OS and highlight that card; QR code for the APK on desktop) → pricing ("Free forever", one wide card, no fake tiers) → FAQ (5–6 questions, shadcn Accordion) → final CTA → footer.

**Component shortlist (max 8 — no more):** (1) Spline "floating vault" hero scene — desktop only, lazy-loaded (or the same scene in Three.js if the watermark question goes that way). (2) React Bits SplitText — hero headline. (3) React Bits BlurText + ScrollReveal — headings and body reveals. (4) Magic UI Animated Beam — how-it-works diagram. (5) Magic UI Bento Grid — features. (6) React Bits CountUp — stats strip. (7) shadcn/ui Accordion + Tabs — FAQ and platform switcher. (8) Lenis — desktop-only smooth scroll, deferred until after first paint. **Not used:** Kokonut UI (wrong focus — AI-app screens), hover.dev Pro (free tier covers the 1–2 micro-interactions it would add), Aceternity Macbook Scroll (showy; only if the app screenshot earns it), any cursor toy or shader background.

**Rules that keep it one design, not a demo reel:** max 3 animated systems on the page (Spline hero *or* a background wash, never both; Motion reveals; one scroll-driven sequence). One accent colour. One easing curve as a shared token. Every copied component is restyled to Ink & Pine tokens on arrival — never shipped in its default purple/blue theme. Performance budget written down before building: initial JS ≤ ~200 KB gzipped excluding the lazy Spline chunk; LCP < 2.5 s on a mid-range Android phone on 4G; Spline loads only after the hero text has painted and only on desktop; every canvas/WebGL element unmounts off-screen and honours `prefers-reduced-motion`. **On phones (<768px):** no Spline (static poster), no Lenis, no cursor-following effects; bento → single column; download cards stacked with the OS-detected one first. Test on a real low-end Android device, not just DevTools.

**Exit criteria:** landing page live at `/`, app untouched at `/app`, privacy page live, download cards wired (web → `/app`; APK/EXE → GitHub Releases placeholders until the binaries exist), Lighthouse mobile checked, no invented numbers or testimonials anywhere.

---

## 3. Phase 2 — Android v1 (Capacitor)

**Goal:** a signed, installable APK from the landing page, with the whole web app inside it plus genuinely native value — not a wrapper that a browser tab could replace.

**Work, in order:**
1. **S1 spike result applied** (streaming path settled: SW under `resolveServiceWorkerRequests`, or the native local-HTTP range server).
2. **Shell polish:** native splash, edge-to-edge layout (SystemBars API + `env(safe-area-inset-*)` CSS — mandatory on Android 16/API 36), status-bar theming that follows the app theme, haptics on key actions, persistent login, offline index.
3. **Native value that answers Play's "why not just use Chrome?" test:** native share sheet + "open in HCloud" for files, native file picker for uploads, deep links for share URLs, offline file index that works with no network.
4. **Background behaviour, honestly scoped:** no persistent background service exists in Capacitor. V1 = foreground transfers + resumable uploads (already built: `durableBytes` + sent bitmap — a killed app loses nothing acknowledged). Background MTProto upload needs a custom native plugin (WorkManager/foreground service driving mtcute's chunk loop) — scoped as a v1.1 item, not promised in v1.
5. **Release:** stay on Capacitor 8.6.x; enable R8 shrinking manually (Play requires ≥25% optimisation for apps over 10 MB from Feb 2027); migrate to Capacitor 9 after GA. Debug APK first; signed release APK + AAB via the existing `.github/workflows/android-release.yml` (needs the keystore secrets — Hariom's step, see §5). Version the APK/AAB, publish the SHA-256 on the landing page.
6. **Docs cleanup first:** fix the minSdk 24-vs-26 disagreement, the stale `hcloud-pi.vercel.app` URL in `docs/STORE-ANDROID.md`, and add the `/privacy` route (Phase 1) before any store conversation.

**Exit criteria:** APK installs on a real Android phone, sign-in works (QR/phone), files list/stream/upload, transfers resume after the app is killed, and the app passes the "would the user lose anything by deleting it?" test with a straight face. **Play Store submission is a separate step** (needs the $25 fee decision + 14-day closed test with ≥12 testers + reviewer credentials) — not bundled into v1.

---

## 4. Phase 3 — Windows v1 (Tauri)

**Goal:** a Windows app that earns its install: a tray-resident client with a real sync folder, not just the website in a window.

**Work, in order:**
1. **`tauri init`** (the project doesn't exist yet): `src-tauri/` with `tauri.conf.json` (pin Tauri ≥2.12.7 — CVE-2026-42184), `useHttpsScheme: true` **from the first release** (changing it later moves IndexedDB and strands user data), bundle targets NSIS `.exe` only for v1 (MSI/MSIX needs signing — see §5), window 1200×800, single `main` window.
2. **The app shell:** same `dist/` in WebView2; CSP mirrors the web CSP; the streaming seam is the **Rust Range handler** (custom URI scheme or loopback HTTP server — pick in the S2 prototype), feature-flagged so the web UI keeps its SW path.
3. **The sync engine (Rust):** `notify` watcher (`ReadDirectoryChangesW`) + `notify-debouncer-full`; SQLite state DB keyed by Windows file ID; durable queue (SQLite WAL); startup full-scan as the safety net; remote poll every ~10–30 s + on wake/network change; channel message order as the total order; 512 KiB resumable parts over the existing 1 GiB logical split; token-bucket bandwidth limits; `FLOOD_WAIT` backoff as law; 2/4 GiB per-file caps enforced at commit time.
4. **Conflicts and deletes:** compare-and-set on `base_rev`; conflicts become named "conflicted copy" files, never silent overwrites; delete-vs-edit → edit wins and the delete becomes a Trash move; renames/moves are single ops keyed by file ID.
5. **The desktop experience:** `~/HCloud` sync folder (Mirror in v1 — full local copy); per-folder selective sync checkboxes; tray icon with sync state, Pause/Resume, Sync now, Conflicts, Settings, Quit; autostart (start minimised to tray); single-instance (second launch focuses the running app); auto-updater with a signed manifest hosted on GitHub Releases (signing key generated once and backed up offline — losing it bricks future updates).
6. **Auth:** separate QR sign-in per device; the desktop key is stored encrypted via Stronghold/DPAPI, never in plaintext, never copied from the web session. The UI says plainly: "Signed in as a separate device."
7. **Distribution:** GitHub Releases from day one (unsigned, with a clear "Run anyway" guide on the landing page) → winget manifest PR once stable → **Microsoft Store MSIX as the primary public channel** (free registration, Microsoft re-signs, no SmartScreen). VFS placeholders (Cloud Files API) and Explorer overlay icons are **v2**, not v1.

**Exit criteria:** installer runs on a clean Windows 10 VM (WebView2 bootstrapper included) and on Windows 11; a folder syncs both ways (create/edit/rename/delete on either side converges); a 1 GB upload resumes after the app is killed; conflicts produce named copies, never lost data; the updater can move the app from one version to the next. **Not yet verified on a real Windows machine by us** (per the store doc) — first-launch SmartScreen prompt, SW registration inside the packaged app, and the NSIS run are all owed on a clean VM.

---

## 5. Phase 4 — Differentiators (the 8–10 things that make HCloud unique)

Build these after the platforms exist, in this order — cheapest and most distinctive first. Full descriptions, "why only HCloud", and difficulty are in RESEARCH §4.

1. **Say it plainly (S):** the no-account, no-password, no-storage-bill story, told honestly on the landing page and the Account page (with Telegram's real per-file caps stated, never "unlimited").
2. **Surface dedupe (S):** "this file already exists — linked, not re-uploaded, 0 bytes used" + a storage-saved counter. The engine already does it; the UI just has to say so.
3. **Forward-to-drive bot (M):** a small HCloud bot you forward any file to; it lands in your drive. Free (Bot API); the bot token is guarded like a secret. (Large files need the account-mode client to fetch them — the 20 MiB `getFile` cap applies to the bot.)
4. **Send via Telegram (S–M):** share any file to a Telegram contact natively; non-users get the expiring public link (already built).
5. **Version history (M):** a Versions view per file — restore any earlier version by replaying the oplog. Free, forever, because old versions are old messages.
6. **Offline queue (S–M):** rename/star/organise while offline; actions apply on reconnect, with an honest offline badge.
7. **Real seeking everywhere (M):** the Range streaming seam on mobile and desktop, so a 3 GB video seeks instantly on every platform.
8. **Channel-as-drive story (S):** keep the channel human-readable so the drive is browsable from inside Telegram itself on any device, even without HCloud installed.

**Not differentiators (deliberately excluded):** file-content end-to-end encryption (a Phase-0 gate, not a marketing feature — the session-at-rest fix comes first); AI features (no free model runs locally at this scale; a server-side AI feature breaks the no-backend rule); real-time co-editing (opaque files can't merge).

---

## 6. Phase 5 — Premium mobile v2 + desktop VFS (decision points, not commitments)

Two things are explicitly **not** decided now; each gets a spike and a fresh decision after Phases 2–3 ship:

- **Premium mobile (Flutter + `mtflute`):** if the Capacitor app feels "good, not premium" and the user still wants the most premium app imaginable, spike `mtflute` (login → list channel history → 1 GB upload/download with ranges → resume after kill). If the spike passes, the Flutter build is a 2–4 month project with a full UI rewrite and a user re-login (mtflute sessions aren't mtcute-compatible). If it fails, Capacitor stays and the premium feel comes from motion design inside the web UI instead. **Do not start this before Android v1 ships.**
- **Desktop VFS (Cloud Files API placeholders):** "see 9 GB, store 200 MB" with Explorer overlays, via the `cloud-filter` Rust crate. Headline v2 feature; fiddly (sync-root registration, pinning policy, antivirus/indexer hydration storms). Ship Mirror + selective sync first.

---

## 7. What is NOT in scope

- **iOS.** App Store Guideline 4.2 (quality judgement, stricter than Google's), Xcode/macOS build requirements, and iOS Safari's Service Worker behaviour are a separate decision for later. Do not promise it on the landing page.
- **A paid tier, ads, or analytics.** Nothing in this plan introduces one.
- **A backend server.** The only server-shaped things are Cloudflare's free tier (Pages hosting + the existing R2 share Worker) and GitHub Releases. No server of ours is ever provisioned.
- **Real-time collaboration** (co-editing documents) and **server-side AI**.

---

## 8. Open questions — only Hariom can decide these

1. **Landing page reversal:** the 2026-11-07 decision was "no landing page — the site opens straight to the app". This plan makes `/` the landing page and `/app` the app. Confirm the reversal? *(Recommended: yes.)*
2. **Play Store $25:** a Google Play developer account costs $25 one-time. V1 ships as a sideloaded APK at $0. Approve the $25 now, later, or never? *(Recommended: later — after the APK proves itself sideloaded.)*
3. **Spline watermark:** the free tier watermarks the 3D hero. Options: (a) Spline Hobby at $12/mo, (b) rebuild the same scene in Three.js (free, self-hosted, more code), (c) skip 3D and lead with the real app screenshot. Which? *(Recommended: (b) or (c) — nothing in this plan spends monthly money without a reason.)* **Decided 2026-11-27: (b) Three.js — free rebuild.**
4. **Code signing for Windows:** Options: (a) ship unsigned + a "Run anyway" guide, then Microsoft Store MSIX as the trust route (free), (b) pay ~$129/yr for an OV certificate in your name later, (c) open-source the desktop fully under an OSI licence and use SignPath's free signing — but users would see "SignPath Foundation" as the publisher. Which path? *(Recommended: (a) — Store-first.)*
5. **Open-source or not:** this affects SignPath eligibility, Store/Play trust, and whether the community can help. Does HCloud stay closed, or go open under an OSI licence? *(No recommendation — your call. Note the repo is currently `UNLICENSED` in `packages/core`, and the git history once leaked a bot token — a public repo needs a history audit first.)*
6. **Premium mobile:** Capacitor v1 now, and revisit Flutter + `mtflute` after it ships — or go straight for the premium Flutter build and accept 2–4 months with no mobile app in the meantime? *(Recommended: Capacitor now, Flutter as a Phase-5 decision.)*
7. **Separate sign-in per device:** the desktop (and later mobile) app signs in separately with a QR scan (~30 s), because sharing one session risks killing it. Acceptable? *(Recommended: yes — it's how Telegram Desktop works, and it's the safe design.)*
8. **Logo:** the landing page should carry the winning logo. The 3–4 logo options from feedback round 3 are waiting for your pick — which one, before Phase 1 starts?
9. **The shared `api_id`/`api_hash`:** keep shipping one shared pair baked into the build (simple; flaggable as one identity), or move to per-user keys where each user creates their own free Telegram app (a setup step that breaks "no setup barrier")? *(Recommended: keep the shared pair for v1, with the 2–3 backup `api_id`s and the per-user rate guard from the architecture doc.)*
10. **Microsoft Store account:** Store registration is free, but it needs a Microsoft account and a Store listing for an unofficial Telegram client (certification untested). Are you OK creating/using a Microsoft developer account for this? *(Recommended: yes, when Windows v1 is ready.)*

---

## 9. Risks register (summary — detail in RESEARCH §5)

| # | Risk | Severity | Mitigation in this plan |
|---|---|---|---|
| R1 | Telegram flags the shared `api_id` / account limits under bulk sync | High | 2–3 backup `api_id`s, remote config, per-user rate guard, `FLOOD_WAIT` backoff as law |
| R2 | Session unencrypted at rest (audit Critical #1) | High | Phase-0 gate (S0) before installable apps ship |
| R3 | Mobile SW/SharedWorker spike fails | High | Native Range seam fallback; Flutter spike only if that fails too |
| R4 | Desktop SW unverified; Rust MTProto gap | High | Native Rust Range seam by design; mtcute-in-JS for v1, TDLib spike in parallel |
| R5 | SmartScreen / unsigned installers; Azure signing geo-blocked for India | Medium | Store MSIX as the $0 trust route; honest "Run anyway" guide meanwhile |
| R6 | Play Store wrapper judgement + $25 + 14-day closed test | Medium | Ship native value in v1 (share sheet, offline index, deep links); sideload first |
| R7 | Spline watermark / cost / vendor dependency | Medium | Three.js alternative or static poster; decision Q3 |
| R8 | Copy-paste component drift across three libraries | Low–Medium | 8-component cap, bundle audit per add, one engine (Motion) |
| R9 | Three platforms, one developer — maintenance triples if UIs fork | High | `@hcloud/core` + the web UI stay the single source of truth; one platform at a time |
| R10 | iOS promised too early | Low | Explicitly out of scope; never on the landing page until decided |
