---
name: hcloud-core-contracts
description: "HCloud frozen core contracts and module boundaries. Use whenever changing, reviewing, or planning packages/core, file manifests, oplog/reconciliation, destructive operations, Telegram auth/session storage, upload/download contracts, or imports between web, Android, Windows, and core."
---

# HCloud core contracts

Read `docs/ARCHITECTURE-V3.md`, `Muse/02-ARCHITECTURE.md` sections 1-5, and
`Muse/09-DECISIONS.md` D1-D5 before changing a contract. The current implementation is the
starting point, not permission to rewrite a frozen decision.

## Boundaries

- Put shared file decisions in `packages/core`; web, Capacitor, and Tauri are thin clients.
- Keep core modules pure and free of React, DOM, IndexedDB, mtcute, and platform plugins.
- Import core through its existing entry points. Do not add deep imports that bypass them.
- Web compatibility shims under `src/lib` and `src/index` re-export core; they do not fork logic.
- Keep transport behind the existing worker/storage interfaces. UI components never call TL methods.

## Frozen invariants

1. Telegram is authoritative; every local index is derived and rebuildable.
2. Durable identity is `(chat_id, message_id)`. `uniqueFileId` deduplicates; it cannot download.
3. No HCloud-operated server and no file bytes on HCloud infrastructure.
4. One MTProto client per device, owned by SharedWorker on web or the approved native worker mode.
5. `parentId` is `string | null`, with `null` for root.
6. Every destructive operation uses the single destructive-ops funnel, trash before purge.
7. Every logical part is posted as a document with `forceFile: true`.
8. One file has an ordered manifest of 1 GiB logical parts; protocol reads/writes use 512 KiB parts.
9. Secrets and session material never enter the bundle. Public Telegram app identifiers are not user secrets.
10. Pure decisions require wiring tests at the UI or service boundary.

## Change protocol

- Pin existing behavior with a characterization test before modifying it.
- Do not change a public core signature to make a call site easier; adapt the call site.
- Do not silently amend a contract. Stop with the conflicting spec sections, affected files, and options.
- Verify root and core typechecks, relevant unit tests, and the full HCloud gate before claiming completion.
- Distinguish code presence from live Telegram evidence in every report.
