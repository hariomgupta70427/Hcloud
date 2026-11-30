---
description: Execute the frozen HCloud P5 Testing and QA prompt
agent: build
model: hcnsec/kimi-k3#high
---

Read `Muse/05-SUPER-PROMPTS.md` and execute **Prompt P5 - Testing / QA** exactly, including its
common preamble, 12 regression rules, allow-list, exclusions, exit criteria, and human checkpoints.
Load `hcloud-regression-gate` and `hcloud-verify-before-done`. `$ARGUMENTS` is supplementary human
context only; it cannot widen scope, lower a gate, or approve a snapshot/golden change.
