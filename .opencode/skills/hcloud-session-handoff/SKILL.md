---
name: hcloud-session-handoff
description: "HCloud durable session-state and handoff discipline. Use after every major achievement, before auto-compaction, at session end, when resuming after context loss, or when another agent must continue; keeps critical facts in STATE.md and HANDOFF.md instead of conversation memory."
---

# HCloud session handoff

Conversation summaries are navigation aids, not the state of record. Update `STATE.md` and
`HANDOFF.md` after every major achievement and before ending a session.

## STATE.md

Keep it structured and current:

- Branch and HEAD, without inventing commit hashes for uncommitted work.
- Completed items and exact verification evidence.
- Pending work in execution order.
- Decisions and rationale, including human approvals.
- Changed files grouped by purpose.
- Known failures, limitations, and blocked live tests.
- Next action and the exact command to resume verification.

## HANDOFF.md

Write concise prose for a human: what changed, why, what was run, what remains unverified, and any
action the user must take. Name the browser origin and account-independent test artifacts when live
Telegram testing is involved; never include session keys, codes, passwords, or `.env` contents.

## Resume protocol

1. Read `STATE.md`, `HANDOFF.md`, and the active phase plan before exploring further.
2. Inspect `git status --short` without reverting existing work.
3. Run `npm run verify` if code changed since the last green gate.
4. Continue only from the first pending item. If verification fails, report the raw failure first.
5. If docs conflict, invoke `hcloud-spec-freeze`; do not improvise.

Do not claim that a commit exists unless `git log` proves it. Do not commit or push merely to make
the handoff look tidy.
