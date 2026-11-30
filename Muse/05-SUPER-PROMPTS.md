# 05 — Super-Prompts for OpenCode

Copy one prompt per phase into OpenCode. **Never improvise a prompt.** Each prompt is written
so a weaker model (Kimi, DeepSeek, Big Pickle, Mercury, Qwen) cannot drift: it names the frozen
specs, the exact file allow-list, and the 12 regression rules. If a prompt's allow-list does
not cover a file you need, stop and ask — do not widen it yourself.

## The 12 regression rules (paste verbatim into every phase prompt)

1. **Scope / allow-list:** change ONLY the files listed in this prompt. Anything outside the
   allow-list is a failure — revert it. If a file you need is not listed, stop and ask.
2. **Freeze the spec:** `02-ARCHITECTURE.md` and `09-DECISIONS.md` are frozen. If code
   contradicts the spec, stop and report — never improvise, never silently "fix" the spec.
3. **Tests first:** failing tests are written and committed separately, reviewed by the
   human (90 seconds), before any implementation. One task = one commit.
4. **Never weaken a check:** no `vitest -u`, no snapshot/golden updates, no lowered
   thresholds, no `any` / `@ts-ignore` to silence the typechecker. Snapshot and golden
   updates need a human-approved entry with a reason.
5. **Characterisation first:** before changing behaviour, write a test that pins the current
   behaviour (see `04-PLAN.md` guardrail list). Then change the code until the new test passes.
6. **Minimal diff:** the smallest change that makes the failing test pass. Do not refactor
   adjacent code, do not "clean up" files you touched, do not rename things.
7. **Verify before claiming done:** run `hcloud-verify.sh` (typecheck + lint + test + build +
   golden run + scope check + gitleaks) and paste the raw command output as evidence. A
   summary is not evidence. "NOT VERIFIED" is an acceptable honest answer; a false "done" is not.
8. **Break-the-feature test:** for every feature you touch, add a test that would have caught
   the bug you fixed (e.g. a button whose handler is unwired must fail a test).
9. **No mocking the system under test:** mock the boundary (Telegram, the network, the clock),
   never the code you are testing.
10. **Secrets rules:** no secret in code, no secret in the bundle, no `VITE_*` secret, no
    credential in a commit. If you find a secret, report it — do not paste it anywhere.
11. **Stop, don't guess:** if the spec is silent, the docs contradict each other, or a test
    fails in a way you cannot explain, stop and report. Guessing is how this product got worse.
12. **Handoff:** end every phase with a short write-up (what was done, how, what was verified,
    what is still open) filed in the repo, so the next agent — or the human — can continue
    without re-reading the code.

## Common preamble (every prompt starts with this)

> You are working on HCloud, a Telegram-backed cloud storage app (web + Android + Windows).
> Read these files first, in order: `00-README.md`, `01-AUDIT.md`, `09-DECISIONS.md`,
> `02-ARCHITECTURE.md`, `03-DESIGN-SYSTEM.md`, `04-PLAN.md`, `07-AGENT-GRAPH.md`.
> The 12 regression rules above apply. Do not push to GitHub. Do not modify `_src/` (the
> audited snapshot). Work in the real repo only.

---

## Prompt P0 — Foundations

> **Phase P0 — Foundations.** Read the common preamble and the 12 rules.
> **Your job:** (1) Resolve all 20 doc contradictions in `01-AUDIT.md` §A1 — one canonical
> answer per contradiction, written into `02-ARCHITECTURE.md` / `09-DECISIONS.md`; correct
> the losing doc in the same commit. (2) Delete the dead code the audit names (unused
> `Reveal`/`Aurora`, ~17 unused `.hc-*` classes, empty `public/icons/` + `public/screenshots/`,
> unused Tailwind tokens, duplicate token definitions, the Inter font reference).
> (3) Delete the remaining Firebase references and fix `PRD.md` (or delete it).
> (4) Set up `hcloud-verify.sh`, gitleaks, and `opencode.json` permissions per
> `07-AGENT-GRAPH.md` §2. (5) Write the guardrail tests in `04-PLAN.md` (G1–G20) — RED
> first, committed separately.
> **Do NOT do:** the human-supervised core read (P0.2 — a human does that), the seeding /
> durability gate run (P0.4 — it runs against a real account, human-supervised), or the
> WebView2 spike (P0.5 — human-supervised, on a clean Windows VM). Report those as
> "awaiting human" in your handoff.
> **Allow-list:** `docs/**`, `PRD.md`, `src/index.css`, `src/components/Reveal.tsx`,
> `src/components/Aurora.tsx`, `public/icons/**`, `public/screenshots/**`,
> `tailwind.config.ts`, `vite.config.ts`, `hcloud-verify.sh`, `opencode.json`,
> `src/test/**` (guardrail tests only). Nothing else.
> **Exit criteria:** `04-PLAN.md` P0 table. Paste raw `hcloud-verify.sh` output. File the
> P0 write-up.

