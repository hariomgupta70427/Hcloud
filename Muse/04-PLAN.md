# 04 — Phased Plan (HCloud rebuild)

**Rule: NOTHING advances until the previous phase's exit criteria pass.** A phase is done
when its tests pass *and* its write-up is filed — not when the code looks right. Every phase
is executed through the loop in `07-AGENT-GRAPH.md` and the prompts in `05-SUPER-PROMPTS.md`.

**Before P0, rotate the credentials** that were in the secrets file mistakenly included in
the uploaded zip (deleted without being read). Nothing else starts until that is done.

---

## P0 — Foundations (the phase every previous attempt skipped)

**Goal:** a true baseline, a frozen spec, and a working verify gate — before any feature work.

| # | Task | Exit criterion |
|---|---|---|
| P0.1 | Resolve all 20 doc contradictions (`01-AUDIT.md` A1). One canonical answer per contradiction, written into `02-ARCHITECTURE.md` / `09-DECISIONS.md`; the losing doc is corrected in the same commit. | No two docs disagree on any load-bearing fact (checked by re-reading the contradiction list). |
| P0.2 | **Human-supervised read of the app layer.** `packages/core` was already read 2026-11-22 (agent, read-only; notes in `_scratch/core-audit-notes.md`, claims resolved in `01-AUDIT.md` §A6). A human (Hariom or a trusted reviewer) now reads `src/services`, `src/lib`, scripts, Android config and the auth/upload/streaming paths, and confirms the agent core read's security observations. | A written read note (file list + what each module does + confirmed security observations) filed in the repo, covering services/lib/auth paths. |
| P0.3 | Make the existing test suite run and record the real baseline. | `vitest run` passes/fails are recorded verbatim; every failing test is listed, none is deleted or weakened to go green. |
| P0.4 | Run seeding + the §25.5 durability gate end-to-end: clear site data → rebuild the index from Telegram → folder tree returns. | Gate passes on a real account, or the failure is documented and P1's first task is fixing it. |
| P0.5 | **WebView2 Service Worker spike** (clean Windows VM, 1 day): register the SW in the Tauri WebView, stream a 1 GB file, seek, record the result. | The answer is recorded in `02-ARCHITECTURE.md` §9 and the wrong doc is corrected. |
| P0.6 | Delete the dead code the audit found (unused `Reveal`/`Aurora`, ~17 unused `.hc-*` classes, empty `public/icons/` + `public/screenshots/`, unused Tailwind tokens, the duplicate token definitions, the Inter font reference). | Tree contains no dead component/class/token the audit named; the app still builds and the suite still passes. |
| P0.7 | Set up the loop: `opencode.json` permissions, `hcloud-verify.sh`, gitleaks, the 15 core skills (`06-SKILLS.md` §1), and the guardrail tests (§"Guardrail tests" below) for every currently-working feature. | `hcloud-verify.sh` runs green on the untouched tree; permissions deny spec/golden/snapshot edits to the implementer. |
| P0.8 | Delete the remaining Firebase references (docs + `api/_lib/firebaseAuth.ts` dependency + `vite.config.ts` defines) and the PRD's stale claims. | `grep -ri firebase` returns only the historical note that it was removed; `PRD.md` describes the real product or is deleted. |

**Write-up:** a 1-page "P0 done" note — what was resolved, what the core read found, the
test baseline, the WebView2 answer, the durability-gate result.

## P1 — Core + MTProto (the engine)

**Goal:** the core does the hard things correctly and provably.

