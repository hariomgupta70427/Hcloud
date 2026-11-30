# Windows app readiness (Stage E)

Tauri v2 shell around the same web build. Source of truth for the decision:
`docs/DECISION-NATIVE-STACKS.md` (Windows checklist). This file covers what
Microsoft Store / direct distribution needs and the honest limits.

## Shell facts

- Project: `src-tauri/` (tauri.conf.json, Cargo.toml, build.rs,
  src/main.rs, capabilities/default.json, icons/)
- Identifier: `com.hcloud.app`, product name **HCloud**, version 1.0.0
- `src/main.rs` is the stock generated Tauri entry: no commands, no plugins,
  no state. Zero owned Rust logic; upgrades are `npm update @tauri-apps/cli`.
- Window: single `main` window, 1200x800, min 390x600, `useHttpsScheme: true`
  so the app origin is `https://tauri.localhost` - a secure context, which is
  what lets WebCrypto, SharedWorker and the streaming Service Worker run in
  WebView2 (WebView2 inherits Chromium service-worker support; the https scheme
  is the piece that makes registration work on the custom protocol).
- CSP in `tauri.conf.json` mirrors the web CSP from `vercel.json` (minus
  `upgrade-insecure-requests`, which is meaningless on an https origin), with
  `connect-src 'self' wss://*.web.telegram.org` for MTProto.
- Worker transport on Windows: WebView2 is Chromium, so `pickWorkerMode`
  (`packages/core/src/workerSupport.ts`) picks SharedWorker; the dedicated
  branch exists for the single-window shell generally.
- Bundle targets: NSIS installer (`.exe`) only for v1. MSI/MSIX need a signing
  certificate + WiX, deferred until a code-signing cert exists.
- Rust crates (tauri, wry, tao, tauri-build) are MIT OR Apache-2.0; the npm
  licence gate covers `package-lock.json`, and `@tauri-apps/cli` is
  Apache-2.0 OR MIT, so `npm run check:licenses` stays green.

## Release pipeline

`.github/workflows/windows-release.yml` on tag `win-v*` or manual dispatch:
windows-latest runner, Node 24, stable Rust, `npm ci`, then
`tauri-apps/tauri-action` which runs `npm run build` (includes the
bundle-secret gate) and bundles the NSIS installer into the GitHub Release.

Local: `npm run tauri:dev` (dev), `npm run tauri:build` (bundle).

## Distribution notes (draft)

- Direct download from GitHub Releases is v1. SmartScreen reputation builds
  over time; the NSIS installer is unsigned until a code-signing certificate
  is bought - say so on the download page, never hide it.
- Microsoft Store (MSIX) is the follow-up: needs a Microsoft Partner Center
  account and a signed MSIX; the same `src-tauri` builds it by adding `msix`
  to `bundle.targets`.

## Honest limits

- First run needs network for sign-in; the app shell itself loads offline.
- If a future WebView2 ever fails to register the streaming Service Worker,
  the app's existing `streamGate` shows the honest blocked card instead of a
  broken player; downloads still work.
- Not yet verified on a real Windows machine by us: the NSIS installer run,
  first-launch SmartScreen prompt, and SW registration inside the packaged
  app. `cargo check` / `tauri build` compile-level verification is in CI and
  locally; runtime verification is owed on a clean Windows VM.
