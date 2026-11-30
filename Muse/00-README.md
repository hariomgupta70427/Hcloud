# HCloud — Premium Rebuild Pack

**For:** Hariom Gupta, owner of HCloud (Telegram-backed cloud storage: web + Android + Windows).
**Built:** night of 21–22 Nov 2026, from a full read-only audit of the real codebase
(`_src/`, 1,959 files, uploaded as `HCloud_Work.zip`) plus public-web research.
**Purpose:** give OpenCode (weak open models: Kimi, DeepSeek, Big Pickle, Mercury, Qwen)
everything it needs to rebuild HCloud to a premium, shippable state — without repeating
the last 100 attempts, which made the product worse every time.

**Hard rules for this pack (they override everything else in it):**
1. **Nothing in this pack is code to paste into the repo.** It is spec, audit, plan,
   prompts and checklists. OpenCode changes code only through the loop in `07-AGENT-GRAPH.md`.
2. **Do NOT push any code to GitHub in Muse's name or anyone's name.** Work stays local
   until Hariom reviews and pushes it himself.
3. **Do NOT modify `_src/` in place.** `_src/` is the audited snapshot. The rebuild happens
   in the real repo, phase by phase, under the rules in `05-SUPER-PROMPTS.md`.
4. **No secret from the deleted secrets file appears anywhere in this pack** — no values,
   no key names. A secrets file was mistakenly included in the uploaded zip; it was deleted
   from the working copy without being opened or read. **Rotate the credentials that were
   in it before doing anything else** (Telegram API credentials / bot tokens that were stored
   there). Treat every credential as user-supplied at runtime from now on, never baked into
   a bundle or committed.

---

## How to use this pack (in order)

| Step | File | What you do with it |
|---|---|---|
| 0 | `00-README.md` (this file) | Read it. All of it. Then follow the order. |
| 1 | `01-AUDIT.md` | Read the audit. Understand exactly what is broken and why before touching anything. |
| 2 | `09-DECISIONS.md` | Read the frozen decisions. These are locked. If you disagree, change the file first, then build. |
| 3 | `02-ARCHITECTURE.md` | The frozen system design. This is the spec OpenCode builds against. |
| 4 | `03-DESIGN-SYSTEM.md` | The visual system. One token set, one component inventory, per client. |
| 5 | `04-PLAN.md` | The phased plan. Work one phase at a time, in order, with the exit criteria. |
| 6 | `07-AGENT-GRAPH.md` | Set up the agent loop (roles, permissions, handoffs) before the first phase. |
| 7 | `06-SKILLS.md` | Install the 15 core skills. The other 140+ are a per-phase install index. |
| 8 | `05-SUPER-PROMPTS.md` | Copy one prompt per phase into OpenCode. Never improvise a prompt. |
| 9 | `08-RESEARCH-INDEX.md` | The evidence base: every source the pack rests on. |

**One phase at a time. Never two phases in one session. Never skip the verify step.**

---

## The brutal truth — why the last 100 attempts made it worse

The audit (`01-AUDIT.md`) found five mechanisms, not one bad model. Any one of them alone
guarantees regression; HCloud has all five:

1. **No frozen spec, so every agent re-decided the product.** The repo's declared source of
   truth (`docs/ARCHITECTURE-V3.md`) is stale by ~6 weeks: it still says Firebase is the live
   index/auth, hard delete is a stub, and MKV is download-only. All November work lives only
   in `SESSION-LOG.md`. An agent following the repo's own instructions rebuilds September's
   architecture. (`01-AUDIT.md` §A1, findings F1/F4)
2. **The wiring was never tested, so breakage was invisible.** 27 test files cover the pure
   decision layer heavily — but zero tests mount `FilesPage`, `SignInPage`, `SharePage` or
   `App`. A rebuild that silently unwires a button passes the entire suite. The whole drive
   lives in one 2,687-line component. (`01-AUDIT.md` §A3)
3. **Designed-in shortfalls were mistaken for bugs and "fixed" by rewriting.** Large uploads
   stall forever (infinite flood-wait retry + strictly serial queue + no cancel/pause) — not a
   size cap. Sharing is same-account-only by design (the public route was deleted) — not a
   broken link. Rename changes the index name only, not the stored file. Each rewrite
   attacked the symptom and broke something adjacent. (`01-AUDIT.md` §A2–A3)
4. **Four eras of styling layered without pruning.** Three competing token systems in one
   stylesheet (same variables defined twice with different values), dead `Reveal`/`Aurora`
   components, ~17 unused classes, Tailwind tokens for systems nothing uses. Editing the top
   of the stylesheet changes nothing visible — the visuals are uneditable by inspection.
   (`01-AUDIT.md` §A3)
5. **Docs contradict each other on load-bearing facts.** WebView2 Service Workers: the
   decision doc says impossible, the store doc says it works — and the prescribed Tauri IPC
   fallback seam doesn't exist. Firebase: simultaneously deleted and load-bearing. The 2.3d
   seek gate: three different scores in three places. No agent can build correctly from
   contradictory instructions. (`01-AUDIT.md` §A1)

**The model was never the main problem.** Kimi, DeepSeek, Mercury and Qwen are weaker than
Claude, but a weak model following a frozen spec, a file allow-list, and a deterministic
verify gate can do this job. A strong model following contradictory docs and no tests cannot.
The pack fixes the system first and the model second.

