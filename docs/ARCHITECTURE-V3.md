# HCloud — Architecture V3

**Status:** architecture locked by owner decision, 2026-08-24. This document is the single source
of truth for HCloud's architecture.
**Measurements in §2 were taken live on 2026-08-24 and remain valid.**

Sections marked 🔒 are **irreversible once users hold data**. Do not change them without a
migration path.

---

## 1. Decision

**Primary backend is `account` mode: mtcute running in the browser, speaking MTProto directly to
Telegram. Zero hops for both reads and writes. Telegram is also the database.**

Onboarding is exactly one step: **the user scans a QR code inside Telegram.** Nothing else. No
BotFather, no user-supplied `api_id`, no manual channel creation. The app ships its own
`api_id`/`api_hash`, as every third-party Telegram client does. "Use your own `api_id`" exists
only as a hidden Settings escape hatch — never in onboarding.

`bot` mode (Bot API + 19 MiB chunks + Cloudflare Worker) is demoted to a **hard-capped demo**:
100 MB total, 5 files, 24 h TTL, in a **dedicated channel the operator owns** — never a personal
DM. It is kept because it is already validated end-to-end (§2.3) and because it is the only path
that can serve a visitor who has no Telegram session.

Both sit behind one `StorageBackend` interface (§5). **No code in Stage 0 or Stage 1 may assume a
single backend.**

Never market "unlimited storage" in the UI or the repo.

---

## 2. Verified findings (carried forward, still valid)

### 2.1 Production is down from one line-level bug

Four of five Vercel functions crash at module load; `OPTIONS` 500s too, proving the crash precedes
handler code.

| Endpoint | Status | Relative import? |
|---|---|---|
| `/api/telegram/stream` | 200 | **no** |
| `/api/telegram/session-token` | 500 `FUNCTION_INVOCATION_FAILED` | `../_lib/*` |
| `/api/telegram/managed-upload` | 500 | `../_lib/*` |
| `/api/telegram/send-code` | 500 | `../_lib/*` |
| `/api/telegram/verify-code` | 500 | `../_lib/*` |

Cause: `"type": "module"` in root `package.json` → functions load as ESM → ESM requires explicit
extensions on relative specifiers. Reproduced locally (`ERR_MODULE_NOT_FOUND`, fixed by adding
`.js`). Contributing cause: **`api/` is covered by no tsconfig** (`tsconfig.json` has
`"files": []`; `tsconfig.app.json` is `"include": ["src"]`), so these files were never type-checked.

This supersedes the earlier note blaming gramjs-on-Vercel: `managed-upload.ts` and
`session-token.ts` import no gramjs and crash identically.

### 2.2 Bot API measured limits (governs `bot` mode only)

| Test | Result |
|---|---|
| `getFile` at 19 MiB / 20 MiB (20 971 520 B) | works |
| `getFile` at 25 MiB | `400 "file is too big"` |
| `Range: bytes=1000-1999` on `/file/bot…` | **`206`** + correct `Content-Range` |
| CORS on file endpoint, 200 response | **absent** (the `*` on 404s is a trap) |
| `OPTIONS` preflight to `api.telegram.org` | `405` |
| CORS on `sendDocument` / `getFile` / `getMe` | **`Access-Control-Allow-Origin: *`** |
| 12 × 2 MiB `sendDocument`, 4-way parallel | 12/12 OK, no 429, no `retry_after` |

Consequence: a browser can **write** to Telegram over Bot API but never **read** (no CORS, and
`Range` is not CORS-safelisted so it would need a preflight, which 405s).

### 2.3 `bot` mode validated end-to-end

45 MB → three 19 MiB chunks → reassembled with 6 ranged GETs:

```
original: 47185920 bytes  sha256=0294b2143b24739f...
rebuilt : 47185920 bytes  sha256=0294b2143b24739f...
RESULT: BYTE-EXACT via 6 ranged requests across 3 Telegram messages
```

### 2.4 Cloudflare Workers free tier

100 k req/day · **no egress cap or charge** · never sleeps · 100 MB request body (Vercel is
~4.5 MB) · unlimited streaming duration · 50 subrequests/invocation · 10 ms CPU (irrelevant — piping
a body is I/O) · Cache API objects to 512 MB.

### 2.5 Infrastructure reality

- The **Render relay is still alive** (`/health` 200 in 0.26 s). Oracle was never provisioned;
  `deploy/oracle/` is unused scaffolding. The CSP naming `hcloud.onrender.com` is therefore
  currently **correct** — do not change it until the replacement is live.
- Managed mode currently writes to the **operator's personal DM** (`"type":"private"`). Fixed by
  the dedicated-channel requirement above.
- `/api/telegram/{delete,download,list,share}` return 200 only because the SPA rewrite serves
  `index.html` for unknown `/api` paths. They are not endpoints.

---

## 3. Risks that must be retired early

### R1 — WSS reachability — ✅ RETIRED 2026-08-24

Account mode depends entirely on `wss://*.web.telegram.org/apiws`. The prior project note claimed
this endpoint **timed out** on the owner's ISP, which would have made account mode impossible.

**Measured — that note is stale. All five DCs connect, from every origin:**

```
OK   DC1 pluto   OPEN       1285ms  handshake ok
OK   DC2 venus   OPEN        820ms  handshake ok
OK   DC3 aurora  OPEN       2186ms  handshake ok
OK   DC4 vesta   OPEN        843ms  handshake ok
OK   DC5 flora   OPEN       1087ms  handshake ok
5/5 DC endpoints reachable over WSS

Origin check against venus:
OK   telegram own origin  OPEN   787ms
OK   HCloud production    OPEN   698ms   <- https://hcloud-pi.vercel.app
OK   localhost dev        OPEN   694ms
OK   no Origin header     OPEN   703ms
```

Telegram's WSS endpoint accepts **any** `Origin`, so it works from the production domain and from
localhost. The earlier failure was either raw TCP MTProto (a different transport) or a transient
ISP condition.

Residual risk, not yet retired: this was measured from Node. A browser adds no CORS restriction to
the WebSocket handshake itself, but it does enforce the CSP `connect-src` allowlist (see R2), and
the DC's response to a **real MTProto handshake** over that socket is still unverified — only TCP
+ WS upgrade is proven. Confirmed in Task 2.0 - see section 17. Note that `help.getConfig`
succeeding is NOT evidence of authorisation; it only proves a valid auth key.

### R2 — CSP needs `wasm-unsafe-eval`

mtcute's crypto is WebAssembly. The current policy is `script-src 'self' …`. It needs
`'wasm-unsafe-eval'` added — narrow, and **not** the blanket `unsafe-eval` that made the gramjs
browser attempt untenable. `connect-src` must also gain `wss://*.web.telegram.org`.

### R3 — Session-revocation reasoning corrected

Telegram does not revoke a session for changing IP (mobile clients roam constantly). The real
hazard is **one `auth_key` used concurrently by two clients** — `msg_id`/`seq` races and
`AUTH_KEY_DUPLICATED`. Per-device QR login plus one SharedWorker-owned client (§6) already
prevents this, so the design is correct; only the stated reason changes. Do not build logic that
expects Telegram to revoke on IP change.

### R4 — Public share links conflict with "session never leaves the device" 🔴

A public visitor has no MTProto session, so someone must serve the bytes. But the operator's bot
**cannot read account-mode parts**: `getFile` caps at 20 MiB (§2.2) and parts are 1 GiB (§4).
So there is no path from an account-mode file to an anonymous visitor without either
(a) the session leaving the device — forbidden by this spec, or
(b) re-uploading the content into a bot-readable channel as 19 MiB chunks.

**Recommendation:** public share links are a **`bot`-mode capability only**. Sharing an
account-mode file performs an explicit, progress-visible **re-upload into the operator's shared
channel in 19 MiB chunks**, gated by a size cap, and the resulting link is served by the Worker.
Present it in the UI as "publish a public copy", because that is what it is. Do not silently
promise share links for multi-GB account-mode files.

### R5 — `api_id` flagging

Register 2–3 `api_id`s. The app reads which to use from a **remote JSON config the operator
controls**, so a single flagged `api_id` is a config change, not an outage. Add a client-side
per-user rate guard so one user cannot burn the shared `api_id`'s reputation.

### R6 — Firestore's justification (required by the decision)

Firebase Auth is **removed**; Telegram login is the identity. That leaves Firestore with one
candidate job: public-share metadata. But per R4 public shares are bot-mode only, and the Worker
already needs a capability token — which is self-contained and needs no database.

**Decision: delete Firestore.** Share metadata lives in the operator's own share channel (bot
mode can read it) or inside the capability token itself. Keeping a second source of truth next to
"Telegram is the database" is exactly the split-brain this rewrite exists to remove. Revisit only
if a concrete need appears that a token cannot satisfy.

### R7 — iOS Safari

Service-Worker-served ranged media is unreliable on iOS Safari (it bypasses the SW for media
element requests in several versions). **Document the limitation and ship an explicit fallback**:
direct download, or a size-capped in-memory blob for short files. Do not let it silently appear as
"video won't play".

### R8 — Leaked bot token in git history — ACCEPTED RISK, mitigated by rotation

**What happened.** The operator's Telegram bot token was hardcoded as a fallback in
`src/services/telegramService.ts`:

```
const TELEGRAM_BOT_TOKEN = import.meta.env.VITE_TELEGRAM_BOT_TOKEN || '<token>';
```

Committed in **b8c9ad4 (2026-02-01)**, still present in **332ed31 (2026-02-04)**. Both are
ancestors of `main` on a public repository, so the token was public for roughly 6.5 months. Both
the `VITE_`-prefixed variable *and* the hardcoded fallback placed it in the deployed JavaScript,
readable by every visitor. `TELEGRAM_CHAT_ID` leaked in the same file. `TELEGRAM_API_HASH` never
did. Verified by scanning all 523 blobs across all refs; HEAD is clean.

An earlier attempt to fix this added `src/services/telegramService.ts` to `.gitignore`. That did
nothing — the file was already tracked, and `.gitignore` has no effect on a tracked file. The
entry only created false confidence. It has been removed.

**THE LEAK WAS EXPLOITED — confirmed 2026-08-27.** This is no longer theoretical.
A tamper check (`getMyDescription` / `getMyShortDescription`) found the bot's public
profile rewritten into VPN referral spam:

```
description (340 chars):
  Не работают любимые сайты? Попробуйте EmNetwork - 3 дня бесплатно и скидка 30% ...
  https://t.me/EmNetworkBot?start=nurmanbeknesterov   (x4)
short_description (80 chars):
  EmNetwork не страшны никакие интернет-блокировки - проверьте сами: @EmNetworkBot
```

Only a token holder can call `setMyDescription`. Scope of the compromise:

- **Profile-only monetisation.** `getMyName` was intact (`Hcloud`) and `getMyCommands`
  empty, so no attempt to impersonate the service or add commands.
- **No webhook was ever set**, so the attacker was not reading updates or harvesting
  messages. This is why the earlier "no sign of misuse" check came back clean — it
  looked at webhooks and pending updates, which this attack does not need.
- **Rotation removed access but did not undo the edit.** Both fields were cleared
  manually on 2026-08-27 and verified empty.

Lesson recorded: after any credential leak, audit **mutable state the credential
could have changed**, not just whether access still works.

**Decision (owner, 2026-08-24): the token is rotated in @BotFather; history is NOT rewritten.**

Rationale:
- Once the token is revoked the leaked string is worthless.
- `git filter-repo` rewrites every SHA in the repository.
- GitHub keeps unreachable objects addressable regardless, so the leaked blob stays retrievable
  even after a force-push.

Net: the security benefit is approximately zero and the cost is real. Revisit only as optional
hygiene, never as a security control. Rotation keeps the same bot id, so existing `file_id`s and
channel access survive.

**Standing controls that replace the bad fix:**
1. No secret may carry a `VITE_` prefix — anything `VITE_` is inlined into the bundle by Vite and
   is public by definition.
2. `npm run check:secrets` (`scripts/check-bundle-secrets.mjs`) runs as part of `npm run build`
   and fails it if a secret value, a secret-shaped literal, or a `VITE_`-named secret is present.
3. Never use `.gitignore` to hide a leak. Rotate the credential and say so.

**Verified current exposure — none.** Searched both local `dist/` and the live deployed bundle for
the real values, not just patterns:

| Secret | local `dist/` | live bundle |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | clean | clean |
| `TELEGRAM_API_HASH` / `API_ID` / `CHAT_ID` | clean | clean |
| `FIREBASE_API_KEY` | present (expected) | present (expected) |

Firebase web config is a set of public identifiers, not credentials; security comes from Firestore
rules. It is explicitly allowlisted in the scanner. `vite.config.ts` needs no change — its
`define` block injects only the six `FIREBASE_*` values and deliberately excludes all Telegram
credentials.

Guard verified in both directions:

```
clean dist/ ................................... exit 0
real bot token planted in dist/ ............... exit 1  (caught by value AND pattern)
PEM private key planted ....................... exit 1
VITE_TELEGRAM_BOT_TOKEN present in env ........ exit 1  (even with a clean bundle)
VITE_STREAM_TOKEN_SECRET / VITE_TELEGRAM_API_HASH /
  VITE_ADMIN_PASSWORD / VITE_PRIVATE_KEY ...... exit 1
VITE_UPLOAD_SERVER_URL / VITE_API_BASE_URL /
  VITE_APP_TITLE (benign) ..................... exit 0
```

---

## 4. 🔒 File layout — LOCKED

### 4.1 Parts

- Every file is an **ordered sequence of parts**. Uniform for all file sizes, including a 1-part file.
- `PART_SIZE = 1 GiB = 1 073 741 824 B`. Every part except the last is exactly `PART_SIZE`.
- Each part is one Telegram document in the user's storage channel.
- 1 GiB with 512 KiB upload parts = exactly **2048** `upload.saveBigFilePart` calls, comfortably
  under Telegram's per-file part ceiling, and safely under the 2 GB non-premium document limit.

### 4.1b 🔒 INVARIANT 7 — parts are posted as DOCUMENTS, never as video or photo media

**Every part goes up as `inputMediaUploadedDocument` with `forceFile: true`. No part is ever sent
as a photo, a video, an animation, or any other media type.** Decided 2026-09-04; this is
irreversible once a user holds data, because the digests already written assume it.

**Why.** Telegram treats photo and video media as *content it may re-encode*: a photo is
recompressed server-side, and a video sent as video media carries streaming attributes, gets a
generated thumbnail, and is subject to transcoding. Any of those changes the bytes. The Merkle root
is taken over the bytes that left the `File` (§4.4), so re-encoded bytes read back with a different
root — and because the root is also the dedupe id, the damage is not a one-off failed verification.
It would mean a storage product that silently returns something other than what was stored: a
photo library quietly recompressed, a video quietly transcoded, and a verification step that reports
corruption on every file while the transfer code is in fact correct.

Sending as a document is what makes storage lossless. There is no "improved preview" or "nicer
thumbnail" worth trading it for.

**How it is enforced.** `mtcute`'s `sendMedia` sets `forceFile: media.type === 'document'`
(`highlevel/methods/files/normalize-input-media.js`), and it attaches
`documentAttributeVideo`/`documentAttributeAudio` *only* for `type: 'video'`/`'audio'`. So passing
`type: 'document'` gives exactly the required behaviour: `forceFile: true`, a filename attribute and
nothing else. Anything that changes `type` away from `'document'` breaks this invariant, however
harmless the change looks.

Consequence, and it is a feature rather than a limitation: files appear in the storage channel as
plain file attachments with no in-app preview. The preview belongs in HCloud (§19), where it is
generated from bytes we verified, not from bytes Telegram re-encoded.

### 4.2 No in-band header 🔒
**Part payloads contain nothing but file bytes (or ciphertext).** No envelope header is prepended.

This is deliberate and load-bearing: any in-band header would shift the payload and break the
`upload.getFile` alignment rules (§7.3), destroying seekability. All envelope metadata —
`schemaVersion`, encryption parameters, hashes — lives in the **index record** (§5.2), which is
where versioning belongs. The "versioned envelope" requirement is satisfied by
`schemaVersion` on every index record and every part descriptor.

### 4.3 Encryption, aligned to the read chunk 🔒

Designed now so encrypted files can be added later **without changing the layout**.

- `CIPHER_BLOCK = 1 MiB = 1 048 576 B`, identical to the streaming read chunk.
- **AES-256-CTR**, counter derived from the absolute plaintext block index, nonce per file.
- CTR is chosen because **ciphertext length == plaintext length**. Byte offsets are therefore
  preserved exactly, so 4096-alignment and the 1 MiB boundary rule keep holding, and an encrypted
  file streams and seeks identically to a plaintext one. This is the property that a length-
  expanding mode (GCM with inline tags) would destroy.
- **Integrity tags are stored out-of-band** in the index record, never inline, for the same reason.
- Encrypted or not, the parts are byte-addressable the same way. `encryption: null` is the
  plaintext case.

### 4.4 Hashing and dedupe 🔒

**The Merkle root is over PLAINTEXT. Decided 2026-09-03.**

The root doubles as the dedupe id, so it becomes a permanent format commitment the moment any
digest is stored. Reasoning:

- It verifies the property that matters — bytes out equal bytes in. A ciphertext root would still
  pass if decryption were broken, certifying storage while serving garbage.
- The usual objection, that equal plaintext roots reveal two users hold the same file, does not
  apply: there is no shared index to correlate against, because each user's index lives in their own
  storage channel (§5.1). Dedupe is intra-user by construction.
- AES-256-CTR preserves length and offsets (§4.3), so plaintext blocks stay aligned to the 1 MiB
  read chunk. Nothing structural is lost.
- Digests written before encryption exists stay valid after it arrives — they were always plaintext
  roots. No silent invalidation.

What this gives up, and how it is recovered: a plaintext root cannot verify stored bytes without
decrypting them. That is the job of the out-of-band per-block integrity tags in §4.3. Tags detect
ciphertext tampering; the root proves the plaintext round-tripped. Two mechanisms, two properties.

**Consequence for the read path: once encryption exists, read-back MUST decrypt before hashing.**
Hashing ciphertext against a plaintext root would report corruption on every encrypted file.

**`hashBlockSize` is recorded in every manifest** alongside `schemaVersion` and `hashDomain`. The
same file hashed at a different block size yields a different root, so storing the size makes a
future change a detectable migration rather than silent mismatches against every digest already
written. `assertComparable()` refuses to compare across either.


- SHA-256 per 1 MiB plaintext block; the file's content hash is the **Merkle root** of the block
  hashes.
- Chosen because WebCrypto cannot hash incrementally — per-block hashing is streaming-friendly,
  gives block-level integrity for free, reuses the cipher-block boundary, and yields a stable
  file identity for dedupe.
- On upload, look up the root hash in the index; if present, write a new index record pointing at
  the **existing parts** instead of re-uploading.

---

## 5. 🔒 Telegram as the database

### 5.1 Structure

Per user, inside their own storage channel:

- **Oplog** — append-only. Each mutation is one Telegram message. Small ops go as message text;
  anything larger goes as a tiny document.
- **Snapshot** — a periodically written compacted document containing the whole index.
- **Pointer** — ~~the channel's pinned message is the latest snapshot~~. **SUPERSEDED 2026-09-13,
  see §29: the pin belongs to the channel MARKER and the snapshot is never pinned.** Pins stack and
  `getFullChat` reports only the top one, so pinning a snapshot hid the marker, the channel read as
  "not ours", and the app created six replacements beside the user's data. The snapshot is found by
  scanning, which §25.2 already required.

Recovery / cold start: read the pinned snapshot → read every message after the snapshot's
`message_id` → apply ops in order. Cross-device sync arrives through MTProto updates; the client
mirrors everything into IndexedDB.

Compaction: write a new snapshot, pin it, then oplog messages older than it may be deleted.

### 5.2 Records

Every record carries `v` (`schemaVersion`) from day one.

```jsonc
// Index record — a file
{
  "v": 1,
  "kind": "file",
  "id": "<uuid>",
  "name": "movie.mkv",
  "parentId": null,              // string | null. NEVER "". Root is null.
  "size": 5368709120,
  "mime": "video/x-matroska",
  "hash": "<merkle-root-sha256>",
  "createdAt": 0, "updatedAt": 0,
  "trashed": false,
  "encryption": null,            // or { alg:"AES-256-CTR", blockSize:1048576, nonce:"<b64>", tags:"<ref>" }
  "parts": [
    { "i": 0, "size": 1073741824, "chatId": "-100…", "messageId": 123,
      "fileId": "…", "fileRef": "<b64>", "dcId": 2 }
  ]
}

// Index record — a folder
{ "v":1, "kind":"folder", "id":"<uuid>", "name":"Movies", "parentId":null,
  "createdAt":0, "updatedAt":0, "trashed":false }

// Oplog op
{ "v":1, "op":"put"|"ren"|"mv"|"trash"|"restore"|"del", "ts":0, "id":"<uuid>", /* ...delta */ }
```

`chatId` + `messageId` are the **durable key**. `fileRef` expires and is refreshed via
`messages.getMessages` (§7.4) — never treat it as stable.

### 5.3 Backend interface

```ts
interface StorageBackend {
  readonly kind: 'account' | 'bot';
  readonly capabilities: { maxFileSize: number; publicShare: boolean; resumable: boolean };
  upload(file: File, opts: UploadOpts): Promise<IndexRecord>;
  readRange(rec: IndexRecord, start: number, end: number, signal: AbortSignal): ReadableStream<Uint8Array>;
  delete(rec: IndexRecord, mode: 'soft' | 'hard'): Promise<void>;
}
```

---

## 6. 🔒 Concurrency

- **One SharedWorker owns the single MTProto client.** Every tab talks to it over `MessagePort`.
  Never one client per tab — that is the `AUTH_KEY_DUPLICATED` path (R3).
- Fallback where SharedWorker is unavailable (notably some iOS versions): elect a leader tab via
  `navigator.locks` or a BroadcastChannel lease, and proxy through it.
- **Uploads:** 512 KiB parts via `upload.saveBigFilePart`, 4 parallel senders, adaptive
  concurrency, resumable — persist `file_id` plus an **uploaded-part bitmap** in IndexedDB so a
  refresh resumes instead of restarting.
- Session stored in IndexedDB, **encrypted with a WebCrypto key derived from a user PIN**.

---

## 7. Streaming and MTProto correctness

Each item below requires a test; see §10.

### 7.1 Service Worker
Serves `206 Partial Content` from MTProto chunks (the Telegram Web K model). Read-ahead 2–4
chunks, LRU memory cache, **abort in-flight requests on seek**, correct
`Content-Range` / `Accept-Ranges` / `Content-Length`, real `HEAD` handling, and reads that
**cross part boundaries** transparently.

### 7.2 Player
Native `<video>`/`<audio>` plus a **remux hook** — mp4box.js or ffmpeg.wasm rewrap — for MKV/AVI
containers the browser cannot demux. Gate on `canPlayType()` and remux rather than presenting a
player that cannot work.

### 7.3 🔒 `upload.getFile` alignment
- `offset % 4096 == 0`
- `limit` divides 1 MiB, and `1 MiB % limit == 0`
- a single request must **never cross a 1 MiB boundary**:
  `floor(offset / 1MiB) == floor((offset + limit - 1) / 1MiB)`

