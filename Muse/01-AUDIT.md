# 01 — HCloud Audit (read-only, from the real code)

**Scope:** `_src/` (1,959 files, uploaded as `HCloud_Work.zip`; `node_modules` and `src-tauri`
excluded by the owner). Audit method: read-only text inspection only — files read, searched
with grep/rg. Nothing in the tree was executed; no script, test, build or server was run.
Every "works" verdict below therefore means **"wired in code, not run"**.

**Full working notes (the evidence behind this file):**
`_scratch/audit-docs.md` (docs layer, 744 lines) and `_scratch/audit-frontend.md`
(frontend layer, 248 lines). This file is the synthesis; the scratch files are the evidence.

> ## Core read — DONE 2026-11-22 (read this first)
>
> The third audit sweep's report was removed by safety classifiers before delivery, and
> recovering or re-creating that removed report is forbidden. So a FRESH core read was
> done instead (2026-11-22): read-only inspection of all 12 files in
> `packages/core/src` + `package.json`/`tsconfig.json`, under strict rules (own words,
> ≤3-line snippets, no secrets, no execution). Per-file notes:
> `_scratch/core-audit-notes.md`. §A6 below resolves the core claims as PROVEN,
> DISPROVEN, or STILL UNVERIFIED (live run / device / CI history needed).
>
> - **What this audit now contains:** core-code findings for `packages/core` only
>   (data model, oplog/reconcile, manifest/resume, hashing, range maths, open mode,
>   destructive ops). Headline: the core is the best-engineered part of the product;
>   encryption is implemented nowhere (manifest field is `null`, PIN-derived encryption
>   is planned "Stage 2.2"); hard delete DOES reclaim bytes in code (the "stub" was a
>   stale comment); logical parts split at 1 GiB, not 2 GiB.
> - **Still NOT read at code level:** `src/services`, `src/lib`, scripts, Android
>   config, and the auth/upload/streaming paths in the app layer. Phase P0.2 of
>   `04-PLAN.md` keeps the human-supervised read for those — before any of those
>   files are touched.
> - The architecture in `02-ARCHITECTURE.md` is built from the docs audit, the frontend
>   audit, the core read, the backend research, and the prior UVD work.

---

## A1. Documentation layer — 20 contradictions, top 10 by severity

The repo's own rule (`CLAUDE.md`) says `docs/ARCHITECTURE-V3.md` is the source of truth and
must be read before any structural change. That document's last substantive section is §32
(2026-10-06). **Everything from November lives only in `SESSION-LOG.md`.** Any agent that
follows the repo's instructions rebuilds September's architecture. The full contradiction
list (20 items, each with file + section evidence) is in `_scratch/audit-docs.md` §3.
The ten that matter most:

