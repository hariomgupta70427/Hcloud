# 02 — Frozen Architecture (HCloud rebuild)

**Status: FROZEN** (with the decision point in §9 explicitly marked OPEN — it is
resolved in Phase P0 by the test named there, not by opinion). If code contradicts this
document, the code is wrong. If this document contradicts itself, stop and fix the document
first. Sources: `01-AUDIT.md`, `_scratch/research-backend.md` (30 pages opened, verified),
prior UVD work (`~/workspace/unified-virtual-drive/`, `~/workspace/research_notes/
telegram-cloud-drive-rust-20261028-1831/report.md`).

## 1. Invariants (never violated, any client, any phase)

1. **Telegram is the source of truth.** Every file byte lives as a Telegram message (or
   part of one). The local index is derived and rebuildable. If the index is lost, it is
   rebuilt from Telegram — never the reverse.
2. **The durable key is `(chat_id, message_id)`.** Never a file reference or a Bot-API
   `file_id` alone: references expire (user File IDs ~24–48 h); refresh means re-fetching
   the source message. `uniqueFileId` is the dedup key; it cannot download.
3. **No server of Hariom's.** No VPS, no backend he operates, no database he hosts. The
   only network services are Telegram itself and, where explicitly named in §10, free-tier
   static hosting / optional metadata cache. Anything that needs a server is either cut
   from v1 or honestly re-scoped in §11.
4. **One shared core, three thin clients.** All file logic lives in `packages/core`
   (TypeScript). Web, Android (Capacitor) and Windows (Tauri) are shells around it. No
   client re-implements file logic.
5. **Every destructive operation goes through one funnel** (single `destructiveOps` entry
   point, undo window, trash before purge). No direct deletes anywhere else.
6. **Parts are posted as documents** (`forceFile: true`) — never as auto-detected media —
   so Telegram stores them verbatim and the manifest stays authoritative.
7. **Never market "unlimited storage".** Telegram advertises it; it is undocumented and
   revocable. The UI says "No total cap published by Telegram — X stored", never a fake
   total and never "unlimited".
8. **`parentId` is `string | null`** everywhere, via one normaliser. No `undefined`,
   no `0`, no empty-string parents.
9. **No secret in the bundle.** Telegram `api_id`/`api_hash` are user-supplied at runtime
   (the user's own, from my.telegram.org — never the sample/shared one, which hits
   `API_ID_PUBLISHED_FLOOD`). Session data lives in platform secure storage, never
   plaintext `localStorage`/IndexedDB for secrets. Gitleaks runs on every commit.
10. **Decisions are pure, wiring is tested.** The decision layer stays pure functions
    (the one genuinely good architectural choice in the current code). Every phase adds
    component/wiring tests for what it touches — a button that loses its handler must fail
    a test.

## 2. System overview

```
┌─────────────────────────────────────────────────────────────────┐
│  CLIENTS (thin shells, same core, same tokens, same contracts)  │
│  Web (Vite + React) · Android (Capacitor 8) · Windows (Tauri 2) │
└──────────────┬────────────────────────┬─────────────────────────┘
               │  packages/core (TS)    │
               │  index · oplog · manifest · chunking · range ·
               │  encryption · sync · share · search             │
               ├────────────────────────┴─────────────────────────┐
│  TRANSPORT: @mtcute/web (browser/Capacitor/Tauri webview)       │
│  NATIVE (later, only if the webview path proves insufficient):   │
│  TDLib for native Android/desktop (TeleDrive pattern)           │
└──────────────┬──────────────────────────────────────────────────┘
               │  MTProto (user account — NOT the Bot API)         │
┌──────────────▼──────────────────────────────────────────────────┐
│  TELEGRAM: the user's own account. Files live in a private      │
│  storage channel + Saved Messages. No bot, no third party.      │
└─────────────────────────────────────────────────────────────────┘
```

**Why MTProto user client, not the Bot API:** the Bot API caps downloads at 20 MB and
uploads at 50 MB per file via the public endpoint (a local Bot API server lifts this, but
that is a server). MTProto user clients get 2 GB/file free / 4 GB Premium, full access to
the user's own chats, and no middleman. This is the only route that fits "no server +
user's own account". (Verified: core.telegram.org/bots/features; Telegram Premium blog.)