Requested byte ranges are widened to satisfy these, then trimmed on output.

### 7.4 Error handling
- `FLOOD_WAIT_x` → honour `x` with jitter; surface as backpressure, never as a failure.
- `FILE_REFERENCE_EXPIRED` → re-fetch via `messages.getMessages(chatId, messageId)`, refresh
  `fileRef`, retry once. This is why §5.2 stores peer + `message_id`.
- DC migration (`FILE_MIGRATE_X` / `PHONE_MIGRATE_X`) → transparent redirect.

---

## 8. 🔒 Data safety at the model level

- `parentId` is `string | null`, **never `''`**. Root queries use `null`. Add a runtime assertion
  on write.
- **All destructive operations route through one function** with confirmation and an undo window.
  No page implements its own delete.
- **Soft delete** = `trashed: true` in the index; the Telegram message is kept.
  **Hard delete** = the Telegram message is deleted. Only the single destructive function may do it.

---

## 9. Monorepo

Extract **`@hcloud/core`** now — protocol, chunker, index/oplog, crypto, backend interface — so
web, Tauri desktop and Android reuse one implementation. Do this before account mode grows, not after.

---

## 10. Order of work

### Stage 0 — Unbreak production (existing bot path) — ✅ CODE COMPLETE, AWAITING DEPLOY

1. ✅ Added explicit `.js` extensions to `../_lib/*` imports in the four crashing functions.
2. ✅ Added `api/tsconfig.json` (`module`/`moduleResolution: NodeNext`), referenced from
   `tsconfig.json`, **and wired into the build**: `"build": "npm run typecheck:api && vite build"`.
   The reference alone was not enough — `vite build` never type-checks `api/`, so without the
   script change the guard would not run in CI.
3. ✅ `parentId` fixed at the model level, per §8 — not just at the call site.
4. ✅ `Header` wired to `uiStore` (restores global search **and** list view).
5. ✅ Deleted the stray JSX text node in `UploadModal.tsx:40`.

Also fixed while in the file: the unguarded module-scope `JSON.parse(localStorage…)` in
`uiStore.ts`, which runs before React mounts and white-screened the app on a corrupt entry.

**Local proof captured:**

```
# The guard actually catches the regression (bug reintroduced deliberately):
api/telegram/session-token.ts(3,29): error TS2835: Relative import paths need
explicit file extensions in ECMAScript imports when '--moduleResolution' is
'node16' or 'nodenext'. Did you mean '../_lib/firebaseAuth.js'?

# All five functions compiled to ESM and loaded under Node, exactly as Vercel does:
  managed-upload.js      LOADED  default=function
  send-code.js           LOADED  default=function
  session-token.js       LOADED  default=function
  stream.js              LOADED  default=function
  verify-code.js         LOADED  default=function

# Suite + typecheck + build:
Test Files  2 passed (2)   Tests  8 passed (8)
api typecheck OK
vite build ✓ built in 25.72s
```

The two gramjs-importing functions (`send-code`, `verify-code`) load fine, which **confirms
gramjs was never the cause of the outage**.

`parentId` regression tests live in `src/test/parentId.test.ts`; the normalizer is in
`src/lib/parentId.ts`, kept free of Firebase imports so it is testable (importing `fileService`
initialises Firebase Auth at module scope and throws without credentials).

**Recovery bonus:** `getFilesInFolder` now queries root for both `null` and `''` and merges, so
files already lost to the old move-to-root bug reappear and are repaired on next write.

**Deploy proof — CAPTURED 2026-08-25, production `https://hcloud-pi.vercel.app`.**
Stage 0 is on `main` and deployed. All five endpoints answer `OPTIONS` with 200, and the four
authenticated ones now return **401 instead of `500 FUNCTION_INVOCATION_FAILED`** on an
unauthenticated POST:

```
ENDPOINT               OPTIONS  POST-noauth VERDICT
stream                 200      405      OK      <- 405 is correct; GET/HEAD/OPTIONS only
session-token          200      401      OK
managed-upload         200      401      OK
send-code              200      401      OK
verify-code            200      401      OK
```

This closes the Stage 0 gate. Before the fix, every one of the four returned a hard 500 at module
load, including on `OPTIONS`.

**Range stream against production — CAPTURED 2026-08-27.** 512 KiB file, `&name=` passed
so the MIME and filename are correct:

```
$ curl -i -H 'Range: bytes=1000-1999'     'https://hcloud-pi.vercel.app/api/telegram/stream?fileId=<id>&name=probe.bin'
HTTP/1.1 206 Partial Content
Accept-Ranges: bytes
Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges
Cache-Control: private, max-age=3600
Content-Disposition: inline; filename*=UTF-8''probe.bin
Content-Length: 1000
Content-Range: bytes 1000-1999/524288
Content-Type: application/octet-stream
bytes received: 1000

# full GET for comparison
HTTP/1.1 200 OK
Accept-Ranges: bytes
Content-Length: 524288
```

Correct `Content-Range` against a true total of 524288, exactly 1000 bytes delivered, and
`Accept-Ranges` present — which is what makes a `<video>` scrub bar work.

**Managed upload against production — BLOCKED, not by the token.** The rotated token is
live and verified (`getMe` ok, bot id unchanged, webhook empty, 0 pending). The blocker is
that `TELEGRAM_CHAT_ID` is set to the bot's own id, so every upload returns
`403 Forbidden: the bot can't send messages to the bot`. See §14.

### Stage 1 — Data-loss and security (existing bot path) — IN PROGRESS

**Scope trimmed by owner decision, 2026-08-25.** The original scope rewrote
Firestore-backed code that Stage 2.7 deletes outright. With zero users the data-loss
bugs have nothing to damage yet, so paying for that rewrite twice was not worth it.

**DEFERRED to Stage 2: the per-page state-slice refactor of `fileStore.files`.**
Six pages share one array and their effects run after first paint, so navigating
Files -> Trash briefly renders live files in the Trash table with "Delete
Permanently" wired up (S1). The fix is per-page slices — but Stage 2.6 rewrites this
UI anyway, so doing it now means writing it twice. Deferred deliberately, not
forgotten. Until then the destructive funnel is the mitigation: a purge is deferred
behind an undo window rather than applied on click.

**Gate artifact substituted, owner decision.** The original gate was a before/after
403 pair. Capturing the "before" would mean re-deploying the old permissive rules to
production to photograph a `200` with a live `streamToken` — deliberately
reintroducing the vulnerability. Replaced with two stronger artifacts:

- **(a)** an unauthenticated REST read of a **real shared document** returning 403
  under the new rules, and
- **(b)** a field dump of that same document showing **no `streamToken` and no
  password verifier exist at all**.

(b) is the stronger claim: (a) proves the rules deny access today, while (b) proves
there is nothing to leak even if a future rules change regresses.

#### Done

- **Anonymous reads denied.** The `allow get: if resource.data.isShared == true`
  branch is gone. It could not be made safe — rules authorise whole documents and
  cannot restrict which fields return, so every link-holder received
  `shareSettings.streamToken` and the password verifier.
- **Sharing reworked so that is possible.** Links carry an opaque AES-256-GCM
  capability in the URL **fragment** (never sent to a server, so it stays out of
  access logs and `Referer`). `share-create` mints it for an authenticated owner;
  `share-resolve` enforces the password **server-side** and returns nothing
  streamable until it passes. Firestore stores no token and no verifier.
  `SharedFilePage` now imports no Firebase at all.
- **Destructive-op funnel** (`src/lib/destructiveOps.ts`) with a real undo window.
  Soft delete keeps the Telegram message; hard delete is **deferred** until the
  window elapses, so undo cancels it outright rather than trying to reverse it.
- **`emptyTrash` batch bug** fixed — it reused a `WriteBatch` after `commit()`,
  which Firestore rejects, so emptying >400 items always half-failed.
- **`firebase.json`, `firestore.rules`, `firestore.indexes.json` now tracked.**
  They were gitignored: rules changes were unreviewable and a fresh clone could not
  run `firebase deploy --only firestore:rules` at all.

Tests: 34 passing (7 parentId, 13 share capability, 13 destructive funnel, 1 example).

#### Blocked

Nothing. Artifacts captured 2026-08-27 — see below.

#### Gate artifacts — CAPTURED 2026-08-27

Rules deployed to `hcloud-6e7eb`:

```
+  cloud.firestore: rules file firestore.rules compiled successfully
+  firestore: released rules firestore.rules to cloud.firestore
+  Deploy complete!
```

**Artifact (a) — unauthenticated read of a REAL shared document is denied.**

A genuine document with `isShared == true` was created by an authenticated owner,
then read with no `Authorization` header:

```
$ curl -s -i ".../projects/hcloud-6e7eb/databases/(default)/documents/files/idhxMF9xR9KKYjY0Xm6d"
HTTP/1.1 403 Forbidden
{
  "error": {
    "code": 403,
    "message": "Missing or insufficient permissions.",
    "status": "PERMISSION_DENIED"
  }
}
```

This is the artifact that matters. A 403 on a *nonexistent* id proves nothing —
it fails the old `isShared` condition too. This document **was** shared and is
still denied.

**Artifact (b) — the same document contains no secret to leak.** Read back as its
owner:

```
  name       = gate-artifact-probe.mp4
  isShared   = True
  shareSettings keys:
    expiresAt            nullValue      None
    password             nullValue      None
    passwordSalt         nullValue      None
    passwordVerifier     nullValue      None
    requiresPassword     booleanValue   True
    streamToken          nullValue      None
    tokenExpiresAt       nullValue      None

  SECRET-BEARING FIELDS WITH A VALUE: NONE
```

**Artifact (b) part 2 — static proof, covering every document rather than one.**
Every occurrence of the three secret-bearing field names in the codebase is a type
declaration, a comment, or an explicit `null` write:

```
$ grep -rn 'streamToken|passwordVerifier|passwordSalt' src/ api/
src/services/fileService.ts:41,43,46   type declaration (marked LEGACY, READ-ONLY)
src/services/fileService.ts:527,528,529  passwordSalt: null / passwordVerifier: null / streamToken: null
...remaining matches are comments and one test docstring

$ grep -rn 'crypto.subtle|PBKDF2' src/
  no client-side password crypto remains

$ grep -rn 'firebase|firestore' src/pages/public/SharedFilePage.tsx
  none — the public page has no Firebase import at all
```

So even if a future rules change regressed, there is nothing in these documents to
hand out. That is why (b) is the stronger half of the pair.

Probe cleanup: document deleted (`http=200`) and the throwaway account deleted
(`http=200`). The follow-up owner read returns 403 rather than 404 because the
rules evaluate `resource.data` on a missing document — expected, not a failed
delete.

#### Sharing verified end to end on production — 2026-08-27

Rules and code are back in sync. Full round trip against
`https://hcloud-pi.vercel.app`, password-protected share:

```
1. share-create (authenticated)
     requiresPassword=True  blob len=494  expiresAt=2026-09-07T05:23:55Z

2. share-resolve, NO password                        -> 401
     {"name":"share.bin","size":131072,"requiresPassword":true,
      "error":"This file is password protected"}          <- no streamUrl

3. share-resolve, WRONG password                     -> 401
     {"...","error":"Incorrect password"}                 <- no streamUrl

4. share-resolve, CORRECT password                   -> 200
     {"...","streamUrl":"/api/telegram/stream?fileId=…&name=share.bin",
      "downloadUrl":"…&download=1"}

5. GET the returned streamUrl with Range: bytes=0-99  -> 206
     Content-Range: bytes 0-99/131072
     Content-Length: 100        (100 bytes received)

6. tampered blob                                     -> 404
```

Steps 2 and 3 are the security property: display metadata is returned, but nothing
streamable, and the password is checked server-side. Step 6 confirms GCM rejects a
tampered capability rather than degrading.

**Residual weakness, not fixed in Stage 1 (was S4).** The `streamUrl` handed back in
step 4 is `?fileId=<telegram handle>` with **no auth of its own**, so it is itself a
bearer capability: anyone who obtains that URL can stream without the password, and it
does not expire. The password gate is real, but what it protects is a long-lived
handle rather than a short-lived token.

Not a regression — this is pre-existing behaviour of `/api/telegram/stream`. It is
strictly better than before (the handle used to be readable from Firestore without any
password at all). Proper fix: have `share-resolve` mint a short-TTL stream token and
have the stream endpoint require it, so `?fileId=` stops being accepted from the
public path. Scheduled with the `bot`-mode demo hardening.

#### Follow-ups found during Stage 1 — not fixed here

- **Hard delete reclaims no Telegram storage — CORRECTNESS DEFECT, promoted to
  Stage 2's definition of done. See §16.**
- **Old share links break.** They are `/s/:id` with no fragment, and share documents
  are no longer publicly readable, so they now show "missing its access key. Ask the
  owner to re-share". Acceptable at zero users; noted so it is not rediscovered as a
  bug.
- **Account-mode public links** are refused at mint time with copy pointing at
  Telegram (R4). The Telegram forwarding path itself is Stage 2 work.

### Stage 2 — Account mode
**Task 2.0 — COMPLETE, 6/6 steps evidenced. See §17 for the transcripts.**
WSS transport was already proven reachable from all five DCs and from the production origin (R1).
Task 2.0 adds the **full MTProto auth-key exchange in a real browser under the production CSP**,
QR login with 2FA, an authorisation assertion, and title-independent channel resolution.
Then: `@hcloud/core` extraction → SharedWorker client → QR login (`auth.exportLoginToken`) with
phone+code and SRP fallback → auto-create the "HCloud Storage" channel → oplog/snapshot index →
resumable chunked upload → Service Worker streaming → remux hook.

**Correction, 2026-09-03: `help.getConfig` is NOT proof of authentication.** An earlier version of
this plan and of the lab page called it an "authenticated API call". It is not. It requires only a
valid auth key and working transport encryption, and says nothing about the user being signed in.
Evidence: in one run it succeeded at 16:43:48 while sign-in did not happen until 16:46:07. Anywhere
authorisation must be proven, the assertion is `users.getFullUser(self)`, which does require it.

**Task 2.3a defect found on the first real run, 2026-09-04: `User info is not cached yet`.**
The first upload of a real file died between hashing and sending. `uploadFile` reads the signed-in
user to pick its part-count cap
(`highlevel/methods/files/upload-file.js:101` — `client.storage.self.getCached()?.isPremium`), and
`getCached()` **throws** on an empty cache rather than returning null; the `?.` is dead code.

The cache is `CurrentUserServiceProxy._cached` in **the page's `TelegramWorkerPort`**, not in the
worker, and nothing fills it except the sign-in path (`store`/`storeFrom`/`update`), an explicit
`fetch()`, or a `self_sync` broadcast — which the worker emits only on those same calls
(`highlevel/worker/worker.js:223`). **No API call populates it**, raw or high-level. So the failure
is not confined to a restored session: a second tab opened seconds after a successful sign-in fails
identically, because the cache is per-port and `self_sync` fires on change, not on connect.

