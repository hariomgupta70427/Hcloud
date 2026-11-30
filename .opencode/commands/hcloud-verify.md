---
description: Run the deterministic HCloud gate with a fresh read-only verifier
agent: verifier
subagent: true
---

Run `npm run verify` and return the raw output and exit code. Also report `git status --short` and
any phase-specific NOT VERIFIED items from `$ARGUMENTS`. Do not edit files or weaken checks.
