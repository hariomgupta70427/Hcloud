# public/shots/ — Showcase screenshots (drop-in spec)

Real screenshots of the live HCloud app, for the landing-page Showcase
section (`src/components/landing/Showcase.tsx`). Nothing in this folder is
a mock-up: every PNG here must be a capture of the real app in a signed-in
session, enhanced only by the caption band described in the runbook.

## Contract filenames (pinned by `src/test/landing-sections.test.tsx`)

| File | Shows | Caption in `SHOWCASE_SHOTS` |
| --- | --- | --- |
| `home.png` | Home / Recents | `Home` |
| `files-list.png` | Files, list view | `Files · List` |
| `files-grid.png` | Files, grid view | `Files · Grid` |
| `player.png` | Media player open on a video, seek bar visible | `Player` |
| `share-dialog.png` | Share dialog / public-link state | `Share` |

Optional 6th: `home-mobile.png` (390px Home shot) — add it to the array if
taken. Do NOT rename the five files above: the test suite asserts these
exact strings, and the swap comment in `Showcase.tsx` documents them.

## Capture spec (signed-in browser pass)

Full spec + step-by-step: `docs/showcase-enhancement-runbook.md` §1.
Short version: his account, https://hcloud.pages.dev, **light theme**,
desktop viewport **1440×900**, viewport-only capture (not full-page),
thumbnails settled, no devtools open. Save the raw captures as
`<name>-raw.png` next to the enhanced files, so provenance survives.

## Enhancement

Do NOT hand-edit the UI in the captures. The only enhancement is the
caption band baked into the bottom of each PNG, per the exact prompts in
`docs/showcase-enhancement-runbook.md` §2 (media.generate_image, edit mode,
source = the `-raw.png`). The band is warm paper `#FAF8F5` with a pine
`#15803D` rule, Fraunces headline + IBM Plex Sans subline. No purple, no
gradients, no rewording of any file name / size / date / number in the UI.

## The swap (after the 5 enhanced PNGs are in this folder)

Fill `SHOWCASE_SHOTS` in `src/components/landing/Showcase.tsx` (exact
snippet in the runbook §3). Filling the array also requires updating the
two placeholder tests in `src/test/landing-sections.test.tsx` — that is a
test change, so it needs the parent's explicit approval first, then the
full gate (`npm run verify`, `NODE_OPTIONS=--max-old-space-size=2048`).

## Current status (30 Nov 2026, T2)

**EMPTY — capture BLOCKED.** No signed-in session is reachable headlessly
from this VM (see runbook §4 for the evidence). The only screenshots in
the workspace are mobile-width (360–411px) dark-theme harness renders
with seeded demo data
(`~/workspace/hcloud-viewer-evidence/`,
`~/workspace/hcloud-responsive-evidence/`) — they are NOT showcase shots
and must never be copied here.