## Prompt P1 — Core + MTProto

> **Phase P1 — Core + MTProto.** Read the common preamble and the 12 rules. Read the
> human-supervised core-read note from P0.2 before touching any core file.
> **Your job:** (1) Split-manifest storage (parts ≤ 2 GB + ordered manifest) per
> `02-ARCHITECTURE.md` §3.1. (2) `file_refs` table + refresh-on-expiry; dedup via
> `uniqueFileId` only. (3) Upload engine per §3.3: sliding window, 4 concurrent senders,
> queue concurrency 3–5, per-file cancel/pause, bounded retries, FLOOD_WAIT backoff +
> queue, 20–50 ms Safe-Mode pacing, persisted acked offsets. (4) Session encrypted at
> rest. (5) Close the `?fileId=` bearer hole (token + expiry).
> **Do NOT do:** the encryption-scheme decision (P1.5) — implement the *interface* only;
> the scheme is chosen by the seek test in P5. Do not change the pure decision layer's
> public API. Do not touch any UI file.
> **Allow-list:** `packages/core/**`, `src/services/**`, `src/lib/**`, `src/test/**`.
> Nothing else.
> **Exit criteria:** `04-PLAN.md` P1 table, including: a 3.5 GB file uploads and downloads
> byte-identical; a FLOOD_WAIT stalls and resumes with a named message; cancelling stops
> cleanly; resume works across a restart. Paste raw `hcloud-verify.sh` output. File the
> P1 write-up.

## Prompt P2 — Web UI

> **Phase P2 — Web UI.** Read the common preamble and the 12 rules.
> **Your job:** (1) Split `src/FilesPage.tsx` into the 10 components in
> `03-DESIGN-SYSTEM.md` §3, keeping the pure decision layer untouched. (2) Add
> component/wiring tests for every screen touched (guardrails G1–G20). (3) Replace the
> three token systems with the single token set in `03-DESIGN-SYSTEM.md` §2.
> (4) Rebuild sharing honestly per `02-ARCHITECTURE.md` §6 (Telegram-native + sender-device
> relay + expiry/password/revoke/management + real download counts). (5) Global search
> (FTS), sort control, grid/list toggle, type filter, Recents, virtualised rows.
> (6) Preview modal + streaming fixes (plain-language gate failures, SW health before
> first open, iOS threshold rule, seek gate). (7) Upload queue UI, skeletons, four empty
> states, Settings (sign-out + Shares), honest rename label.
> **Do NOT do:** change the decision layer's logic; change the core; add a feature not in
> `04-PLAN.md` P2. Never use a purple gradient, an emoji icon, or a bare spinner.
> **Allow-list:** `src/components/**`, `src/pages/**`, `src/FilesPage.tsx`,
> `src/index.css`, `tailwind.config.ts`, `public/hcloud-sw.js`, `src/test/**`.
> Nothing else.
> **Exit criteria:** `04-PLAN.md` P2 table, including the 2-second seek gate (measured)
> and the cross-account share test. Paste raw `hcloud-verify.sh` output. File the P2 write-up.

## Prompt P3 — Android

> **Phase P3 — Android.** Read the common preamble and the 12 rules.
> **Your job:** (1) Wire the Capacitor 8 shell to the same core. (2) Native file picker,
> share sheet, background upload. (3) Material 3 UI per `03-DESIGN-SYSTEM.md` §5
> (bottom nav, dynamic colour OFF, edge-to-edge Android 15, ≥48dp targets, FAB,
> bottom-sheet queue). (4) Play compliance per `04-PLAN.md` P3.3 (target API 36, closed
> test, Data Safety, account deletion, Telegram ToS disclosure). (5) The `/privacy` route.
> **Do NOT do:** rewrite the core for Android; add a Kotlin native app; change the web UI.
> **Allow-list:** `android/**`, `capacitor.config.ts`, `src/native/**`,
> `public/privacy.html` (or the frozen privacy route), `src/test/**`. Nothing else.
> **Exit criteria:** `04-PLAN.md` P3 table. Paste raw `hcloud-verify.sh` output. File
> the P3 write-up.

## Prompt P4 — Windows