**Why `@mtcute/web`:** it is the only maintained browser MTProto library (verified, JSR
0.32.x, MIT). GramJS is archived (2026); teleproto has no browser build ("use a server-side
bridge" — a bridge *is* a server); Pyrogram is archived (2024); MTKruto is pre-1.0 and
"not for critical projects". TDLib is official and heavy, with an experimental WASM build —
it is the native fallback, not the web path. Session must be encrypted at rest (the gap UVD
shipped with; fix it in P1).

## 3. Data model

### 3.1 Files, folders, parts

- **File** (one logical file the user sees): `{ id, name, size, mime, createdAt,
  updatedAt, parentId: string | null, manifestId, hash, thumbnailRef?, source }`.
  `source` records provenance (storage channel + sender) — HCloud's distinctive metadata.
- **Part / manifest (the split design — the plan-changing constraint):** a file over 2 GB
  cannot exist as one Telegram message (free cap 2 GB/file, Premium 4 GB). Every file is
  therefore stored as **parts ≤ 2 GB** (Telegram-Drive caps at exactly 2,000,000,000
  bytes/object) with a **manifest**: ordered part list + per-part `(chat_id, message_id)` +
  sizes + per-part hashes + total hash. The client reassembles; the official Telegram app
  shows parts, not the whole file. Parts are posted as documents. Files are split into
  **1 GiB logical parts** (the core's locked constant, `fileManifest.ts:33`) — so a file
  between 1 GiB and 2 GiB is TWO logical parts (two Telegram documents), not one; the
  earlier "≤ 2 GB is a single-part manifest" statement was wrong and is corrected here
  (core read 2026-11-22). One logical part is 2048 protocol parts of 512 KiB, inside the
  4000-part per-document cap on a free account.
- **Folder:** a virtual node in the index only (`{ id, name, parentId }`). Folders do not
  exist on Telegram; they exist in the index + oplog. Rename changes the index entry.
  **Honesty rule (carried from the audit):** the UI must say plainly that a rename changes
  the HCloud name, and that the stored Telegram copy keeps its original name — or the
  rename must also re-post the part (expensive; v1 keeps index-only rename + the honest
  label, and the rename dialog states it in one line).
- **Trash:** soft-delete flag + `trashedAt`; purge removes the record **and** deletes
  the part documents from the channel, so it does reclaim Telegram bytes — in code.
  The purge path calls the document-deletion routine before the record goes (revoke
  delete, batched, same-chat asserted, retries; if the channel is unreachable it throws
  and the record is kept), and §16 is marked closed 2026-11-06. The earlier claim that
  purge never reclaims bytes rested on a stale comment in the core (`oplog.ts:109`,
  naming a stub function that no longer exists anywhere in `src`) and is corrected
  here (core read 2026-11-22). What is still unverified is only whether a real purge
  ever reclaimed bytes on a live channel — a P0 live-run check, not a code gap. The UI
  must still never claim space came back when the delete failed.
- **Dedup:** `uniqueFileId` is the dedup key (stable across users/bots for the same file).
  Dedup and download need two different keys — never conflate them.

### 3.2 The index and the oplog

- **Local index (IndexedDB, per device):** derived from the oplog + Telegram. Tables:
  `files`, `folders`, `parts` (manifest), `shares`, `file_refs` (file_id → reference +
  sources, with refresh-on-`FILE_REFERENCE_EXPIRED`), `oplog` (append-only, ordered),
  `thumbnails` (local cache), `transfers` (upload/download queue state, resumable).
- **Oplog:** every mutation (create/rename/move/trash/restore/purge/share) is an oplog
  entry, applied to the index and also written to Telegram (as a message in the storage
  channel) so another device can replay it. Six pre-oplog files exist in the current
  product and are permanently unverifiable — they stay as a documented exception, never
  silently "fixed".
- **Seeding + durability gate (the audit's largest unclosed product risk):** before any
  rebuild phase, Phase P0 must run seeding and the §25.5 durability gate end-to-end
  (clear site data → rebuild index from Telegram → folder tree returns). Until that gate
  passes, no phase may claim the index is safe.
- **Sync:** oplog replay + MTProto updates (read-side evidence only so far — cross-device
  live sync between two real devices is UNVERIFIED and is a P3 gate, not an assumption).
  Conflict rule (frozen): last-writer-wins by `(lamportClock, deviceId)` ordering; a
  rename/move conflict never deletes data — the loser becomes a visible duplicate the user
  can resolve. No silent overwrites, ever.

### 3.3 Chunking on the wire (protocol dictates this, not the app)

- Upload: `upload.saveFilePart` ≤ 10 MB; `upload.saveBigFilePart` above (with total-parts
  count). Every file is split into parts of **≤ 512 KB**, each part its own RPC. Download:
  `upload.getFile` with offset + limit. Hard rules: offset divisible by 4096; limit
  divisible by 4096; 1,048,576 divisible by limit; offset and offset+limit−1 must lie in
  the same 1 MB fragment (else `LIMIT_INVALID`). Practical part size: 512 KB.
- **Parallelism is the speed lever** (Telegram throttles per connection): sliding-window
  uploads, a per-DC session pool for downloads, media sessions kept warm ~60 s for bursty
  workloads. Upload concurrency for the *queue* is 3–5 files (the current serial queue is
  a defect, not a design); within a file, 4 concurrent senders (current behaviour, keep).
- **FLOOD_WAIT discipline (account safety):** honour `FLOOD_WAIT_X` with backoff + queue;
  never tight-loop retries — Telegram lengthens the penalty for repeat offenders. Uploads
  are paced (sequential single-worker Safe Mode with 20–50 ms pacing between 512 KB parts
  is the published account-safety pattern; adopt it as the default, with a faster parallel
  mode the user explicitly opts into). **Bounded retries, always:** a stalled upload gets
  a bounded retry budget, then a named failure with a Resume action — never an infinite
  stall. Cancel and pause exist per file and per queue, from v1.
- **Files may live on a different DC** than the account's home DC: `FILE_MIGRATE` tells
  the client which DC holds the bytes; dial it with a media lane + temp auth key. Private
  files essentially never hit the CDN path (public channels >100k members only).

## 4. Auth

- **Telegram user login, no Firebase.** QR + phone/code + 2FA (SRP) in-browser, as the
  current sign-in already does well. Firebase is deleted — the docs' contradiction (F4)
  is resolved by deleting the remaining references and the `api/_lib/firebaseAuth.ts`
  dependency in P0, not by keeping a "just in case" path.
- **Session:** device-bound, stored in platform secure storage (Keychain/Keystore via a
  Capacitor secure-storage plugin on Android; OS credential storage / encrypted local file
  on Windows; encrypted IndexedDB entry on web — the encryption key itself in secure
  storage, never in the same store as the session). The PIN-derived session-encryption
  claim in the docs is UNVERIFIED and is not architecture until a P1 gate proves it.
- **Sign-out exists** (the current product has no sign-out UI at all). Sign-out offers:
  keep local cache / wipe local data / revoke the Telegram session. A danger zone exists
  and is reachable from Settings, not from a lab page.
- **No api_id/api_hash ceremony for users, ever.** The app ships with the user's own
  credentials obtained at runtime via the standard Telegram login flow; a non-developer
  is never asked for api_id/api_hash (standing bar from the UVD work). The sample api_id
  in open-source code is rate-limited (`API_ID_PUBLISHED_FLOOD`) — never ship it.

---

## 5. Download and streaming

- **Downloads** are chunked (`upload.getFile`, 512 KB parts), resumable (persist acked
  offsets every 16 parts), and report real progress (bytes received / total, smoothed ETA,
  per-file pause/retry). A download that stalls gets a named failure, never a spinner.
- **Streaming = range requests over a Service Worker.** The client registers
  `hcloud-sw.js`, which intercepts `Range` requests from the media element and serves them
  from MTProto chunk downloads (seek = re-request the needed 1 MB fragment). This is the
  current architecture's approach and it is correct — the failures are in its three-link
  chain (SharedWorker + SW controller + mtcute connection) and in how failures surface.
  Fixes (frozen): (a) the gate's failure states are translated to plain language at the
  UI boundary (`sw-not-controlling` → "Playback isn't ready yet — tap Retry"; never a
  stage name + URL); (b) the SW registers and reports health *before* the first file is
  opened, so the "not ready" state is visible in the file list, not discovered on tap;
  (c) iOS: the "fetch whole file into a blob" fallback is cut — above a size threshold iOS
  gets download-only with an honest label; below it, blob playback is allowed.
- **Seek target (frozen, replacing the open 2.3d gate):** a 3 GB file seeks to a random
  offset in ≤ 2 s on a typical broadband connection, and plays 1 minute unbroken. That
  gate is an exit criterion for the streaming phase (P2), measured, not asserted.
- **MKV:** Option A (stream the container, let the browser demux what it can) — the
  decision half **is implemented in the core** (`openMode.ts:133,191-193`): playback is
  always offered with "maybe" confidence, `canPlayType` is deliberately not consulted
  for Matroska, and only the wording changes with a Chromium hint. What is still a P2
  gate is whether the viewer/bridge honours that decision end-to-end. ffmpeg.wasm
  remuxing is a fallback option, not the plan (its specifics are UNVERIFIED; see
  `08-RESEARCH-INDEX.md`).
- **Thumbnails:** generated on-device from the first frame (video) or the file's own
  metadata (image/PDF). Server-side thumbnails need a server — there is none (§11).
  Thumbnail rows render only when the gate is ready; until then the row shows a skeleton,
  not a coloured tile pretending to be a thumbnail.

## 6. Sharing — the honest design (this fixes the #1 audit finding)

The current product's share is same-account-only by design. The rebuild fixes it without
lying about what "no server" can do:

- **V1 sharing = Telegram-native.** The sender shares a file *into a Telegram chat or
  channel the recipient can access* (the file's Telegram message is forwarded/shared);
  the recipient opens it in HCloud with their own account, and HCloud indexes it on their
  side from the message. No public URL is minted. This works for every user who has
  Telegram — which is every HCloud user by definition.
- **Expiring token links, served from the sender's own device** (local relay): when the
  sender's app is online, it can serve the file over an expiring, optionally password-
  protected link (`?fileId=` + token + expiry). This is the only way a non-Telegram
  recipient can receive a file with no server — and it dies when the sender's device is
  offline. The UI says so.
- **Explicitly OUT of v1:** permanent public links, anonymous downloads, and "share with
  anyone via a link" that implies a hosted file. Those need a server (a Worker + R2 relay
  is the only free-tier shape, and 10 GB of R2 is not a file-sharing service). Claiming
  them is how the synopsis ended up overstating the product.
- **Share records** carry expiry, optional password, and a management surface (list all
  shares, revoke, see download counts — the counter exists in the record type but is never
  incremented today; P2 wires it). Revocation is one tap, from the file's share sheet and
  from Settings → Shares. The old public route `/s/:id` stays deleted until a real public
  share exists to serve.

## 7. Search, browse, and the index on device

- **Search is global, full-text over names + metadata, per device** (FTS in IndexedDB /
  SQLite). Telegram has no search API for your own files; there is no shared search index
  (§11). Current-folder substring search is a defect, not a design.
- **Browse** keeps the current list (folders first, files newest) and adds: sort control,
  grid/list toggle, type filter, Recents, and virtualised rows (a 10,000-file folder mounts
  only the visible rows). Empty states are four distinct ones (no files yet / folder empty
  / trash empty / no results) with a real next action.
- **Provenance** (source chat/sender) is shown per file — HCloud's distinctive metadata,
  since Telegram's own Saved Messages has no folders at all.

## 8. Client-side encryption

- **Design (frozen, from the research):** per-file AES-256-GCM (the TeleDrive pattern)
  or AES-CTR seekable (herliansyah/teledrive) — the choice is a P1 decision point, settled
  by the seek test: CTR preserves byte-range seeking without decrypting the whole file;
  GCM needs a chunked scheme (encrypt per 512 KB part, seek = decrypt from the nearest
  chunk boundary). **Key handling:** the user's key is derived from their passphrase
  (Argon2id) and never leaves the device; the Telegram copy is ciphertext; the filename
  is encrypted in the manifest, not the Telegram caption. The store listing must not claim
  "encrypted at rest" for the Telegram copy unless client-side encryption is actually
  shipping (it currently is not — the Play Data Safety answers in the audit overclaim
  exactly this).
- **tgbox's E2E share model** (serverless key exchange via Telegram messages) is the
  reference for encrypted sharing; adopt it only in the encrypted-sharing phase (P6),
  not in v1.
- **What encryption is NOT:** it does not make Telegram's server-side storage "encrypted
  at rest" for the user's plaintext, and it does not protect the account itself. The
  privacy copy in the app says exactly what is encrypted, where, and with what key — no
  more, no less.

## 9. Clients

| Client | Shell | Stack | Notes |
|---|---|---|---|
| Web | Vite 7 + React 18 + Tailwind 3 | `@mtcute/web` in a SharedWorker; `hcloud-sw.js` for ranges | The reference client. Keeps the current decision-layer pattern (pure functions) and fixes the wiring gap (component tests). |
| Android | Capacitor 8 (frozen — the decision doc mandates it; the synopsis's Tauri-for-Android claim is wrong) | Same core in the WebView; native file picker / share sheet / background upload via Capacitor plugins | Play compliance is a phase, not a hope: target API 36 (from 31 Aug 2026); new personal developer accounts need a closed test with ≥12 testers opted in continuously ≥14 days; Data Safety form mandatory and must match reality; account deletion in-app AND via a web link; Telegram API ToS (own api_id, title must not include "Telegram", no official logo, prominent disclosure in listing AND in-app, no ghost mode / read-receipt tampering / AI training on Telegram data, 10-day fix window). |
| Windows | Tauri 2 | Same core in the WebView; native file dialogs; MSIX via a hand-written AppxManifest + MakeAppx or Microsoft's `winapp` CLI (Tauri does not produce MSIX) | **OPEN decision point (see below):** the WebView2 Service Worker question. |

### OPEN decision point — Windows streaming (resolve in P0, do not guess)

Two docs contradict each other: the decision doc says WebView2 has no ServiceWorker and
prescribes a Tauri IPC command seam (which Stage E never built); the store doc + Stage E
say the SW runs via `useHttpsScheme: true`. **P0 settles it with a 1-day spike on a clean
Windows VM:** register the SW in the Tauri WebView, stream a 1 GB file, seek, record the
result. If it works, the SW path is the Windows path and the decision doc is corrected. If
it doesn't, the Tauri IPC seam (Rust commands streaming bytes from the core over IPC) is
built in P4 — and the store doc is corrected. Either way, the doc that was wrong is fixed
in the same commit. No phase may assume an answer.

## 10. Free-tier services that remove real bottlenecks (only where genuinely needed)

- **Cloudflare Pages** — hosts the web client (permanent `*.pages.dev` link). Static only;
  no file bytes, no secrets.
- **Cloudflare R2** (10 GB free, egress free) + **D1** (5M reads/day) — an *optional*
  metadata API cache (share metadata, public landing page) — never file bytes, never the
  index, never a required dependency: if R2/D1 disappear, the app still works.
- **Cloudflare Workers** (free: 10 ms CPU, 128 MB, 100 MB request body) — only for the
  optional share-link relay in a later phase; the free tier cannot do server thumbnails or
  transcoding, so neither is promised.
- **Turso** — do NOT plan on it: its free tier is no longer listed on its live pricing page
  (verified). Supabase free-tier numbers are UNVERIFIED; the architecture does not depend
  on either.
- **Vercel Hobby** — hosting only; its limits/ToS points are UNVERIFIED and it is not the
  plan (Cloudflare Pages is).

## 11. The four honest breaks of "no server"

| Need | Without a server | Honest v1 answer |
|---|---|---|
| Push notifications | Needs a VAPID server | No push in v1. (A later phase may add a minimal Worker-based push relay; it is not a v1 promise.) |
| Permanent public share links | Needs a host that serves the bytes | No public links in v1 (§6: Telegram-native share + sender-device relay only). |
| Shared search index | No cross-device index without a server | Per-device FTS (§7). Cross-device search = oplog replay on each device. |
| Server thumbnails / transcoding | Needs compute + storage | On-device thumbnails only (§5). No transcoding in v1. |

## 12. Security audit checklist (run at the end of every phase)

- [ ] No secret in the bundle (gitleaks + `check-bundle-secrets.mjs` pass).
- [ ] Session encrypted at rest on every client; no secret in plaintext IndexedDB.
- [ ] `api_id`/`api_hash` are user-supplied at runtime; sample ids not shipped.
- [ ] Share links: token + expiry + optional password; revocation works; download counts real.
- [ ] Destructive ops go through the single funnel; purge deletes the part documents
  before the record goes, and never claims space came back when the delete failed.
- [ ] FLOOD_WAIT honoured; bounded retries; no tight-loop retry anywhere.
- [ ] No `?fileId=` bearer URL without auth/expiry.
- [ ] Store listings (Play + Microsoft) match the shipped behaviour exactly (Data Safety, encryption claims, Telegram disclosure).
- [ ] No Telegram branding misuse (no "Telegram" in the title, no official logo).
- [ ] Dependency licences checked (no non-commercial-only deps in a commercial path).

## 13. Scalability notes

- The design scales by *not* having a server: per-user throughput is bounded by Telegram's
  per-account rate limits and by the device, not by Hariom's infrastructure. The real
  scaling risks are: (a) the index — virtualise lists, index FTS, keep the oplog compacted
  (snapshot + delta); (b) the storage channel — many small files mean many messages; batch
  uploads and a compact manifest; (c) FLOOD_WAIT — pacing + per-DC pools + Safe Mode are
  the levers, and they are architectural, not tuning. Premium features (bigger parts,
  priority upload lanes, encrypted shares, multi-device sync polish) are the monetisation
  shape — none of them is a server.