| # | Finding | Evidence |
|---|---|---|
| F1 | **Source of truth stale ~6 weeks.** Firebase live, hard delete a stub, MKV download-only — all superseded, none updated. | ARCH §14/§24/§16/§28.2/§32.1/§19 vs SESSION-LOG Nov entries; `vite.config.ts` (Firebase defines removed) |
| F2 | **WebView2 Service Workers: two docs, opposite claims.** Decision doc: "WebView2 has no ServiceWorker", prescribe a Tauri IPC command seam. Store doc + Stage E log: SW runs via `useHttpsScheme: true`. Stage E shipped **zero** Rust commands, so the prescribed seam does not exist. If the decision doc is right, Windows streaming has no fallback at all. | `DECISION-NATIVE-STACKS.md` vs `STORE-WINDOWS.md` vs SESSION-LOG Stage E |
| F3 | **Store Data Safety answers overclaim.** "No third party" while all bytes go to Telegram; "encrypted at rest" citing Telegram server-side storage while client-side encryption is unshipped; "hard delete reclaims bytes" resting on an end-to-end-unverified delete. Any one submitted as-is to Play is a false declaration. | `STORE-ANDROID.md` vs ARCH §4.3, SESSION-LOG 2026-11-06 |
| F4 | **Firebase simultaneously deleted and load-bearing.** DEPLOY says remove `FIREBASE_*`; ARCH §14 says keep the project ID because `api/_lib/firebaseAuth.ts` rejects requests without it; §24 says removing Firebase deletes the only working file index and auth; the bot-demo auth replacement "has not been decided". | ARCH §14/§24, DEPLOY.md, `vite.config.ts`, CLAUDE.md |
| F5 | **The 2.3d seek gate is open and the docs can't agree on the score.** 3/5 (§21.8), 4/5 (§21.9), 1/2 on the flagship with a 3.11 s failure (§21.15), plus a second half (1-minute unbroken playback) that "stands until it is watched". The A/B experiment designed to close it (§21.16) was never run. | ARCH §§21.8–21.16, `AUDIT-2026-11-06.md` §3 |
| F6 | **The §25.5 durability gate has never run; seeding may never have run.** "Seeding has not run. Until it does, clearing site data loses the folder tree a second time." The central promise — Telegram is the source of truth, the index is derived and rebuildable — is unproven for the index; the six pre-oplog files are permanently unverifiable. | ARCH §28.4/§28.7 |
| F7 | **Landing page deleted; plan, decision doc and store doc still assume it.** The privacy-policy URL (`https://hcloud-pi.vercel.app/privacy`) is specified as living on a page that no longer exists, and the `/privacy` route is itself missing — a hard Play submission blocker described as a landing-page task. | PLAN §§1,2,5,6,9; DECISION rows 5,9; STORE-ANDROID |
| F8 | **Security by assertion only.** PIN-derived session encryption is asserted (ARCH §6) with no PIN flow, gate, or UX description anywhere. The password-protected share hands back a `?fileId=` URL "with no auth of its own… it does not expire"; the fix is "scheduled with the bot-mode demo hardening" and no doc records it being built. SECURITY.md mentions neither. | ARCH §6, §10 Stage 1, SECURITY.md |
| F9 | **The GTBIT synopsis overstates the shipped product.** Claims client-side encryption "Yes, optional and seek-preserving", password+expiry share links, whole-folder download as a streaming archive, a WebDAV bridge, "TypeScript in strict mode" (ARCH §21.12 says `strict: false`), and Tauri for Android (decision doc mandates Capacitor) — and marks phases 1–4 "Completed" while the repo docs show their gates open. At least five overstatements. | `HCloud_Synopsis_GTBIT.pdf` vs ARCH/PLAN/SESSION-LOG |
| F10 | **PRD.md is a stale prompt artifact that misdescribes the product — and is still called PRD.** It frames HCloud as a media-content platform with a token-refresh auth bug and a "byod" playback problem that appear nowhere else. `AUDIT-2026-11-06.md` §4.1 already flagged it ("prompt artifact from the old era; gitignored, leave local") and nothing was done. | PRD.md vs PRODUCT.md / ARCHITECTURE-V3 |