> **Phase P4 — Windows.** Read the common preamble and the 12 rules. Read the P0
> WebView2 spike result first — it decides whether you build the Tauri IPC seam.
> **Your job:** (1) Tauri 2 shell + streaming (SW path if the spike said it works; IPC
> seam if it didn't). (2) Fluent-like UI per `03-DESIGN-SYSTEM.md` §5 (command bar,
> details pane, drag-out to Explorer, Mica). (3) MSIX packaging (hand-written
> AppxManifest + MakeAppx or `winapp` CLI) + Microsoft Store checklist.
> **Do NOT do:** change the core or the web UI; ship a build that only works in dev.
> **Allow-list:** `src-tauri/**`, `src/native/**`, `src/test/**`. Nothing else.
> **Exit criteria:** `04-PLAN.md` P4 table — streaming + seek work in the *packaged*
> app on a clean machine. Paste raw `hcloud-verify.sh` output. File the P4 write-up.

## Prompt P5 — Testing / QA

> **Phase P5 — Testing / QA.** Read the common preamble and the 12 rules.
> **Your job:** (1) Verify every guardrail test (G1–G20) passes on the rebuilt tree; fix
> the code, never the test. (2) Run the performance gates (500-file folder upload,
> 10,000-file list at 60 fps, 3 GB seek ≤2 s, 1 min unbroken playback) and record the
> measurements. (3) Run the durability + sync gates (seeding, §25.5, cross-device live
> sync on two real devices). (4) Verify the iOS fallback on a physical device.
> **Do NOT do:** weaken any check to go green; update a snapshot/golden without a
> human-approved entry. Anything that fails is reported with the raw output — a failed
> gate is a finding, not a reason to lower the bar.
> **Allow-list:** `src/test/**`, `hcloud-verify.sh`, `docs/**` (recording results only).
> Nothing else.
> **Exit criteria:** `04-PLAN.md` P5 table. Paste raw output for every gate. File the
> P5 write-up.

## Prompt P6 — Security

> **Phase P6 — Security.** Read the common preamble and the 12 rules.
> **Your job:** (1) Turn on per-file encryption (the scheme chosen by the P5 seek test),
> filename encrypted in the manifest. (2) Encrypted sharing (tgbox E2E model reference).
> (3) Run the full security checklist in `02-ARCHITECTURE.md` §12 with evidence per item.
> (4) Write a real `docs/THREAT-MODEL.md`. (5) Rewrite the store Data Safety + privacy
> copy to match the shipped behaviour.
> **Do NOT do:** claim "encrypted at rest" for anything that is not client-side encrypted;
> ship a share link without expiry; touch a feature outside P6.
> **Allow-list:** `packages/core/**` (encryption only), `src/services/**`,
> `docs/THREAT-MODEL.md`, `docs/STORE-*.md`, `src/test/**`. Nothing else.
> **Exit criteria:** `04-PLAN.md` P6 table. Paste raw `hcloud-verify.sh` output. File
> the P6 write-up.

## Prompt P7 — Store / Release / DevOps

> **Phase P7 — Store / Release / DevOps.** Read the common preamble and the 12 rules.
> **Your job:** (1) Get CI green on GitHub (first ever passing run). (2) Write the release
> runbook (Play + Microsoft Store), versioning, changelog. (3) Prepare the Play submission
> (closed test complete) and the Microsoft Store submission, with the compliance checklist
> attached. (4) Design the premium paywall (bigger parts, priority lanes, encrypted
> shares, multi-device sync polish) — design and document only; nothing is charged until
> Hariom approves the model.
> **Do NOT do:** submit anything to a store without Hariom's explicit approval; charge
> anyone; push to GitHub in anyone's name.
> **Allow-list:** `.github/**`, `docs/RELEASE-RUNBOOK.md`, `docs/STORE-*.md`,
> `scripts/**`, `hcloud-verify.sh`. Nothing else.
> **Exit criteria:** `04-PLAN.md` P7 table. Paste raw CI output. File the P7 write-up.

---

## Per-client prompts (use inside the relevant phase, not instead of it)

**Web (P2):** "You are the web-client implementer. The core is frozen — do not change
`packages/core/**` or `src/services/**`. Your files are `src/components/**`,
`src/pages/**`, `src/FilesPage.tsx`, `src/index.css`, `public/hcloud-sw.js`. Follow
`03-DESIGN-SYSTEM.md` exactly. A screen is done when its component tests pass and the
design-system checklist for that screen is ticked."

**Android (P3):** "You are the Android implementer. The core and the web UI are frozen.
Your files are `android/**`, `capacitor.config.ts`, `src/native/**`. Material 3, dynamic
colour OFF, ≥48dp targets. A screen is done when it matches the design system on a real
device and the Play compliance checklist item for it is signed off."

**Windows (P4):** "You are the Windows implementer. The core and the web UI are frozen.
Your files are `src-tauri/**`, `src/native/**`. Fluent-like, Mica, command bar, details
pane, drag-out to Explorer. A screen is done when it matches the design system on
Windows 11 and the packaged app streams + seeks on a clean machine."
