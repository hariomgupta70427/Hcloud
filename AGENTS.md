# HCloud agent execution rules

## Source of truth

- Current architecture: `docs/ARCHITECTURE-V3.md`.
- Rebuild contracts and decisions: `Muse/02-ARCHITECTURE.md` and `Muse/09-DECISIONS.md`.
- Phase prompts: `Muse/05-SUPER-PROMPTS.md`; use the exact phase, not an improvised scope.
- Durable progress: `STATE.md`, `HANDOFF.md`, and `docs/SESSION-LOG.md`.
- Visual contract: `docs/DESIGN.md`.

Read only the sections relevant to the current task. Do not load the entire skill catalog into
context. The ten HCloud skills are in `.opencode/skills`; generic core skills are global.

## Non-negotiable behavior

- Do not commit, push, reset, rebase, restore, clean, or revert without explicit user approval for
  that exact git mutation. Preserve all pre-existing working-tree changes.
- Never read or reproduce `.env` secrets. Telegram app identifiers are public; session keys,
  passwords, login codes, bot tokens, and signing material are not.
- Keep Telegram authoritative, core pure, one MTProto client per device, 1 GiB logical parts,
  512 KiB protocol parts, document uploads, and `parentId: string | null`.
- Keep diffs minimal and inside the approved allow-list. Stop on contradictions instead of guessing.
- Write a failing regression test before implementation. Do not weaken tests or update snapshots,
  golden files, or thresholds without explicit human approval.
- Do not claim live Telegram behavior from unit tests, a build, or a signed-out browser walkthrough.

## Commands

Use npm in this checkout (there is no pnpm setup):

```sh
npm run dev
npm run typecheck
npm run typecheck -w packages/core
npm test
npm run lint
npm run build
npm run check:licenses
npm run verify
```

`npm run verify` is the required completion gate. It stops on the first failure and prints raw
output. Optional scope enforcement uses `HCLOUD_PLAN_ALLOW_LIST`; release/CI can require gitleaks
with `HCLOUD_REQUIRE_GITLEAKS=1`.

## Agent routing

- Strong planning, plan checking, and review: `hcnsec/kimi-k3#high`.
- Test-authoring and verification: `hcnsec/DeepSeek-V4.1-Flash#high`.
- Minimal implementation: `hcnsec/DeepSeek-V4-Pro#high`.
- General orchestration and browser QA: `hcnsec/kimi-k3.1-pro#high` or the strongest available model.

Use planner -> plan-checker -> red -> human test review -> green -> verifier -> reviewer. A fresh
verifier returns raw output and never edits. Subagent failure is infrastructure feedback, not test
evidence; continue directly if the service is unavailable and record that limitation.

## Handoff

After each major achievement update `STATE.md` and `HANDOFF.md`. After a product milestone append
the evidence and honest limitations to `docs/SESSION-LOG.md`. Never invent commit hashes or test
results. Login codes, passwords, session data, and secrets never belong in handoff files.
