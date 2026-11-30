---
name: hcloud-mtcute-patterns
description: "HCloud-specific @mtcute/web + @mtcute/core patterns for this repo's Telegram-backed storage transport. Use whenever writing, reviewing, or debugging anything that starts an mtcute client, logs in (phone/code/2FA/QR), stores the session, calls raw TL, uploads or downloads file parts, handles FLOOD_WAIT / FILE_MIGRATE / FILE_REFERENCE_EXPIRED, or moves megabytes through MTProto. Covers 512 KiB protocol parts, 1 GiB logical parts, offset/limit divisibility, sliding-window sending, per-DC media lanes, session storage in IndexedDB, worker vs main-thread client ownership, and why the old infinite flood-wait retry trapped 4 GB uploads."
phase: P1
---

# HCloud MTProto patterns (@mtcute/web)

HCloud stores files in the **user's own Telegram account** as messages. It is a user client,
not a bot: `@mtcute/web` 0.32.x, MTProto, never the Bot API (50 MB up / 20 MB down caps).

## Hard invariants - never violate

1. **Telegram is the source of truth.** The index is derived and must be rebuildable from the
   channel alone. If your code treats IndexedDB as authoritative, it is wrong.
2. **Durable key is `(chat_id, message_id)`.** Never `file_id`, never a `file_ref`, never
   `uniqueFileId` as a locator - `uniqueFileId` is the *dedup* key only.
3. **File references expire** (user file refs roughly 24-48 h). On `FILE_REFERENCE_EXPIRED`
   you re-fetch the **source message** by `(chat_id, message_id)`, get a fresh reference, and
   retry the same offset. Never store a reference as identity; never re-upload to "fix" it.
4. **Parts are documents**: upload with `forceFile: true`. Auto-detected media lets Telegram
   transcode or re-type the file and the manifest stops matching the bytes.
5. **`parentId` is `string | null`** - one normaliser, no `undefined`, no `0`, no `''`.
6. **No secret in the bundle.** `api_id`/`api_hash` are build-time public identifiers,
   injected today by `vite.config.ts`; nothing else secret may ever be inlined. Session data
   goes to platform secure storage, never plaintext `localStorage`/IndexedDB.

## Chunking - the numbers are law

| Thing | Value | Why |
|---|---|---|
| Logical part (Telegram document) | **1 GiB** | `packages/core/src/fileManifest.ts` locked constant; under the 2 GB free cap |
| Protocol part (per RPC) | **512 KiB** | `upload.saveFilePart` / `upload.getFile` chunk |
| Parts per 1 GiB logical part | 2048 | inside the 4000-part per-document cap |
| Concurrent senders within a file | 4 | sliding window |
| Queue concurrency (files) | **3-5** | serial `MAX_CONCURRENT_UPLOADS = 1` is a defect |
| Checkpoint acked offsets | every **16** parts | resume cost vs write amplification |
| Safe Mode pacing | 20-50 ms between 512 KiB parts | published account-safety pattern |
| Read window on seek | 1 MiB, doubling to 8 MiB ceiling | measured 2.3d seek storm |

A file between 1 GiB and 2 GiB is **two** logical parts (two documents), not one. A 3.6 GB
file is four. `upload.saveFilePart` is for parts of 10 MB or less; `upload.saveBigFilePart` is
for larger parts and needs the total-parts count up front.

### Download offset arithmetic (the silent killer)

`upload.getFile` hard rules:

- `offset % 4096 === 0`
- `limit % 4096 === 0`
- `1048576 % limit === 0`
- `offset` and `offset + limit - 1` must lie in the **same 1 MiB fragment**

512 KiB = 524288 satisfies all four when the offset is aligned. Violations return `LIMIT_INVALID`,
which looks like a server bug and is not. Use `packages/core/src/rangeMath.ts` rather than
re-deriving this; if you must derive it, assert all four conditions in a test.
Practical part size: **512 KB**.

### Parallelism is the speed lever