Fixed at initialisation, not at the call site: `getMtprotoClient()` is now async and awaits
`port.connect()` (which connects the worker's client and fetches `self`) plus an explicit
`storage.self.fetch()`, so readiness is part of *getting* a client and no call site can forget it.
`cachedSelfId()` makes the cache state visible in both lab transcripts. The Task 2.0 gate now
reports the client-ready duration alongside the first-RPC duration and attributes the handshake to
neither — which of the two carries it is an mtcute internal, and the gate's pass/fail signal is the
pre-connect IndexedDB key check, never a duration.

**Carried into Task 2.3b — hash in the same pass as the send.** 2.3a hashes the file, then uploads
it, which reads every byte twice: ~24 s of pure I/O on a 2.5 GB file before a single part is sent.
It is that way because the source digest is the reference the read-back is compared against and must
not be derived from anything the upload path touched. 2.3b hand-rolls the sender loop for the part
bitmap anyway; the hasher must be fed from the same read, producing the root in one pass. The digest
stays independent of what is *sent* — it is taken from the bytes as they leave the `File`, before
they enter the sender.

### Stage 3 — Product polish
Virtualized 10 k-file lists, folder upload, drag-to-move, multi-select, URL-addressable folders,
the a11y pass, route-level code splitting, dependency pruning, dead-code removal.

### Stage 4 — Desktop and Android
Tauri desktop with a watched folder; Android; sync via the same oplog. Only after Stage 3.

---

## 11. Proof required per stage — no exceptions

A stage is not complete without these artifacts committed:

- [ ] curl / HTTP transcripts for every endpoint touched
- [ ] **SHA-256 match on a >2 GB multi-part file**, round-tripped
- [ ] resume-after-refresh recording
- [ ] 500-file folder upload
- [ ] 10 000-file list sustaining 60 fps
- [ ] seek-storm test (rapid seeks; verify aborts and no leaked requests)
- [ ] `FILE_REFERENCE_EXPIRED` simulation with successful recovery

---

## 12. Removed by this decision

`api/telegram/send-code.ts`, `api/telegram/verify-code.ts`, `api/telegram/session-token.ts`,
`upload-server/` (the entire relay), `deploy/oracle/`, gramjs from every runtime, Firebase Auth,
Firestore (§R6), the Render dependency, and the `crypto-browserify` / `stream-browserify` /
`vm-browserify` polyfills.

**Sequencing:** these are deleted at the **end of Stage 2**, once account mode is proven — not
during Stage 0 or 1, which still run on the bot path.

---

## 13. Defect inventory (carried forward)

### Data-loss and security
| # | Defect | Where |
|---|---|---|
| S1 | Trash can hard-delete a live file — six pages share `fileStore.files`; effects run after paint | `fileStore.ts:59-112`, `TrashPage.tsx:99-112` |
| S2 | Move-to-root loses files — `folderId \|\| ''` writes `parentId: ''`; root queries `== null` | `FilesPage.tsx:623`, `fileService.ts:350` |
| S3 | Share passwords are cosmetic — anonymous `get` returns `shareSettings.streamToken` | `firestore.rules:30`, `SharedFilePage.tsx:188-222` |
| S4 | `?fileId=` stream has no auth — any `file_id` streams any managed file | `api/telegram/stream.ts` |
| S5 | `session-token` never binds session→uid | `session-token.ts:112-122` |
| S6 | Telegram client cache keyed on `session.substring(0,50)` — prefix collision leaks another user's client | `upload-server/server.ts:390` |
| S7 | No token revocation — `unshareFile` nulls the doc, minted tokens live up to 7 days | `fileService.ts` |
| S8 | `emptyTrash` reuses a committed `WriteBatch` — throws above 400 items | `fileService.ts:628-643` |

### Tier 1 — visibly broken
| # | Defect | Where |
|---|---|---|
| B1 | Global search does nothing — bound to local `useState`, pipeline reads `uiStore` | `Header.tsx:25,84-85` |
| B2 | Grid/list toggle does nothing — list view unreachable; `setViewMode` has zero callers | `Header.tsx:26` |
| B3 | Stray comment renders as visible text over the upload backdrop | `UploadModal.tsx:40` |
| B4 | Drag-and-drop always uploads to root — `useCallback(…, [])` freezes `currentFolder = null` | `FilesPage.tsx:72-79` |
| B5 | Long videos die at 10:00 — `DEFAULT_TTL = 600`, same URL reused for later ranges | `chunkedUploadService.ts:92` |
| B6 | Backend race on cold start → uploads take the wrong path, files refuse to open after refresh | `authStore.ts:186-187`, `useUpload.ts:56` |
| B7 | mkv/avi/wmv/flv always error — correct-but-undecodable MIME, no `canPlayType()` gate | `fileTypes.ts:28-38` |
| B8 | Managed streams send `application/octet-stream` — `guessMime` reads Telegram's extensionless path | `stream.ts:71` |
| B9 | Folders don't open on 4 of 5 pages — `onOpenFolder` only supplied by FilesPage | `useFileActions.ts:40-43` |
| B10 | Rename/Move are dead menu items outside FilesPage | `StarredPage.tsx:66-75` et al. |
| B11 | Share-page overlay permanently covers the video — no `pointer-events-none` | `SharedFilePage.tsx:363-371` |
| B12 | Public share "Download" streams instead of saving — missing `&download=1` | `SharedFilePage.tsx:162` |
| B13 | Empty text file → blank modal, no close button (`''` is falsy) | `PreviewModal.tsx:147` |
| B14 | Clicking a .zip/.exe buffers the whole file into memory | `useFileActions.ts:113-124` |
| B15 | Create-share fails silently — `try/finally`, no `catch`, and `shareFile` throws | `ShareDialog.tsx:39-53` |
| B16 | Bulk delete always claims success | `FilesPage.tsx:549-557` |
| B17 | Two theme systems; Settings choice discarded on reload; unguarded module-level `JSON.parse` | `ThemeProvider.tsx` vs `uiStore.ts:29-41,63-74` |
| B18 | Spacebar plays but never pauses — stale `togglePlay` closure | `VideoPreview.tsx:87-101` |
| B19 | Preview download saves a file named `stream`, no extension | `useFileActions.ts:204-217` |
| B20 | Can't re-select the same file after failure — input `value` never reset, no retry | `UploadZone.tsx:35-40` |

### Performance and a11y
No pagination or `limit()` anywhere — every list fetches the user's whole collection.
`getStorageStats()` re-runs on every `files.length` change. `searchFiles()` refetches everything
per keystroke. Base64 thumbnails stored inside documents (3–40 KB per row). No virtualization.
~1.4 MB uncompressed JS, zero route splitting. `displayFiles.sort()` mutates Zustand state during
render. React Query mounted with zero `useQuery` calls.
`maximum-scale=1.0, user-scalable=no` plus global `touch-action: manipulation` disable pinch-zoom
(WCAG 1.4.4). Three `aria-label`s outside `components/ui/`; zero `role="dialog"`, focus traps or
focus restoration across seven hand-rolled modals. Scrub bars are `<div onClick>`. Mobile
selection bar sits under the bottom nav.

---

## 14. Environment variables — what reaches the client, and why

**Two mechanisms put a value into the client bundle, and only one is obvious:**

1. A `VITE_` prefix — Vite inlines these automatically.
2. `vite.config.ts` `define` — inlines **any** name, prefix or not. This is how the
   unprefixed `FIREBASE_*` values reach `dist/`, and it is the same mechanism that
   previously carried the bot token.

**So a missing `VITE_` prefix is NOT evidence that something is server-only.** Check
the `define` block too.

### Allowed in the client — public identifiers, not credentials

| Variable | Why it is safe |
|---|---|
| `FIREBASE_API_KEY` | Firebase web config is public by design; security comes from Firestore rules |
| `FIREBASE_AUTH_DOMAIN` | same |
| `FIREBASE_PROJECT_ID` | same |
| `FIREBASE_STORAGE_BUCKET` | same |
| `FIREBASE_MESSAGING_SENDER_ID` | same |
| `FIREBASE_APP_ID` | same |
| `VITE_UPLOAD_SERVER_URL` | a hostname the browser must connect to |
| `VITE_API_BASE_URL` | a path prefix |

### Never in the client

`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `STREAM_TOKEN_SECRET`, `ADMIN_SECRET`.
Read only by `api/` functions. A hit is a live incident — see R8 for what happened
the one time it was true.

### Expected to become client-visible in Stage 2 — NOT a leak

`TELEGRAM_API_ID` and `TELEGRAM_API_HASH`.

Browser MTProto cannot work without them, and every third-party Telegram client ships
its own — Telegram Web included. They are **app** identifiers, not user credentials:
they grant access to no account. The mitigation is 2–3 registered `api_id`s selected
by remote config (R5), not secrecy.

**Do not "fix" this later by removing them.** Doing so breaks account mode. The
bundle guard reports them as a note and passes.

### Enforcement

`scripts/check-bundle-secrets.mjs` runs inside `npm run build` and enforces this
list explicitly rather than guessing from name patterns. Verified in both directions:

```
clean dist/ ......................................... exit 0
TELEGRAM_CHAT_ID value planted in dist/ ............. exit 1
TELEGRAM_API_HASH planted in dist/ .................. exit 0 + "expected" note
VITE_UPLOAD_SERVER_URL in env ....................... exit 0
VITE_TELEGRAM_BOT_TOKEN in env ...................... exit 1
```

Known limitation: `TELEGRAM_CHAT_ID` is a bare integer, so the exact-value check could
in principle collide with an unrelated number in the bundle. It does not today. If it
ever false-positives, narrow that one entry rather than removing the check.

### Scheduled for removal — do NOT remove yet

| Variable | Remove when | Why it must stay for now |
|---|---|---|
| `UPLOAD_SERVER_URL` | account mode lands | backs the live Render relay |
| `VITE_UPLOAD_SERVER_URL` | account mode lands | same, and it is named in the CSP `connect-src`/`media-src`; removing it before the relay is gone breaks BYOD upload and playback |
| `FIREBASE_PROJECT_ID` (duplication) | Firestore is deleted in Stage 2.7 | currently set per-environment **and** required server-side by `api/_lib/firebaseAuth.ts`, which rejects every authenticated request without it. Consolidate at 2.7, not before. |

### `TELEGRAM_CHAT_ID` — two separate problems

1. **Personal DM, not a channel.** It points at the operator's own DM with the bot, so
   managed mode stores every demo user's files there. Already noted in §2.5; moving it
   to a dedicated operator channel is **part of the bot-mode demo work**, not a new
   item.
2. **Currently misconfigured (found 2026-08-27).** It is set to the **bot's own numeric
   id** — the token's prefix — in both local `.env` and Vercel, most likely copied from
   the rotated token. Every managed upload fails:

```
$ curl -X POST https://hcloud-pi.vercel.app/api/telegram/managed-upload
{"success":false,"error":"Forbidden: the bot can't send messages to the bot"}
[http=400]
```

Reproduced directly against the Bot API: `sendDocument` with `chat_id` = bot id gives
exactly `403 Forbidden: the bot can't send messages to the bot`. A bot cannot message
itself. Fix by pointing it at a real chat or, preferably, the dedicated channel from
problem 1.

---

## 15. Testing hygiene

### Assert the identity you are actually authenticating as

While capturing the Stage 1 rules artifact, a Firestore `create` was denied and the
rules looked broken. They were correct. The script did:

```bash
UID=$(echo "$SU" | ...)      # UID is a READONLY variable in bash
```

`UID` is a bash built-in holding the shell's own user id, so the assignment was
silently ignored and the document was written with `userId: 197612`. The ownership
rule `request.resource.data.userId == request.auth.uid` then correctly refused it.

A silently wrong variable made a correct security rule look like a failure — and the
tempting "fix" would have been to loosen the rule.

**Rule: any future rules test must assert the identity it is authenticating as before
drawing a conclusion from an allow or a deny.** Print the uid from the token and
compare it to the uid being written. Never infer rule correctness from a single
request whose inputs you have not verified.

---

## 16. Known issue: orphaned bytes (hard delete does not delete)

**Severity: correctness defect, not a cosmetic follow-up.** For a storage product,
"delete" that does not delete is a broken promise about the user's data.

`telegramService.deleteFromTelegram` is a hardcoded `return false`. So `purgeItem`
removes the index record and **leaves the bytes in Telegram permanently**, with
nothing left pointing at them. Every hard delete performed so far has orphaned its
content.

### 16.0 Answered 2026-09-05: it is an unimplemented stub, and its stated reason does not apply to account mode

The function's own comment gives the reason: *"Reclaiming Telegram storage would need a
server-side endpoint holding the bot token"*, plus the Bot API's 48-hour deletion window. **Both
constraints are real — and both are bot-mode constraints only.**

- **Bot mode**: the token is server-only by invariant 3, so the browser genuinely cannot call
  `deleteMessage`; and the Bot API refuses to delete a message older than 48 hours. A server
  endpoint would be required. This is a real limitation.
- **Account mode**: the browser holds the user's own MTProto session, and the channel is one the
  user created and administers. `channels.deleteMessages` (mtcute: `deleteMessagesById`) accepts up
  to 100 message ids per call and has **no 48-hour restriction** for a channel admin. Deleting your
  own channel messages is an ordinary operation. **Nothing blocks it. It was simply never written**,
  because the stub predates account mode being primary.

So: **a stub, not a limitation.** The comment is stale rather than wrong — it describes the mode it
was written for.

**Cost to finish, account mode:** roughly half a day plus its gate.

- One `deleteMessagesById(chatId, ids)` per 100 logical parts. A 2.5 GB file is 3 messages, so one
  call; a 100 GB file is ~100 messages, still one call.
- The ordering is the whole correctness question: **mark the manifest `deleting` and persist it
  first, delete the messages, then remove the manifest.** A crash between steps then leaves a
  resumable state rather than a half-deleted file that is still listed and no longer openable.
  Partially-deleted must never be addressable (§8).
- The destructive funnel already defers the commit until the undo window elapses, so undo cancels
  the deletion outright rather than trying to reverse it — that half exists and is tested.
- **Gate:** delete a multi-part file, then show `getMessages` returning nothing for every part id,
  the manifest gone, and the space reclaimed in the user's own Telegram client.

**Until it lands, soft delete only, and the UI must not claim storage was reclaimed** — otherwise a
user's Telegram storage grows forever with no way to reclaim it, which is a broken promise about
their data rather than a missing feature.

### Added to Stage 2's definition of done

Stage 2 is not complete until real deletion works in both backends:

- **`account` mode** — `messages.deleteMessages` over MTProto for every part of the
  file, then remove the index record. Parts are 1 GiB each, so a multi-GB file is
  many messages: deletion must be batched, resumable, and must not leave a partially
  deleted file addressable.
- **`bot` mode** — Bot API `deleteMessage` per chunk in the operator's channel.

Ordering rule: **delete the Telegram messages first, then the index record.** The
reverse orphans bytes on any partial failure, which is exactly the current bug. A
failed message delete must leave the index entry intact so the operation is
retryable.

### Until it works, the UI must not claim storage was reclaimed

No "freed X MB", no storage-used figure that assumes purge worked. Say the record was
removed. Overstating this is worse than saying nothing, because the user then deletes
more to reclaim space that never comes back.

### Finding the existing orphans later

They are recoverable, because Telegram is the source of truth and the index is
derived (invariant 2):

1. Enumerate messages in the storage channel — `messages.getHistory` for `account`
   mode. Bot API cannot read history, so `bot`-mode orphans need the operator's own
   account, not the bot.
2. Build the set of `(chatId, messageId)` pairs referenced by the index (§5.2 stores
   both, precisely so this is possible).
3. Anything in the channel and not in the index is an orphan.

Cost estimate: one `getHistory` pass over the channel, ~100 messages per request, so
a channel with 10 000 messages is ~100 requests plus `FLOOD_WAIT` backoff — minutes,
not hours. Cheap enough to run as a periodic reconciliation job rather than a one-off
migration.

Caveat to check before trusting the result: a message the user posted to that channel
by hand would also appear as an orphan. Reconciliation must report candidates for
review, not delete them automatically.

---

## 17. Task 2.0 gate - browser MTProto

**Build under test: `820bdec`, built 2026-09-03T09:39:23.957Z, marker schemaVersion 1.**
Every transcript below carries that fingerprint on its first line, so each one identifies the
build that produced it. This exists because an earlier transcript came from a stale browser tab
holding pre-fix code and read as valid; establishing that took a string-by-string diff of `dist/`.
External signals (dcOptions counts, timings) are corroboration at best and are never used to infer
which build ran.

### 17.1 Verification boundary - read this before trusting anything below

**Everything in section 17 was verified locally, in a real browser, against the real production
CSP** (served by `scripts/serve-with-production-csp.mjs`, which reads the policy live from
`vercel.json` so it cannot drift from what deploys).

**Nothing in section 17 was verified on the deployed origin.** The Vercel preview sits behind
deployment protection and 302s to SSO, so it could not be driven. The untested difference is the
origin string only - R1 measured that Telegram's WSS endpoint accepts any `Origin`, including the
production domain - but that is an inference, not a measurement. Do not describe Task 2.0 as
verified in production.

### 17.2 What the CSP needed

```
script-src   + 'wasm-unsafe-eval'          mtcute's crypto is WebAssembly
connect-src  + wss://*.web.telegram.org    MTProto transport
```

`'wasm-unsafe-eval'` only - deliberately not the blanket `unsafe-eval` that made the earlier gramjs
browser attempt untenable. `worker-src blob:` was added and then **removed**: Vite emits the
SharedWorker as a real same-origin asset, so `worker-src 'self'` is sufficient, verified by
re-running the gate with `blob:` dropped.

### 17.3 Run 1 - created branch (channel deleted beforehand)

Exercises: reused-auth-key branch, 2FA, authorisation assertion, **`PATH=created`**.

```
# build 820bdec - built 2026-09-03T09:39:23.957Z - marker schemaVersion 1
# captured 2026-09-03T12:57:46.445Z

[PASS] SharedWorker available - one client, shared across tabs
[PASS] Auth key + transport - reused persisted auth key (193 ms - no handshake performed)
[PASS] Encrypted MTProto call (help.getConfig) - proves a valid auth key, NOT authorisation
       - help.getConfig returned 19 dcOptions (informational)
[PASS] QR login (+ 2FA if enabled) - signed in as Anonymous
[PASS] Authorisation proven (users.getFullUser self) - users.getFullUser(self) -> id 1734483460
[PASS] Storage channel (resolved by pinned marker, never by title) - created, id -1004332910998

12:56:40.286  build 820bdec - built 2026-09-03T09:39:23.957Z - marker schemaVersion 1
12:56:40.289  persisted auth key found in IndexedDB - this run will REUSE it, not perform a handshake
12:56:40.289  SharedWorker connected (hcloud-mtproto)
12:56:40.289  calling help.getConfig
12:56:40.483  OK: reused persisted auth key, help.getConfig -> 19 dcOptions (193 ms)
12:56:40.488  primary DC before login: 5
12:56:40.697  QR updated, expires 12:57:11
12:57:11.203  SESSION_PASSWORD_NEEDED - login token accepted, 2FA required
12:57:11.447  password hint received
12:57:20.476  OK: signed in as Anonymous
12:57:20.704  OK: authorisation proven - users.getFullUser(self) returned id 1734483460
12:57:20.707  primary DC after login: 5
12:57:36.066  PATH=created  created channel -1004332910998 (marker v1 pinned, installation 34e67665)
```

Notes: the 2FA prompt appeared 244 ms after the login token was accepted, and the hint arrived
244 ms after that - the field renders before the hint, which is the fix for the earlier 3-4 second
blank screen. "Anonymous" is the account's genuine `firstName`: there is no such placeholder
anywhere in `src/` (`grep -rn "Anonymous" src/` returns nothing), and the numeric id is now printed
alongside it so this cannot be ambiguous again.

### 17.4 Runs 2 and 3 - steps 1-3 only, QR never scanned

Both runs stop at "waiting for you to scan". They evidence the reused-auth-key branch, the
encrypted call, and QR issuance and refresh - nothing after that.

```
# captured 2026-09-03T12:58:59.293Z
[PASS] Auth key + transport - reused persisted auth key (194 ms - no handshake performed)
[PASS] Encrypted MTProto call - help.getConfig returned 21 dcOptions (informational)
[    ] QR login (+ 2FA if enabled) - waiting for you to scan
[    ] Authorisation proven (users.getFullUser self)
[    ] Storage channel (resolved by pinned marker, never by title)

12:58:24.352  QR updated, expires 12:58:55
12:58:55.222  QR updated, expires 12:59:26     <- 30 s refresh, unscanned token replaced
```

```
# captured 2026-09-03T13:00:17.365Z
[PASS] Auth key + transport - reused persisted auth key (190 ms - no handshake performed)
[PASS] Encrypted MTProto call - help.getConfig returned 19 dcOptions (informational)
[    ] QR login - waiting for you to scan
13:00:08.677  QR updated, expires 13:00:39
```

**dcOptions moved 19 -> 21 -> 19 across three runs minutes apart on one build.** That is the
concrete justification for treating it as informational: it is a server-side detail Telegram changes
at will, and any logic keyed on it would be flaky. Recorded here as the evidence, not as a metric.

### 17.5 Run 4 - stored-id branch (continuation of run 3)

Exercises: **`PATH=stored-id`**, the fast path where a stored channel id is validated against its
pinned marker before being trusted.

```
# captured 2026-09-03T13:00:57.598Z

[PASS] SharedWorker available - one client, shared across tabs
[PASS] Auth key + transport - reused persisted auth key (190 ms - no handshake performed)
[PASS] Encrypted MTProto call (help.getConfig) - proves a valid auth key, NOT authorisation
       - help.getConfig returned 19 dcOptions (informational)
[PASS] QR login (+ 2FA if enabled) - signed in as Anonymous
[PASS] Authorisation proven (users.getFullUser self) - users.getFullUser(self) -> id 1734483460
[PASS] Storage channel - reused-stored-id, id -1004332910998

13:00:08.261  build 820bdec - built 2026-09-03T09:39:23.957Z - marker schemaVersion 1
13:00:08.267  persisted auth key found in IndexedDB - this run will REUSE it, not perform a handshake
13:00:08.457  OK: reused persisted auth key, help.getConfig -> 19 dcOptions (190 ms)
13:00:08.460  primary DC before login: 5
13:00:08.677  QR updated, expires 13:00:39
13:00:39.211  SESSION_PASSWORD_NEEDED - login token accepted, 2FA required
13:00:39.450  password hint received
13:00:48.687  OK: signed in as Anonymous
13:00:48.953  OK: authorisation proven - users.getFullUser(self) returned id 1734483460
13:00:48.954  primary DC after login: 5
13:00:49.602  PATH=stored-id  reused existing channel -1004332910998 (marker v1 validated)
```

**Run 4 is run 3 continued, not a separate run.** Its log prefix is byte-identical to run 3's -
same `13:00:08.261` fingerprint line, same `13:00:08.677` QR line. Run 3's transcript was captured
mid-run at 13:00:17; the scan happened at 13:00:39 and the transcript was captured again at
13:00:57. Recorded because it changes what the pair proves: one completed login, not two.

### 17.6 Two accounts were used - not an error in the transcripts

Testing used **two different Telegram accounts**, so the transcripts contain two user
ids. This is expected, not a mistake:

| Account | User id | Channel |
|---|---|---|
| A | `1734483460` | `-1004332910998` |
| B | `785286897` (@hariomgupta70427) | `-1004317133683` |

That is also why run 1 shows `PATH=created`: account A had no storage channel at that
point, so creating one was correct.

### 17.6b All six steps PASS - the three gaps are closed

The gaps recorded in an earlier revision of this section are now evidenced.

**Fresh auth-key exchange - PASS.** The label is not a timing inference: the log
declares the precondition first, having read IndexedDB before connecting.

```
# build 820bdec - built 2026-09-03T09:39:23.957Z - marker schemaVersion 1
# captured 2026-09-03T13:54:47.329Z

[PASS] SharedWorker available - one client, shared across tabs
[PASS] Auth key + transport - fresh auth-key exchange (2295 ms)
[PASS] Encrypted MTProto call (help.getConfig) - proves a valid auth key, NOT authorisation
       - help.getConfig returned 19 dcOptions (informational)
[PASS] QR login (+ 2FA if enabled) - signed in as Hariom Gupta
[PASS] Authorisation proven (users.getFullUser self) - users.getFullUser(self) -> id 785286897
[PASS] Storage channel (resolved by pinned marker, never by title) - adopted-via-marker,
       id -1004317133683

13:53:47.620  build 820bdec - built 2026-09-03T09:39:23.957Z - marker schemaVersion 1
13:53:47.632  no persisted auth key - this run must perform a FRESH auth-key exchange
13:53:47.632  SharedWorker connected (hcloud-mtproto)
13:53:47.632  calling help.getConfig
13:53:49.926  OK: FRESH auth-key exchange completed, help.getConfig -> 19 dcOptions (2295 ms)
13:53:49.927  primary DC before login: 2
13:53:50.116  QR updated, expires 13:54:21
13:54:23.337  SESSION_PASSWORD_NEEDED - login token accepted, 2FA required
13:54:23.489  password hint received
13:54:32.368  OK: signed in as Hariom Gupta (@hariomgupta70427)
13:54:32.558  OK: authorisation proven - users.getFullUser(self) returned id 785286897
13:54:32.559  primary DC after login: 5
13:54:36.380  PATH=adopted-via-marker  reused existing channel -1004317133683
              (pinned marker v1, installation b8dc3260)
```

2295 ms fresh against 190-194 ms reused, with `no persisted auth key` logged before the
connection. The step could have failed, which is what makes it a gate.

**`PATH=adopted-via-marker` - PASS.** Same run, final line. Reached after **Reset local
session** plus closing all tabs, so there was no stored channel id and the channel was
rediscovered by its pinned marker on an account that already owned one. This is the run
that proves title-independent resolution.

**Session revocation - PASS.** Reported as `REVOKED: AUTH_KEY_UNREGISTERED`, the client
torn down and local state wiped rather than a stale signed-in UI or a retry loop.

**DC migration in the browser - evidenced.** `primary DC before login: 2` then
`primary DC after login: 5` in one run. An unauthorised connection lands on DC 2 and
authorisation migrates it to DC 5, transparently, in a browser. That was an open risk.

### 17.6c Defects this gate surfaced, and what was done

Each of these was a real bug found only by running the gate, not by testing it.

- **The gate could not fail.** "handshake completed in 88 ms" on a run that performed no
  handshake. A persisted key is now detected before connecting and the two cases are
  labelled differently.
- **A stale tab produced a valid-looking transcript from pre-fix code.** Every log now
  opens with the commit sha, build time and marker schemaVersion.
- **Three of four transcripts were lost to hand-selecting the `<pre>`.** Copy log and
  Download .txt added.
- **`help.getConfig` was called an authenticated call.** Corrected; authorisation has
  its own assertion.
- **A destroyed client survived reload.** The SharedWorker outlives a page, so after a
  revocation every later run failed until all tabs were closed. Reset and revocation now
  call a `resetSession` custom method inside the worker, which disposes the client,
  deletes its own IndexedDB, and mounts a fresh client under the same worker name.
  Versioning the worker name was rejected: a SharedWorker is keyed on (script URL, name),
  so a new name creates a SECOND worker while the old one lives on — two clients on one
  auth key, i.e. manufacturing the `AUTH_KEY_DUPLICATED` this design exists to prevent.
- **The transcript header showed blanks.** Revocation reset the step list, so the header
  contradicted its own body. Revocation now marks the running step failed and leaves
  earlier passes intact.
- **The QR refresh cycle was invisible.** A log reading "expires 13:46:15" followed by an
  acceptance at 13:46:17 looked like a token accepted after expiry. Tokens are now
  numbered, and a lapse is logged explicitly.
- **Channel discovery could create a duplicate.** Covered in §17.6d.

### 17.6d Channel discovery: the data-loss path, and why it is closed

Cold start DOES enumerate dialogs — `iterDialogs()`, narrowed to broadcast channels the
user created, then each candidate's pinned message. The bug was never a missing
enumeration; it was the error handling around it.

`create` now requires **all three** of: enumeration completed, every candidate
definitively checked, no marker found. Specifically:

- A transient failure (FLOOD_WAIT, TIMEOUT, MIGRATE, or any non-RPC error) is a hard
  stop, never a no-match. Unknown errors count as transient: a false "transient" costs
  one bounded retry, a false "permanent" costs a duplicate channel.
- Candidates are filtered on `isCreator` **before** any marker read. Each read is two
  RPCs, so scanning every dialog would issue hundreds of calls on a large account —
  precisely what provokes the FLOOD_WAIT that turned this into the data-loss path. The
  filter is free, since the flag comes from the dialog already in hand.
- Retries are **bounded and resumable**. Channels confirmed markerless are remembered
  for the session, so attempt 2 does not re-pay for them. Only a definite negative — the
  read succeeded and there was no marker — may enter that cache; caching an error would
  turn "could not check" into "checked, not ours" and let a retry skip the real channel.
- FLOOD_WAIT is honoured only up to **45 s**. Above that, stop and surface the real
  number, because sitting silently through an hour-long wait is the same hang in a
  different shape.
- Multiple marked channels: adopt the **oldest** (by the marker's own `createdAt`, not by
  id ordering) and log every ignored one loudly, since it may contain files.

Outcomes are exactly four, all visible: resolved, `ChannelRateLimitedError`,
`ChannelDiscoveryFailedError`, or a propagated permanent error. No path waits
indefinitely; no path creates after an incomplete scan.

### 17.7 What IS evidenced

- Browser MTProto works under the production CSP: an encrypted `help.getConfig` returned real
  `dcOptions` in 190-194 ms across four independent runs.
- QR login completes, including **2FA via mtcute's own SRP** (`account.getPassword` ->
  `computeSrpParams` -> `auth.checkPassword`). The password is never sent to Telegram, never sent to
  us, never logged, never stored.
- Authorisation is separately proven by `users.getFullUser(self)` -> id `1734483460`.
- Channel resolution never matches on title. All three paths are demonstrated:
  `PATH=created`, `PATH=stored-id`, `PATH=adopted-via-marker`.
- One client for the browser, owned by the SharedWorker. **The two-tab single-client assertion
  remains Stage 2.2's gate item and is not claimed here.**

### 17.8 Lesson recorded

The gate initially could not fail. It reported "handshake completed in 88 ms" on a run that
performed no handshake, because timing cannot distinguish a reused auth key from a fresh exchange.
The fix was to check for a persisted key *before* connecting and label the two cases differently.

Generalised: **a step whose pass condition is satisfied by doing nothing is not a gate.** Prefer a
precondition you can read directly over a signal you have to interpret.

---

## 18. Task 2.3a gate — real bytes, browser to Telegram and back

**PASS, 2026-09-04.** A 323.4 MB file uploaded from the browser into the storage channel over
MTProto, the page reloaded, and the read-back digest compared against the source digest.

**Build attribution, stated exactly.** The run was made on the working tree whose fingerprint read
`build 84fea79-dirty · built 2026-09-04T07:20:29.534Z`. That tree was committed unchanged
immediately afterwards as **`6016d2e`** — no source file was edited between the build and the
commit. So the transcript below belongs to `6016d2e`'s tree, and the `-dirty` stamp in it is not a
discrepancy to be explained away: it records that the tree was uncommitted at build time.