| # | Task | Exit criterion |
|---|---|---|
| P1.1 | Split-manifest storage: parts ≤ 2 GB + ordered manifest (per-part `(chat_id, message_id)`, sizes, hashes, total hash). Files split into 1 GiB logical parts (the core's locked constant), so a 1–2 GiB file is two parts, not one. | A 3.5 GB file uploads, lists as one file, downloads byte-identical (hash-verified). A 4.5 GB file is rejected on a free account with a plain-language message and a Premium note. |
| P1.2 | `file_refs` table + refresh-on-expiry path. Dedup via `uniqueFileId` only. | An expired file reference is refreshed transparently (no user-visible failure); dedup never conflates two different files. |
| P1.3 | Upload engine: sliding-window parts, 4 concurrent senders, queue concurrency 3–5, **per-file cancel/pause**, **bounded retries**, FLOOD_WAIT backoff + queue, 20–50 ms pacing in Safe Mode, persisted acked offsets (resume by re-picking the same file, and across reload via the `transfers` table). | A 3–5 GB upload completes; a FLOOD_WAIT stalls the queue with a named message and resumes; cancelling stops cleanly; killing the app mid-upload resumes instead of restarting. |
| P1.4 | Session encrypted at rest (platform secure storage; web: encrypted IndexedDB entry, key in secure storage). | Session survives a restart and is not readable as plaintext in the store. |
| P1.5 | Encryption decision (P1 decision point): AES-256-GCM per-part vs AES-CTR seekable — settled by the seek test in P5's gate. Key derived from passphrase (Argon2id), never leaves the device. | The chosen scheme passes the 2-second seek gate (P5) with encryption on. |
| P1.6 | Oplog + sync: every mutation is an oplog entry, replayable on another device; conflict rule (last-writer-wins by `(lamportClock, deviceId)`, loser becomes a visible duplicate). | Two devices replay the same oplog and converge; a rename conflict never deletes data. |
| P1.7 | Remove the `?fileId=` bearer weakness: token + expiry on every share URL path (the share work itself is P2; P1 closes the hole in the core). | No share URL is valid without auth/expiry. |

## P2 — Web UI (the reference client)

**Goal:** the web client is premium, and its wiring is tested.

| # | Task | Exit criterion |
|---|---|---|
| P2.1 | Split `FilesPage.tsx` (2,687 lines) into the component inventory in `03-DESIGN-SYSTEM.md` §3, keeping the pure decision layer untouched. | No component over ~400 lines; the decision layer's tests still pass; the app still builds. |
| P2.2 | Component/wiring tests for every screen touched (FilesPage, SignInPage, SharePage, App routing/guards, ThemeProvider, streamBridge, useSession). | The guardrail list (§below) passes; a deliberately unwired button fails a test (prove it once, then restore). |
| P2.3 | One token set (delete the three competing systems). | `grep` finds one definition of each token; every screen renders on the new tokens. |
| P2.4 | Share, rebuilt honestly (`02-ARCHITECTURE.md` §6): Telegram-native share + sender-device relay + expiry/password/revoke/management + real download counts. | A file is shared with a *different* Telegram account and opened in HCloud on that account; a revoked link stops working; an expired link stops working. |
| P2.5 | Global search (FTS, per device) + sort control + grid/list toggle + type filter + Recents + virtualised rows. | A file in a subfolder is found from the root; a 10,000-file folder scrolls at 60 fps (measured). |
| P2.6 | Preview modal + streaming fixes: plain-language gate failures, SW health shown before first open, iOS threshold rule, seek gate (≤2 s seek on a 3 GB file; 1 min unbroken playback). | The 2.3d gate passes, measured — or the failure is documented and the phase is not marked done. |
| P2.7 | Upload queue UI (per-file % + bytes + smoothed ETA + pause/retry/cancel), skeletons, four empty states, Settings (including sign-out and Shares management), honest rename label. | Every state in the design system is reachable and rendered; sign-out works. |
| P2.8 | MKV Option A end-to-end: the decision half is implemented in the core (`openMode.ts` offers MKV with "maybe" confidence, never refuses on `canPlayType`); verify the viewer/bridge honours it on a real file, else fix or cut it from the docs. | An MKV plays in Chromium or falls back to an honest download offer. |

## P3 — Android (Capacitor)

**Goal:** a real APK that passes Play's gates.

| # | Task | Exit criterion |
|---|---|---|
| P3.1 | Capacitor shell wired to the same core; native file picker, share sheet, background upload. | Upload continues in the background; a picked file appears in the drive. |
| P3.2 | Material 3 UI per `03-DESIGN-SYSTEM.md` §5 (bottom nav, dynamic colour OFF, edge-to-edge Android 15, ≥48dp targets, FAB, bottom-sheet queue). | The app matches the design system on a real device. |
| P3.3 | Play compliance: target API 36; closed test (≥12 testers, ≥14 days, continuously opted in); Data Safety form that matches reality; account deletion in-app AND via a web link; Telegram API ToS disclosure in listing AND in-app (own api_id, no "Telegram" in the title, no official logo, no ghost mode / receipt tampering / AI training on Telegram data). | A submission checklist is signed off against the shipped behaviour; the Data Safety answers are true. |
| P3.4 | `/privacy` route live (the missing route that blocks Play). | `https://hcloud-pi.vercel.app/privacy` (or the frozen replacement URL) returns the policy. |

## P4 — Windows (Tauri)

**Goal:** a Windows app that streams.

| # | Task | Exit criterion |
|---|---|---|
| P4.1 | Tauri shell + the P0 WebView2 answer: if the SW works, use it; if not, build the Tauri IPC seam (Rust commands streaming bytes from the core). | Streaming + seek work in the packaged Windows app (not just in dev). |
| P4.2 | Fluent-like UI per `03-DESIGN-SYSTEM.md` §5 (command bar, details pane, drag-out to Explorer, Mica). | Matches the design system on Windows 11. |
| P4.3 | MSIX packaging (hand-written AppxManifest + MakeAppx or `winapp` CLI) + Microsoft Store submission checklist. | A signed MSIX installs and runs on a clean machine. |

## P5 — Testing / QA (the phase that makes "worse" impossible)

**Goal:** the suite proves the product, not the decisions.

| # | Task | Exit criterion |
|---|---|---|
| P5.1 | Guardrail tests for every currently-working feature (list below) — written first, committed separately, reviewed before implementation. | All guardrails pass on the rebuilt tree. |
| P5.2 | Performance gates: 500-file folder upload; 10,000-file list at 60 fps; 3 GB seek ≤2 s; 1 min unbroken playback. | Measured, recorded, passing. |
| P5.3 | Durability + sync gates: seeding, §25.5 gate, cross-device live sync on two real devices. | Passing on real devices, or documented as a known gap with a named owner and date. |
| P5.4 | iOS fallback verification on a physical device. | The threshold rule (P2.6) is proven on hardware, not in a simulator. |

## P6 — Security (ship encryption, honestly)

**Goal:** client-side encryption ships, and the store claims match it.

| # | Task | Exit criterion |
|---|---|---|
| P6.1 | Per-file encryption on (P1.5 scheme), filename encrypted in the manifest. | An encrypted file's Telegram copy is ciphertext; the app decrypts it transparently. |
| P6.2 | Encrypted sharing (tgbox E2E model reference). | A shared encrypted file opens for the recipient and for no one else. |
| P6.3 | Full security checklist (`02-ARCHITECTURE.md` §12) + a real `docs/THREAT-MODEL.md`. | Every checklist item is evidenced, not asserted. |
| P6.4 | Store Data Safety + privacy copy rewritten to match the shipped behaviour. | The listing and the app agree, verified by a second reader. |

## P7 — Store / Release / DevOps (ship it)

**Goal:** shippable, repeatable releases.

| # | Task | Exit criterion |
|---|---|---|
| P7.1 | CI green on GitHub (first ever passing run). | A green run on the main branch. |
| P7.2 | Release runbook (Play + Microsoft Store), versioning, changelog, the "write-up after each big achievement" as a release-note habit. | A release can be cut by following the runbook alone. |
| P7.3 | Play submission (closed test complete) + Microsoft Store submission. | Submitted, with the compliance checklist attached. |
| P7.4 | Premium features (bigger parts, priority lanes, encrypted shares, multi-device sync polish) behind a paywall design that costs nothing to operate. | The paywall is designed and documented; nothing is charged until Hariom approves the model. |

---

## Guardrail tests — pin every currently-working behaviour BEFORE any rewrite touches it

Write these in P0.7 (RED first, reviewed, then GREEN). Each test pins a behaviour the audit
found working in the current code. If a rebuild breaks one, the phase fails — no exceptions,
no weakening.

| # | Behaviour pinned | Test (what it asserts) |
|---|---|---|
| G1 | Sign-in paints before the heavy bundle loads | Login screen renders while the MTProto bundle is still loading; password is cleared from state after submit. |
| G2 | QR + phone/code + 2FA SRP sign-in | A mocked SRP exchange completes and a session is stored; a wrong 2FA password fails with a named error. |
| G3 | Upload chunking | A 1 GiB file is split into 1 GiB logical parts × 512 KiB protocol parts; 4 concurrent senders; acked offsets persist every 16 parts. |
| G4 | Upload resume | Re-picking the same file resumes from the persisted offset; killing the app mid-upload resumes instead of restarting. |
| G5 | Upload progress honesty | Progress reports real bytes/total; a stalled upload reports a named reason (not a frozen percentage). |
| G6 | Browse | List renders folders-first, files-newest; a folder opens; a file's metadata (size, modified, source) renders. |
| G7 | Create folder | A folder is created, validated (empty name rejected), and appears in the list. |
| G8 | Rename (index-only, honest) | Rename changes the index name and shows the "HCloud name only" caveat; the stored copy is unchanged. |
| G9 | Move | Move via dialog, drag-onto-row, drag-onto-breadcrumb, and multi-select move all update `parentId`. |
| G10 | Trash / restore / purge | Delete moves to Trash with an undo window; restore returns the file; purge deletes the part documents from the channel before removing the record (revoke delete; record kept if the channel is unreachable), and never claims space came back when the delete failed. A live purge is still a P0 verification (see A6c). |
| G11 | Search (current scope) | Substring search matches the current folder; the test documents that global search is a P2 feature, not a regression. |
| G12 | Preview decisions | `decideOpenMode` refuses to open a broken/unsupported file with a reason instead of a broken player; supported types open the right preview. |
| G13 | Stream gate | When the SW/Worker/connection chain is down, the UI shows a named, plain-language state — never a stage name + URL. |
| G14 | Share (current scope) | A share link opens for the *same* Telegram account; the test documents that cross-account sharing is a P2 feature, not a regression. |
| G15 | Theme toggle | Toggle switches dark/light and persists; the toggle's label is correct after the first click. |
| G16 | Error taxonomy | Every named failure stage renders as a human sentence with an action (Retry / Dismiss), not a code. |
| G17 | Destructive funnel | All deletes go through the single funnel; no direct delete path exists in the tree (asserted by a scope check in `hcloud-verify.sh`). |
| G18 | No secret in the bundle | `check-bundle-secrets.mjs` passes; gitleaks passes. |
| G19 | Session handling | Session persists across restart; sign-out (once P2 adds the UI) clears it. |
| G20 | 10,000-file list | A 10,000-file folder renders without the UI thread blocking (virtualisation in P2; the G20 test pins the *requirement*, written in P0, passing in P2). |

**Golden files:** the design tokens (`03-DESIGN-SYSTEM.md` §2), the architecture decisions
(`09-DECISIONS.md`), and the guardrail list itself are golden files — an agent may not edit
them. Golden updates need a human-approved entry with a reason.

## What is explicitly NOT in v1 (so nobody "helpfully" adds it)

Permanent public share links · server thumbnails / transcoding · push notifications ·
shared search index · "unlimited storage" marketing · a server of any kind · Firebase in
any form · a second token system · a rewrite of the pure decision layer · MKV remuxing
(until the P2 gate decides) · a native Android app in Kotlin (Capacitor is frozen).
