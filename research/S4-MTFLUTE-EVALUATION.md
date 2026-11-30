# S4 — mtflute evaluation note (Phase-5 Flutter decision)

**Date checked:** Saturday 28 November 2026 (IST).
**Checked by:** Track D, HCloud Phase 0 spike S4 (desktop research, no build).
**Supersedes:** the mtflute section of `RESEARCH.md` §1.4 (27 Nov 2026) — two of its facts were wrong or have since changed materially; see §1.
**Verdict: HOLD — do not decide Phase 5 on mtflute now; re-check at Phase-5 time. If the repository is still unreachable then, the verdict becomes NO-GO.**

---

## 1. What changed since 27 November 2026

| # | 27 Nov claim | 28 Nov re-verification | Impact |
|---|---|---|---|
| 1 | Latest version **0.2.0** | **Latest is 0.5.0**, published 2026-07-18T14:09:38Z. Versions 0.2.1–0.2.6, 0.2.8, 0.2.9, 0.3.0, 0.4.0, 0.5.0 all shipped 8–18 Jul 2026 in a two-week burst. The pub.dev README still says `mtflute: ^0.2.0` / "Version 0.2.0" — stale. Source: `pub.dev/api/packages/mtflute` (version list with publish timestamps). | The library is more developed than the 27 Nov note assumed — but the burst ended 18 Jul. |
| 2 | "No update in 4+ months" | Confirmed and now precise: **133 days with no release** (18 Jul → 28 Nov 2026). | Maintenance stall confirmed. |
| 3 | Repo assumed reachable | **Repository is gone from public GitHub.** `https://github.com/amarnathcjd/mtflute` returns **HTTP 404** (checked 28 Nov, twice: repo root and `/issues`). pub.dev's own analysis (8 days ago, ~20 Nov) independently reports: "Homepage URL doesn't exist", "Repository URL doesn't exist", "Issue tracker URL doesn't exist". So the repo has been unreachable since at least ~20 Nov — deleted, renamed without redirect, or made private. The author profile (`github.com/AmarnathCJD`) still exists. | **Material.** Source, commit history, and issue tracker are all unverifiable. No open-issue assessment is possible. |
| 4 | "Channel-history listing — not documented / UNVERIFIED" | **Resolved: supported.** `getHistory` exists as a high-level helper (see §3). | One of the two 27 Nov UNVERIFIED items closes in mtflute's favour. |
| 5 | "Chunked upload of large files with resume — UNVERIFIED" | **Resolved: chunked upload yes, resume no.** `uploadFile` exists with 512 KiB parts and per-part retry; there is **no resume API** (see §3). | The other UNVERIFIED item closes against mtflute. |
| 6 | Layer 228 | Still 228. Current Telegram layer is ~230 (telegramflutter's `t` package documents `const int layer = 230`). mtflute is ~2 layers behind. Old layers keep working on Telegram, so this is a maintenance signal, not a breakage. | Minor. |

---

## 2. Version, maintenance, and project health (28 Nov 2026)

- **Latest version:** 0.5.0 (18 Jul 2026, 14:09 UTC). Full version list: 0.1.0–0.1.3 (31 May–1 Jun), 0.2.0 (4 Jul), 0.2.1–0.2.5 (8 Jul), 0.2.6 (18 Jul 04:39), 0.2.8–0.2.9 (18 Jul), 0.3.0 (18 Jul 12:07), 0.4.0 (18 Jul 13:02), 0.5.0 (18 Jul 14:09). No 0.2.7 (presumably retracted). No release in 133 days.
- **Changelog 0.2.0 → 0.5.0** (pub.dev changelog page; version headings are stripped in the text fetch, so per-version attribution is approximate): API layer 227 → 228; QR-code login (`qrLogin`); secret chats (E2E Diffie-Hellman); MTProxy + fakeTLS; WebSocket transport; obfuscation2; PFS temporary auth keys; multiple simultaneous DC connections with per-DC persisted auth keys; `AUTH_KEY_DUPLICATED` regeneration; `channels.getChannelDifference` gap recovery (internal); `getDifference` slice draining; off-isolate decryption for large ciphertexts; `downloadBlock` (1 MiB blocks, 512 KiB sub-chunks); `downloadRange` retuned to prefer the primary connection; streaming pipelining (claimed ~0.3 → 3+ MB/s on high-RTT paths); file-hash integrity via `upload.getFileHashes`; CDN download; password recovery; takeout sessions.
- **Author:** AmarnathCJD (Amarnath C, India) — also author of gogram (Go MTProto). Single author; no co-maintainers visible. He is active elsewhere (a CVE-2026-98260 exploit repo dated 30 Oct 2026), but mtflute itself is untouched since 18 Jul and its repo is unreachable.
- **Issue tracker state:** **cannot be assessed** — `github.com/amarnathcjd/mtflute/issues` returns HTTP 404, as does the repo. No open-issue count, no crash reports, no maintainer-response data. This is not "zero open issues"; it is "no tracker".
- **pub.dev health signals (score page, analysed 8 days ago):** 130/160 pub points; **2 likes**; 142 downloads (weekly figure shown); **0.3% dartdoc coverage** (68 of 20,680 API elements documented); 3 `dart analyze` warnings (two `Future`-without-`await` in try blocks, `client.dart:707`, `files.dart:339`); MIT licence; Dart SDK `^3.8.0`, deps `pointycastle ^4.0.0`, `crypto ^3.0.6` (both current); supports 5 of 6 platforms — **not Web** (imports `dart:io`). No production-use evidence found anywhere; no dependents data available.
- **Flutter context:** the 27 Nov note's Flutter 3.50.0 (11 Nov 2026) stands; nothing in this re-check changes the Flutter-side picture.

---

## 3. Feature verification from primary sources (dartdoc for latest 0.5.0 + README)

All signatures below are from `pub.dev/documentation/mtflute/latest/mtflute/MtpClient-class.html` (crawled 28 Nov 2026) and the package README unless noted.

### 3.1 Channel-history listing — SUPPORTED (closes the 27 Nov gap)

- `getHistory({required InputPeer peer, int limit = 100, int offsetId = 0, int offsetDate = 0, int addOffset = 0}) → Future<MessagesMessages>` (HighLevelHelpers extension). Paginated via `offsetId` — exactly what an oplog rebuild needs: page backwards through the HCloud channel, newest first, until the stored cursor.
- Supporting methods also present: `getMessages({peer, ids})`, `getMessage({peer, id})`, `getDialogs({limit = 100, offsetDate = 0})`, `resolveUsername`, `getChannel` / `getFullChannel`.
- Raw escape hatch exists for anything not wrapped: `invoke(TlObject request) → Future<TlObject>` plus `invokeAfterPrevious` / `invokeWithTakeout`. Generated TL request types are public (e.g. `UploadSaveBigFilePartRequest` appears in the published `uploadFile` source).
- No public `getChannelDifference` helper (searched the full method list — absent). It is used internally for update-gap recovery (changelog), but incremental sync from app code must use `onMessage` / `onUpdate` push + `getDifference` polling internally, or poll `getHistory`. Workable, but the channel-difference primitive is not directly callable as a helper.

### 3.2 Chunked upload of large (multi-GB) files — SUPPORTED as a single call; resume — MISSING

`uploadFile` (FileOperations extension; full implementation is visible in the dartdoc):

```dart
Future<InputFile> uploadFile(
  File file, {
  String? fileName,
  int chunkSize = _defaultChunkSize,
  int? threads,
  ProgressCallback? onProgress,
})
```

- **Chunking:** `chunkSize` must be a positive power-of-2 multiple of 1024 that divides 512 KiB — so the maximum protocol part is **512 KiB**, matching HCloud's 512 KiB protocol parts. Files above the (undisclosed) big-file threshold use `upload.saveBigFilePart` → returns `InputFileBig`; smaller files use `upload.saveFilePart` → `InputFileObj` with an MD5 checksum.
- **Two-step commit exists:** `uploadFile` returns an `InputFile` handle, and `sendMedia({peer, media, message, replyToMsgId})` commits it. This maps onto HCloud's upload-then-commit oplog model (upload the parts, then post one oplog message). `sendFile` is the one-step convenience wrapper.
- **Hard 4000-part cap:** `totalParts > 4000` throws `ArgumentError`. At 512 KiB parts that caps a single `uploadFile` call at ~1.95 GiB. A 1 GiB logical part = **2048 parts at 512 KiB — fits**, but *only* at 512 KiB chunks (at 256 KiB a 1 GiB part would be 4096 parts and throw). HCloud's per-part upload loop must therefore pin `chunkSize: 512 * 1024`.
- **Per-part reliability (in-call only):** each part is retried; `FLOOD_WAIT` is honoured per part with bounded retries (`_maxRetriesPerPart`); other errors retry with exponential backoff. Parallel worker pool with cached cross-DC senders.
- **Resume after kill: NOT exposed.** `fileId` is generated fresh per call (`_randomFileId()`), there is no `startPart` / `fileId` / resume parameter, and the `completed[]` bitmap is in-memory only. Killing the app mid-upload restarts that logical part from part 0. A resume could in principle be hand-built on the raw `UploadSaveBigFilePartRequest` type via `invoke()` with a caller-owned file_id plus a local journal — the TL types are public — but that path is **unverified end-to-end** and is exactly the kind of engine work Flutter was supposed to avoid. Contrast with the web app, which already resumes at 512 KiB granularity from its durable sent-bitmap.
- **Per-part hashing:** `getFileHashes(location, {offset}) → Future<List<FileHashObj>>` exposes `upload.getFileHashes` (SHA-256) for verifying downloaded parts. No client-side dedupe API — HCloud would hash locally and compare, i.e. dedupe must be built on top, not bought.

### 3.3 Download / Range / local HTTP server — SUPPORTED

- `downloadRange(location, {required start, required end, dcId, chunkSize, threads, refreshLocation}) → Future<Uint8List>` — returns `[start, end)`; "end may exceed the file length; the actual returned length is what Telegram gave"; "alignment is handled internally: offsets are rounded down to the nearest chunk boundary and trimmed". Used by the stream server.
- `downloadBlock({peer, msgId, blockIndex, blockSize = 1 MiB, subChunkSize = 512 KiB, cache})` — streaming-optimised single-block fetch.
- `downloadStream`, `downloadToFile`, `downloadMessageRange`, `streamMessage` (chunkSize default 512 KiB) also present.
- `TelegramFileStreamServer`: `publish` / `publishMessage(peer, msgId)` return a URL; "responds to `Range` requests with `206 Partial Content` so seeking works out of the box"; per-entry LRU chunk cache, seek-aware prefetch, per-request cancellation on client disconnect, `file_reference` auto-refresh via `MediaLocationCache` (20 h TTL under Telegram's 24 h window); `warmup({dcId, workers = 4})` pre-opens cross-DC senders; `start({port = 0})`. Binds `127.0.0.1` by default (README: cleartext to loopback, no Android manifest change needed). This is a one-for-one replacement for the web app's Service Worker Range path.
- `FILE_MIGRATE_X` / `FILE_REFERENCE_EXPIRED` handled transparently (README + download paths).

### 3.4 Session persistence and format — SUPPORTED, with the known re-login cost

- File sessions (`sessionFile`, absolute path required on Android via `path_provider`) and string sessions (`exportSession()` / `stringSession:` constructor param). String sessions are **byte-compatible with gogram's `1BvE` format**; legacy `1BvX` is read on import.
- Peer cache (users, channels, usernames, access hashes) serialised into the session file and reloaded on startup; per-DC auth keys stored in a `dc_keys` map; atomic writes (unique tmp file + POSIX rename), debounced async flush, guaranteed flush on `close()`.
- **Not mtcute-compatible** — unchanged from 27 Nov: a Flutter build means every user signs in again (phone + code + 2FA SRP, or `qrLogin()` via `auth.exportLoginToken`, which now exists).
- **No session encryption at rest is documented.** The session file holds auth keys; nothing in the README/dartdoc mentions encrypting it. The S0 PIN-encryption gate would still have to be built around mtflute, same as around mtcute.

### 3.5 Background behaviour on Android — PARTIAL

- README: "Idle-connection detection for silently-dropped sockets after Android background suspension" — the transport tracks `lastReadAt`; a socket idle >90 s forces a reconnect; read-idle timeout 75 s surfaces dead peers; single-flight reconnect with exponential backoff and jitter. This is **reconnect-after-suspension, not background execution**.
- There is no WorkManager / foreground-service / background-upload story anywhere in the docs. Pure `dart:io`, no `Isolate.spawn`, no platform channels. A killed app stops transfers; an upload interrupted by a kill restarts from zero (§3.2). The `TgEngine` reference app is a foreground Flutter Android app (login + message handling + video playback via the local HTTP server).
- **iOS: UNVERIFIED.** The only iOS mention in the README is that stdin-based login prompts are disabled on Android *and* iOS (supply your own `codeCallback` / `passwordCallback`). No iOS test evidence, no iOS reference app, no background-mode notes.

### 3.6 FLOOD_WAIT — SUPPORTED

- Upload: respected per part with bounded retries (published `uploadFile` source). Updates/`getDifference` polling backs off on `FLOOD_WAIT` instead of hammering (changelog). `invoke` retries transient network/reconnect/salt errors within a 2-minute budget; server RPC errors are never retried.

---

## 4. HCloud needs — evidence table

| # | HCloud need | Status | Evidence (28 Nov 2026) |
|---|---|---|---|
| 1 | 1 GiB logical file parts | **Supported** (with a constraint) | `uploadFile` per logical part; 1 GiB ÷ 512 KiB = 2048 parts ≤ 4000-part cap. Constraint: `chunkSize` must be pinned to 512 KiB. Source: dartdoc `uploadFile` implementation. |
| 2 | 512 KiB protocol parts | **Supported** | `chunkSize` must divide 512 KiB; max part 512 KiB; `downloadBlock` sub-chunks default 512 KiB; `streamMessage` default 512 KiB. |
| 3 | Oplog index rebuilt from channel history | **Supported** | `getHistory(peer, limit, offsetId, offsetDate, addOffset)`; plus `getMessages` / `getMessage`. Dartdoc, MtpClient class page. |
| 4 | Resume after kill (upload) | **Missing** | No resume parameter on `uploadFile`/`sendFile`; fresh random `fileId` per call; in-memory-only completion bitmap. In-call per-part retry only. A hand-built resume via raw `UploadSaveBigFilePartRequest` + `invoke()` is conceivable (types are public) but unverified. |
| 5 | Per-part hashing / dedupe | **Partial** | `getFileHashes` exposes server SHA-256 for verification; no dedupe API — client-side hashing + compare must be built on top. |
| 6 | FLOOD_WAIT handling | **Supported** | Per-part in upload (bounded retries); backoff in update polling; 2-min retry budget for transient errors in `invoke`. |
| 7 | Session export / import | **Supported** | `exportSession()` string (gogram-compatible `1BvE`); file sessions; peer cache persisted. **Not mtcute-compatible** — users re-login. No at-rest encryption documented. |
| 8 | Range / 206 streaming | **Supported** | `TelegramFileStreamServer` (Range → 206, LRU chunk cache, seek prefetch, file-reference refresh); `downloadRange` / `downloadBlock`. |
| 9 | Background Android behaviour | **Partial** | Reconnect after background suspension (idle-socket detection); no background execution, no WorkManager/foreground service; killed app = dead transfers. |
| 10 | iOS behaviour | **Unverified** | Single README line (stdin prompts disabled on iOS); no iOS evidence, no iOS reference app. |
| 11 | Incremental channel sync | **Partial** | No public `getChannelDifference` helper; internal gap recovery exists; app-level sync via `onMessage`/`onUpdate` + `getHistory` polling. |
| 12 | Maintenance / auditability | **Missing** | Repo + issue tracker HTTP 404 since at least ~20 Nov (pub.dev's own analysis confirms); 133 days without a release; single author; 2 likes; 0.3% dartdoc coverage. |

---

## 5. Other Dart options — one line each (re-checked 28 Nov 2026)

- **`tg` (telegramflutter):** unchanged — latest 0.0.20, published 10 Jun 2026; its TL-schema dependency `t` has since reached layer 230, but `tg` itself has not released and remains a raw TL/client-API layer with no ready file-upload/download/history client. Source: `pub.dev/api/packages/tg`.
- **`teleflutter`:** unchanged — 1.42.0, published 27 Mar 2026, never updated; its own README still says high-level methods "require the generated TL schema to be wired up — contributions welcome". Not production-ready.
- **`telegram_client` (TDLib Dart bindings):** unchanged — 0.5.10, last updated 2 Sep 2023, abandoned; needs prebuilt native libs per ABI; TDLib session ≠ mtcute session.

None of the three moved since 27 Nov. mtflute remains the only Dart option whose feature set resembles HCloud's needs.

---

## 6. Open risks

1. **The repository is unreachable.** The single most important change. Without source, issues, or commits, the library cannot be audited, patched, forked from a known-good HEAD, or evaluated for responsiveness. The published pub.dev artifact still installs, but HCloud would be betting a 2–4 month rewrite on a package whose author has (apparently) withdrawn its source. Re-verify before any Phase-5 decision — it may reappear (rename/private flip), but until then this alone blocks a GO.
2. **No upload resume after kill.** A 1 GiB part re-uploads from zero after an app kill or a long background suspension. On Indian mobile networks this is a user-visible, battery-burning failure mode, and it is precisely the case the web app's durable sent-bitmap already solves. Building resume on raw TL calls is possible but unproven and erases much of mtflute's "engine already done" advantage.
3. **Maintenance stall + layer drift.** 133 days silent, layer 228 vs ~230, 2 likes, 0.3% dartdoc coverage. A Telegram-side breaking change (or a forced layer migration) would leave HCloud with no upstream to follow.
4. **Single author, no production-use evidence.** No known app ships mtflute in production; the 0.1.0 changelog claims 64 tests (55 unit + 9 live) but there is no visible CI/coverage now that the repo is gone.
5. **Full rewrite + re-login cost unchanged.** Flutter still means throwing away the React UI, maintaining two UIs forever, and every user signing in again (mtflute sessions are not mtcute-compatible). The engine saving is real but partial (resume, dedupe, sync, and session encryption all still need building on top).
6. **iOS and background execution unverified.** iOS has no evidence at all; Android background transfers have no story beyond reconnect.

---

## 7. Recommendation — HOLD

**Do not choose Flutter + mtflute for Phase 5 now. Do not start any Flutter work. Capacitor remains the only mobile path (per PLAN.md D1/D2).**

The technical picture actually improved in one respect since 27 Nov — `getHistory` and the two-step `uploadFile`/`sendMedia` flow exist and map well onto HCloud's oplog model, and the 0.3.0–0.5.0 burst added QR login, multi-DC keys, and real streaming fixes. But the decision-relevant picture got worse: the public repository and issue tracker have vanished, there has been no release in 133 days, and the one hard requirement that would have justified the rewrite — resumable multi-GB uploads — has no API. A HOLD, not a NO-GO, because the published library is still the strongest Dart MTProto option and the repo disappearance may reverse; a NO-GO would be premature while the artifact itself is sound and the Phase-5 decision is months away.

**What would change the verdict:**

- **To GO (spike first, then decide):** (a) the repository is public again with visible commits and an issue tracker that answers; (b) a new release (≥0.5.1 / 0.6.0) that adds a documented upload-resume mechanism (or a documented resume pattern using the raw TL types) and bumps the API layer to current; (c) the Phase-5 spike passes on a real device: login → `getHistory` oplog rebuild → 1 GiB upload → kill the app mid-upload → resume → download with ranges → background-suspension reconnect. All three, in that order.
- **To NO-GO:** the repo is still unreachable at the Phase-5 re-check, or a new release still has no resume, or the spike fails on resume/background. Any one of these is sufficient.
- **Re-check trigger:** at the Phase-5 decision point (after Android v1 ships), or sooner if a new mtflute release appears on pub.dev. The re-check is cheap: pub.dev version + repo reachability + changelog skim.

---

## Sources (all read 28 Nov 2026)

- `https://pub.dev/packages/mtflute` — README, version 0.5.0, published 2026-05-31, updated 2026-07-18.
- `https://pub.dev/api/packages/mtflute` — full version list with publish timestamps (0.1.0 → 0.5.0); repository `https://github.com/amarnathcjd/mtflute`; issue tracker `https://github.com/amarnathcjd/mtflute/issues`.
- `https://pub.dev/packages/mtflute/changelog` — changelog 0.1.0–0.5.0 (version headings stripped in text fetch; per-version attribution approximate).
- `https://pub.dev/documentation/mtflute/latest/mtflute/MtpClient-class.html` — full method list incl. `getHistory`, `uploadFile`, `sendFile`, `sendMedia`, `downloadRange`, `downloadBlock`, `invoke`, `exportSession`, `qrLogin`.
- `https://pub.dev/documentation/mtflute/latest/mtflute/FileOperations/uploadFile.html` — published `uploadFile` implementation (chunk validation, 4000-part cap, per-part retry, fresh random file_id).
- `https://pub.dev/documentation/mtflute/latest/mtflute/TelegramFileStreamServer-class.html` — Range/206 server, `publish` / `publishMessage`, LRU cache, warmup.
- `https://pub.dev/packages/mtflute/score` — 130/160 pub points, 2 likes, 142 downloads, 0.3% dartdoc coverage, "Homepage/Repository/Issue tracker URL doesn't exist" (analysis ~20 Nov 2026).
- `https://github.com/amarnathcjd/mtflute` — HTTP 404 (28 Nov 2026); same for `/issues`.
- `https://github.com/AmarnathCJD` — author profile exists.
- `https://pub.dev/api/packages/tg` — `tg` latest 0.0.20, published 2026-06-10.
- `https://pub.dev/packages/teleflutter`, `https://pub.dev/packages/telegram_client` — unchanged since 27 Nov (1.42.0, 27 Mar 2026; 0.5.10, 2 Sep 2023).
- Telegram layer context: `https://pub.dev/documentation/t/230.0.0/t/layer-constant.html` (`const int layer = 230`).
- Prior art: `~/workspace/hcloud-platform/PLAN.md` §1 (S4), §6; `~/workspace/hcloud-platform/RESEARCH.md` §1.4.
