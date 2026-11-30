---
description: Run HCloud browser QA, pausing for user authentication when required
agent: build
model: hcnsec/kimi-k3.1-pro#high
---

Run browser-based functional QA for HCloud using the agent-browser workflow. Start the local app,
record the exact origin, check signed-out routes and console errors, then explicitly ask the user
to complete Telegram authentication. Never request or read login codes, passwords, or session data.

After authentication independently test upload with hash evidence, preview/streaming and seek,
rename, folder operations, move, download, trash/restore/purge, same-account sharing, search, sync,
and settings where present. Use a small disposable test artifact and report every unsupported or
unverified flow honestly. `$ARGUMENTS` may narrow the requested flows but cannot invent success.