Telegram throttles a single connection, so speed comes from concurrency, not bigger parts:
a sliding window on upload, a **per-DC** session pool on download, and media sessions kept warm
about 60 s for bursty use. Private files essentially never hit the CDN path. `FILE_MIGRATE` tells
you which DC holds the bytes - dial it with a media lane and a temporary auth key; never assume
the home DC.

## FLOOD_WAIT - the rule the old code broke

Honour `FLOOD_WAIT_X`: back the whole queue off for X seconds, then resume. **Never tight-loop.**
Telegram *lengthens* the penalty for repeat offenders, so a retry storm turns a 30 s wait into
an hour particle or a ban.

The current product's 3-5 GB stall came from exactly this: retry was configured with
`maxRetryCount: Infinity` and `floodSleepThreshold: Infinity` in `src/services/accountStorage.ts`
(around lines 487-500), so a rate-limited multi-GB upload retried forever while the UI said
"Stalled - retrying". Bounded retries are the fix: a named failure (`flood-wait-exhausted`) plus
a **Resume** action, never an infinite stall. Cancel and pause exist per file and per queue from v1.

## Client ownership - one connection per device

MTProto allows very few sessions per account, and concurrent logins thrash update state. So:

- **One client per device.** On web a `SharedWorker` owns the client; the page talks to it over
  `MessageChannel`.
- **No SharedWorker means refuse.** Do not silently open a second connection. `workerSupport.ts`
  already encodes this: a dedicated worker is allowed only inside a single-window native shell;
  otherwise name the fix ("update Android System WebView to 148+, or use a desktop browser").
- **Never create a second client to "retry"** a failed operation. Restart the worker or surface
  the failure.

Session storage: mtcute's own IndexedDB store on web; on Android/Windows put it in platform secure
storage (Keystore / Keychain / DPAPI-backed credential store) and keep the *key* out of the store
that holds the session. PIN-derived encryption of the session is **not built** ("Stage 2.2" in
`src/lib/accountState.ts`) - do not claim it works.

## Login flows that must all work

QR, phone+code, and phone+code+2FA (SRP password) are all wired today, and sign-in is careful:
a dynamic import lets the login screen paint before the roughly 1.2 MB MTProto bundle, and the
password is cleared from state after submit. Preserve that; guardrails G1/G2 pin it.

**Never ask a normal user for `api_id`/`api_hash`.** The app ships its own. The sample id from
public repos is rate-limited (`API_ID_PUBLISHED_FLOOD`) - do not use it.

## Rate-limit-aware engineering checklist

- [ ] Every Telegram call goes through one port with a queue, not an ad-hoc `await` at every site.
- [ ] `FLOOD_WAIT_X` sleeps X seconds, requeues, and counts the attempt. No `while (true)`.
- [ ] Retry budget per part and per file; exhaustion gives a named error plus Resume.
- [ ] Pause/cancel checked *between* parts, not only between files.
- [ ] Progress comes from real acked bytes; smooth the ETA, never fake the percentage.
- [ ] Resume keyed on the same client-chosen file id, plus a source last-modified check.
- [ ] `FILE_MIGRATE` handled per part, not by re-creating the client.
- [ ] No `Promise.all` over an unbounded part list - that is a self-inflicted flood.

## References in this repo

- `packages/core/src/fileManifest.ts` - part layout, 1 GiB constant, ack bitmaps, frontier.
- `packages/core/src/rangeMath.ts` - RFC 7233 plus aligned chunk plans (read before touching ranges).
- `src/lib/mtprotoPort.ts` - the one seam everything talks to; keep it narrow.
- `src/lib/storageChannel.ts` - channel document posting.
- `src/services/accountStorage.ts` - queue, retry and resume policy (where the infinite retry lived).
- `src/workers/mtprotoWorker.ts` - worker-side client owner.
- `src/lib/streamBridge.ts` - stream-to-UI bridge.
- Muse `02-ARCHITECTURE.md` sections 3.3 (chunking) and 5 (download/stream); `01-AUDIT.md` A6 core read.