---

## The 5 rules that stop it happening again

1. **Freeze the spec, then build.** `02-ARCHITECTURE.md` + `09-DECISIONS.md` are frozen.
   If code contradicts the spec, stop and report — never improvise, never silently "fix" the spec.
2. **Tests first, one phase at a time.** Failing tests are written and committed separately
   and reviewed (90 seconds) before any implementation. One task = one commit.
3. **File allow-lists are law.** An agent may change ONLY the files its plan lists. Anything
   outside the allow-list is a failure — revert it. Enforce with `opencode.json` permissions,
   not prose.
4. **Never weaken a check to make red go green.** No `vitest -u`, no snapshot/golden
   updates, no lowered thresholds, no `any`/`@ts-ignore` to silence the typechecker.
   Snapshot and golden updates need a human-approved entry with a reason.
5. **Verify before claiming done.** Raw command output pasted as evidence
   (`typecheck && lint && test && build` + golden run + scope check). A summary is not evidence.
   "NOT VERIFIED" is always an acceptable honest answer; a false "done" is not.

Full protocol: the 12 rules in `05-SUPER-PROMPTS.md` and the loop in `07-AGENT-GRAPH.md` §3.

---

## What is in this pack

- `01-AUDIT.md` — the audit: 20 doc contradictions, the frontend findings, the honest
  state of every core flow (upload / browse / folders / search / preview / share / settings),
  severity-ranked, with file evidence.
- `02-ARCHITECTURE.md` — frozen design: one shared core (`packages/core`), three clients,
  split-manifest large files (the 2 GB/message cap is the plan-changing constraint), the
  `(chat_id, message_id)` durable key, file-ref refresh, 512 KB chunking with sliding window,
  FLOOD_WAIT discipline, client-side encryption design, sync/oplog model, streaming contract,
  and the four honest breaks of "no server" (push, public share links, shared search index,
  server thumbnails) with workarounds.
- `03-DESIGN-SYSTEM.md` — one token set (dark + light), type scale, spacing/radius, Lucide
  rules, a 10-component inventory with specs, motion principles, per-client notes (web /
  Android Material 3 / Windows Fluent-like), and 14 banned AI-template tells.
- `04-PLAN.md` — phases P0–P7 with exit criteria, the guardrail-test list that pins every
  currently-working behaviour before any rewrite touches it, and the order of work.
- `05-SUPER-PROMPTS.md` — copy-paste OpenCode prompts, one per phase plus per-client prompts,
  each with frozen-spec refs, file allow-lists, and the 12 regression rules.
- `06-SKILLS.md` — 161 skills catalogued (151 public skills, every one link-checked 22 Nov 2026, + 10 HCloud-custom skills
  to write), the 15 to install on day one, and the per-phase install index.
- `07-AGENT-GRAPH.md` — the loop: 7 roles, permissions sketch, handoffs, context discipline,
  the deterministic verify gate, golden files, and recovery when context is lost.
- `08-RESEARCH-INDEX.md` — every source consulted, grouped by topic. **Honest count: 304
  distinct URLs across 167 domains** (design 78 pages opened, backend 30 pages opened, skills 140
  distinct URLs, plus a 55-page top-up on 2026-11-22). The 300+ target was REACHED by the
  top-up (spaced batches, no 429). Nothing is padded: every URL listed was actually opened;
  3 backend items remain UNVERIFIED (see §D of the index).
- `09-DECISIONS.md` — frozen decisions with rationale and what was rejected and why.

Raw sweep output (the auditors' and researchers' full working notes) is kept in `_scratch/`
for inspection. The audited snapshot is `_src/` (do not modify; `_src-file-list.txt` is the
full file list).

---

## What this pack does NOT contain (honest gaps)

- **Core-code read: DONE 2026-11-22, app layer still open.** A fresh read-only read of all
  12 files in `packages/core` was completed under strict rules (own words, ≤3-line snippets,
  no secrets, no execution) — a fresh read, not a recovery of the removed report, whose
  recovery remains forbidden. Per-file notes: `_scratch/core-audit-notes.md`; claims resolved
  in `01-AUDIT.md` §A6. What is still NOT read at code level: `src/services`, `src/lib`,
  scripts, Android config, and the auth/upload/streaming paths in the app layer — Phase P0.2
  keeps the human-supervised read for those before any of those files is touched.
- **No live verification.** Nothing in this pack was executed against the real code (the
  extracted tree failed an execution-risk check; the audit is read-only by design). Every
  "works" claim in the audit is "wired in code, not run". Phase P0's first job is to make
  the existing test suite run and to record what actually passes.
- **3 UNVERIFIED backend items remain** (grammers `file_unique_id` accessor, Telegram ToS
  `recover@telegram.org`, iOS Web Push limits). The original 47 UNVERIFIED items were
  resolved by the 2026-11-22 top-up (30 entries, see `08-RESEARCH-INDEX.md` §D, including
  a Turso Free correction: 5 GB / 100 databases, not 9 GB). Nothing in the architecture
  depends on an unverified claim as if it were fact.

---

## After each big achievement (as requested)

After every phase, OpenCode must write a short note (in the repo, per `04-PLAN.md`) saying
what was done, how, and what was verified — so Hariom can read it without re-reading code.
That is a phase exit criterion, not a nice-to-have.