```
source root   deecf84040f5…   324 blocks, 339078874 bytes
read-back root deecf84040f5…  after a page reload
VERDICT: MATCH

hashing    12.4 s   at 26.9 MB/s
upload     31.4 s   at 10.8 MB/s   (512 KiB parts, mtcute pool)
posted     message 4
read-back  223.1 s  at 1.52 MB/s
```

The reload between upload and verify is the whole gate: after it the `File` handle no longer
exists, so a matching digest cannot have been taken from local memory.

### 18.1 What this run cost, and what it bought

Three defects surfaced, all of them things a test suite would not have found:

1. **`User info is not cached yet`** — every returning user, and every second tab, would have hit
   this on their first upload. Root-caused and fixed at client init; see §10 Stage 2.
2. **The progress readout contradicted itself** — "100%" beside "0 of 339078874 bytes", because a
   `percent` field was derived from the hash offset while the byte counter still described the
   upload. The field is gone; percentages are now computed from the byte counts they sit next to.
3. **A failure left no way forward but a page reload.** There is now a retry that resets transfer
   state in place, and the picked `File` is held so retry needs no second pick.

### 18.2 Read-back is 7× slower than upload — cause, not speculation

1.52 MB/s read against 10.8 MB/s write, on the same connection, minutes apart. The asymmetry is
**not** Telegram throttling and **not** a serial download loop. It is two library-side caps in
`@mtcute/core` 0.32.1, neither of them a protocol limit:

| | upload | download (default) |
|---|---|---|
| connection pool | 8 | **2** (non-premium; 8 with premium) |
| requests per connection | `requestsPerConnection`, we passed 4 | `REQUESTS_PER_CONNECTION` = 3, not configurable |
| → workers in flight | 32 requested | **6** |
| `mediaThrottle` bytes in flight | 4 MiB | **2 MiB** (16 MiB with premium) |
| → actual concurrency at our part sizes | 8 × 512 KiB | 6 × 256 KiB |
| chunk size | 512 KiB (we set it) | **256 KiB** (`determinePartSize` for a 339 MB file) |

Sources: `network/network-manager.js:10` (`defaultConnectionCountDelegate`),
`network/middlewares/media-throttle.js`, `highlevel/methods/files/download-iterable.js:216`
(`poolSize × REQUESTS_PER_CONNECTION` workers — so the download was **never** serial),
`highlevel/utils/file-utils.js` (`determinePartSize`).

Normalising the measured numbers by the real concurrency: **1.35 MB/s per upload slot against
0.25 MB/s per download slot.** Concurrency explains part of the gap; a ~5× longer per-request
service time explains the rest, and there are three candidate causes that only a measurement can
separate — Telegram's own storage read latency, the 256 KiB chunk size issuing 1293 requests where
1 MiB would issue 324, and **main-thread contention that is our own fault**: the read-back hashes
with `crypto.subtle` on the page thread while deserialising 1293 chunk messages off the
SharedWorker port, whereas the upload's hashing had already finished before a single part was sent.

**Also found, and it matters more than the throughput:** a download `FLOOD_WAIT` is invisible.
`upload.getFile` is in mtcute's `SILENTLY_SLEEP_METHODS` with a 5 s threshold, and
`downloadAsIterable` calls it with `floodSleepThreshold: Infinity` and `maxRetryCount: Infinity`.
So a rate-limited read is slept through, indefinitely, without a log line — it looks exactly like a
slow read. The worker now installs `floodWaiter({ onBeforeWait })` and records every wait, drainable
from the page via the `takeFloodWaits` custom method.

### 18.3 What was changed, and what is still a measurement

Changed, because the source settles it:

- Download pool raised from 2 to 8 connections, and the `mediaThrottle` download limit from 2 MiB
  to 64 MiB, so **our scheduler decides read concurrency, not a hidden default**. Upload limits are
  deliberately left alone: 4 MiB / 512 KiB = 8 parts in flight, already above the 4 senders 2.3b
  uses, so raising it would only make an upload measurement harder to attribute.
- Read chunk size raised from mtcute's 256 KiB to **1 MiB** — the maximum `upload.getFile` accepts,
  and the size that matches the hash block and the future cipher block (§4.3/§4.4). Four times
  fewer round trips for the same bytes.
- Replacing `network.middlewares` replaces the whole default bundle, so `floodWaiter` and
  `internalErrorsHandler` are restated explicitly. Dropping either would remove retry and error
  recovery from every call in the app.
- `networkMiddlewares` is exported from `@mtcute/core`'s `index.js` but **absent from its
  `index.d.ts`** (verified, 0.32.1), and `@mtcute/core/network/middlewares/*` is not in the
  package's `exports` map so it cannot be deep-imported. The worker therefore types the bundle
  locally and **asserts at module load** that the three factories exist, so a future mtcute that
  drops the export fails loudly instead of silently reverting to a 2 MiB download cap.

Still a measurement, which is what `/lab/storage` → **Probe read speed** produces: raw
`upload.getFile` at 1 MiB, N in flight for N ∈ {1, 2, 4, 8, 16}, 32 MiB per level, no hashing so the
wire is measured rather than the CPU. `floodSleepThreshold: 0` on those calls, which is what makes
the ceiling observable: the flood wait is returned as an error instead of slept through. Levels run
low to high and the sweep stops at the first level that is rate-limited, because past that point
every later number measures the throttle rather than the concurrency.

### 18.4 Read concurrency — MEASURED, 2026-09-04

Probe run on a real connection, 1 MiB per `upload.getFile`, 32 MiB per level, no hashing:

```
N=1    ~3 MB/s
N=4    12.09 MB/s    315 ms mean per request
N=8    12.13 MB/s    591 ms mean per request
N=16   12.11 MB/s   1031 ms mean per request
```

**The operating point is N=4, and the reasoning matters more than the number.** Throughput plateaus
at 4 — the link is the limit, not concurrency — while mean per-request latency keeps climbing
roughly linearly with N. A seek costs one round trip, and 2.3d's entire budget is two seconds of
seek responsiveness, so N=8 would buy 0.3% more bandwidth and make every seek almost twice as slow.
Taking the highest throughput number here would have been the wrong call.

**No `FLOOD_WAIT` appeared at any level, including N=16.** That was an open question — the download
pool was raised from mtcute's non-premium default of 2 to 8, which is what mtcute gives premium
accounts — and it is now answered for this account and this DC. Recorded because the absence of a
limit is evidence too, and because it means the raised caps are not living on borrowed time.

Confirmed by the 2.3b run: read-back went from **1.52 MB/s to 11.1 MB/s** on the same connection, a
7.3× improvement from raising two library caps and the chunk size. The original diagnosis — that the
asymmetry was library-side rather than Telegram throttling — holds.

---

## 19. 🔒 Playback policy — what streams, what downloads, and how the UI says so

**Decided 2026-09-04, prompted by the 2.3a test file being `.mkv`.** Matroska is not playable in a
browser `<video>` element: Chrome, Firefox and Safari ship WebM, not MKV, and iOS ships neither. So
2.3d's playback-and-seek gate could never have passed on that file no matter how correct the read
path was. Storing it is fine. Streaming it is not.

This is locked because it is a user-visible contract, and because getting it wrong means a spinner
that never resolves — the worst possible failure for a media app.

### 19.1 The rule

**Streamable formats stream. Everything else offers download, and says why.** Never attempt
playback that the browser cannot complete; never present "download" as a failure.

This is the same principle already agreed for **R7**: a limitation stated up front is a feature, a
limitation discovered by the user mid-action is a bug.

### 19.2 What streams

A file is treated as streamable only when the **container** is supported by the browser and the
**codecs inside it** are too. Both are checked, because an MP4 holding H.265 or AC-3 fails just as
completely as an MKV holding H.264.

| Container | Extension | Streams natively | Note |
|---|---|---|---|
| MP4 / fMP4 | `.mp4`, `.m4v` | Yes, everywhere | H.264 + AAC is the only combination safe on every target including iOS |
| WebM | `.webm` | Chrome, Firefox, Edge | Safari support is partial and version-dependent; probed, never assumed |
| MP3 / AAC / M4A | `.mp3`, `.aac`, `.m4a` | Yes | Audio |
| Ogg / Opus | `.ogg`, `.opus` | Chrome, Firefox | Not Safari |
| FLAC / WAV | `.flac`, `.wav` | Mostly | Large; range-seek still applies |
| Images, PDF, text | — | Rendered, not streamed | Different path entirely |
| **Matroska** | `.mkv` | **No** | Download only. This is the 2.3a test file. |
| **AVI, WMV, FLV, MPEG-TS, MOV(non-MP4)** | — | **No** | Download only |
| **H.265/HEVC, AV1, VP9 in any container** | — | **Probed** | Hardware-dependent; treated as not streamable unless the browser says otherwise |

Support is decided by asking the browser — `MediaSource.isTypeSupported()` where available, falling
back to `HTMLMediaElement.canPlayType()` — never by an extension allow-list alone. The extension
selects a candidate MIME type; the browser has the final say. A hardcoded list would be wrong on
some device within a month.

### 19.3 What the UI does

- **Streamable**: a play button. Range-served through the Service Worker (2.3c/2.3d).
- **Not streamable**: a download button, plus one line naming the reason in the user's terms — "MKV
  isn't playable in browsers. Download it, or play it in VLC." No spinner, no attempt, no silent
  failure.
- **Uncertain** (codec probe inconclusive): offer play *and* download, with play labelled as "may not
  work in this browser". Never hide the working option behind the uncertain one.
- The file list marks non-streamable files at rest, so the user learns before clicking rather than
  after.

### 19.4 No in-browser remuxing

**ffmpeg.wasm is explicitly rejected**, and this is the reason to write down rather than rediscover:
remuxing in the browser means the bytes must arrive in full, be processed by a ~30 MB WASM build,
and be re-emitted before playback starts. That defeats the entire point of streaming straight from
Telegram — the property being built in 2.3c/2.3d is that the first frame plays after one 1 MiB
range read, not after a 2.5 GB download and a transcode.

The remux hook mentioned in §7 stays a **hook**, not an implementation: if remuxing ever happens it
happens server-side or in a native shell (Stage 4's Tauri/Android builds can call a real ffmpeg),
where it does not sit between the user and the first frame.

### 19.5 Consequence for the test plan

The ~2.5 GB test file is being prepared as **MP4, H.264 + AAC, `moov` atom at the front**, so one
file carries through 2.3b (multi-part upload and resume), 2.3c (range translation) and 2.3d
(playback and seek). A front-loaded `moov` is not a nicety: with it at the end, a player must read
the tail before it can play anything, which turns "first frame fast" into "download the file first"
and would make 2.3d's timing meaningless.

---

## 20. Task 2.3b — multi-part upload, exact resume, one read of the file

Built 2026-09-04. Operable at `/lab/storage`. Not yet exercised against a real file above the 1 GiB
boundary — that is the run this section is waiting on.

### 20.1 Why the sender loop is hand-rolled

`mtcute.uploadFile` cannot do three things 2.3b requires, and none of them are configuration:

1. It owns its own `file_id` and its own part loop, so it cannot report **which** parts Telegram
   acknowledged — and without that there is no bitmap and no exact resume.
2. It cannot be handed an existing `file_id` to continue, so a resumed upload under it would start a
   second, half-empty file and discard the first.
3. It reads from a stream it owns, so the digest had to be taken in a **separate pass beforehand** —
   which is why 2.3a read a 323 MB file twice, and would read 2.5 GB twice.

So `upload.saveBigFilePart` is called directly. It is called with the same options mtcute's own
uploader uses (`kind: 'upload'`, `maxRetryCount: Infinity`, `floodSleepThreshold: Infinity`), so
retry, backoff and flood handling are unchanged — only the loop is ours.

### 20.2 The layout, and why 1 GiB is right

Telegram accepts at most **4000 parts per file** for a non-premium account (`MAX_PART_COUNT`; 8000
with premium). At 512 KiB per part that caps one Telegram file at ≈1.95 GiB. So:

- **1 GiB logical part = 2048 protocol parts.** Inside the non-premium cap with room to halve the
  part size later without a format change. A 2 GiB logical part would not fit at all.
- 1 GiB is an exact multiple of the 1 MiB hash block **and** of the 512 KiB protocol part, so a read
  never straddles a logical-part boundary and **a part boundary is always a hash-block boundary**.
  That is what lets read-back concatenate parts into one hasher and get digests identical to hashing
  the reassembled file.
- One logical part = one Telegram message. Each carries its own `file_id`, its own part count, and
  its own bitmap.
- `logicalPartSize` is **recorded in the manifest** and every offset calculation reads it back from
  there rather than from today's constant — the same discipline as `hashBlockSize`, for the same
  reason: the record describes the layout, the current constant does not.

### 20.3 One pass, hashing and sending together

Read 1 MiB → hash it → split into its two 512 KiB protocol parts → send. A counting semaphore holds
exactly 4 sends in flight; the reader blocks on it, which is what bounds memory to 4 parts rather
than buffering the file.

A semaphore rather than a batched `Promise.all` of 4, deliberately: a batch cannot start its
successor until the **slowest** member lands, so one slow part idles up to three senders. With a
semaphore a slow part costs one slot.

**The digest is taken before the send path can touch the bytes** — from the block as it leaves the
`File`. That keeps it an independent reference rather than a restatement of whatever was
transmitted, which is the property the whole read-back comparison rests on.

### 20.4 Resume, and what makes it exact

Two pieces of state, written together:

- **`sentBitmap`** per logical part — one bit per protocol part, set when Telegram acknowledges it.
- **`durableBytes`** — the offset below which *both* every hash block is recorded *and* every
  protocol part is acknowledged. Computed by walking parts in order and stopping at the first gap,
  then flooring to a 1 MiB boundary.

The flooring is not cosmetic: a resume starting mid-block would hash a short block in the middle of
the file and produce a different root from the same bytes.

Resume then:

1. Refuses the file unless `size` and `lastModified` match the manifest, so two different files can
   never be spliced into one digest.
2. Refuses a **torn record** — if the count of recorded digests disagrees with the acknowledged
   prefix, it stops rather than resuming into a silently wrong root.
3. Re-reads from `durableBytes` only. Bytes below it are never read again.
4. Above the frontier, **skips any part whose bit is already set** rather than re-sending it. Its
   bytes are still read, because hashing must be sequential — that is the asymmetry between the two
   pieces of state, and it is why both exist.

The manifest is written **before the first byte goes up**, then every 16 acknowledged parts and on
every logical-part completion. Per-part writes would be ~5000 IndexedDB transactions on a 2.5 GB
file; batching costs at most 8 MiB of re-sent parts after a crash, which is safe rather than merely
cheap because `saveBigFilePart` is idempotent for a given `(file_id, part)`.

Each logical part is **posted as soon as its bitmap fills**, in order, not all at the end — so an
interrupted upload leaves its finished parts already in the channel and resume has nothing to redo
for them.

### 20.5 What the tests pin

18 tests in `src/test/accountStorage.test.ts`, 15 in `src/test/fileManifest.test.ts`, against a fake
Telegram that stores parts, posts messages and serves the bytes back:

- The root from the single pass **equals `hashBlob`'s root** over the same bytes.
- The file is read **exactly once** — one `slice()` per hash block, no more.
- Every byte is sent exactly once, no `(file_id, part)` pair twice.
- The root is **the same at any logical part size**, so the layout is not baked into the digest.
- After an injected failure, resume completes and produces the same root.
- Resume **re-sends nothing already acknowledged**, and re-reads only from the frontier.
- A different file, and a torn record, are both refused with the reason named.
- Read-back reassembles parts in order and matches; an unposted part is refused rather than hashed
  as a hole.

What the tests cannot cover, and the run must: real 1 GiB boundaries, real `FLOOD_WAIT` under four
senders, and a real interruption rather than an injected one.

### 20.6 Task 2.3b gate — PASS, 2026-09-04

A 2 499 363 605-byte MP4 (H.264/AAC, `moov` at the front) uploaded across three logical parts,
interrupted mid-flight by a page reload, resumed, and verified after a further reload.

```
size          2499363605 bytes   3 logical parts, 4768 protocol parts
root          e8e0392…           MATCH on read-back
upload        ~13.7 MB/s
read-back     11.1 MB/s          (1.52 MB/s before the read-path fix — 7.3x)

resume:  2409/4768 parts already acknowledged
         re-read from byte 1262485504
         1 acknowledged part above the frontier skipped, not re-sent
```

The `1` is the number the bitmap exists for. A frontier-only resume would have re-sent that part;
the bitmap is what makes resume exact rather than merely close. It is small because the sender window
is four parts deep, which is exactly the bound the design predicts — the bitmap's value is that it is
*correct* at any window size, not that it saves a lot at this one.

Read-back at 11.1 MB/s against ~13.7 MB/s upload closes the asymmetry §18.2 opened: the remaining
gap is the ordinary difference between a write and a read, not a structural cap.

---

## 21. Tasks 2.3c and 2.3d — a generic file-opening path

Built 2026-09-04. Operable at `/lab/files`. Not a video player: the same code serves every stored
file, so anything a browser already handles works without a per-type implementation.

### 21.1 Why the Service Worker asks the page for bytes

A ServiceWorker can neither construct nor connect to a SharedWorker. The MTProto client lives in the
SharedWorker (invariant 5), and only the page holds a `MessagePort` to it. So the flow is:

```
<video src="/hcloud-stream/<id>/<name>">
   → ServiceWorker fetch handler
   → postMessage to the page that made the request, with a MessageChannel
   → page: resolve manifest, resolve Range, plan 1 MiB reads, upload.getFile x4 in flight
   → chunks back over the port → ReadableStream → 206 Partial Content
```

Routing bytes through the page is not a detour. It is the only path that keeps one MTProto client
per browser. The cost is that streaming only works while a tab is open, which the worker reports
honestly as a 503 naming the reason rather than a generic failure.

**The Service Worker contains no logic.** No Range parsing, no chunk planning, no MIME decisions —
it forwards the raw `Range` header and returns whatever status and headers the page computes. That
split exists because a root-scope worker must be an unbundled standalone script and so cannot import
the tested modules; duplicating the rules there would put the untested copy in charge of serving
bytes. `src/lib/rangeMath.ts` and `src/lib/openMode.ts` hold the rules, with 40 tests.

### 21.2 Range handling

- `bytes=a-b`, `bytes=a-`, `bytes=-n` (the suffix range a trailing-`moov` MP4 opens with), and no
  header at all.
- An end past the last byte is **clamped**, not rejected.
- A start past the last byte, or any range against a zero-length file, is **416** with
  `Content-Range: bytes */size` — which is how a player learns the true length after guessing.
- A **malformed** range is IGNORED and the whole entity returned, per RFC 7233 §3.1. Malformed and
  unsatisfiable are different, and swapping them breaks playback in exactly one browser while looking
  like a codec problem.
- A multi-range request gets a whole-entity 200 rather than a hand-rolled `multipart/byteranges`. No
  media element asks for one, and a wrong multipart body is worse than a legal 200.

Every read is a 1 MiB-aligned `upload.getFile` with `precise: true`. 1 MiB alignment satisfies both
protocol rules at once — `offset % 4096 == 0`, and never crossing a 1 MiB boundary — and because
`logicalPartSize` is a multiple of 1 MiB, a chunk can never straddle two Telegram documents. That is
asserted rather than assumed: `planChunks` throws if the layout would allow it.

### 21.3 Recovery and cancellation

- **`FILE_REFERENCE_EXPIRED`** is recovered, not surfaced: the reference is a short-lived token, so a
  file left open long enough *will* hit it, and a player that dies there looks like corruption. The
  message is re-fetched for a fresh reference and the read retried once.
- **`FILE_MIGRATE_x`** is handled here too, because this path bypasses mtcute's own download
  iterator, which is where that retry normally lives.
- **Abort on seek** is real rather than cosmetic. Cancelling the response body reaches the page as a
  `cancel` message, which aborts the `AbortController` passed into the in-flight `upload.getFile`
  calls. Without that link the reads would complete and be discarded, holding slots a seek needs.
- A **64 MiB LRU of 1 MiB chunks** is what makes a seek backwards into already-played territory cost
  nothing. Cache hits are counted and shown, so the effect is visible rather than assumed.

### 21.4 Security decisions in the serving path

These are decisions, not defaults, because the Service Worker serves user files from **our own
origin**:

- **HTML is never given a renderable Content-Type.** An inline `text/html` response would execute the
  file's scripts with our origin's privileges — full access to the session, the IndexedDB manifests
  and the SharedWorker port. HTML is shown as `text/plain` source, or downloaded.
- **`X-Content-Type-Options: nosniff`** on every stream response, so a browser cannot sniff a
  different type out of the bytes than the one we chose.
- **SVG renders only in `<img>`**, never in an iframe: `<img>` does not run scripts.
- **PDF is framed, not `<object>`/`<embed>`** — our CSP sets `object-src 'none'`, so an object would
  be blocked. Verified against the live policy.
- **`?d=attachment` always serves `application/octet-stream`**, so a download is never interpreted.
- **`/hcloud-stream/*` is excluded from the SPA rewrite** in `vercel.json` and in the preview server.
  With the fallback applied, a request made before the worker takes control returned `index.html`
  with status 200, which a `<video>` reports as a decode failure. It now 404s with the real reason.

No CSP change was needed: `worker-src 'self'` covers the registration, `media-src 'self'` and
`img-src 'self'` cover same-origin stream URLs, and `frame-src 'self'` covers the PDF frame.

### 21.5 What is on screen

`/lab/files` lists every stored file with the decision made for it — Video, Audio, Image, PDF, Text
or Download only — with the MIME type, the reason, and the user-facing sentence when something will
not open. Opening a file uses the right element for its kind. The activity panel shows ranges in
flight, `upload.getFile` count, cache hits, aborts, reference refreshes and DC migrations.

**The seek storm is a button**, not a manual procedure: five seeks at 85%, 12%, 62%, 31% and 97% —
deliberately out of order and far apart, so each has to discard the read-ahead the previous one
started — each timed from the request to the `seeked` event, with the worst compared against the
2-second budget on screen. A number that has to be timed by hand is a number nobody re-measures.

### 21.6 The first real run failed, and the reporting was the worse bug

**2026-09-04.** Every file failed 17-35 ms after being opened — a text file with
`TypeError: Failed to fetch`, an MP3 and an MP4 with `MediaError` code 4. One Telegram chunk takes
~280 ms by our own probe (§18.4), so **no bytes had been fetched at all**. `canPlayType` had said
"probably" for the MP3.

The viewer reported all of it as "this browser could not decode the file — download it and play it
locally." **That is the defect worth recording, ahead of whatever broke the bridge**: it is the same
false-diagnosis pattern as §18.2's "handshake completed in 88 ms" and §17.8's gate that could not
fail. A broken transport presented as a format limitation, with advice that would have had the user
accept a broken product and stop reporting it.

**Rule, now enforced by tests:** a failure may only be called a decode failure once bytes have
provably been delivered.

`src/lib/mediaFailure.ts` does not interpret `MediaError`; it investigates. `MediaError` code 4
covers "the response was HTML", "the response was a 500", "the body was empty" and "the bytes are a
codec I do not have" with one number, so on any media error the same URL is asked for 16 bytes with
`fetch`, where status, headers and byte count are all visible. The verdict is one of five:

| Verdict | Means | Offers a download? |
|---|---|---|
| `no-response` | the fetch rejected — nothing answered | **no** |
| `error-status` | a response with a 4xx/5xx and a stage header | **no** |
| `empty-body` | 2xx with zero or short bytes | **no** |
| `aborted` | the player cancelled, usually a seek | no (not a failure) |
| `decode` | the exact bytes came back and the browser still refused | **yes** |

Only `decode` offers a download. For a transport failure the panel says so explicitly — offering a
download there would be offering the same broken path and calling it a workaround. 10 tests pin it,
verified to fail when the old always-blame-the-codec behaviour is reintroduced.

**Defects found by reading the code afterwards, all fixed:**

1. **Dropped chunks.** The worker installed a `head`-only port handler and then REPLACED it when
   constructing the `ReadableStream`. Every `chunk`/`end` arriving in between was silently discarded —
   and for a small file that is all of them, in the same task. The body then never closed. One handler
   is now installed with the channel and buffers into a queue the stream drains.
2. **Exceptions escaping the fetch handler.** `pickClient`, `new Headers` and `new Response` sat
   outside the try, so any throw rejected `respondWith` and produced exactly the observed symptom: an
   opaque network error in ~20 ms with no status and no body. Nothing throws out of the handler now;
   every path returns a Response carrying `X-HCloud-Error` and `X-HCloud-Stage`.
3. **One status for every failure.** A missing manifest, a file still uploading, an unavailable
   MTProto client, a silent page and a Telegram read failure were all 500. They are now 404, 409, 503,
   504 and 502, each with a named stage.
4. **The handler was installed behind the Connect button.** A worker registered in an earlier session
   is already controlling the page on load and can be asked for bytes immediately; with no listener
   attached, that request waited for the worker's timeout. `attachRangeHandler` now runs at mount,
   before registration, and calls `startMessages()` — messages from a controlling worker are otherwise
   queued until `DOMContentLoaded`.
5. **A 20-second worker timeout**, longer than any media element waits, so a bridge fault presented as
   a dead player. Now 4 s, reported as 504 with the stage.
6. **`serve:csp` reused a stale instance of itself.** It probes the port, recognises its own
   `X-Served-By`, and exits 0 — correct when only `dist/` changed, since that is read from disk per
   request, but wrong when the SCRIPT changed. A "restart" then silently kept the old behaviour, which
   is why the `/hcloud-stream` fallback fix appeared not to work. The script now advertises
   `X-Preview-Script-Version` and refuses to reuse a version that differs, naming the taskkill command.

**Every hop is now logged with a byte count**, so the path is no longer a black box:

```
hop 1 — request #3 received from sw v2: /hcloud-stream/<id>/test.mp4 Range: bytes=0-
hop 2 — manifest resolved: test.mp4, 2499363605 bytes, 3 logical part(s), root e8e0392…
hop 3 — range resolved: 206 Range "bytes=0-" → 0-2499363604 of 2499363605, 2499363605 bytes to send
hop 4 — replied 206, Content-Type video/mp4, Content-Range bytes 0-2499363604/2499363605
hop 5 — first byte from Telegram after 291 ms
hop 6 — sent 1048576 bytes in 1 chunk(s) over 305 ms (3.28 MB/s); expected 2499363605
```

and a **Test the bridge** button per file fetches 16 bytes and prints the status, `Content-Range`,
`Content-Type`, byte count, stage, worker version and bridge latency — so the transport can be checked
without a media element in the way.

### 21.7 One character. The instrumentation found it in one run.

**2026-09-04, build 6915e8b.** The self-test FAILED, and named the fault precisely:

```
bridge self-test on Hariom Gupta CV.pdf: HTTP 500, 118/16 bytes, Content-Range absent,
  Content-Type text/plain; charset=utf-8, stage worker-exception, sw v2 — 6 ms total
X-HCloud-Error: Failed to construct 'Headers': String contains non ISO-8859-1 code point.
```

**Stage: `worker-exception`. Hop: after hop 4 — the page replied correctly and the worker
then threw building the response.** The cause was a single `…` (U+2026) at the end of the
`X-HCloud-Provenance` header value. Header values are limited to ISO-8859-1 and
`new Headers()` throws on anything outside it, so one decorative character returned 500 for
every file in the app.

**Everything else in the path was already working**, which only the hop log could show:

```
hop 2 — manifest resolved: test.mp4, 2499363605 bytes, 3 logical part(s)
hop 3 — range resolved: 206 Range "bytes=0-" → 0-2499363604 of 2499363605
hop 5 — first byte from Telegram after 808 ms
hop 6 — sent 8692894 bytes in 9 chunk(s) over 2565 ms (3.23 MB/s); expected 8692894
```

Manifest resolution, Range translation, the aligned 1 MiB reads, the chunk plumbing and the
byte accounting were all correct — `sent` equalled `expected` on every completed request. The
bridge was one `new Headers()` call away from working.

**The fix is the sanitiser, not the character.** `toHeaderValue` coerces every header value to
ISO-8859-1 in one place, and the Service Worker sanitises again value-by-value on its side —
because the worker is where the throw happens and it must not be killable by a filename with
an em-dash, a Devanagari title or an emoji. 12 tests pin the invariant, verified to fail when
the sanitiser is removed. Worker bumped to v3.

**What this run also demonstrated, and it is the point of §21.6:** the classifier called it
`error-status` with the stage quoted, not a decode failure — for the MP3 that `canPlayType`
had rated "probably" and for the MP4 it rated "maybe". The old code would have told the user
to download both and blamed the format.

**Recorded, not yet acted on:** the hop log shows `Range: bytes=0-` on the 2.5 GB file being
answered with the full 2 499 363 605 bytes. That is legal — RFC 7233 permits it — but the
first response then promises the whole file and relies on the player aborting. Once bytes
reach a media element, measure time-to-first-frame; if it is poor, cap an open-ended range to
a window instead. Do not change it before there is a measurement to justify it.

### 21.8 The read window, and the 2.3d gate held open

**2026-09-05, build e606218.** The header fix worked and **bytes reached a media element**: the
PDF and MP3 self-tests both returned `206, 16/16 bytes, stage served, sw v3`, the MP3 played with
seeks served at 0 ms from buffer, and the MP4 parsed its `moov` (the storm reported a real 5938.2 s
duration). No media-failure line in the whole run.

**The 2.3d gate FAILED as specified — 3 of 5, not 5 of 5.** Recorded as a failure rather than a
pass, because the gate is five seeks under 2.00 s each:

| target | latency | |
|---|---|---|
| 85% -> 5047.5s | 1.12 s | pass |
| 12% -> 712.6s | **5.10 s** | FAIL |
| 62% -> 3681.7s | **3.62 s** | FAIL |
| 31% -> 1840.9s | 1.94 s | pass |
| 97% -> 5760.1s | 0.87 s | pass |

**Three independent readings, one cause.** Both failures sit inside windows where superseded
streams were still draining — the 12% seek began while requests #12, #13 and #14 were in flight and
#12's first byte took **3680 ms**; the 62% seek began during the #15/#16/#17 churn. And the fastest
seek of the five is the one whose promised range was smallest, 77 MB rather than 2.4 GB. `55` of
`262` `upload.getFile` calls — 21% of the pool — went on bytes nobody read.

**Concurrency, corrected twice.** The first reading of `2565 ms / 9 chunks = 285 ms` came from the
previous build's contended run. The second reading is better: `109 chunks / 15440 ms = 142 ms` and
`75 / 9610 = 128 ms` against a ~285 ms single request is **about two in flight, not four**, and the
observed 7.01 and 7.71 MB/s sit on the probe's N=2 figure of 7.01 MB/s rather than N=4's 12.09. The
scheduler asks for 4. So either the scheduler is not achieving it or per-request latency has
doubled under load, and **that is not answerable by reading the config** — which is why the reader
now reports `getPoolSize('download', dcId)` and its own peak in-flight count. Config first,
optimisation second: if the streaming route is on mtcute's default pool of 2 rather than the raised
8, it is a config line, not a tuning problem.

**Three changes, this round:**

1. **Open-ended ranges are capped** to `OPEN_ENDED_WINDOW` = 8 MiB (§`rangeMath`). Answering
   `bytes=0-` with 2 499 363 605 bytes is legal but makes every probed position start an unbounded
   read. A 206 may carry fewer bytes than asked for, so the player simply requests the next range.
   A **closed** range is never capped — the player named its extent — and neither is a suffix range,
   so a trailing `moov` still arrives in one response.
2. **Superseded streams are aborted on divergence, not on recency.** A new range whose start falls
   INSIDE what an existing stream is serving is ordinary sequential playback and is left alone;
   a start outside that window means the player has jumped, so the older stream is killed at once
   rather than left to drain the pool. Chrome issues two open-ended ranges for distant positions in
   the same millisecond, which is exactly the case this catches.
3. **A 40 ms settle delay before the first read of a new stream.** Two ranges 1.2 GB apart arrived
   in the same millisecond and both were cancelled 7 ms later; each would otherwise have spent four
   RPCs. 40 ms is charged once per stream against a 2000 ms budget — 2% of the budget to remove 21%
   of the waste.

**Audit for the cancellation-mislabelling shape, as instructed.** `hop 6` reported
`sent 113573888 bytes; expected 1593721621 — MISMATCH` for a stream the player had cancelled,
because the reader returns cleanly on an aborted signal and the success branch could not tell the
two apart. **A false corruption report is worse than a real one, because it burns trust in the
verifier.** Now: an abort logs `cancelled ... not a shortfall`; a genuine short read with no
cancellation logs `SHORT READ ... this IS a shortfall` and errors the body; and the catch branch no
longer posts a stream `error` for a cancellation either — it closes the body, which is the truthful
signal.

**Header defence, corrected.** The sanitiser was the wrong primary defence: stripping a non-Latin-1
character keeps the bug class alive as a value nobody notices is mangled. `assertAsciiAuthored` now
**throws** on any authored non-ASCII byte, a test scans `buildStreamHeaders`'s own source and fails
on one, and the sanitiser survives only as a backstop inside the Service Worker where
`new Headers()` is the thing that throws. `Content-Disposition` already used the RFC 5987
`filename*=UTF-8''` form; a test pins a Devanagari-plus-emoji filename round-tripping
percent-encoded, so user data reaches a header only through an encoder.

**Still open, deliberately:** the gate is 3 of 5 and stays open until a re-run says 5 of 5.

### 21.9 The window worked. 4 of 5, and the last one is throughput-bound.

**2026-09-05, build 13a328d. The 2.3d gate remains OPEN at 4 of 5.**

| target | before | after | |
|---|---|---|---|
| 85% -> 5047.5s | 1.12 s | 1.40 s | pass |
| 12% -> 712.6s | **5.10 s** | **1.66 s** | pass |
| 62% -> 3681.7s | **3.62 s** | **3.78 s** | FAIL |
| 31% -> 1840.9s | 1.94 s | 1.65 s | pass |
| 97% -> 5760.1s | 0.87 s | 0.75 s | pass |

**What the three changes bought, measured:**

```
before:  262 upload.getFile, 55 aborted   (21% wasted)
after:    67 upload.getFile, 19 aborted, 2 settled away
```

**74% fewer RPCs for the same storm.** The 12% seek — the worst failure at 5.10 s — is now 1.66 s.
Two requests were superseded having spent *zero* RPCs (`cancelled after 0 of 8388608 bytes in 0
chunk(s), 55 ms`), which is the settle delay and divergence check doing exactly what they were for.

**The configuration question is ANSWERED, and it was not the problem:**

```
download pool for dc 5: 8 connection(s), scheduler concurrency 4
concurrency: peak 4 upload.getFile in flight (scheduler limit 4), download pool 8 connection(s)
```

The raised pool applies to the streaming route and the scheduler achieves its 4. The earlier
"about two in flight" reading was per-request latency under load, not a config fault.

> **CORRECTED 2026-09-05 (§21.11), CONFIRMED BY RUNTIME (§21.16).** "The raised pool applies" was
> read off `getPoolSize`, which returns `_connections.length` — connection **objects**, not live
> sockets. mtcute constructs a non-main pool's connections *unconnected*, and `_pickConnection` skips
> every unready connection as soon as one ready connection exists, so eight objects can mean one
> socket carrying all four concurrent reads. "Pool 8, peak 4 in flight" is compatible with an
> effective parallelism of 1. The claim was overstated — and the d3a32ea run then measured
> `pool 1 of 8 connection(s) actually CONNECTED` on **every** download line. It is now observed, not
> derived.

**Why 62% still fails, from the timeline rather than a guess.** Its two requests were #7
(1585643520-, first byte 839 ms, cancelled after 851 968 bytes) and #9 (1585774592-, first byte
56 ms). #9 then delivered **8 060 928 bytes over 2954 ms = 2.78 MB/s**, and the player reported
`seeked` only once it had them. So the seek needed a full 8 MiB window and the window arrived slowly.

