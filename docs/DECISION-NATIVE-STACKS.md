# Decision: native shells for Android and Windows (2026-11-06)

**Decision: Capacitor for Android, Tauri v2 for Windows. Confirmed after a
requirements checklist, not by default.** This document is the checklist and the
rejected alternatives. Owner brief: no Kotlin/Rust rewrite later, everything runs
in parallel, no "we'll fix it later" scenes.

## Why the core stays web (the fact that decides everything)

HCloud's engine is built on web-only primitives:

- one MTProto client per browser in a **SharedWorker** (`src/lib/mtprotoPort.ts`),
- range streaming through a **Service Worker** (`public/hcloud-sw.js`),
- the oplog index in **IndexedDB** (`src/index/`),
- mtcute **WASM** for MTProto.

React Native would rewrite the UI in native primitives and lose the
ServiceWorker streaming path (no SW in RN — range streaming would have to be
rebuilt on a native bridge). Flutter would rewrite everything in Dart with zero
reuse. Kotlin-native would be a second app to maintain forever. Capacitor wraps
the exact shipped web build; the web app IS the app.

## Android checklist — Capacitor vs requirements

| # | Requirement | Verdict | How |
|---|---|---|---|
| 1 | 100% reuse of the shipped web app | ✅ | `npx cap add android` wraps `dist/`; the same build that ships to Vercel ships to Play |
| 2 | Files up to 4 GB (account's own cap; 3.6 GB verified working) | ✅ | No client-side cap exists (`planUpload` accepts any size — there is a test). Upload streams 1 GiB logical parts via MTProto; the file is never handed whole to the WebView, so no WebView memory limit applies |
| 3 | ServiceWorker range streaming inside the app | ✅ | Android WebView (Chromium) supports Service Workers; SharedWorker availability is verified at runtime by the existing `streamGate`, which shows an honest blocked card instead of crashing on WebViews that lack it |
| 4 | Upload survives app being backgrounded/killed | ✅ by design | Uploads are resumable (`durableBytes` + sent bitmap); a killed WebView loses nothing already acknowledged — the user re-picks the file and resume continues. No silent corruption is possible (size+mtime check, `checkResume`) |
| 5 | Play Store compliance | ✅ plan | Own `api_id` (24952507), app named HCloud (no Telegram impersonation), honest Data Safety form ("no data collected by us; bytes go to the user's own Telegram account"), no "unlimited storage" claims anywhere (landing copy is the source of truth), signed release APK/AAB, targetSdk 35 |
| 6 | Device coverage | ✅ | minSdk 24 (Android 7.0+). Whatever the WebView supports is checked at runtime by `streamGate` — a weaker WebView gets an honest blocked card, never a crash |
| 7 | Premium feel (animations, haptics, splash, status bar) | ✅ | Same design system as web + `@capacitor/haptics`, `status-bar`, `splash-screen`, `app` plugins; CSS animations run on the compositor |
| 8 | **No Kotlin, ever, and no upgrade migraine** | ✅ | We own zero lines of Kotlin. Plugins are maintained by the Capacitor team; upgrading = `npm update @capacitor/*` + `npx cap sync`. If a plugin is ever abandoned, the web fallback already exists (the gate paths). Worst case is replacing one plugin, not rewriting the app |
| 9 | Release automation | ✅ plan | `.github/workflows/release-android.yml`: on tag, build web → `cap sync` → gradle assembleRelease → sign → upload to GitHub Releases (where the landing page's Android button already points) |
| 10 | Size | ✅ | ~15-25 MB APK (web bundle ~2 MB gzip + WebView is system-provided) |

### Alternatives rejected for Android

- **React Native** — UI rewrite in native primitives; SW streaming rebuilt on a
  bridge; months of duplicated work; the web app would drift from the Android app.
- **Flutter** — full Dart rewrite, zero code reuse.
- **Kotlin native** — a second permanent codebase.
- **TWA (Trusted Web Activity)** — no control over the streaming SW lifecycle in
  all cases, weaker offline story, and Play review is stricter for thin wrappers.

The known Capacitor caveat (stores reject "a website in a wrapper") is answered
by real native value: haptics, native file picker/share sheets via plugins,
proper splash/icon, deep links, and the resumable-upload model that only makes
sense because the app is the web app.

## Windows checklist — Tauri v2

| # | Requirement | Verdict | How |
|---|---|---|---|
| 1 | 100% reuse of web build | ✅ | Tauri serves `dist/` in WebView2 |
| 2 | Large files / streaming | ✅ | WebView2 supports SW? — No: WebView2 has no ServiceWorker. **Mitigation already architected:** the stream path has a non-SW fallback decision in `streamGate`; for Tauri we serve ranges through a tiny Tauri command (webview `ipc`) — that is the ONE native seam, and it reuses `rangeMath.ts` unchanged. This is a bounded, single-file addition, not a rewrite |
| 3 | Single installer | ✅ | `.exe`/`.msix` via tauri-bundler, ~8-12 MB (WebView2 is system) |
| 4 | Auto-update | ✅ | `@tauri-apps/plugin-updater` + signed manifests |
| 5 | **No Rust owned by us** | ✅ | The Rust shell is generated config (`tauri.conf.json`); we write zero Rust. Upgrade = bump `@tauri-apps/cli` |
| 6 | Release automation | ✅ | `release-windows.yml` on tag → bundle → Releases |

**Electron rejected**: 100+ MB installs, bigger attack surface, slower cold start
for a drive app. **PWA-only rejected** for desktop: no store presence, no auto-update.

## Parallelization plan (owner requirement)

Everything below runs as independent tracks; CI builds all targets on one push.

- Track W (now): web Stage B hardening + Stage C `@hcloud/core` extraction —
  the core package is what native shells will import, so it goes first.
- Track A: `cap add android` + Play checklist + `release-android.yml` (Stage D).
- Track D: `tauri init` + range-command seam + `release-windows.yml` (Stage E).
- Track P: premium UI polish (player chrome, motion, empty states) applied once
  in the web design system, inherited by all shells automatically.

## Skills used per stage (owner requirement)

The 143-item master list lives in `docs/PLAN-2026-11-06.md`. The runnable skills
mapped to each track: `frontend-design` + `impeccable` (UI polish track P),
`code-review` (every diff), `playwright` / `agent-browser` (E2E QA of web + Play
Store listing), `firecrawl-*` (research/compliance reading), `web-perf`
(smoothness budgets), plus the structural test suite as the always-on gate.
