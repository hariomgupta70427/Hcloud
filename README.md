# HCloud

**Free cloud storage on your own Telegram.** HCloud turns a private channel in
your Telegram account into a cloud drive: upload, organize, stream and share
files from any device — with **no signup form and no server of ours in the
path**. Your browser (or app) talks MTProto directly to Telegram; the session
key never leaves your device.

Sign in by scanning one QR code with Telegram. That's the whole onboarding.

> Honest limits: there is **no per-file size limit** — files stream in 1 GiB
> chunks, each stored as its own document, so even multi-GB files work on a free
> account (3.6 GB verified end-to-end). The only cap is the network's own
> per-document one (~2 GB free, 4 GB Premium), which our chunks never approach.
> No HCloud quota, ads, or account tier on top.

## How it works

```
 Web / Android / Windows app          your Telegram account
┌──────────────────────┐   MTProto    ┌──────────────────────────────┐
│ SharedWorker/native  │◄────────────►│ "HCloud Storage" channel     │
│ MTProto client       │  (direct,    │  ├─ file parts (1 GiB each,  │
│                      │   encrypted) │  │   sent as documents)      │
│ index mirror (IDB)   │              │  ├─ oplog  (every mutation)  │
│ range-serving SW     │              │  └─ snapshot + pinned marker │
└──────────────────────┘              └──────────────────────────────┘
```

- **Identity = Telegram.** QR login (`auth.exportLoginToken`) or phone + code,
  with 2FA computed locally via SRP. We never see a password.
- **Storage = your channel.** Each file is split into 1 GiB parts, each posted
  as a Telegram *document* (never as photo/video media, so Telegram cannot
  re-encode the bytes). Parts are uploaded as 512 KiB chunks with a
  resumable bitmap — a refresh resumes exactly where it stopped.
- **Integrity.** SHA-256 per 1 MiB block, Merkle root per file; read-back is
  verified byte-exact (a 2.5 GB file round-trips with a matching root).
- **The index lives in Telegram too.** Every rename/move/trash is an op in an
  append-only oplog in the same channel, with periodic snapshots. Clear your
  browser data and the full file list — folders included — rebuilds from
  Telegram alone.
- **Streaming.** A service worker serves real `206 Partial Content` from
  1 MiB-aligned `upload.getFile` reads, so video/audio seek instantly.
  Formats a browser can't decode get an honest download button that says why.

## Features

- QR / phone + 2FA sign-in — no email, no password of ours
- Resumable, verified uploads (multi-file, folder drop)
- Folders with URL-addressable navigation, drag-move, multi-select, rename
- Trash with undo window; restore; purge
- In-browser preview: images, PDF, text, audio, video (MP4/WebM/MP3…)
- Download to disk for anything (multi-GB, streamed, never held in memory)
- Same files on every signed-in device (the oplog is the sync mechanism)
- Strict CSP, `nosniff`, HST; secret scanner fails the build if a credential
  ever reaches the bundle; no copyleft dependencies (CI licence gate)
- PWA-installable; dev-only lab pages are build-time excluded from production

## Quickstart

Prerequisites: Node.js 24.x, npm, and a Telegram **app** credential
(`api_id` + `api_hash`) — register one free at
[my.telegram.org/apps](https://my.telegram.org/apps). Every third-party
Telegram client ships its own; these are public app identifiers, not secrets.

```bash
git clone https://github.com/hariomgupta70427/Hcloud.git
cd Hcloud
npm ci
cp .env.example .env   # then fill in TELEGRAM_API_ID / TELEGRAM_API_HASH
npm run dev            # http://localhost:5173
```

Open the site, scan the QR with Telegram (or use phone + code), and a
"HCloud Storage" channel appears in your account — that's your drive.

## Commands

```bash
npm run dev              # dev server
npm test                 # vitest — 500+ unit tests
npm run typecheck        # tsc --noEmit
npm run lint             # eslint
npm run build            # typecheck + vite build + secret scan of dist/
npm run check:licenses   # fails on GPL/AGPL dependencies
npm run serve:csp        # serve dist/ under the production CSP locally
```

Native shells (Stage D/E):

```bash
npx cap sync android     # refresh android/ from dist/ (after npm run build)
npm run tauri:dev        # Windows shell in dev (needs Rust + WebView2)
npm run tauri:build      # bundle the NSIS installer from src-tauri/
```

Release automation: tag `android-v*` / `win-v*` (see
`.github/workflows/android-release.yml`, `.github/workflows/windows-release.yml`).

## Deployment (Vercel, free tier)

Static SPA only — there are no server functions. Connect the repo to Vercel
(build command `npm run build`, output `dist/`; `vercel.json` already carries
the rewrites, security headers and CSP) and set two environment variables:
`TELEGRAM_API_ID`, `TELEGRAM_API_HASH` (public app identifiers from
my.telegram.org — see `docs/ARCHITECTURE-V3.md` §14 for why they are
client-visible by design).

Native builds: Android APK and Windows installers are published as signed
assets on [GitHub Releases](https://github.com/hariomgupta70427/Hcloud/releases)
(tag `android-v*` / `win-v*` — see the release workflows).

## Security

- No secret may carry a `VITE_` prefix (Vite inlines those into the public
  bundle); `npm run build` fails if one appears. See `scripts/check-bundle-secrets.mjs`.
- 2026-02 → 2026-08 incident: an old bot token was hardcoded in client code and
  was exploited; it was rotated and the architecture was changed so no bot
  token exists at all anymore. Full record: `docs/ARCHITECTURE-V3.md` §R8.
- Report vulnerabilities privately via GitHub Security Advisories — see
  [SECURITY.md](SECURITY.md).

## Docs

- `docs/ARCHITECTURE-V3.md` — the architecture source of truth (locked
  decisions, invariants, measured limits, incident log). Read before changing
  anything structural.
- `docs/AUDIT-2026-11-06.md` — full repo audit. `docs/PLAN-2026-11-06.md` —
  roadmap, system design, security pipeline, skills checklist.
- `docs/SESSION-LOG.md` — milestone-by-milestone record of what shipped and
  `docs/STORE-ANDROID.md` / `docs/STORE-WINDOWS.md` - store listing copy, data-safety answers, release pipeline per native platform.
  how it was verified.

## Project structure

```
src/
├── pages/           SignInPage (+signInView), FilesPage (+filesView, uploadView), lab/ (dev only)
├── lib/             mtprotoPort (SharedWorker client), storageChannel, streamBridge, rangeMath, …
├── index/           FileIndex interface + TelegramFileIndex (oplog) + LocalFileIndex (mirror)
├── services/        accountStorage (upload/read over MTProto), channelIndex, rebuildChannel
├── workers/         mtprotoWorker.ts — the one MTProto client per browser
public/hcloud-sw.js  range-serving service worker (plumbing only)
scripts/             check-bundle-secrets.mjs, check-licenses.mjs, serve-with-production-csp.mjs
.github/workflows/   CI: typecheck, tests, lint, build+secret scan, licence gate, npm audit
```

## Licence

MIT. All dependencies are licence-gated to permissive ones (CI-enforced).
