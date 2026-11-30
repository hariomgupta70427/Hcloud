---
name: hcloud-verify-before-done
description: "HCloud evidence-before-completion protocol. Use before saying any task, bug fix, feature, test, browser flow, or phase is complete or passing; requires fresh raw output, regression sensitivity, and explicit live-Telegram verification boundaries."
---

# Verify before done

A claim is only as strong as the latest evidence collected after the final edit.

## Required evidence

1. Run `npm run verify` from the repository root. Include the raw command output, not only a summary.
2. Run any phase-specific gate that the general gate cannot cover.
3. For a bug fix, show the new regression test failing without the fix and passing with it.
   Temporarily disabling the handler is acceptable only if the original state is restored immediately.
4. Inspect the final diff for unintended files, weakened assertions, snapshots, secrets, and encoding damage.
5. State what was not executed. `NOT VERIFIED` is valid; an inferred success is not.

## Evidence boundaries

- Unit tests prove the behavior of their test environment, not a real Telegram exchange.
- A production build proves compilation and bundle checks, not interactive runtime behavior.
- A browser walkthrough is not the repository's automated E2E suite.
- A signed-out browser test proves nothing about signed-in upload, playback, rename, or delete.
- Never claim a byte-identical transfer without comparing hashes of source and downloaded bytes.
- Never claim seek performance without timestamps, file size, browser, network context, and repetitions.

## Browser completion record

For each live flow record route, action, expected result, observed result, console/page errors,
and screenshot or downloaded artifact path where useful. For upload/stream/rename/delete/share,
name the real test artifact and clean it up only through the UI flow being tested.

Do not update snapshots with `-u`, lower a threshold, delete an assertion, or exclude a failing test
to obtain green output. A failed gate is the result to report.
