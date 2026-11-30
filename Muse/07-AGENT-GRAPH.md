# 07 — Agent Graph / Loop (HCloud rebuild)

**Purpose:** the loop that makes the rebuild stop regressing. The model is not the system;
the loop is. A weak model inside this loop can do the job; a strong model outside it cannot.
Sources: `_scratch/research-skills.md` §§2–4 (obra/superpowers, GSD, P-Core Orchestra,
Unlearn multi-agent pattern), `04-PLAN.md`, `05-SUPER-PROMPTS.md`.

## 1. Roles (7 agents, one human)

| Role | Does | Must never do | Model tier | Step cap |
|---|---|---|---|---|
| **Planner** | Turns a phase prompt into a plan: tasks, exact file allow-list, test list, verification steps. | Edit code. | Strongest available | 12 |
| **Plan checker** | Reads the plan against the frozen spec; rejects plans that touch out-of-scope files or contradict the spec. | Edit code or the plan (returns it to the Planner with notes). | Strongest available | 8 |
| **RED** | Writes the failing tests for the plan's tasks; commits them separately. | Write implementation. | Any | 10 |
| **GREEN (implementer)** | Makes the failing tests pass with the minimal diff, inside the allow-list. | Edit specs, goldens, snapshots; run `vitest -u`; push; widen the allow-list. | Any | 25 |
| **Verifier** | Fresh context. Runs `hcloud-verify.sh` and the phase's exit criteria; pastes raw output. May not edit. | Edit code; summarise output instead of pasting it. | Any | 10 |
| **Reviewer** | Reads the diff against the plan and the spec (plan-compliance first, then code quality). | Edit code. | Strongest available | 8 |
| **Hariom (human)** | Approves the plan (90 seconds, per phase), approves golden/snapshot changes, approves store submissions, resolves spec contradictions. | — | — | — |

**Hariom is in the middle of the loop, not at the end.** RED's failing tests are committed
separately and reviewed by him (90 seconds) before any implementation. A phase that skips
the human checkpoint is not a phase — it is a guess.

## 2. Permissions (enforce with `opencode.json`, not prose)

Skills are advisory and weak models forget them after compaction. The real guardrails are
permissions:

```jsonc
// opencode.json — sketch; adapt to the real OpenCode schema at setup time (P0.7)
{
  "agents": {
    "planner":      { "permissions": { "edit": "deny", "bash": "allow" } },
    "plan-checker": { "permissions": { "edit": "deny", "bash": "allow" } },
    "red":          { "permissions": { "edit": "allow", "bash": "allow" },
                      "allowedPaths": ["src/test/**"] },
    "green":        { "permissions": { "edit": "allow", "bash": "allow" },
                      "denyPaths": ["02-ARCHITECTURE.md", "09-DECISIONS.md",
                                    "golden/**", "**/*.snap", "opencode.json"],
                      "denyCommands": ["vitest -u", "git push"] },
    "verifier":     { "permissions": { "edit": "deny",
                      "bash": "allow", "allowedCommands": ["hcloud-verify.sh", "pnpm typecheck", "pnpm lint", "pnpm test", "pnpm build"] } },
    "reviewer":     { "permissions": { "edit": "deny", "bash": "allow" } }
  }
}
```

Plus a **deterministic pre-commit + CI gate**: `hcloud-verify.sh` runs on every commit and in
CI. The gate is a script, not a skill — it cannot be forgotten.

```bash
#!/usr/bin/env bash
# hcloud-verify.sh — the deterministic verify gate (P0.7 writes the real one)
set -euo pipefail
pnpm typecheck
pnpm lint
pnpm test
pnpm build
# golden run (compare golden/ inputs against expected outputs)
./scripts/golden_run.sh
# scope check: every changed file must be in the plan's allow-list
./scripts/scope_check.sh "$PLAN_ALLOW_LIST"
# secrets
gitleaks detect --no-git -v
./scripts/check-bundle-secrets.mjs
```

## 3. The loop (one phase)

```
Planner ──plan──▶ Plan checker ──approved──▶ RED (failing tests, separate commit)
  ▲                                                        │
  │  (plan rejected:                          Hariom reviews (90 s)
  │   back to Planner)                                   │
  └────────────────────────────────────────── GREEN (minimal diff, allow-list only)
                                                      │
                                              Verifier (fresh context, raw output)
                                                      │
                                        pass ──▶ Reviewer (plan-compliance, then quality)
                                                      │
                                        fail ──▶ back to GREEN (with the raw output)
                                                      │
                                              Hariom approves ──▶ Handoff (write-up filed)
```

- **One task = one commit.** A commit that mixes a test and its implementation is a failed
  commit — split it.
- **The verifier is a separate fresh-context agent.** It may not edit. It must paste raw
  command output. A summary is not evidence.
- **Context isolation:** the implementer never sees the planner's reasoning, only the plan.
  The verifier never sees the implementer's reasoning, only the diff and the plan.
- **Per-agent step caps** (table above): a cap hit means stop and hand off, not "one more
  try". Stalls are a signal, not a challenge.

## 4. Auto-compact / summary discipline (as requested: agents that keep working)

The rebuild is long; context will be lost. The discipline that survives it:

- **Every session ends by updating two files in the repo:** `STATE.md` (done, with commit
  hashes; pending; decisions + rationale; changed files; next steps) and `HANDOFF.md`
  (the same, in prose, for a human reader). A new session starts by reading them — never
  from conversation memory.
- **After each big achievement, a write-up** (what was done, how, what was verified) is
  filed in the repo — a phase exit criterion (`04-PLAN.md`), not a nice-to-have.
- **Golden files** (`golden/` inputs + expected outputs, `blessed_changes.json` for
  human-approved behaviour deltas) are the memory of "what the product is supposed to do".
  They are the only thing an agent is allowed to trust about past behaviour.
- **Summaries are written, not remembered.** If a fact matters, it is in `STATE.md`,
  `HANDOFF.md`, or a golden file. If it is only in a conversation, it does not exist.

## 5. Recovery when context is lost

1. Read `STATE.md` + `HANDOFF.md` + the phase's plan file. Do not re-read the whole repo.
2. Run `hcloud-verify.sh`. If it is green, the last known state is intact — continue from
   the next pending task. If it is red, the last known state is broken — stop and report
   the raw output; do not "fix" it by guessing.
3. If a spec contradiction is found, stop and report it (rule 11 in `05-SUPER-PROMPTS.md`).
   Never resolve a contradiction by editing the spec silently.
4. If the plan's allow-list is wrong, return it to the Planner. Never widen it yourself.

## 6. Diff-review checklist (Reviewer, every phase)

- [ ] Every changed file is in the plan's allow-list.
- [ ] Every changed file has a failing test written before it (RED commit exists).
- [ ] No test was weakened (no `-u`, no lowered threshold, no deleted assertion without a
      human-approved reason).
- [ ] No snapshot/golden changed without a `blessed_changes.json` entry.
- [ ] No secret in the diff (gitleaks + bundle-secret check pass).
- [ ] No spec file changed by the implementer.
- [ ] The diff is minimal (no drive-by refactors, no renames, no "clean-up").
- [ ] The verifier's raw output is attached and green.
- [ ] The handoff write-up is filed.
