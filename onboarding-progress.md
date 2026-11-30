# Onboarding — progress

- 2026-11-29 ~19:15 IST: Research done. Read Home/dashboard (FilesPage.tsx — Home is the
  account root + Recents grid + chips; empty root state already asks for a first upload),
  the completion signals (allEntries for upload; `loadPublicShares()` localStorage
  records for a public link — `sharedShares` is only loaded on the Shared view, so it is
  NOT a valid Home signal; `hasLockParams()` IndexedDB for the PIN), and the four
  onboarding sources. Design chosen: one in-flow welcome + 3-item Get-started checklist
  card at the top of Home, never a modal. Findings + design + deliberate omissions in
  ONBOARDING-RESEARCH.md.
- 2026-11-29 ~19:20 IST: Tests first (both failed on missing modules, as required), then
  implemented: `src/lib/onboarding.ts` (flag + sticky eligibility + checklist counts),
  `src/components/OnboardingCard.tsx` (welcome block + 3-item checklist + Trash tip +
  completion state), `src/index.css` (`.hc-onboarding*`, Ink & Pine tokens only),
  FilesPage wiring (sticky eligibility effect gated on settled totals; PIN re-check on
  Settings close; auto-retire to 'done'; card rendered at the top of the Home view;
  share action opens the first file's details pane, falling back to the upload picker).
  FilesPage.tsx kept uniformly CRLF. Typecheck clean; 22/22 new tests pass
  (onboarding.test.ts + onboardingCard.test.tsx).
- 2026-11-29 ~19:28 IST: First `npm run verify` FAILED at the root typecheck
  (tsconfig.app.json): FilesPage.tsx(2962) TS2349 — the boolean state
  `onboardingEligible` shadowed the imported pure function of the same name, so
  the eligibility effect called a boolean. My earlier `tsc -p tsconfig.json`
  had passed because verify uses tsconfig.app.json, not tsconfig.json — run the
  app config from now on. Fix: aliased the import to `checkOnboardingEligible`
  (state keeps its name; lib name unchanged, tests untouched). App typecheck
  clean after the fix; full verify re-running.
- 2026-11-29 ~19:58 IST: Second `npm run verify` FAILED at vitest: 5 files / 8 tests
  failed. A standalone re-run showed only ONE stable failure — the other 7 were
  transient (the Windows round-2 agent was editing the tree mid-run). The stable
  one was mine: trackC-shell.test.ts "every upload entry point triggers the one
  picker" pins exactly 4 direct `pickRef.current?.click()` call sites in
  FilesPage.tsx; my onboarding card added two more (welcome CTA + share fallback).
  Fix, keeping the invariant instead of weakening the test: added one shared
  `triggerUpload` callback next to the picker refs and routed both onboarding
  entries through it, so every entry point still lands on the one picker. The
  count is now 5 (the four originals + the trigger), so the test's pinned count
  and comment were updated 4 → 5 with the reason stated — the "one picker, never
  a second flow" invariant itself is unchanged and still asserted. Verified:
  trackC-shell + both onboarding suites pass (39 tests). Full verify re-running.
- 2026-11-29 ~20:20 IST: Third verify run failed at vitest with 1 failure; a
  standalone re-run passed fully (109 files, 1719 tests, 0 failed) — the single
  failure was transient (other agents adding tests mid-run; the count grew
  1708 → 1710 → 1719 across runs). Fourth full `npm run verify`: PASS (8 executed
  steps). DONE — no dist rebuild, no deploy (parent deploys).
