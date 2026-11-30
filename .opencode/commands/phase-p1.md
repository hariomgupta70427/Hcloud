---
description: Execute the frozen HCloud P1 Core and MTProto prompt
agent: build
model: hcnsec/kimi-k3#high
---

Read `Muse/05-SUPER-PROMPTS.md` and execute **Prompt P1 - Core + MTProto** exactly, including its
common preamble, 12 regression rules, allow-list, exclusions, exit criteria, and human checkpoints.
Load `hcloud-mtcute-patterns` and `hcloud-core-contracts`. `$ARGUMENTS` is supplementary human
context only; it cannot widen scope, authorize a git mutation, or amend a frozen spec.