**Window tuning cannot fix this.** Smaller means a second round trip; larger means more bytes to
wait for. The measurable gap is elsewhere: this run's completed windows ranged **4.48 to 8.84 MB/s**
against the probe's **12.09 MB/s** at the same N=4 with the same 1 MiB chunks. The difference is
everything the probe does not do — a `chunk.slice()` copy per chunk, a structured-clone transfer to
the Service Worker, a ReadableStream enqueue, and a React re-render per log line on the same thread.
**The next lever is the bridge, not the window.**

A secondary contributor, source-grounded but not measured: mtcute does send `mt_rpc_drop_answer` on
abort (`session-connection.js:_cancelRpc` queues `queuedCancelReq`), but it is flushed on the idle
timer, so for a 1 MiB `upload.getFile` the payload is usually already in flight. An aborted read
therefore stops costing us a *slot* immediately but keeps costing *downstream bandwidth*. With 19
aborts that is up to ~19 MiB of wire time spent on bytes nobody reads.

### 21.10 The 2.3d gate, restated

A windowing stall shows up in continuous playback, not in seeks, and the 8 MiB cap is new. So the
gate is now **both**:

1. **Five seeks, each under 2.00 s.** Currently 4 of 5.
2. **One minute of unbroken playback with no periodic hitch** — specifically no stall recurring at
   the ~8 MiB window boundary.

**Evidence for (2) already in the 13a328d log, though it was not the reported answer.** Requests #14
through #18 are five consecutive sequential windows —
`2430042112`, `2438430720`, `2446819328`, `2455207936`, `2463596544` — spanning **08:30:45 to
08:32:04, about 95 seconds of continuous playback**. Each 8 388 608-byte window was fetched in
1078-1788 ms and then took 15-21 s to consume, which is roughly **12x headroom** at this file's
~3.4 Mbit/s. A window-boundary stall is therefore unlikely, but this is read off the log rather than
observed, and the gate item stands until it is watched.

The MP3's second storm returned 1-16 ms for all five seeks with `9 chunks cached`: that measures the
chunk cache, not the network, and must not be reported as a seek result. Its window boundary did
behave correctly — `bytes=0-` capped to 8 388 608 of 8 692 894, then `bytes=2490368-` served
uncapped at 6 202 526 bytes because the remainder was below the window.

### 21.11 The worker stats line was never a worker problem — 2026-09-05, from the 2c60f64 logs

**Every `hop 6 breakdown` line in the 2c60f64 browser run said `worker stats not received`.** Every
one, not some. And the page-side arithmetic was otherwise complete — `652 of 655 ms`,
`966 of 968 ms` — which is the worst possible combination: an accounting that balances while
explaining nothing, because everything interesting sat in a single bucket called *waiting for
Telegram* that could not be subdivided.

**Cause: the page asked before the reply could exist.** The Service Worker posts `sw-stats` in its
`end` handler and always did. The page printed the breakdown from `setTimeout(…, 0)` fired
immediately after `postMessage({type:'end'})`. That reply has to cross a thread boundary, be
handled, and cross back, while a 0 ms timer fires on the page's own timer queue in the same turn.
The page won every time. **Nothing was wrong in the worker.** The fix waits for the message with a
500 ms diagnostic ceiling, after the body is closed, so no byte and no player waits on it. The
worker's own `REQUEST_TIMEOUT_MS` is untouched.

**Two numbers were also being added that must not be.** `transferMs` and `enqueueMs` are measured on
the Service Worker's thread *after* `postMessage` returns, concurrently with the page continuing —
so summing them into "accounted for" double-counted parallel work. They are now reported alongside
the total, never inside it.

