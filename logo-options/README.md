# HCloud — Logo options, rounds 1 + 2 + 3 + 4 + FINAL

**14 — LIVE (2026-11-27 ~23:37 IST, by Hariom's direct instruction):** he ended the logo rounds with "forget it, convert that file into svg and use that as logo" and supplied `Glossy_Gradient_Cloud_H_Logo.webp` (workspace/user/media_library/image/, 1536×1024, white bg). **14 is that file redrawn as a vector** (`14-webp-vector/`): the glossy blue→purple gradient cloud, the bold white H, the purple bolt, white background removed (transparent). Geometry traced from the file with sharp pixel scans (cloud outline row by row, white H runs, purple bolt runs); gradient stops sampled from the file (top dome #29B0FE/#41BBFD, mid #0085FD/#018BFE, deep bottom #0332CC/#0D1DC8, right violet #5A2DFC/#603CF7; bolt #3A1CBE→#6920E2). The base gradient runs top-to-bottom with a violet radial overlay on the right lobe and a white sheen on the dome, as in the file. viewBox 0 0 120 100 holds the whole mark with padding — the bolt tip (22.7, 95.6) is inside it, nothing clipped; checked at 16/32/48 px on light and dark (48/32 px read clearly; 16 px reads as the gradient cloud with a white mark). Implemented as the live logo the same day (Batch 4F in `HCLOUD-PEAK-WORKLOG.md`): `src/components/Brand.tsx` renders it (6:5, height = size × 5/6) and `public/favicon.svg` is the `favicon-32.svg` cut (ink tile, full mark incl. bolt); `favicon-16.svg` is the optical cut (cloud + H only, bolt dropped — it would be a 1 px speck at 16 px). **The earlier "no purple gradient" rule does NOT apply to the logo any more** — it still applies to the rest of the UI. 11 Chat Cloud was the live logo before 14; 12/13 were superseded before being picked.

**Round 4 (2026-11-27, candidates — superseded by 14, never picked):** Hariom sent a reference image (`~/workspace/user/media_library/image/image-1fb5a781.png`): a glossy purple-blue gradient cloud on black, with a black lightning-bolt H carved through it in negative space — the H's left stem slants down and breaks the cloud's base into a bolt point. Round 4 rebuilds that construction in Ink & Pine, no purple, no gradient:
- **12 — The Hidden H** (`12-hidden-h/`): solid ink cloud, H carved out in true negative space (mask). **v2 refinement (his feedback: "the H is too big… it doesn't look smooth, like something stock… it should be smooth without looking like any cut"):** the H is now ~60% of v1's footprint (10.1 × 15.3 vs 16.5 × 24 units) and drawn as three round-capped strokes — two pillars + crossbar, upright, no italic slant, no hard polygons — so the negative space reads as a letterform counter the cloud was formed around, not a hole cut into it. The sharp pine bolt is gone; the mark is pure ink.
- **13 — The Hidden H, pine H** (`13-hidden-h-alt/`): close variant — same H filled in pine on a tighter cloud. Reads louder at small sizes. Same v2 treatment: smaller, smooth round-capped pine strokes, upright, no bolt.

Silhouette test (actually run, 2026-11-27, re-run on v2): each `logo.svg` rendered in pure black at 16 px with sharp, thresholded, upscaled, and looked at. **12 passes** — the smaller H (two pillars + crossbar) still reads, never a plain cloud. **13 does NOT pass the black test as an H** — its second reading is colour-dependent, so in pure black it becomes a solid cloud silhouette; the H needs the pine colour. That is the honest trade-off between the two, not a defect in either file. All 6 SVGs XML-validated; favicon-32/16 cuts are optical-size redraws (16 px cuts spread the pillars wider so the H stays open, not downscales). 12's favicons are monochrome by choice (ink tile, paper cloud, ink H — a pine crossbar would show as a ~1 px speck); 13's keep the bright pine H.

**Round 3 (2026-11-27, WINNER PICKED):** Hariom picked **11 — The Chat Cloud** on 27 Nov 2026. Implemented as the live logo the same day (Batch 4D in `HCLOUD-PEAK-WORKLOG.md`): `src/components/Brand.tsx` renders the Chat Cloud mark and `public/favicon.svg` is the favicon-32 cut. 09 and 10 stay as comparison only — do not implement them.

Hariom rejected all eight marks from rounds 1 and 2 — "didn't like any of them, try something clean yet every single thing like something that get stuck in user mind for long term." Diagnosis in
`ROUND3-RESEARCH.md`: round 1 failed on craft (thin, cheap); round 2 failed
deeper — all four were "a cloud with something done to it", and in pure black
they were a generic cloud, disc, or H. Round 3 is three concepts only, one
solid silhouette each, with the second reading built INTO the outline — remove
the colour and the idea is still there. Every concept was rendered in pure
black at 16 px with sharp and checked before shipping; all three passed.

**Round 2 (2026-11-27, rejected):** Hariom rejected all four round-1 directions
(Orbit, Fold, H, Vault) — "something which get with cloud/storage and feel premium
and deep. these all four look very cheap." Round 2 fixed the craft first: solid,
weighted forms with layered depth, not thin outlines — and gives the cloud back,
but as an *owned* cloud. The four directions are 05–08 below; the research is
in `ROUND2-RESEARCH.md`. Round 2 was then rejected too — solid and well-made,
but each mark was "a cloud with something done to it".

**Round 1 (2026-11-27, rejected):** The "rising stack" mark from the earlier
redesign was rejected by Hariom; the four round-1 directions were then rejected
too. They are kept in `01-orbit/` … `04-vault/` and in the preview page only for
comparison — do not implement them.

**Winner implemented.** `src/components/Brand.tsx` now renders the Chat Cloud mark and `public/favicon.svg` is the favicon-32 cut (Batch 4D). All other options in this folder are comparison only — do not implement them.

## The three round-3 directions

| # | Name | What it is | Why it sticks |
|---|------|-----------|---------------|
| 09 | The Upward Cloud | A cloud whose whole silhouette is an upward arrow — pointed pine peak, low shoulders, flat base | Direction is the outline (the Nike lesson): at a glance an arrow going up, on a second look a cloud. Upload + cloud in one shape, not two. |
| 10 | The Cloud Box | A storage box whose lid *is* a cloud — straight sides, flat bottom, cloud bumps for a top edge | The Dropbox lesson: a container you can own. The cloud is not added to a box; the box's top edge *is* the cloud. |
| 11 | The Chat Cloud | A cloud with a message tail — the cloud *is* a Telegram chat bubble | The only mark true to how HCloud actually works: your files live in a Telegram chat. The tail is the second reading, and no other cloud product can claim it. |

Silhouette test (actually run, 2026-11-27): each `logo.svg` rendered in pure
black at 16 px with sharp, thresholded, and looked at. All three passed —
09 reads as an upward arrow/peak, 10 as a box with a cloud lid, 11 as a cloud
with a tail. None reads as a plain generic cloud. No concept was cut.

## The four round-2 directions (rejected — comparison only)

| # | Name | What it is | What it evokes |
|---|------|-----------|----------------|
| 05 | The Strata Cloud | A solid cloud sliced into three horizontal strata; the bottom stratum is pine | Cloud + storage layers — files stacked, a foundation |
| 06 | The Cloud H | Heavy rounded H pillars; the crossbar is a solid pine cloud | The initial and the cloud are the same mark |
| 07 | The Deep Roundel | An ink disc with the cloud carved out in negative space; a pine core inside | Depth, a vault, the file at the heart of the cloud |
| 08 | The Rising Cloud | A solid ink cloud with a pine arrow rising out of it | The file going up — upload/sync, never finished |

Research lesson in one line: premium is restraint + solid weight + negative space
treated as carefully as positive form, and a cloud is only ownable when a second
idea is done to it (strata, letterform, carving, arrow) — see `ROUND2-RESEARCH.md`.

## The four round-1 directions (rejected — comparison only)

## Research (web, 2026-11-27)

- **Dropbox** — an open box of five diamonds: a *container*, not a cloud.
  Owns its shape; survives at 16 px as a contour.
- **Google Drive** — a folded triangle / delta. One shape, one story
  (Docs/Sheets/Slides), no literal cloud.
- **MEGA** — a geometric "M" from two overlapping bars. Pure geometry, no
  pictogram, unmistakable at favicon size.
- **Proton Drive** — a core with an orbital ring. One strong metaphor, two
  strokes, Swiss-minimal.
- **Internxt** — restraint as identity: a single-colour dark mark.
- **iCloud / OneDrive** — literal clouds, affordable only because they are
  platform-embedded. A standalone product that draws a cloud reads as a
  stock icon, not a brand. (Same conclusion as round 2's research in
  `HCLOUD-LOGO-THUMBNAILS-RESEARCH.md` §1.)

Lesson, again: one unique ownable shape, readable at 16–22 px in
monochrome, one strong metaphor — not a cloud, not a tile.

## The four directions

| # | Name | What it is | What it evokes |
|---|------|-----------|----------------|
| 01 | The Orbit | Open ink ring with a pine dot riding the gap at the top | Sync as a continuous loop — always moving, never finished |
| 02 | The Fold | A sheet with its corner folded down; the fold is pine, two text lines | The file itself — the most literal of the four |
| 03 | The H | Two ink pillars joined by one pine crossbar | The initial as the mark; works as a bare silhouette with no colour |
| 04 | The Vault | An arch doorway on a baseline, pine keyhole at its centre | Storage as safekeeping — warm, architectural |

## Files

Per option: `logo.svg` (transparent, ink + pine via `var(--hc-ink)` /
`var(--hc-accent-strong)` with light-theme fallbacks, so it adapts to the
app theme when inlined), `favicon-32.svg` (ink tile, paper mark, bright
pine — the same convention as the live `public/favicon.svg`), and
`favicon-16.svg` (a heavier, simplified 16 px cut: thicker strokes, fine
detail dropped — the correct icon-design practice for optical sizes, not a
downscale).

No PNG favicons are shipped as deliverables: the site's favicon is already an
SVG (`public/favicon.svg`, referenced by `manifest.json`), so SVG favicon files
match house practice. PNGs can be exported from these SVGs at deploy time if a
platform ever needs them (verified: `sharp` in the repo's node_modules renders
them; round-2 marks were visually checked at logo size, favicon-32, and true
16 px). The "rising stack" comparison in the preview page is still live until a
winner is picked.

## Deliberately not done

- No change to `Brand.tsx`, `public/favicon.svg`, or any test that pins the
  rising stack (`brand.render.test.ts`, `designIdentity.test.ts`).
- No fifth "safe" option that is the rising stack with a tweak — he rejected
  the idea, not the execution.