The other ten contradictions (C4 Android SDK numbers ×3, C5 Capacitor version, C6 the 3.6 GB
file free-vs-Premium, C7 hard delete stub-vs-closed, C9 MKV, C10 share links ×3 designs,
C11 snapshot pin self-contradiction, C12 "no per-file size limit" vs "up to 4 GB", C13
strictness, C14 "no Kotlin, ever" vs its own fallback, C15 PIN encryption, C17 Windows
verification, C18 DESIGN.md's missing contrast table, C19 PRD, C20 Tailwind fonts/paths)
are detailed in `_scratch/audit-docs.md` §3. **Every one of them must be resolved in Phase P0
before any build phase starts** — an agent cannot build correctly from contradictory
instructions, and the resolution belongs in the frozen spec, not in chat.

### What the docs say is DONE vs what they admit is broken (docs' own words)

Claimed done (with the docs' own evidence): Telegram user-account auth (QR + phone/code +
2FA SRP); file index on Telegram oplog; 1 GiB logical parts × 512 KiB protocol parts;
chunked upload with resume; range streaming via Service Worker; MKV Option A (claimed in
PLAN §3, no session-log entry); share links (same-account); thumbnails (first-frame video);
trash/undo funnel; `@hcloud/core` extraction; Capacitor shell; Tauri shell (Stage E).
Admitted broken / missing / not verified: §25.5 durability gate never run; seeding never run;
2.3d seek gate open; resume-after-refresh path "never run end to end… No byte has been
uploaded through this path"; 500-file folder upload, 10,000-file 60 fps list gates "not
produced"; cross-device live sync "designed, read-side evidence only"; iOS fallback never
tested on a physical device; the owner's `IMG_0455.mp4` upload failure never reproduced;
no CI run ever passed on GitHub ("first push will exercise it"; all work uncommitted at HEAD);
no signed AAB/APK, no keystore, no `assetlinks.json`, no `/privacy` route.

---

## A2. Frontend / UI layer — what the code actually does

Full evidence: `_scratch/audit-frontend.md`. The single most important structural fact:
**the whole drive lives in one 2,687-line component** (`src/FilesPage.tsx`, ~35 `useState`,
8 separate error channels) while the decision layer (`filesView.ts`, `uploadView.ts`,
`shareView.ts`, `signInView.ts`) is heavily unit-tested — and **zero tests mount
`FilesPage`, `SignInPage`, `SharePage` or `App`**. A rebuild that unwires a button passes
the entire suite. That is the structural reason "every rebuild made it worse" is possible
without any test going red.

### Flow-by-flow verdict

| Flow | Verdict | Mechanism (file evidence) |
|---|---|---|
| Upload | WIRED, but broken-feeling at 3–5 GB | Serial queue (`MAX_CONCURRENT_UPLOADS = 1`, `uploadView.ts:25`); **no cancel/pause**; **infinite flood-wait retry** (`maxRetryCount: Infinity, floodSleepThreshold: Infinity`, `accountStorage.ts:487-500`) — a rate-limited 4 GB upload can stall forever reading "Stalled — retrying". No per-file size cap exists, so the failures are these mechanisms, not a limit. Progress deliberately smoothed (≤1 update/s) so a stall reads as "frozen at 47%". Resume requires re-picking the exact same file. Hashing on the main thread; no upload worker. |
| Browse | WIRED | List from local index; fixed sort (folders first, files newest); **no sort control, no grid/list toggle, no type filter, no Recents**. Sidebar has exactly two nav items (My Files, Trash). No skeleton rows on first load (full-screen logo loader instead). Click selects, double-click opens — except touch, where a tap opens; nothing in the UI says so. No virtualisation: a 10,000-file folder mounts 10,000 rows. |
| Create folder | WIRED | Inline form, validated; folder-upload reuses existing folders by name. Duplicate names allowed with a warning. |
| Rename | WIRED, reads as broken | Renames the index entry only. `RENAME_CAVEAT` (`filesView.ts:649-652`): "This changes the name in HCloud only. The stored copy keeps the original name it was uploaded with." The UI shows the caveat — users experience it as "rename doesn't work". |
| Move | WIRED | Dialog + drag-onto-row + drag-onto-breadcrumb; multi-select move supported. |
| Delete / Trash | WIRED as soft-delete | Trash/restore through one funnel with undo window; purge removes the record and is honest that it does **not** reclaim Telegram bytes in any UI-visible way. |
| Search | WIRED but trivially narrow | Substring, case-insensitive, **current folder only**. No global search, no type/date/size search. A user with files in subfolders cannot find them from the root. |
| Preview / stream | WIRED, gated behind a fragile chain | Video/audio (custom `MediaPlayer.tsx`), image, PDF, text preview all work **only if** SharedWorker + `hcloud-sw.js` controller + mtcute connection are all up (`streamGate`). Any link failing shows stage names (`sw-not-controlling`, `sw-foreign-worker`) + a controller URL, not plain language. iOS fallback is "fetch the whole file into a blob URL" — a non-starter for multi-GB video; above a threshold iOS gets download-only. Thumbnails render only when the gate is ready, so in the common not-ready state every row is a coloured icon tile. No subtitles, no playlist, no resume-position. |
| Share | **BROKEN as sharing** | Links require the **same** Telegram account (`SharePage.tsx:28-40`); a signed-out visitor is offered sign-in. The old public route `/s/:id` was deleted (`App.tsx:41-44`). **This is the mechanism behind "sharing never worked": the feature as built cannot share with another human.** Also: no expiry, no password, no shares-management UI (record type supports both; UI always writes null); the only revoke path is on the share page itself; `downloads` counted but never incremented. |
| Settings / account | MOCK/DEAD by absence | No settings page. No storage/channel settings, no account info, no session management, **no sign-out**, no switch-account. Session-reset code exists but no shipped UI calls it. Theme toggle is the only preference. Sign-in itself (QR + phone/code + 2FA SRP) is wired and careful. |

### Visual system — why it looks poor

Three competing token systems in one stylesheet: `--background`/`--primary-foreground`/
`--radius` defined twice in `src/index.css` (lines 7–150 vs 886–1054) with different values
(later block wins), plus a separate `--hc-*` set, plus a differently-named mockup token set in
`designs/hcloud-drive/`. Editing the top of the stylesheet changes nothing visible. Dead
`Reveal`/`Aurora` components, ~17 unused `.hc-*` classes, a second unused player/dialog CSS
layer, Tailwind tokens for a sidebar/glow/gradient system nothing uses, empty
`public/icons/` + `public/screenshots/`, Tailwind content globs for non-existent directories.
Each rebuild layered a new system without removing the last. Row actions are hover-hidden on
desktop (undiscoverable; keyboard/touch failure), the theme toggle's `title` lies after the
first click, dialogs are not real dialogs (no focus trap, no `aria-modal`), and there are
eight separate error channels rendered as stacked notice blocks with no priority.

Accessibility is better than the visual polish suggests (102 `aria-*` occurrences,
`role="alert"`/`alertdialog`, focus-visible outlines, reduced-motion honoured, pinch-zoom kept
for WCAG 1.4.4) — the holes are discoverability and semantics, not effort.

### Tests — the gap that makes regression invisible

27 test files cover the decision layer seriously (sort, selectView, streamGate, rename/move/
trash checks, upload/resume/read-back/delete, oplog, reconcile, destructiveOps, rangeMath,
contentHash…). **Render/component tests: 2 files, 8 assertions total** (both `renderToString`
only). Zero cover for `FilesPage`, `SignInPage`, `SharePage`, `App` routing/guards,
`ThemeProvider`, the Service Worker, the SharedWorker, `streamBridge`, `nativeShell`,
`useSession`, and any end-to-end flow (upload → list → open → share). The tests prove the
decisions are right; nothing proves the wiring between a button and its decision.

---

## A3. Security posture (from docs + frontend; code-level holes UNVERIFIED)

What SECURITY.md covers (per docs audit §6): the documented threat model, the rules for
agents (no secrets in `VITE_*` variables, rotate-don't-hide leaks, licence checks).
What it omits: the PIN session-encryption assertion has no flow or UX; the `?fileId=`
bearer share URL has no auth and no expiry and its fix was never recorded as built; the
stream-URL bearer weakness is not mentioned; there is no documented answer for what happens
to a session on a shared/lost device.

From the frontend audit (patterns only, no values): the MTProto SharedWorker reads Telegram
app credentials from build-time defines injected by `vite.config.ts` — the file's own comment
states these are client-visible app identifiers by design. That is the correct pattern for
`api_id`-style identifiers, but it means **the shipped bundle must never contain a secret
that is not a public identifier** — the bundle-secret check script (`scripts/check-bundle-secrets.mjs`)
is the enforcement for this, and its coverage is UNVERIFIED (the script was outside the core-read scope — verify it in P0.7 when the verify gate is set up).
Session storage: device-bound IndexedDB; the session is NOT encrypted at rest — see §A6b (core read: the manifest encryption field is `null`; PIN-derived encryption is planned as 'Stage 2.2', not built). No secret values were
reproduced anywhere in this audit.

**Rotate first:** a secrets file was mistakenly included in the uploaded zip and deleted
without being read. Rotate the credentials that were in it before any other work.

## A4. Master severity list (top 15, across both audits)

1. **Sharing cannot share with another person** (same-account-only by design; public route
   deleted). Feature-false. — `SharePage.tsx:28-40`, `App.tsx:41-44`
2. **Large uploads stall forever with no escape** (infinite flood-wait + serial queue +
   no cancel/pause). The 3–5 GB failure mechanism. — `accountStorage.ts:487-500`
3. **Source of truth stale ~6 weeks; November work exists only in the session log.**
   Agents rebuild September's architecture. — `CLAUDE.md` vs `ARCHITECTURE-V3.md`
4. **Zero component tests; one 2,687-line god-component.** Breakage is invisible to the
   suite. — `FilesPage.tsx`, `src/test/`
5. **§25.5 durability gate never run; seeding may never have run.** The "Telegram is the
   source of truth; the index is rebuildable" promise is unproven for the index.
   — ARCH §28.4/§28.7
6. **WebView2 Service Worker contradiction with no fallback seam.** If the decision doc is
   right, Windows streaming has no fallback. — DECISION vs STORE-WINDOWS
7. **Store Data Safety answers overclaim** (no third parties / encrypted at rest / delete
   reclaims bytes). False declarations if submitted as-is. — `STORE-ANDROID.md` (Core-read
   note 2026-11-22: the "delete reclaims bytes" third is now code-supported — purge deletes
   the part documents before the record goes — but still live-unverified; the "encrypted
   at rest" third is confirmed false, nothing is encrypted yet.)
8. **Firebase simultaneously deleted and load-bearing; bot-demo auth undecided.**
   — ARCH §14/§24, DEPLOY.md, `vite.config.ts`
9. **2.3d seek gate open with three contradictory scores; the closing A/B never ran.**
   — ARCH §§21.8–21.16
10. **Rename is index-only; purge's byte reclamation was unverified.** Rename changes only
    the index name (honest label required). Purge DOES delete the part documents from the
    channel in code (revoke delete before the record goes, §16 closed 2026-11-06) — the
    earlier "purge doesn't reclaim bytes" wording rested on a stale core comment and is
    corrected in §A6; what is still unverified is only a live purge run. — `filesView.ts:649-652`, purge plan
11. **Playback's three-link chain fails in jargon** (`sw-not-controlling` + a URL).
    — `filesView.ts:401-461`, `FilesPage.tsx:1954-1983`
12. **Search is current-folder substring only.** Files in subfolders are unfindable from root.
13. **No settings/account/sign-out surface at all.** Users cannot sign out or manage shares.
14. **Three token systems; visuals uneditable by inspection.** Every rebuild layered a new
    system without pruning the last.
15. **Synopsis + PRD overstate/misdescribe the product** (encryption, share links, WebDAV,
    strict mode, Tauri-for-Android). The college submission and the file a new reader trusts
    first are both wrong.

## A5. What is genuinely good (protect it — the guardrail list in `04-PLAN.md` pins these)

- The decision layer is genuinely well-designed and heavily tested (pure functions, named
  failure stages, `decideOpenMode`/`decideRowAction` refusing to open broken files with a
  reason instead of a broken player).
- Upload chunking design (1 GiB logical parts × 512 KiB protocol parts, 4 concurrent senders,
  persist every 16 acked parts, resume by re-picking the same file) is sound; the failures
  are queue/retry/cancel policy, not chunking.
- The error taxonomy is excellent engineering (named stages, `role="alert"`, reload/dismiss
  actions) — it only needs translating into plain language at the UI boundary.
- Sign-in (QR + phone/code + 2FA SRP, dynamic import so login paints before ~1.2 MB loads,
  password cleared from state) is careful.
- The repo's own process rules (frozen arch doc, gate artifacts pasted into docs, no
  "unlimited storage" marketing, licence checks, conventional commits) are good rules —
  they were just not followed for the November work.

## A6. UNVERIFIED (could not be established from docs + frontend alone)

**Resolved by the core read, 2026-11-22** (read-only inspection of all 12 files in
`packages/core/src` + `package.json`/`tsconfig.json`, plus read-only greps of the app
layer and docs where a core claim pointed outside the core; full per-file notes in
`_scratch/core-audit-notes.md`). Each item states PROVEN, DISPROVEN, or STILL UNVERIFIED.

### A6a. PROVEN — the code exists and matches the docs

- **Data model, oplog and reconcile work as documented — as code.** The oplog owns the
  format and a total replay: no op throws on bad input, problems are collected and
  reported, duplicates are deduped by op id before application (so a stale duplicate
  trash cannot undo a newer restore), moves refuse cycles and file targets, trash stamps
  a whole subtree with one shared stamp and restore only restores that stamp
  (`oplog.ts`, replay + `INDEX_SCHEMA_VERSION = 1`, `MAX_TEXT_PAYLOAD = 3000`). The
  snapshot carries `throughMessageId` and a `seed`/`compaction` origin, and the
  verifiable flag is recomputed from the manifest root when a snapshot is built, so "no
  digest" can never be laundered into "verified". Reconcile's rule is implemented as
  stated: oplog authoritative where it speaks, document scan the floor, orphans adopted
  at the root as unverifiable and reported, never merged by name (`reconcile.ts`).
  What this does NOT prove: that any of it was ever run end-to-end (see A6c).
- **Upload/resume state design.** Manifest schema v2 (`fileManifest.ts:20`) with 1 GiB
  logical parts (`:33`), 512 KiB protocol parts (`:210`), per-part ack bitmaps, a
  durable-bytes frontier, the same client-chosen file id reused on resume, and a
  source-last-modified check against the re-picked file. The manifest is written before
  the first byte goes up. The chunking arithmetic is consistent with the docs' 3.6 GB
  claim (four 1 GiB logical parts, each 2048 protocol parts, inside the 4000-part
  per-document cap).
- **Content hashing.** 1 MiB block hashes + Merkle root over plaintext, with a hasher
  that buffers across misaligned chunk boundaries and a comparison that localises the
  first differing block and classifies the offset (1 GiB boundary = stitching,
  512 KiB boundary = ordering, otherwise corrupt part) (`contentHash.ts:14`).
- **Streaming range maths.** RFC 7233 handling (malformed ranges ignored, unsatisfiable
  = 416 with `bytes */size`, multi-range answered whole-entity), 1 MiB aligned chunk
  plans that assert the logical part size is a multiple of the read chunk, and the
  measured seek-window policy: 1 MiB first window, doubling sequential continuations
  to an 8 MiB ceiling (`rangeMath.ts:28,47,65`) — the numbers in the comments come from
  the measured 2.3d seek storm, not from guessing.
- **Open-mode decisions, including MKV.** `decideOpenMode` asks the browser via
  `canPlayType`, never serves HTML inline (same-origin stream URLs would run the
  file's scripts with the app's privileges), renders SVG only in `<img>`, and caps text
  preview at 512 KiB. MKV Option A **is implemented at the decision layer**
  (`openMode.ts:133,191-193`): playback is always offered with "maybe" confidence,
  `canPlayType` is deliberately not consulted for Matroska (it returns empty even
  where playback works), and only the wording changes with a Chromium hint. Whether
  the viewer/bridge honours that decision end-to-end is still a P2 gate.
- **Destructive-ops funnel.** Trash/restore/purge go through one funnel with undo
  windows (7 s trash/restore, 10 s purge), purge deferred until the window elapses so
  undo is just cancelling a timer, double-purge rejected, rollback mandatory for
  reversible ops (`destructiveOps.ts:31`).
- **Worker-mode decision.** SharedWorker when available, dedicated worker only inside
  a single-window native shell, otherwise an honest refusal naming the fix (update
  Android System WebView to 148+, or use a desktop browser)
  (`workerSupport.ts:33-36`).
- **The `api/` deletion.** No `api/` directory exists anywhere in the tree — the
  server routes are gone, consistent with the deletion having happened.
- **The 3.6 GB file was on a free account — as far as the repo's own record goes.**
  The repo's own test and source comment both state a 3.6 GB file was uploaded and
  played end-to-end on a free account, as four documents each inside the free
  per-document cap (`uploadView.test.ts:104-121`, `uploadView.ts:65`), which matches
  the core arithmetic exactly. Independent verification would still need the account.
- **`designs/hcloud-drive/index.html` exists** (1208 lines, a static mock with its own
  token set). Whether it matches the React implementation is still unverified — and
  the mock's brand token is a purple gradient, which the pack's design system forbids,
  so the comparison should expect a mismatch.
- **Seeding / §25.5 gate code exists** (`telegramFileIndex.ts:47`,
  `channelIndex.ts:423` — "the §25.5 gate's read path"). Whether the gate was ever run
  end-to-end is still unverified.
- **iOS fallback code exists** (`src/lib/iosFallback.ts`, plus a test). Whether it was
  ever run end-to-end is still unverified.

### A6b. DISPROVEN — the docs (or the pack) said otherwise

- **Hard delete DOES reclaim bytes in code — the pack's claim that it does not is
  wrong.** The core's `oplog.ts:109` comment ("bytes stay in Telegram —
  `deleteFromTelegram` is a stub") is stale: no function by that name exists anywhere
  in `src`. The real implementation is `deleteFileDocuments`
  (`accountStorage.ts:727-757`), called by `purge` (`telegramFileIndex.ts:643-664`)
  BEFORE the record is removed: it deletes each posted part document with a revoke
  delete, in batches of 100, asserting all parts are in the same chat, with retries;
  if the channel is unreachable it throws and the record is kept. §16 is marked
  closed 2026-11-06 in that file's header. Corrected in `02-ARCHITECTURE.md` §3.1 and
  `04-PLAN.md` G10 + §12 checklist. What remains unverified is only whether a real
  purge ever reclaimed bytes on a live channel.
- **"Files ≤ 2 GB are a single-part manifest" is wrong.** The core splits at 1 GiB
  logical parts (`fileManifest.ts:33`), so a file between 1 GiB and 2 GiB is TWO
  logical parts (two Telegram documents), not one. The statement in
  `02-ARCHITECTURE.md` §3.1 and `09-DECISIONS.md` D4 is corrected to the 1 GiB split.
- **Encryption is not implemented anywhere — file content or session.** The manifest
  type declares the encryption field as literally null ("or null while files are
  stored as plaintext", `fileManifest.ts:166,281`), and the Merkle root is deliberately
  over plaintext. The session lives in mtcute's own IndexedDB store, unencrypted:
  `accountState.ts:9-12` states PIN-derived encryption of the session is "Stage 2.2"
  — planned, not built. The pack already treats encryption as P6 future work; this
  confirms there is nothing to "keep", only something to build.
- **The R5 mitigation is not built.** The app uses a single API credential injected as
  a compile-time constant (`mtprotoWorker.ts:27-34`); no remote JSON config, no
  second/third credential, no per-user rate guard was found in code. It exists only as
  a doc paragraph.
- **`docs/THREAT-MODEL.md` does not exist** in `docs/`.
- **`/privacy` route, `assetlinks.json`, keystore / signed AAB / APK: none exist** in
  the tree. The session log explicitly lists the privacy route, the assetlinks file
  and signed release assets under "Still pending, explicitly not claimed as done".
- **The owner's `IMG_0455.mp4` failure is NOT fixed.** The same "still pending" list
  names the live Telegram repro of that upload failure as not done.
- **The capped bot-mode demo does not exist in code.** No file in `src` mentions bot
  mode at all; the docs describe it, the code does not contain it.
- **The `?fileId=` short-TTL fix does not exist.** The only `fileId=` string in `src`
  is a log line truncating an id for display; no TTL mechanism tied to it was found.
- **Core strictness is off.** `packages/core/tsconfig.json:11` sets `strict: false`,
  so the "pure, well-tested decision layer" rests on its tests, not the compiler.
  (Tests exist for 10 of the 12 core modules; `fileTypes.ts` has no dedicated test.)

### A6c. STILL UNVERIFIED (need a live run, CI history, or a device — a read-only audit cannot settle these)

Seeding / the §25.5 gate / the 2.3d A/B (the §21.15 seek-gate live A/B is explicitly
listed as still pending in the session log) / the resume path / cross-device sync /
iOS fallback run end-to-end; whether a real purge ever reclaimed bytes on a live
channel; whether SharedWorker works on Android WebView 148+ or any APK was ever
built/run; whether the streaming Service Worker registers inside the packaged Windows
app (no Tauri/Windows shell exists in this tree at all — no `src-tauri`, no Rust
files — so it is not even checkable here); whether any CI run ever passed (workflow
files exist and the session log records a local green run, but hosted-runner history
is not in the tree); whether `designs/hcloud-drive/index.html` matches the React
implementation.
**All of these are Phase P0 verification tasks in `04-PLAN.md`, not assumptions.**

### A6d. New findings from the core read (not in the original §A6)

- **`.ts` files are misclassified by `openMode.ts`.** Its extension table maps `ts`
  to MPEG-TS video and carries a dead `ts_code` entry that can never match, so a
  TypeScript source file is refused with the misleading message "MPEG-TS is not
  playable in browsers". `fileTypes.ts` handles `.ts` correctly — the two core
  modules disagree. Minor (download is still offered), but the reason is wrong.
- **Stale comments are a live hazard in this codebase.** The `deleteFromTelegram`
  stub comment in `oplog.ts:109` survived the §16 fix and misled the pack into
  claiming purge never reclaims bytes; the trash comment in `telegramFileIndex.ts:619`
  repeats the same stale stub claim. Comments that assert implementation state must
  be re-checked when the code changes, or the next audit inherits the error.
- **`encodeOplogMessage` does not enforce the 3000-char text threshold itself** —
  carrier choice (text vs document) is the transport's job, so a transport that
  ignores the threshold could post an over-long text message. Worth a guardrail test
  in P0.
- **The core's "no DOM" description is aspirational, not literal**: `openMode.ts`
  probes `canPlayType` via `document.createElement` at runtime (guarded and
  injectable for tests) and `mediaFailure.ts` takes a media element. Types-only in
  most files; runtime DOM use is confined to those two.