**`waiting for Telegram` is now four measured phases plus the worker's own split.** Page side
(`ReadPhases`, serial by construction, summing to elapsed): the manifest read, bringing the client
up, `messages.getMessages` reference resolution with a call count, the `getPoolSize` query, the
40 ms settle, time to the first chunk, then later chunks. Worker side (two trace middlewares wrapping
mtcute's three, drained non-destructively by `Date.now()` window): per RPC, time queued inside
mtcute's throttle/flood-wait/retry versus time inside `sendRpc`, the target DC, the attempt count,
and **whether a connection to that DC existed before the call** — so a first call that paid for
`_getOtherDc` is distinguishable from one that did not. The breakdown is now printed for cancelled
reads too; an abandoned read-ahead's cost was previously invisible.

Two facts read out of mtcute 0.32.1 while building this, both load-bearing for the next run:

- **`getPoolSize` is a pure query.** `network-manager.js:584` returns `dc[kind].getPoolSize()` when
  the DC exists and the *configured* count when it does not. It creates nothing. The
  `download pool for dc 5: 8 connection(s)` line appearing once per file is a per-reader log guard,
  not a pool being built. The pool is built inside the first `upload.getFile` routed to that DC.
- **Download pools idle out after 60 s.** `inactivityTimeout: managerParams.inactivityTimeout ?? 6e4`
  in `DcConnectionManager`, with `mainParams.inactivityTimeout = void 0` exempting only `main`. So a
  path that measured 42-47 ms warm returns to cold after a minute of no reads, with no file change
  and nothing in the log to say so.
- **A pool of 8 is 8 objects, not 8 sockets — and this corrects §21.9.**
  `setCount(count, connect = this.params.isMainConnection)` leaves a non-main pool's connections
  unconnected at construction, and `_pickConnection(loads, ready)` skips every unready connection
  once any ready one exists: `if (foundReady && !isReady) continue;`. A cold connection is therefore
  chosen only when nothing is ready, which means the download pool can settle on **one** live socket
  and stay there, multiplexing all four concurrent `upload.getFile` calls. That is fully consistent
  with the numbers §21.9 read as proof the pool was fine — `download pool 8` and `peak 4 in flight`
  are both true with an effective parallelism of 1, and it is a candidate cause of the 4.48-8.84 MB/s
  bridge throughput against the probe's 12.09 MB/s. **Source-grounded, not measured**: the trace now
  records connected count next to object count per RPC, so the next log run answers it.

**Two findings for a decision, NOT changed here.** Both are recorded because the next person to read
the ramp code will otherwise re-derive them:

1. **The ramp treats a jump *inside* the previous window as a sequential continuation.**
   `nextWindow` uses `start >= previous.start && start <= previous.end + 1`, borrowed verbatim from
   the supersede check — but the two ask different questions, and only supersede's is answered by
   that test. Request #6 at offset 5 472 256 landed inside the promised 2 555 904-6 750 207 and so
   doubled to the 8 MiB ceiling; it delivered 1 867 776 bytes (exactly two chunks: 819 200 trimmed
   plus 1 048 576) before being cancelled, having issued **six** `upload.getFile` calls where the
   1 MiB first window would have issued two and wasted none.
2. **`lastServed` records what was *promised*, and a whole-entity 200 promises everything.** After
   any no-Range response the stored window is `0 .. size-1`, so no later offset can fall outside it
   and **the divergence test can never fire again for that file**: the window only ever doubles, and
   `supersede` can never kill that stream either. Harmless on the 372 576-byte file in the log;
   on a 100 MB document it is the whole session.

### 21.12 /files can open a file — Task 2a-2

Clicking a row goes through the same Service Worker, the same `attachRangeHandler` and the same
`streamUrl` as `/lab/files`. There is no second route, and the page still decides nothing:
`decideRowAction` in `src/pages/filesView.ts` returns one of `open-folder`, `view`, `download` or
`blocked`, and is unit-tested.

**Five refusals, never collapsed, and none of them attempts a stream.** The bridge already answers
404 for a missing manifest and 409 for an unfinished upload; asking anyway spends a worker round trip
to be told what the page already knows, and shows the user a failing player instead of a sentence.
So: `incomplete` (bytes genuinely missing, with the durable count and the acknowledged part count),
`finalising` (every part acknowledged, `status` not yet written — worded so it does **not** claim
bytes are missing), `no-manifest`, `stale-manifest`, and `empty`.

`streamGate` covers the third state that is not a failure: a Service Worker that is registered but
not yet controlling the page intercepts nothing, and one reload fixes it. It discriminates on a
string rather than an `ok: boolean` because `tsconfig.app.json` sets `strict: false`, and without
`strictNullChecks` TypeScript does not narrow a boolean-literal discriminant — `if (!gate.ok)`
compiles and leaves the union unnarrowed.

### 21.13 🔴 Two Service Workers cannot own one scope — /files 404'd on every file

**2026-09-05, build d3a32ea, in a real browser.** `/files` answered **404 in about 7 ms for every
file**, while `/lab/files` served the same files from the same build correctly. The failing and
working requests carried the byte-identical manifest id `7ffe9d81-…`, so the URL was right and
`manifest.id` was not the fault. The cause is in this repository.

**`public/sw.js` existed and was ours.** A generic offline cache dated January, registered from
`src/main.tsx`:

```js
navigator.serviceWorker.register('/sw.js')   // no scope → scope defaults to "/"
```

`hcloud-sw.js` registers at `/` too. **A Service Worker registration is keyed by its scope**, so the
two replaced each other, and the winner was whichever registered last. `main.tsx` registered inside
`window.addEventListener('load', …)`, which fires *after* React mounts — so on a cold `/files` load
it always ran after the page's own `registerStreamWorker()` and always won. `/lab/files` survived by
accident: it registers from a button click, long after `load`.

**Then the gate let it through.** The page asked `navigator.serviceWorker.controller`, which answers
*"is SOME worker controlling this page"* and never *"is ours"*. It was non-null — `sw.js` was
controlling — so the gate passed, the request went out, `sw.js` forwarded `/hcloud-stream/...` to the
network, and the static server correctly 404'd a path it is configured to exclude from the SPA
rewrite. The user then read **"The file never loaded — HCloud answered 404… This is not a problem
with the file or its format."** True, and useless: the real cause was that our own worker was not
running. That is the §21.6 mislabelling shape again, one layer out.

**A second, quieter defect in the same file.** `sw.js`'s fetch handler cached any same-origin `200`
into `hcloud-dynamic-v1`, and a whole-entity stream response **is** a `200` — a no-Range request on a
small file returns one (§21.11). So a user's file bytes could be written to Cache Storage on disk by
a worker nothing owns, with no eviction policy of ours. Partial (`206`) responses escaped only
because the handler skips any status that is not 200.

**What was done.**

1. **One worker owns the scope.** `public/sw.js` and `src/registerServiceWorker.ts` are deleted and
   nothing registers a second worker. Offline asset caching goes with them; if it returns it belongs
   *inside* `hcloud-sw.js`, never as a rival registration.
2. **Existing devices are cleaned up, not just left.** A browser that visited an earlier build still
   holds that registration, and an installed worker keeps controlling until something removes it, so
   `registerStreamWorker` now unregisters any non-stream worker at this origin and deletes the
   `hcloud-v1` / `hcloud-static-v1` / `hcloud-dynamic-v1` caches.

   **Deleting the file was not enough on its own, and this is why the unregister is load-bearing.**
   `/sw.js` now falls through the SPA rewrite and returns `index.html` with
   `Content-Type: text/html` (verified with curl against the preview server). A Service Worker update
   that fetches a non-JavaScript MIME type **fails**, and a failed update leaves the existing worker
   installed and in control. So a device holding the old registration would have kept `sw.js`
   forever; only an explicit `unregister()` removes it.
3. **The gate reads the controller's script URL**, not its existence, and names four stages in the
   `X-HCloud-Stage` vocabulary: `shared-worker-unsupported`, `sw-unsupported`,
   `sw-not-controlling`, `sw-foreign-worker`. The foreign case names the script holding the page and
   says a reload replaces it.
4. **A stream URL cannot exist before the gate passes.** `planClick` returns prebuilt URLs only on a
   ready gate, and `FilesPage.tsx` calls the URL builder nowhere — a test scans its source, because
   "the component is careful" is not a property anything can check.

**Still true and worth stating:** a content-hash change to the SharedWorker script (`mtprotoWorker-*.js`)
creates a *new* SharedWorker while an already-open tab keeps the old one alive on the same auth key.
That is invariant 5's hazard on every deploy, and it is not fixed here.

### 21.14 Three instrumentation defects the same run exposed

1. **`port transfer` was negative on every line, and a clean multiple.** −5877 ms for one chunk,
   −11752 for two, −52898 for nine. `performance.now()` is relative to each context's **own**
   `timeOrigin`, and the Service Worker started at a different moment from the page, so the
   subtraction measured the gap between two startups rather than a latency. Both sides now send
   `performance.timeOrigin + performance.now()`, which is epoch-based and comparable while keeping
   sub-millisecond resolution; a negative or unavailable result is reported as
   `unavailable (the two clocks are not comparable)` rather than as a number. SW version 4 → 5.
2. **"4 returned an error" named no error, on calls of 12-15 ms.** Those were seek cancellations
   working correctly. The trace now carries `aborted` per RPC, set from the `AbortError` name, and
   the log prints `cancelled by us: 4× AbortError: …` separately from `FAILED: …`. A deliberate
   cancellation filed under "error" sends the next reader hunting a server fault that never happened.
3. **The page-side accounting held up.** `1138 of 1138 ms accounted for, 0 ms elsewhere` on the cold
   first request, with `first chunk 982 ms` of it — the decision to report the worker's figures
   *alongside* the total rather than inside it is what kept the negative transfer from corrupting
   that sum, and it stays.

### 21.15 2.3d's seek budget FAILS on the flagship file — measured, not tuned

**2026-09-05, build d3a32ea, test.mp4 (2 499 363 605 bytes):**

| seek target | latency | budget 2000 ms |
|---|---|---|
| 858.9 s | **3.11 s** | FAIL |
| 2013.5 s | 1.19 s | pass |

**The 60 ms seeks reported earlier were an 8.6 MB MP3 served from the chunk cache, not this file.**
That measurement must not be carried forward as a 2.3d result: the gate is about the flagship file,
and on the flagship file it is failed. The gate stays **OPEN**. Nothing was tuned to change these
numbers.

Where the 3.11 s went, from the log rather than a guess: the seek to 858.9 s diverged, so the window
correctly reset to 1 MiB, and the player then needed requests **#7 through #10 — 1, 2, 4 and 8 MiB,
about 15 MiB total** — before it fired `seeked`. Each of those cost a round trip. The 1.19 s seek
needed only #11 and #12 (1 and 2 MiB).

### 21.16 The two levers, both measured, neither pulled

**Lever 1 — one socket is carrying everything.** `pool 1 of 8 connection(s) actually CONNECTED` on
every download line, and `pool 1 of 1` on the main line. §21.9's source-read is confirmed against
runtime: the scheduler's four concurrent `upload.getFile` calls are multiplexed over a single
MTProto connection.

**Lever 2 — mtcute is not the queue; we are.** `queued in mtcute 0 ms` on every line, while our own
scheduler reports `longest queued for a slot 608 ms` and `1074 ms`. The media throttle and the
flood-wait loop are costing nothing. The waiting is our `READ_CONCURRENCY = 4` holding chunks back.

**Throughput observed:** best completed window `8.17 MB/s` (4 194 304 bytes in 490 ms), against the
probe's `12.09 MB/s`. Individual `upload.getFile` calls returned in **291-664 ms for 1 MiB**.

**What an A/B would have to look like to choose between them.** Both levers predict "more bytes in
flight", so a run that changes both settles nothing. Each arm must hold the other fixed and report
the three numbers that distinguish them:

| | arm A: raise concurrency | arm B: force sockets to connect |
|---|---|---|
| change | `READ_CONCURRENCY` only | pre-connect the pool only |
| `pool R of 8 CONNECTED` | expected to stay **1** | expected to rise |
| `longest queued for a slot` | expected to fall | expected to stay high |
| slowest `upload.getFile` | expected to **rise** (more in flight on one socket) | expected to stay ~300-660 ms |
| MB/s per completed window | ? | ? |

The discriminator is the third row. If arm A raises throughput while per-call latency climbs, the
link is not saturated and the cost lands on seek latency — which 2.3d measures. If arm B raises
throughput with per-call latency flat, the single socket was the constraint. **No value is proposed
here.** Same file, same offsets, same build, one arm per run.

### 21.17 The ramp: evidence now points both ways

Not a defect to fix — a tension to decide, with a measurement on each side.

- **Not resetting wastes bandwidth.** On the MP3, a scrub landing inside the previously *promised*
  window kept the 8 MiB ceiling and pulled roughly **4 MiB per scrub** that the player never read
  (§21.11 item 1).
- **Resetting costs seek latency.** On test.mp4, the diverged seek reset to 1 MiB and then needed
  1 + 2 + 4 + 8 MiB before `seeked` fired: **3.11 s**, against a 2000 ms budget (§21.15).

**Divergence itself worked correctly this time**, and that is worth recording because the rule was
under suspicion: request #7 at offset `380895232` fell outside the served `4849664-13238271`, reset
to 1 MiB, and logged `superseding request #6 (4849664-13238271) — the player moved to 380895232`. So
the rule behaves as designed when the offset genuinely diverges. The defect found in §21.11 is
narrower than "the ramp is wrong": it is only about offsets that fall inside a promise the bridge
never delivered. Not retuned.

### 21.18 🔴 A missing asset arrived as a corrupt WASM module — the same shape as §21.13

**2026-09-13, fixed in 7923af1.** Every MTProto feature died at construction with:

```
CompileError: WebAssembly.instantiate(): expected magic word 00 61 73 6d, found 3c 21 64 6f @+0
```

`3c 21 64 6f` is ASCII `<!do` — the opening of `<!doctype html>`. **An HTML document was being
compiled as WebAssembly.** The Task 2.0 gate failed on step 1 of 6 and the streaming page died about
two seconds in, and the error names a corrupt module, which is not what was wrong.

**The chain.** `@mtcute/wasm` locates its binary relative to its own module URL:

```js
new URL('./mtcute-simd.wasm', import.meta.url)
```

Vite's dependency optimizer rewrites that module into `node_modules/.vite/deps/` and **copies the JS
but not the `.wasm` sibling**, so the URL resolved to a path with no file behind it:

```
/node_modules/.vite/deps/mtcute-simd.wasm    -> 200  text/html        (index.html)
/node_modules/@mtcute/wasm/mtcute-simd.wasm  -> 200  application/wasm (the real file)
```

The SPA fallback answered the miss with `index.html` at **status 200**. `@mtcute/web/wasm.js` loads
with a plain `fetch`, **which does not throw on a miss** — only on a network failure — so nothing
checked `response.ok`, and the HTML body went straight to `WebAssembly.instantiate`.

**This is §21.13's shape exactly: a missing resource answering 200 with an HTML body.** There, a
deleted `/sw.js` returned `index.html` with `Content-Type: text/html`, which made a Service Worker
update fail and left the old worker installed and in control. Here, an absent `.wasm` returned
`index.html` and was reported as a corrupt module. Same cause, two subsystems, two misleading error
messages — in both cases the SPA catch-all rewrite converted "this file does not exist" into "this
file exists and is malformed", and the consumer had no `.ok` check to notice. **A catch-all rewrite
that serves HTML for a path naming a file is a defect generator, not a convenience.** It was found
twice; it should be assumed to exist anywhere a path with an extension can fall through a rewrite.

**Three layers of the fix, each independently capable of producing the failure.**

1. **`optimizeDeps.exclude: ['@mtcute/wasm']`** in `vite.config.ts` — the actual bug. Excluding the
   package leaves it served from its real location, where the `.wasm` sits beside the JS. It is pure
   ESM (`"type": "module"`), so there is no CJS-interop cost to excluding it, and production was
   never affected either way: the build statically analyses the `new URL(...)` and emits a hashed
   asset. **This requires `rm -rf node_modules/.vite`** — the optimizer's cache survives a config
   change, so without the flush the old pre-bundled copy is still served.
2. **`scripts/serve-with-production-csp.mjs`** was wrong twice over. It served `.wasm` as
   `application/octet-stream` (the extension was simply absent from its `TYPES` map), which defeats
   `WebAssembly.instantiateStreaming` outright regardless of the path bug; and it answered **every**
   miss with `index.html`. Now `.wasm` carries `application/wasm`, and a path that names a file
   404s — only extensionless SPA routes fall back. `SCRIPT_VERSION` was bumped so the reuse guard
   refuses a stale instance rather than silently serving the old behaviour.
3. **`vercel.json`** — the catch-all rewrite gained an `assets/` lookahead:
   `"/((?!api/|assets/|hcloud-stream/).*)"`. Without it, a stale content hash held by a cached tab
   receives `index.html` at 200 instead of a 404, which is the same failure reaching production
   through a different door.

**Verification status: not verified in a browser.** Chrome would not launch under the tooling
available in that session. What stood in for it is an HTTP fetch of the exact URL the dependency
requests, returning `application/wasm` with magic `0061 736d` where it previously returned
`text/html` with `3c21 646f`. **The WASM load happens inside the SharedWorker, and neither curl nor a
unit test enters that context** — so the proof is that the bytes at that URL are now a WASM module,
not that the module instantiated in the worker.

---

## 22. Two open decisions, costed — NOT BUILT, awaiting a choice

Written 2026-09-04. Neither of these is implemented. They are here so the decision is made on
numbers rather than on optimism.

### 22.1 MKV and other non-browser containers

**One correction to the premise first, and it changes the cheapest option.** "MKV isn't playable in
browsers" is true of Firefox and Safari but **not of Chromium**. Chrome and Edge do demux Matroska
and will play it when the codecs inside are ones they already decode (H.264/VP9/AV1 video,
AAC/Opus/Vorbis audio). Two things hide it:

- they **refuse the file if it is declared `type="video/x-matroska"`**, and
- `canPlayType('video/x-matroska')` returns `''` even on a browser that would play the file.

So our capability probe reports "no" for a file Chrome can often play. The Chromium tracker calls the
state "inconsistent … not treated as a first class citizen", and there are reports of MKV needing
hardware acceleration disabled, so it is genuinely flaky — but flaky is not the same as impossible.
Firefox has an open feature request and Chromium's support is cited there as the contrast.

**Option A — try it and fall back (cost: ~1 hour).** Stop hard-refusing MKV. Serve it without a
declared type, let the element attempt playback, and use the media-`error` fallback that already
exists to show the download card naming the failure. Gains Chrome and Edge for H.264/AAC MKV at
essentially no cost, loses nothing on Firefox and Safari, and promises nothing it cannot keep. The
only downside is a few seconds of trying before the fallback appears.

**Option B — remux MKV → fMP4 in the browser (cost: 1–2 weeks, and it is the 80% not the 100%).**
Demux the Matroska EBML, pull the H.264 `avcC` and AAC `AudioSpecificConfig` out of the CodecPrivate,
repackage into fMP4 fragments, feed them through MediaSource Extensions. Seeking works because
Matroska Cues map time to byte offsets, which our range reader already serves — files without Cues
need a cluster scan. **This is not from scratch**: `ilian/mkv-web` and `gyf304/jsmkv` already do
in-browser Matroska remuxing to MP4/WebM, so the work is adapting one of them to read through our
range reader rather than writing a demuxer.

What Option B still cannot do: **H.265/HEVC, DTS, TrueHD, and most AC-3/E-AC-3 audio**, because
remuxing only re-containers — it does not decode. A 4K HEVC + DTS rip, which is a large share of real
MKV files, still fails. And SSA/ASS subtitles need a renderer of their own.

**Option C — WebCodecs plus a WASM demuxer (cost: 3–4 weeks).** Demux in WASM, decode with
`VideoDecoder`/`AudioDecoder`, render to canvas with your own audio clock. This is the only browser
path that reaches HEVC and AV1, and only where the platform has a hardware decoder. It also means
owning video rendering, audio sync, and the seek pipeline — everything `<video>` does for free. Recent
projects (Movi Player) prove it works. It is the most capable and by far the most expensive.

**Per platform, corrected:**

| Platform | Matroska | Note |
|---|---|---|
| Chrome / Edge (desktop) | **often yes** | H.264/VP9/AV1 + AAC/Opus/Vorbis; refuses the `video/x-matroska` type; flaky with some hardware decoders |
| Firefox | no | open feature request; Chromium support cited as the contrast |
| Safari / iOS Safari | no | |
| Android app | **yes, natively** | ExoPlayer/MediaCodec handle Matroska including HEVC — as expected |
| Desktop Tauri | **depends on the OS webview** | Windows WebView2 is Chromium so it inherits Chrome's behaviour; macOS and Linux use WebKit and do not. A bundled player (libmpv or a GStreamer sidecar) is the only reliable answer — as expected |
| iOS app | no | AVPlayer does not do Matroska; needs VLCKit or equivalent |

### 22.1b The licence-verified position on browser MKV — a known gap, stated plainly

Licences read, not recalled (§23.1):

- **`ilian/mkv-web` is GPL-3.0** (`COPYING` in the repo root). **Rejected** — linking it would force
  HCloud to be GPL.
- **`gyf304/jsmkv` is MIT** (standard template, "Copyright (c) 2024 Yifan Gu"). Licence-clean.

So a permissively-licensed Matroska demuxer for the browser **does** exist. But its own README is
the reason it cannot be shipped as-is, and these are the author's words, not an assessment:

- "this is not a production ready library" — a proof of concept, 25 commits.
- **No Safari support**: Safari rejects the fMP4 initialisation segment it generates, cause
  unresolved.
- H.264/H.265 video and AAC audio only.
- **"videos not using SimpleBlock elements will not play"** — a large share of real MKV files use
  `BlockGroup`, so this is a correctness gap rather than a codec limit.
- No subtitles. Range requests, seeking and Cues handling are not addressed at all.

**Therefore, the honest position:**

> **Browser-side MKV remux is achievable under §23 — MIT code exists — but not shippable today.**
> Adopting `jsmkv` means owning and finishing a proof of concept: `BlockGroup` support, the Safari
> init-segment bug, and Cues-driven seeking through our range reader. That is a multi-week project
> whose estimate goes UP, not down, relative to the earlier "1-2 weeks adapting an existing
> remuxer".
>
> **Until that is funded, MKV in the browser rests on Chromium's native Matroska demuxing only.
> Firefox and Safari are UNSUPPORTED for MKV, and the UI must say so rather than imply otherwise.**

**Recommendation: take Option A now.** It adds no dependency, so it is clean on licence grounds as
well as cost, and it turns "MKV never plays" into "MKV plays on Chrome and Edge, and says why it
does not elsewhere". Defer B and C to Stage 4, where the native shells solve the hard cases properly
with Apache-2.0 code — an Android app handing the URL to ExoPlayer beats any amount of JavaScript
demuxing, and it handles HEVC and DTS that no browser remux can reach.

### 22.2 DOCX, XLSX, PPTX

Server-side conversion is out — it would put bytes on our infrastructure and break invariant 1. So the
question is only what a client-side preview can honestly achieve.

All three are ZIP containers, which is convenient: the End of Central Directory sits in the tail, so
our range reader can pull the directory and then only the parts a preview needs. In practice these
files are small enough that reading the whole thing is simpler.

| Format | Realistic client-side fidelity | Cost |
|---|---|---|
| **DOCX** | Good for *reading*: text, headings, lists, tables, inline images, basic styles. Lost: exact pagination, headers/footers, columns, text boxes, tracked changes, fonts. `docx-preview` keeps more layout than `mammoth`, and is explicit that it is "limited by HTML capabilities". | ~1 day, ~150–500 KB lazy-loaded |
| **XLSX** | Cell values and formulas-as-values are reliable (SheetJS is a mature parser). Lost: charts, conditional formatting, pivot tables, exact column/row metrics. Newer engines (Oxi) claim Excel-accurate layout, but they are young. | ~1 day for a readable grid, ~1 MB lazy-loaded. Excel-accurate layout is a project, not a task |
| **PPTX** | Poor. No mature client-side renderer. A shipped Chrome extension doing this describes building on `pptx-renderer` plus "a stack of our own fidelity patches and a custom pagination layer" — which is the honest measure of the gap. | Text + embedded images as an outline: ~1 day. Anything resembling a slide: weeks, and still wrong |

**Two costs that are easy to miss.** Rendering OOXML produces HTML from an untrusted file, so it needs
sanitising or an isolated frame — the same origin-privilege problem as §21.4, with a much larger
attack surface than a `<pre>`. And any of these libraries is dead weight in the bundle unless it is
lazy-loaded on first use.

**Recommendation: DOCX and XLSX as read-only previews, lazy-loaded, clearly labelled "preview — not a
faithful rendering". PPTX stays download-only** until a native shell can hand it to a real
application. A preview that silently misrepresents a document is worse than a download button,
because the user acts on what they were shown.

---

## 23. 🔒 Licence constraint — no copyleft in the shipped apps

**Owner decision, 2026-09-04. This is a hard constraint on every dependency added for playback,
demuxing or document rendering, in the web, Android and desktop builds alike.**

**Permitted:** MIT, BSD (2- or 3-clause), Apache-2.0, ISC, Zlib. **LGPL only at the outside**, and only
where it is genuinely dynamically linked and the relinking obligation can be honoured.

**Forbidden in any shipped build:** GPL and AGPL in any version, and anything that would put a
copyleft obligation on HCloud itself. The risk being managed is **copyleft, not cost** — a GPL
component linked into the app forces the whole app to be GPL.

Two consequences that are easy to get wrong, both already relevant:

- **`ffmpeg.wasm` default builds are GPL** (they include GPL-only encoders/filters). An LGPL build is
  possible but must be produced deliberately and audited. Already rejected on architecture grounds in
  §19.4; now rejected on licence grounds as well, which is the stronger reason because it survives any
  change of mind about performance.
- **mpv/libmpv is GPLv2+ by default.** It can be built LGPLv2.1+ only with a restricted configuration.
  Treat "bundle libmpv" as forbidden unless the LGPL build is verified.

### 23.1 Licence of every component proposed in §22

Recorded per the constraint. **Verified** means the licence file was read; **needs check** means it is
stated from memory or a summary and must be confirmed before any code is written against it.

| Component | Purpose | Licence | Verdict |
|---|---|---|---|
| `mp4box.js` (GPAC) | MP4/fMP4 parsing and segmenting | BSD-3-Clause — needs check | **allowed** |
| `hls.js` | reference transmuxer to copy patterns from | Apache-2.0 — needs check | **allowed** |
| `ilian/mkv-web` | in-browser MKV → MP4/WebM remux | **GPL-3.0** — verified, `COPYING` in the repo root | **REJECTED — copyleft** |
| `gyf304/jsmkv` | TypeScript Matroska demux + fMP4 for MSE | **MIT** — verified, standard template, "Copyright (c) 2024 Yifan Gu" | **licence-clean**; see §22.1 for why it is still not shippable |
| `ffmpeg.wasm` (default) | full demux/decode | **GPL** | **rejected** |
| `ffmpeg.wasm` (LGPL build) | full demux/decode | LGPL-2.1+ if built without GPL parts | last resort only, needs an audited build |
| Symphonia (Rust) | container/codec parsing for a native shell | MPL-2.0 | allowed — file-level copyleft, no app-level obligation |
| AndroidX Media3 / ExoPlayer | Android playback incl. Matroska + HEVC | Apache-2.0 | **allowed — the recommended Android answer** |
| libmpv | desktop playback | GPLv2+ by default; LGPL only with a restricted build | **rejected as-shipped** |
| GStreamer core + base | desktop playback | LGPL-2.1+ | allowed with care; **`gst-plugins-ugly` and parts of `bad` are GPL** and must be excluded |
| VLCKit / libvlc | iOS playback | libvlc is LGPL-2.1+; the VLC app is GPL | allowed at the outside — libvlc only, dynamically linked |
| `mammoth.js` | DOCX → HTML (semantic) | BSD-2-Clause — needs check | **allowed** |
| `docx-preview` (docxjs) | DOCX → HTML (closer layout) | Apache-2.0 — needs check | **allowed** |
| SheetJS Community Edition | XLSX parsing | Apache-2.0 — needs check | **allowed** |
| `fflate` | ZIP entry extraction for OOXML | MIT — needs check | **allowed** |
| JSZip | ZIP alternative | dual MIT / GPLv3 — **take the MIT grant explicitly** | allowed, MIT only |
| DOMPurify | sanitise rendered OOXML HTML | dual Apache-2.0 / MPL-2.0 | **allowed** |
| `pptx-renderer` and similar | PPTX rendering | **needs check**, and immature regardless | not recommended (§22.2) |
| WebCodecs, MediaSource, `<video>` | browser APIs | not a dependency | allowed |

**A repository with no licence file is not "unverified", it is all-rights-reserved and legally
unusable.** "Needs check" is a task, never a status a dependency may be installed under.

**Process rule:** read the licence FILE in the repository before proposing any player, demuxer or
document parser, and record it here. A recalled licence does not count, and no row may reach an
install while it says "needs check". A licence discovered after integration is a rewrite, not a
footnote.

---

## 24. Firebase removal — blast radius, measured 2026-09-05

**It is not dead weight yet.** Six files import it, and between them they are the live
implementation of the *current* product: the file index and the auth that gates it.

| File | What it provides | Breaks if Firebase is removed today |
|---|---|---|
| `src/lib/firebase.ts` | app init, `auth`, `db` | every import below |
| `src/services/authService.ts` | Firebase Auth + user docs | sign-in, sign-out, profile |
| `src/services/fileService.ts` | **the current file index** — 31 Firestore call sites | the whole dashboard file list, upload records, trash, move, rename |
| `src/lib/authHeader.ts` | ID token for `api/` calls | every privileged `api/telegram/*` call |
| `src/pages/dashboard/SettingsPage.tsx` | password change, notification prefs | that page |
| `src/lib/parentId.ts` | **nothing** — only a comment explaining it deliberately imports no Firebase | nothing |

Ten more modules import `fileService` or `authService` transitively: `FileCard`, `FileRow`,
`StoragePanel`, `useFileActions`, `useUpload`, `DashboardPage`, `FilesPage`, `ProfilePage`,
`authStore`, `fileStore`.

**So the blast radius is the entire existing dashboard.** Removing Firebase now would delete the
only working file index and the only working auth, and leave `/lab/*` as the whole app.

**Therefore: do not remove it before the round that replaces it.** It becomes dead the moment the
index repository interface plus the `/files` page ship on the local implementation, because that is
the point at which `fileService` has a successor. The removal is then mechanical — delete six files,
delete the ten importers or repoint them, drop `firebase` from `package.json`, and remove the six
`FIREBASE_*` values from the bundle-secret allow-list in `scripts/check-bundle-secrets.mjs`.

**Fold the removal into the `/files` round, at the end of it, not the start.** Doing it first would
mean a round with no working product at either end.

One caveat worth stating now: `authHeader.ts` is used by the `api/telegram/*` endpoints, which are
**bot mode**. Bot mode survives as a capped demo (§1), so removing Firebase Auth means bot mode needs
a different way to authenticate a demo visitor, or the demo goes with it. That decision has not been
made and should not be made silently as part of a cleanup.

---

## 25. Task 2.4 — constraints locked before design, 2026-09-05

Owner decisions. Recorded before any 2.4 code exists so the design starts from them.

### 25.1 Sequencing: one interface, two implementations

**The `/files` page is never written against IndexedDB and later "swapped".** The order is:

1. Close 2.3d.
2. **One round:** define the index repository interface, then build `/files` against it with
   IndexedDB as the first implementation.
3. **Then 2.4:** the Telegram-backed oplog as the *second* implementation behind the same interface.

The UI reads only the interface. That removes the trade of building a demo that gets rewritten — the
surface is the real surface with one data source replaced underneath it.

### 25.2 🔒 The pinned message is an optimisation, never the only route

**A user can unpin or delete the pinned message in their own Telegram client.** If that orphans the
index, we have rebuilt the channel-title-is-load-bearing mistake (§17.6d) with a different field.

So rebuild MUST be able to find the latest snapshot **by scanning the channel** when the pin is
missing, stale, or points at something that is not a snapshot. The pin is a fast path that saves the
scan; it is never the source of truth. Any code that fails when the pin is absent is wrong.

### 25.3 🔒 Oplog messages must be identifiable from their content alone

The oplog shares the channel with file bytes. Rebuild must tell them apart **from message content**,
not from position, recency, or message type — a user can forward, reply, or post anything into their
own channel, and a scan starting from the wrong assumption will either miss records or ingest junk.

So every index message carries an explicit, versioned self-describing marker in its own text, the
same discipline as the channel marker (`MARKER_PREFIX` + `schemaVersion`). Position and recency may
be used to make a scan *faster*, never to decide what a message *is*.

### 25.4 Batch the writes

**A rename or a move per message will hit rate limits during any bulk operation.** Oplog entries are
batched into one message per flush, with a bounded flush interval and a bounded entry count.

This is not a performance nicety. §18.2 established that a download `FLOOD_WAIT` is invisible by
default and looks exactly like a slow read; the same class of failure on the index write path would
present as a silently stalled UI. Batching keeps the write rate structurally below the limit rather
than relying on noticing when it is exceeded.

### 25.5 🔒 The 2.4 gate — one action, nothing weaker counts

**Clear site data, reload, and the full file list comes back from Telegram alone, with every file
still openable.**

That is the whole gate. It exercises the scan path, the snapshot, the oplog replay, and the manifest
reconstruction in one action, and it is the only test that proves the index is real rather than a
cache of something that only exists on one device. A partial list, a list that needs the pin, or a
list whose files cannot be opened afterwards is a failure.

---

## 26. Task 2b — file management on /files, 2026-09-05

Rename, move, trash, restore and the storage totals are implemented. Upload is **not** —
said plainly rather than half-built.

Every decision is a pure function in `src/pages/filesView.ts` with tests; `FilesPage.tsx` renders
them. `grep -cE "\.sort\(|localeCompare|\.filter\(|toFixed|toLocaleString|decideOpenMode|schemaVersion|MANIFEST_SCHEMA|status !== " src/pages/FilesPage.tsx` returns `0`, as does a grep for `streamUrl(`.

### 26.1 🔴 What deleting may say, and what it may not

`deleteFromTelegram` is still a stub returning `false` (§16), so trash means **hidden from the index
while every byte stays in the channel**. Three consequences are enforced rather than trusted:

- **There is no "delete forever" affordance anywhere**, including in Trash. A button offering it
  could only lie about what it did.
- **The totals line reports trashed bytes as a separate figure and never subtracts them.** A user who
  deletes a 2.5 GB file and watches the total drop would reasonably conclude the space came back. The
  line reads `… in Trash — still held in Telegram, not reclaimed`, and says `nothing in Trash`
  explicitly at zero rather than omitting the line, because an absent line reads as "nothing is being
  held back".
- **The confirmation never uses "permanently" or "forever"**, and a test fails on either word.

Trash and restore both go through the single funnel (invariant 6) and are both undoable for their
window. The page implements no delete of its own.

`moveTargets` never *offers* a cycle. `LocalFileIndex.move` already refuses one, but an option that
throws when picked is a defect in the list: that move would detach a subtree from the root and every
file under it would disappear from every folder view — the same shape of loss as `parentId: ''`
(invariant 4). The entry, all its descendants and its current parent are excluded, and a
pre-existing cycle in a corrupted store is survived rather than recursed into.

### 26.2 Two decisions that are NOT made here

> **RESOLVED 2026-09-13 — both answered "user data", and built. See §28.** The oplog carries
> `createFolder`, `move` and `rename` as first-class entries and a rebuild replays them. The
> analysis below is kept as written because it is the reasoning the decision was made on, and
> because it names the consequence that actually occurred: the 2026-09-12 wipe (§27) discarded
> every rename and flattened the tree exactly as predicted here, before the fix existed.
> `RENAME_CAVEAT` has been rewritten — its second sentence was true when written and is now false.

Both are stated for Hariom, and neither is chosen in code beyond what is described above.

**Does rename rewrite anything in Telegram, or only the index?** Today it changes the index label
only, and the Telegram document keeps the filename it was uploaded with. The consequence follows
directly from invariant 2 — Telegram is the source of truth and the index is derived from it — so an
index rebuilt from the channel alone, which is exactly the Task 2.4 gate in §25.5, **brings back the
original name and silently discards every rename the user made.** That is data-loss-shaped: nothing
is corrupted and no bytes are lost, but a deliberate user action vanishes without a message, and it
will happen on the one operation the product is designed to be able to perform at any time. The
alternatives are to make the oplog carry renames as first-class entries so a rebuild replays them
(cost: renames become writes to Telegram, and §25.4's batching applies), or to accept the loss and
say so in the UI — which is what `RENAME_CAVEAT` currently does. The UI wording is deliberately
temporary: it describes the behaviour rather than defending it.

**Does move need to touch Telegram at all, given folders exist only in the index?** A folder has no
representation in the channel; it is a row with a `parentId`. So a move is a pure index edit today,
and it is invisible to a rebuild for the same reason a rename is — every file would come back at the
root. The question is not whether move *can* avoid Telegram, but whether the folder tree is part of
the data the user owns or part of a local view of it. If it is the former, the oplog must carry
`createFolder` and `move`, and §25's design already anticipates that. If it is the latter, then a
rebuild legitimately flattens the tree and the UI must say so before the user builds a hierarchy
they will lose.


---

## 27. 🔴 The index was actually lost, 2026-09-12 — what a browser wipe costs today

This is not a hypothetical. It happened, on build `d3a32ea`/`07dad0f`, and it is the concrete
consequence §5 and §25.5 were written in anticipation of.

### 27.1 The event, and its cause

`/files` and `/lab/files` both rendered `0 B stored · 0 files · 0 folders · nothing in Trash`, with
`No files yet` / `Nothing is stored on this device yet`. The Service Worker was fine — the §21.13
fix had landed and the controller was `http://localhost:4178/hcloud-sw.js`, ours.

**Cause, from the owner rather than inferred: the browser's site data was cleared** — a full wipe,
which also signed every Google account out. IndexedDB still showed the database tree
(`hcloud-manifests` with `entries`, `files`, `shares`; `hcloud-mtproto` with auth keys and peers),
but the manifest store was empty.

The bytes were never at risk. They are in storage channel `-1004332910998`, which the §17.6b gate
confirmed is adopted via its pinned marker.

### 27.2 What the event proves

**Manifests live only in IndexedDB. There is no Telegram-side index of any kind yet — Task 2.4 is
not built — so a browser data wipe loses the entire file index while every byte survives in
Telegram.** The index is exactly as durable as the one device it was built on.

`LocalFileIndex`'s own header already said this ("clearing site data loses the file list while the
bytes stay in Telegram, which is exactly why Task 2.4 exists"). The difference is that it is now an
observed outcome with a date on it, not a comment.

Restated against invariant 2 — *Telegram is the source of truth and the index is derived and
rebuildable from it* — the invariant was **aspirational for the index, not yet true of it**. Bytes:
source of truth, in Telegram. Index: source of truth, in one browser profile. §5's oplog, snapshot
and pointer are designed and unbuilt.

### 27.3 What the channel does and does not carry — verified by reading the upload path

Determined from the code that writes the channel (`accountStorage.ts`), not from a recalled design:

| | In the channel | Where it is |
|---|---|---|
| File bytes | ✅ | one Telegram document per logical part |
| Part order and count | ✅ | `partFileName` names a fragment `<name>.<NNN>of<MMM>`, zero-padded (`accountStorage.ts:302`) |
| Part coordinates | ✅ | `chatId` + `messageId`; the durable key (§5.2) |
| Original filename | ✅ | `documentAttributeFilename`, as uploaded |
| Real MIME of a 1-part file | ✅ | declared at send (`partMime`) |
| Real MIME of a multi-part file | ❌ | every fragment is posted `application/octet-stream`; recoverable only from the extension |
| Merkle root + block digests | ❌ | IndexedDB only — **not recoverable, so a rebuilt file cannot be verified** |
| Folder tree | ❌ | folders have no channel representation at all (§26.2) |
| Renames | ❌ | rename edits the index label only; Telegram keeps the upload-time name (§26.2) |
| `File.lastModified` | ❌ | never sent |
| Upload-time `fileId` | ❌ | client-chosen, resume-only, not the server's document id |

`hashDomain`, `hashBlockSize` and `PROTOCOL_PART_SIZE` are compile-time constants, so they are
recoverable by construction rather than being per-file data.

**Conclusion: the bytes and enough coordinates to read them survive; the verification digest and
the whole organisational layer do not.** A rebuild can make files openable again. It cannot make
them verifiable, and it cannot restore a folder or a rename.

### 27.4 What was built in response — recovery, not a fix

`src/services/rebuildChannelCore.ts` (pure, 39 unit tests) and `src/services/rebuildChannel.ts`
(the scan), wired to two buttons on `/lab/files`: **Inspect channel (read-only)** and **Rebuild
index from channel**.

Deliberate properties, each for a stated failure it prevents:

- **A partial scan writes nothing.** A cut-short `iterHistory` — dropped connection, `FLOOD_WAIT` —
  throws rather than presenting a fraction of the files as the whole index. `iterHistory` defaults
  to `limit: Infinity`, so the scan covers the channel rather than a first page.
- **An incomplete part family is never assembled.** 2 of 3 parts would otherwise produce a
  truncated `test.mp4` that reads as complete. Each orphan fragment is surfaced under its literal
  name instead.
- **No digest is fabricated.** `contentRoot` and `contentBlocks` stay empty. A synthesised root
  would make read-back report corruption on correct bytes — §4.1b's failure mode through another
  door.
- **`logicalPartSize` is derived from the documents, never assumed.** `planChunks` maps an offset to
  a part with `Math.floor(offset / logicalPartSize)` and `partOffset` is `index * logicalPartSize`;
  neither consults per-part sizes. Hardcoding the current constant would, for a file uploaded under
  a different one, resolve every read past part 1 to the wrong document at the wrong offset and
  **serve wrong bytes with no error anywhere**. A layout that does not fit the uniform model is
  refused, not guessed at.
- **Multi-part MIME comes from the extension.** Otherwise a rebuilt 2.5 GB video is
  `application/octet-stream` and §19 classifies it download-only — it would never play again.
- **Names are sanitised, not rejected.** `putFile` calls `assertName`, which throws on `/`, `\`,
  empty, or >255 characters. One such document would have aborted the loop part-way and left a
  partial index. A label must never be why bytes stay unrecoverable.
- **Classification is by the raw TL document, not mtcute's media subclass.** `parseDocument` returns
  `Video`/`Audio`/`Voice`/`Sticker` when the document carries the matching attribute, all wrapping
  the same `tl.RawDocument`. Filtering on `type === 'document'` would silently skip a recoverable
  file. Our own parts always read back as `document` (mtcute sets `forceFile: true` for
  `type: 'document'` and attaches only a filename attribute — invariant 7 is structurally
  satisfied); anything else is reported as a violation **and recovered anyway**.
- **One unwritable file does not discard the rest.** Per-file failures are collected and reported.

#### Verification status — stated plainly, per §11

**Not executed against real Telegram.** No scan of channel `-1004332910998` has been run: the
MTProto session lives in the owner's browser and never leaves the device (invariant 3), so nothing
here could enumerate it. What stands in for it:

- 39 unit tests over the pure half, including that every byte offset of the 2 499 363 605-byte
  3-part file resolves to the correct part index and offset through the real `planChunks`.
- The channel *contract* read out of `accountStorage.ts` and mtcute's own
  `normalize-input-media.js` / `document-utils.js`, not recalled.
- `npm test` 330 passed · `npx tsc --noEmit -p tsconfig.app.json` clean · `npm run build` green ·
  `check:secrets` OK.

**None of that is evidence the rebuild works.** The only proof is the files appearing in `/files`
in a real browser after pressing Rebuild. Until then this is unexecuted code with a tested core.

### 27.5 🔴 The decision Hariom has to make — three options, costed, none chosen

> **DECIDED 2026-09-13: Option A, built in §28.** The costing below is kept as written because it is
> what the choice was made on. One line of it turned out to matter most in practice: *B and C compose,
> while A subsumes both* — the shipped design does exactly that, preferring the oplog and keeping the
> document scan as the floor beneath it (§28.3).

Recovery is not a fix: it runs after the loss, by hand, and returns strictly less than was lost.
Closing the failure mode is a separate choice, and it is **not made here**.

**Option A — the Task 2.4 oplog (§5, §25).** Append-only ops as messages, periodic snapshot, pinned
pointer. Cost: the largest build of the three; §25.4's batching is mandatory, since a
rename-per-message hits rate limits during any bulk operation. Buys: renames, folders, trash state
and cross-device sync all survive, and §25.5's gate ("clear site data, reload, the full list comes
back from Telegram alone") becomes passable. This is the only option that makes invariant 2 true of
the index.

**Option B — post each manifest to the channel as a tiny document.** One extra small upload per
file, written at completion. Cost: small and incremental; no new failure modes in the read path.
Buys: the Merkle root and block digests survive, so **rebuilt files become verifiable**. Does NOT
buy folders, renames, or deletion state — they are not in a manifest. A manifest document would
also need its own identifiability rule (§25.3).

**Option C — scan-and-rebuild only, i.e. what now exists.** Cost: already built. Buys: the bytes
come back openable after a wipe. Permanently loses, on every rebuild: the digests, the folder tree,
every rename. It is a floor, not a solution — and note that B and C compose (B makes C's output
verifiable), while A subsumes both.

Two things are worth separating before choosing. **Is the folder tree part of the data the user
owns, or part of a local view of it?** §26.2 asks the same question and it is still open; A is the
only option that answers "owned". And **verifiability and organisation are independent** — B buys
the first cheaply, A is needed for the second.

One thing is already decided and is not part of this choice: **until an index exists in Telegram,
the UI must not imply the file list is durable.** A rebuilt entry carries `REBUILD_LIMITATION` on
screen for exactly that reason.

---

## 28. Task 2.4 — the index is in Telegram, 2026-09-13

Answers §27.5 by building **Option A**, and settles §26.2's open question in the process: **the
folder tree and renames are user data.** They are recorded in the channel, not only on the device.

The decision was forced by an event rather than a preference. On 2026-09-12 a browser wipe destroyed
the index while every byte sat safe in Telegram (§27). Recovery returned six files to the root under
the names they were uploaded with; the tree and every rename were gone, because they had never been
written anywhere but IndexedDB.

### 28.1 What was built

| Piece | File | Tested |
|---|---|---|
| Op format, snapshot format, replay | `src/index/oplog.ts` | 21 unit tests |
| Which rebuild path wins, orphan rule | `src/index/reconcile.ts` | 12 unit tests |
| Durable queue of unposted ops | `src/index/pendingOps.ts` | via the write-path tests |
| Channel transport: post, snapshot, pin, scan | `src/services/channelIndex.ts` | **no unit tests — needs a client** |
| `FileIndex` implementation | `src/index/telegramFileIndex.ts` | 11 tests against a recording transport |
| The swap | `src/index/index.ts` | via `fake-indexeddb` |

`LocalFileIndex` is no longer the index. It is the local **mirror** inside `TelegramFileIndex`, which
writes every mutation to the oplog. Reads are served from the mirror because a folder listing cannot
afford a channel round trip; the mirror is a cache of the channel, which is invariant 2 as code.

**Ops are first-class for `createFolder`, `addFile`, `rename`, `move`, `trash`, `restore` and
`purge`.** A replay reconstructs the tree; it does not flatten it.

### 28.2 The rules that were locked before design, and how each is met

- **§25.2, the pin is never the only route.** `findSnapshotViaPin` returns `null` on any failure and
  never throws; `scanChannelIndex` finds the newest snapshot by scanning regardless. This is not
  belt-and-braces: the channel's bootstrap marker and the snapshot compete for the single pinned
  slot `getFullChat` reports, so the scan is the *primary* path and the pin is the optimisation.
- **§25.3, identifiable from content alone.** Every index message carries `HCLOUD-INDEX-OPLOG` or
  `HCLOUD-INDEX-SNAPSHOT` plus a schema version in its own text. A snapshot is a *document*, so its
  marker lives in the caption — and `isIndexDocument` reads the caption, never the filename, because
  a user can rename a document in their own client for the same reason a channel title is never
  load-bearing (§17.6d).
- **§25.4, batch the writes.** 20 ops or 1500 ms, whichever comes first. A burst of eight renames is
  one message, asserted by test.
- **The oplog lives in the existing channel.** Nothing in this work creates a channel.
  `resolveStorageChannel` is unchanged: persisted id validated against its pinned marker.
- **§16, trash is not deletion.** A `trash` op means hidden. `deleteFromTelegram` is still a stub
  returning false, totals still count trashed bytes separately, and `purge` removes the record while
  the documents stay — the next rebuild reports them as orphans, which is the honest outcome.
- **Never fabricate a `contentRoot`.** `buildSnapshot` recomputes `verifiable` from the manifest, so
  a record cannot claim a digest it does not have even if it arrives asserting one.

### 28.3 🔒 Reconciliation: the oplog is authoritative wherever it speaks

Two paths can now produce a file list, and the rule between them is fixed.

| Channel holds | Route | Result |
|---|---|---|
| Snapshot and/or oplog | **oplog** | Full tree, renames, trash state, digests |
| Neither | **document scan** | Flat list at the root, no digests — today's state of `-1004332910998` |
| Both, plus documents the oplog does not mention | **oplog, then scan for the remainder** | Tree from the oplog; unmentioned documents adopted at the root as orphans |

The fallback is **not** a legacy path to be deleted later: a user who deletes the oplog messages in
their own Telegram client lands there, and the bytes must still come back.

**An orphan is adopted, never discarded and never merged.** Adopted at the root as
`verifiable: false` and reported. Not discarded, because a file that exists in Telegram and appears
nowhere is indistinguishable from a deleted one — §27's failure again. Not merged into a
similarly-named record either: matching on name would collapse two different files into one and the
survivor's manifest would address the wrong documents.

**"Accounted for" means a channel `messageId` appearing in some record's `manifest.parts[]`.** The
message id is the durable key (§5.2) and the only candidate that cannot legitimately change or
collide — a name, a size and even a document id can.

This case is real, not hypothetical: **all six current files predate the oplog.**

### 28.4 Seeding — and the order that matters

`seedIfChannelHasNoIndex()` writes one snapshot from the mirror when the channel has no index.
Guarded so it runs once, and stamped `origin: 'seed'` so a later reader knows these entries predate
the oplog and must not read their presence as evidence that the ops which would have created them
were ever recorded.

**The six seeded files carry no `contentRoot`.** The channel never held one and none was invented.
They are recorded `verifiable: false`, and `/files` says so on screen: *"N files recovered from
Telegram have no stored checksum, so their contents cannot be verified."*

🔴 **Seeding has not run. Until it does, clearing site data loses the folder tree a second time** —
there is nothing in the channel to replay. `/files` warns about exactly this while
`snapshotPresent` is false.

### 28.5 What a rebuild recovers — before and after

**Before this landed** (document scan only): every file document grouped by the `.NNNofMMM` ordinal;
the name each file was *uploaded* with; byte size, part layout and read coordinates; MIME type
(declared for one part, from the extension otherwise).

**Lost on every rebuild, before:** the folder tree — everything flat at the root. Every rename.
Trash state. The Merkle root and block digests, so no verification. `File.lastModified`, stamped 0.
The real MIME of a multi-part file.

**After this lands:** the folder tree with nesting, from `createFolder` and `move`. Every rename,
independent of the document's own name. Trash state *including which entries were trashed in the
same operation*, so `restore` returns exactly that subtree. The Merkle root and block digests for
any file uploaded from now on. Real MIME, `sourceLastModified` and upload status from the manifest
carried in each `addFile`. Every file the document scan recovered, because the manifest carries the
same coordinates. Any unmentioned document, adopted and reported.

**Still lost, after:** the Merkle root of the six files that predate the oplog — permanently, and
marked rather than invented. Anything mutated while the oplog could not be written, if the pending
queue is lost before it flushes. Bytes for a file whose documents were deleted from the channel.

### 28.6 Offline, and what is durable mid-mutation

An unreachable channel is not an error. `open()` falls back to local-only, reads work from the
mirror, and mutations queue.

**The queue is in the same IndexedDB database as the entries it describes**, deliberately: it records
mutations *already applied* to the mirror, so the two must share one eviction boundary. In a separate
database, an eviction could take the queue and leave the mutation — permanently absent from Telegram
with nothing knowing a write was owed. It also does not use `kvSet`, which swallows write errors by
design: correct for a cached channel id, wrong for the only record that an unflushed mutation exists.

Ops are dropped from the queue **by sequence number** after the channel acknowledges them, never by
count, because a mutation can be queued while a flush is in flight.

### 28.7 Verification status — read this before believing any of the above

> **CORRECTED 2026-09-13.** This was accurate when written and stopped being so the moment the
> owner ran the build. Task 2.4's transport HAS now executed against Telegram, and it **failed**:
> the snapshot write pinned its pointer over the channel marker, and the app created six
> replacement channels. See §29. The paragraph below is left as written because the claim it makes
> — that untested transport code was shipping — is exactly what then went wrong, and because the
> gate it says cannot be run is still un-run.

**Nothing in Task 2.4 has been executed against Telegram.** Not one op has been posted, no snapshot
has been written, nothing has been pinned, and no channel has been scanned for an index.

What stands in for it:

- 44 new unit tests (21 format, 12 reconciliation, 11 write-path), and 375 passing overall.
- The write-path tests drive the real `TelegramFileIndex` against a **recording** transport and
  assert that replaying what *would* have been posted rebuilds the tree the mirror holds. That
  proves the ops are correct and complete. It cannot prove Telegram accepts them.
- The v2 to v3 migration is tested against the shape on the owner's machine today — v2 holding
  manifests *and* entries — with both intact afterwards.
- A clean production build with the secret scanner passing.

**`src/services/channelIndex.ts` has no unit tests at all.** Every method needs a client. The §25.5
gate — clear site data, reload, the full list comes back with every file openable — **has not been
run and cannot be run until seeding has.**

---

## 29. 🔴 The app abandoned the user's channel and created six, 2026-09-13

The worst defect this project has produced. It ran for an unknown number of sessions before
anyone noticed, it was caused by the fix for §27, and its symptom was silence.

### 29.1 What happened

From the browser log on `0dd1d9c`, one session, fifteen seconds apart:

```
18:53:07.246  PATH=adopted-via-marker  reused existing channel -1004332910998 (pinned marker v1, installation 34e67665)
18:53:16.490  range handler attached (before worker registration)
18:53:22.124  stored channel id -1004332910998 has NO valid pinned marker - not ours, rediscovering
18:53:24.690  enumerated 8 broadcast channel(s) created by this account
18:53:26.015  no marked channel among 8 candidate(s) - creating one
18:53:26.629  PATH=created  created channel -1004359743736 (marker v1 pinned, installation b8a89ad5)
18:53:26.812  channel -1004359743736: 3 message(s), 0 document(s), 3 non-document(s), marker found
18:53:26.813  rebuild done: 0 added, 0 already present, 0 refused, 0 failed
18:57:06.269  not seeded: either the channel already carries an index, or this device has no entries
```

The owner then found **six channels named "HCloud Storage"** in their account, each with a
pinned marker. One per run.

### 29.2 The cause, exactly

`tg.pinMessage` has **no unpin flag**. Pins **stack**, and `getFullChat().pinnedMsgId` reports
only the **top** one.

`writeSnapshot` (added in `ecde0ed`, the §28 work) pinned the snapshot pointer. That became the
top pin. `readMarker` — pre-existing, unchanged, and correct for the world it was written in —
read *only* `pinnedMsgId`, got the snapshot caption, and passed it to `parseMarker`, which
correctly refuses anything not starting with `HCLOUD-STORAGE-MARKER`. Result: **a channel that
had a marker reported as having none.**

Then the blast radius. The dialog scan checks candidates with the same `readMarker`, so every
channel already seeded read as unmarked too. No candidate could ever match. `CREATE` was the only
branch left, and it is reached only on "a complete scan definitively found nothing" — which is
exactly what a systematically broken marker read looks like.

**The marker message was never gone. It was one pin below.** The 18:53:07 line succeeded because
it ran before that run's seed; the 18:53:22 line failed because `/files` mounted at 18:53:16,
opened the index, found no index in the channel, seeded one, and pinned it.

I wrote the comment predicting this collision in the same commit that shipped it:

> *"Note the pin is also where the channel's own bootstrap marker lives. Both can be pinned;
> `getFullChat` reports one `pinnedMsgId`, so whichever is pinned last wins."*

— and then pinned the snapshot anyway. A hazard that is noticed, written down, and not acted on
is not a mitigated hazard.

### 29.3 Consequences, and what was NOT lost

- **No bytes were lost.** Every file's manifest carries its own `chatId`, so reads went to
  `-1004332910998` regardless of which channel the app thought it was using. `19:02:30` streamed
  a file successfully while the index pointed at the empty channel.
- **Seeding never ran against the real channel**, so the rename lived only in IndexedDB — the
  §27 exposure, reopened.
- **Five stray empty channels**, plus `-1004359743736`.
- **The §25.5 rehearsal silently proved nothing** — see §29.5.

### 29.4 🔒 The rule: a reachable stored id makes creation impossible

**Creating a storage channel is the single most destructive operation this app has.** It orphans
everything the user has ever stored *while reporting success*. So:

- The stored-id branch is **terminal**. Every outcome returns or throws; none falls through to
  discovery or to create.
- `absent` and `unreadable` are **different types**, never collapsed. "I looked and there is none"
  versus "I could not look". Conflating them is what reaches a create.
- A reachable channel with no findable marker raises `StorageChannelMarkerMissingError`, which
  names the repair. **An unknown is never resolved in the direction of abandoning data.**
- Creation remains reachable only with **no stored id at all** — the genuine first run.

A test asserts no path reaches channel creation while a reachable stored id is present. That test
is the point of this section.

### 29.5 The rehearsal that could not fail

`index re-read from the channel` ran at 19:08:09 and 19:08:27 with **no output beneath either**
and no change to the list. The owner saw the rename survive and reasonably read it as a pass. The
channel it read was empty; it proved nothing.

Two fixes, because there were two defects:

1. **It now reports** route, entries read, snapshot presence and record count, oplog messages and
   op count, documents, orphans, and what the mirror held before. Reading **zero entries is an
   explicit outcome**, stated in words.
2. **It refuses to replace a populated mirror with an empty channel.** Had the re-read done what
   its label says while pointed at the empty channel, it would have destroyed the entries and the
   rename. An empty read where the device holds entries is a *signal* — wrong channel, failed
   scan, deleted messages — never an instruction. `allowEmpty: true` is the explicit override.

### 29.6 What changed in the design

**The pin belongs to the channel marker. The snapshot is never pinned.**

This supersedes §5.1's "the pinned message is the latest snapshot". Nothing is lost: §25.2 already
required the snapshot scan to work without the pin, so the pin was only ever a saved round trip —
and a fast path that can orphan a library is not worth having.

`readMarkerDeep` now has three routes, cheapest first: the top pin, the first few message ids (the
marker is posted immediately after channel creation), then a bounded scan from the oldest message.
Writing a snapshot re-pins the marker if anything displaced it, so a channel damaged by the old
build heals itself.

**The generalisation, which is the third time this project has learned it:** §17.6d said the
channel title must never be load-bearing. §25.2 said the pin must never be the only route to the
snapshot. This says the pin must never be the only route to the *marker* either. Any single
mutable field a user can change in their own Telegram client is a hint, never an identity.

### 29.7 Verification status

**Not executed against Telegram.** The fakes model stacked pins from the observed behaviour;
whether Telegram's real pin ordering matches has not been confirmed against a live channel. The
repair path has never been run. 393 tests pass, 14 of them new for this defect, and a passing test
is not runtime behaviour.

---

## 30. 🔴 Written durably, read incompletely — 2026-09-15

Two defects, both mine, both exposed by the same evidence: the user's own Telegram client
showing oplog messages the app could not see.

### 30.1 The reader could not see a message that was sitting in the channel

The folder op was posted at `09:40:13.299`. Forty-eight seconds later:

```
09:41:01.733  re-read channel -1004332910998: route oplog, 6 entries read,
              snapshot present (6 record(s)), 0 oplog message(s) carrying 0 op(s),
              8 document(s), 0 orphan(s). Mirror held 6 before.
```

**Zero oplog messages, with the message visibly in the channel**, and six entries — the six
files, no seventh for the folder. The re-read then replaced the local list with a list that
did not contain the folder the user had just made.

**The cause, in one line of `scanChannel`:**

```ts
text: text != null ? text.slice(0, 200) : null,   // "Truncated for the log line"
```

A truncation meant for a log line, applied **at capture**. The marker block alone is 114
characters, so the real 310-character message reached `parseIndexMessage` cut off
mid-JSON — at `{"op":"createFolder","ts` — and failed to parse. Measured, not inferred:

| | chars |
|---|---|
| marker + prose header | 114 |
| full message | 310 |
| what the parser received | 200 |

**And the failure was silent**, which is what made it survive. The scan pushed only
`parsed.kind !== 'none'` and never looked at `why`, so a message that carried our own marker
and failed to parse left no trace at all. The log reported *the absence of records*, not
*the failure to read them*.

**Why a snapshot survived the same bug.** A snapshot is a DOCUMENT, and its marker lives in
the caption, which was never sliced. So the same log could truthfully say `snapshot present
(6 record(s))` in the same breath as `0 oplog message(s)`. That asymmetry is the whole
signature of this defect.

**Where that snapshot came from**, given the log said `not seeded` twice. `open()` calls
`hydrateFromChannel()` when the mirror is empty, and that path writes a seed snapshot
automatically after a document-scan recovery. The seed BUTTON then correctly reported that
the channel already had an index. Two different code paths, one ambiguous message — see
§30.5.

**Fixed:** the scan keeps the full text and `formatScanReport` truncates at display; a
message carrying our marker with no readable payload is reported by id; and the cursor for
which ops to replay is the snapshot's own `throughMessageId` rather than its message id, so
an op that landed *while* the snapshot was being written is not skipped forever.

**A third defect found in the same pass, not yet reachable.** An oplog batch too large for a
text message is posted as a document with a deliberately LOSSY caption —
`stripManifestForCaption` removes the manifest, because a manifest does not fit in 4096
characters. The reader was parsing that caption. Replaying it would have added files with
`manifest: null`: listed after a rebuild, impossible to open, nothing reporting why. Ops now
come from the document BODY. The first large upload would have hit this.

### 30.2 🔒 The rule this forces

**Truncate at display, never at capture.** A reader that shortens data before parsing it is
not reading the data. And a parse that fails on a message carrying our own marker is an
ERROR, never an absence — silence about a record we wrote is indistinguishable from the
record not existing, and only one of those is true.

### 30.3 One action produced two identical messages

```
09:51:17.991  {"op":"move","ts":"2026-09-15T09:51:16.480Z","id":"reb-34d1c7d3",…}
09:51:19.530  {"op":"move","ts":"2026-09-15T09:51:16.480Z","id":"reb-34d1c7d3",…}
```

The identical **inner** `ts` proves one action flushed twice, not two clicks.

`flushNow` read the queue, posted over the network, and only then dropped — a
read-modify-write across two IndexedDB transactions with a round trip in the middle. The
`this.flushing` guard serialises **one instance**, and there can be more than one:
`repairStorageChannel` nulls the cached instance while the previous one still holds a live
flush timer, and a second tab has its own instance entirely.

**Fixed:** ops are *claimed* inside a single readwrite transaction, with a 60 s TTL so a
dead flusher cannot strand them, and dropped only by matching claim id.

### 30.4 🔒 Which ops are safe under duplication — and the one that is not

A message already in the channel **cannot be unposted**, so replay must tolerate duplicates
regardless of what the flush does.

| Op | Safe to replay twice? | Why |
|---|---|---|
| `move` | yes | assigning the same parent again lands on the same value |
| `rename` | yes | same |
| `addFile` | yes | idempotent on the manifest id |
| `createFolder` | yes | the folder exists; the guard returns |
| `purge` | yes | already absent |
| **`trash` / `restore`** | **no — see below** | |

**`trash` and `restore` are unsafe because of ORDER, not repetition.** Both are no-ops when
the entry is already in the target state, so an adjacent duplicate is harmless. But a
duplicate of an **old** trash replayed **after** a newer restore does real damage: `restore`
clears `trashedAt`, and the stale `trash` then finds `trashedAt === null`, so it re-trashes
the whole subtree and silently undoes the user's restore. The shared `trashedAt` stamp — the
mechanism that makes restore return exactly one operation's subtree — is what makes this
recoverable-looking and wrong.

So replay dedupes **before** the switch, on `opKey`: `opId` when present, falling back to
`op|id|ts` for messages written before `opId` existed. That fallback works precisely because
`ts` is the timestamp of the underlying mutation rather than of the flush — which is why the
two real duplicates are deduplicable at all.

### 30.5 Seeding said two opposite things at once

> *"not seeded: either the channel already carries an index, or this device has no entries"*

One of those is a success and the other is a warning. It printed twice while the real
situation was the first, and it made §30.1 far harder to see. `seedIfChannelHasNoIndex` now
returns `seeded` / `already-has-index` / `nothing-to-seed`, each with its own text, and the
`nothing-to-seed` case says **do not clear site data**.

### 30.6 The test gap that let all of this through

**Every previous test asserted what WOULD be posted. None read it back.** A reader that
dropped every oplog message passed the entire suite. The fake channel now serves back what
was posted to it, and a round-trip test writes a folder and a rename and reads them out of
the channel again.

---

## 31. Upload from /files — 2026-09-15

Upload existed only on a lab page, so the folder half of §28's decision was unreachable from
the real app.

### 31.1 What was built

A file picker, whole-page drag and drop, per-file progress by phase, a queue, and resume.
Decisions live in `src/pages/uploadView.ts` with 21 tests; the page renders and chooses
nothing.

**Every upload writes through `index.putFile`**, which appends an `addFile` op through the
same transport as `createFolder` and `move`. There is no second write path.

`putFile` is called **twice**: once as soon as a manifest exists, so the file appears in the
folder immediately and its existence is durable even if the upload never finishes; once at
the end with the complete manifest carrying `contentRoot` and the block digests. Saves in
between go to IndexedDB only — an oplog message every 16 acknowledged parts would put
hundreds of messages in the channel for one large file.

**One upload at a time.** `UPLOAD_SENDERS = 4` already saturates the link for a single file
(§20), so a second file would halve the first while doubling the number of half-finished
uploads a refresh can interrupt.

Invariants unchanged: documents with `forceFile: true` (invariant 7), 1 GiB logical parts, a
Merkle root over per-1-MiB-block SHA-256 of plaintext, `hashBlockSize` and `hashDomain`
stamped in every manifest. No `contentRoot` is ever fabricated; the six rebuilt entries still
read as unverifiable.

### 31.2 What is durable mid-upload, and what a refresh loses

**Durable:**
- Every 512 KiB protocol part Telegram has acknowledged. `upload.saveBigFilePart`
  accumulates them server-side under the part's `fileId`.
- The manifest in IndexedDB, rewritten every 16 acknowledged parts, carrying `sentBitmap`
  (one bit per acknowledged part) and `durableBytes`.
- The index entry and its `addFile` op, in the storage channel, from the first save onward.

**Lost on refresh:**
- The `File` handle. A browser cannot re-open a `File` from a previous page load, so resume
  requires the user to pick the same file again. This is a browser constraint, not a choice.
- In-flight parts not yet acknowledged, and any hashing past `durableBytes`.
- `durableBytes` is floored to a hash-block boundary by `computeDurableBytes`, so a resumed
  hash lines up with the digests already recorded. Up to 1 MiB is therefore re-read on
  purpose.

### 31.3 Does resume re-send acknowledged parts? No — and this is the first exercise of it

**It does not.** `runUpload` reads `sentBitmap` and skips every part already set. That is the
entire reason the bitmap is base64-encoded when it travels through JSON (§28): a plain
`JSON.stringify` of a `Uint8Array` yields `{"0":1,"1":2}`, which reads back as a zero-length
bitmap and would make a resumed upload re-send **every** part it had already acknowledged.

**That path has never run end to end.** To trigger it deliberately:

1. Start a large upload (the 2.5 GB test file) on `/files`.
2. Wait for the interrupted badge's piece count to climb past a few hundred.
3. **Reload the page mid-upload.**
4. The entry shows `interrupted — N of M pieces already in Telegram`.
5. Press **Resume** and pick the same file.
6. Watch the log: the upload must start from `durableBytes`, not from zero, and the piece
   count must continue rather than restart.

Picking a *different* file at step 5 is also worth doing once: it must be refused by size or
`lastModified` before any byte is read.

### 31.4 What the interrupted note reads now

Before: `interrupted — 512 MB durable` — a number with no explanation of what it bought.

After: `interrupted — 1024 of 4096 pieces already in Telegram (512 MB)`, and the Resume
button's tooltip states that those pieces will **not** be sent again and that resume
continues from `durableBytes`.

### 31.5 Verification status

**Not executed against Telegram. No byte has been uploaded through this path.** 432 tests
pass, 21 of them new for the upload decisions, and a passing test is not runtime behaviour.
The resume path, the oplog-as-document path that a large manifest will take, and the
`sentBitmap` skip are all unexercised until the owner runs them.

## 32. /files became a drive — 2026-10-06

Item 3 of the five-item round. `/files` had a list, a rename, a move picker and a trash
flag; it did not have the things that make a file manager usable — selection, drag-move,
navigation that survives a reload, download, or a trash you can empty. This section records
what was built, where each decision lives, and what has and has not been run.

### 32.1 The rule this stage was built under

**The page chooses nothing.** Every decision is a pure function in `src/pages/filesView.ts`
with tests in `src/test/filesView.test.ts`. The component fetches, subscribes and renders.

This is not a style preference. A React component cannot be unit-tested without a browser,
and the decisions here are the ones that lose data when they are wrong:

| Decision | Function | What it prevents |
|---|---|---|
| Can this drop happen? | `dropVerdict` | A folder dropped into its own descendant detaches that subtree from the root; every file under it vanishes from every folder view. The same shape of loss as `parentId: ''` (invariant 4). |
| Where may these items go? | `moveTargetsForMany` | A destination legal for one selected item but illegal for another — the move half-succeeds and splits the selection across a detached subtree. The list is the **intersection**. |
| What does the delete warning say? | `trashPlanMany`, `purgePlan` | Claiming storage was freed. §16: `deleteFromTelegram` is still a stub, so the bytes stay in the channel. |
| What does clicking a row do? | `selectionAfterClick` | A shift-range computed against an order the user is not looking at. |
| What does an empty view say? | `emptyState` | A blank panel, which is indistinguishable from a failure that reported nothing. |
| Which rows are selected, in what order? | `selectedEntriesIn` | A `Set` has no order worth relying on; "rename the selection" acts on the first, and a move runs in sequence. |

`src/test/filesView.test.ts` asserts structurally that `FilesPage.tsx` contains no `.sort(`,
no `localeCompare`, no `toFixed` and no `toLocaleString`, and that it names each function
above. A future edit that re-implements one of these in the page fails the suite.

### 32.2 What was built

**Navigation.** The folder is in the URL as `?folder=<id>` (`folderFromSearch` /
`searchForFolder`; root is the *absence* of the parameter, never `?folder=`, because an
empty string round-trips to a value invariant 4 forbids). `navigate()` is the only thing
that changes it and it pushes history, so browser Back goes up a level and a reload stays
put. A `popstate` listener reads the URL rather than the history state object, because a
state object is absent on the first entry and on any URL the user typed or bookmarked.

**Breadcrumb.** Built by `crumbTrail`, including the root segment, so "My Files" is not a
hand-written special case. Every segment is clickable and every segment is also a **drop
target** — dragging a row onto a crumb is the only way to move something *up*, since a
parent folder is not listed inside itself.

**Selection.** Click selects, Ctrl/Cmd-click toggles, Shift-click ranges over the visible
order. The toolbar appears only when something is selected and every button on it acts on
the whole selection. `aria-pressed` goes on the row button, not `aria-selected` on the
`<li>`: `aria-selected` is only meaningful inside a listbox or grid, and these rows contain
buttons.

**Opening.** Double-click opens — the Explorer and Finder convention, and the only one under
which a mouse multi-select is reachable at all. On touch there is no second click worth
waiting for, so `pointerType` is recorded on `pointerdown` and a tap opens straight away.

**Move.** Drag a row onto a folder row or a breadcrumb, **and** "Move to…" in the row menu
and the selection toolbar. The drag is an accelerator and never the only route: it is
unusable on touch and with a keyboard. Dragging an unselected row moves that row only;
dragging a selected one moves the whole selection.

**Download.** Row button and selection toolbar, through `planClick` like every other
byte-bearing action, so the gate decides and the page still constructs no stream URL. An
anchor click, not `fetch`: the Service Worker streams the response and the browser writes to
disk as it arrives, which is what makes a multi-gigabyte file possible without holding it in
memory. A multi-download is sequential with a 400 ms gap — a browser handed ten synchronous
anchor clicks keeps one or two and silently drops the rest, with no event to say which.

**Trash.** Per-row and per-selection "Move to Trash", a Trash view with the removed date,
Restore, Restore everything, Delete forever, and Empty Trash.

**Keyboard.** F2 renames (single selection), Delete trashes the selection, Escape clears.
Ignored while a text field has focus, or F2 inside the rename box would reopen the box the
user is already typing in. The handler reads the selection through a ref so it does not
re-subscribe a window listener on every render.

### 32.3 A whole selection is ONE funnel op

`runReversible` takes a list, not an entry, and makes a single `destructiveFunnel.request`
whose `commit` loops and whose `rollback` loops back. Twelve separate requests would give
twelve undo bars of which only the last is visible, so eleven would expire unreachable — the
undo would be a claim rather than an affordance. Invariant 6 is satisfied by the funnel; it
is made *usable* by there being one op per user action.

### 32.4 Two things deliberately not built

**A drop target on an empty folder.** It cannot be reached: a row drag starts from a visible
row, and an empty folder has none. A drop target that can never fire is a claim, not a
feature. Dropping *files* there still uploads, through the page-wide handler.

**Multi-select in the Trash view.** Restore and Delete forever are per-row, plus "Restore
everything" and "Empty Trash" for the whole thing. Selection there would be a second
selection model for no use case anyone asked for.

### 32.5 Performance note

`selectView` sorts, so it is now behind `useMemo` keyed on `loading`, `failure`, `entries`
and `parentId`. Before, an upload progress tick re-sorted the entire folder. One of the gate
criteria is a 10 000-file folder at 60 fps; that is not met or claimed yet, but re-sorting on
every unrelated render made it unreachable by construction.

### 32.6 Verification status

**Not executed in a browser. Not executed against Telegram.** This is UI wiring on top of
decisions that are unit-tested; the wiring itself has been typechecked, linted and built, and
nothing more.

- `npx tsc -p tsconfig.app.json --noEmit` — clean.
- `npx eslint src/pages/FilesPage.tsx src/pages/filesView.ts` — clean, 0 errors, 0 warnings.
- `npx vitest run` — **487 passed, 20 files** (was 483). 17 tests are new in this stage: 6 for
  `moveTargetsForMany`, 3 for `selectedEntriesIn`, 4 for `trashPlanMany`, and 4 structural
  assertions over `FilesPage.tsx`. The decisions wired up in this stage — `dropVerdict`,
  `emptyState`, `selectionAfterClick`, `selectionActions`, `purgePlan`, `crumbTrail` — were
  already covered by the previous commit.
- `npm run build` — green; `check-bundle-secrets` scanned 18 files in `dist/` and found none.

**A passing test is not runtime behaviour.** Specifically unexercised: every drag-and-drop
gesture (jsdom has no drag), the touch path, download of a large multi-part file to disk,
Empty Trash against a real channel, and whether browser Back behaves as intended across a
real history stack. The gate artifacts for this stage — a SHA-256 match on a >2 GB file, a
500-file folder upload, a 10 000-file list at 60 fps — are **not** produced, so this stage is
not complete under the Process rules. The owner's first run remains the code's first
execution of the drag, touch and download paths.
