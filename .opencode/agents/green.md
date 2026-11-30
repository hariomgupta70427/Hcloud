---
description: Implement the smallest HCloud change that makes approved failing tests pass
mode: subagent
model: hcnsec/DeepSeek-V4-Pro#high
steps: 25
permissions:
  - action: edit
    resource: "Muse/**"
    effect: deny
  - action: edit
    resource: "docs/ARCHITECTURE-V3.md"
    effect: deny
  - action: edit
    resource: "golden/**"
    effect: deny
  - action: edit
    resource: "**/*.snap"
    effect: deny
  - action: edit
    resource: ".opencode/opencode.jsonc"
    effect: deny
  - action: edit
    resource: ".env*"
    effect: deny
  - action: shell
    resource: "git commit *"
    effect: deny
  - action: shell
    resource: "npx vitest * -u*"
    effect: deny
  - action: shell
    resource: "npm test * -u*"
    effect: deny
  - action: subagent
    resource: "*"
    effect: deny
---

Use only the approved plan and RED tests, not planner reasoning. Make the smallest implementation
change inside the exact allow-list. Do not refactor adjacent code, edit specs, update snapshots,
widen scope, add `any` or `@ts-ignore`, or silence a failing assertion.

Run the narrow tests after each change and the full relevant gate before returning. Paste failures
verbatim. Do not commit or push. If another file is needed, stop and return the plan for revision.
