---
name: hcloud-regression-gate
description: "HCloud deterministic regression gate. Use after every implementation phase, before handoff, when recovering a session, or whenever a verifier needs the exact typecheck, lint, test, build, core, secret, licence, encoding, and optional scope-check sequence."
---

# HCloud regression gate

Run the real script; do not reproduce its steps from memory:

```sh
npm run verify
```

The cross-platform implementation is `scripts/hcloud-verify.mjs`. Shell wrappers are provided for
manual use as `hcloud-verify.sh` and `hcloud-verify.ps1`.

## Gate order

1. Root TypeScript check.
2. Core package TypeScript check.
3. ESLint.
4. Vitest.
5. Production build, including the existing bundle-secret scan.
6. Licence check.
7. NUL and mojibake scan for generated source/docs/setup files.
8. Optional golden comparison when `golden/` and its runner exist.
9. Optional changed-file scope check when `HCLOUD_PLAN_ALLOW_LIST` is set.
10. Gitleaks when installed; otherwise an explicit skip, or a failure with `HCLOUD_REQUIRE_GITLEAKS=1`.

The script stops at the first failure and preserves the child's exit code and raw output. Never
convert a failure into a warning to finish a phase.

## Scope list format

Set `HCLOUD_PLAN_ALLOW_LIST` to a newline-delimited list of exact paths or simple glob patterns.
The scope check includes tracked modifications and untracked files. Existing user changes are not
automatically yours: if they violate a new scope list, report them instead of reverting them.

## Recovery

If the gate is red after context loss, report the first failing command and raw output. Do not guess
at a fix. If it is green, continue from the next pending item in `STATE.md` and `HANDOFF.md`.
