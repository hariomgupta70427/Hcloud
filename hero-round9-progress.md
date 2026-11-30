# Hero round 9 — DIAGNOSIS (read-only, no source edits)

Agent: round-9 coordinator. Started 29 Nov ~23:05 IST. Rule: read-only
diagnosis, NO source edits, NO verify/vitest runs, NO deploy, NO git
mutation, NO .env reads. Landing files only. Checkpoints appended per
finished step; a runtime kill must lose nothing.

## The live verdict being diagnosed (parent browser check 22:45–22:50 IST,
Env 2, deployment 4c887389, viewport 1919×998, signed out, 3 s stops)

- 1.6 pages (scrollY ≈1597): gap 102px — canvas/amber bottom y=861,
  pale band y=862, facts bar top y=964.
- 1.7 pages (scrollY ≈1697): gap 203px — canvas bottom y=660, band
  y=661, facts top y=864.
- 1.9 pages (scrollY ≈1896): gap 403px — canvas bottom y=260, band
  y=261, facts top y=664.
- No shrinkage after a further 3s wait at 1.6. Band RGB 250,248,245
  (warm paper); facts bar pure white 255,255,255.
- Round-8 (a) fix (setSize updateStyle=false) is DISPROVEN live: the
  band is essentially unchanged from the previous deploy (was
  ~80/205/435, now 102/203/403).

## Fingerprint derived from the live numbers (checked, not assumed)

- Facts top = 2560 − scrollY exactly (964/864/664 vs 963/863/664,
  ≤1px): the section + proof layout is exactly as modelled (nav 65px
  in flow + section 2495px = 250vh). The section moves at 1×.
- Amber bottom = 4071 − 2.01×scrollY (861/660/260, residuals ≤1px):
  the visual chain rises at ~2× scroll, onset where it crosses 998 at
  scrollY ≈1529 (p ≈ 0.98 — just BEFORE pin release at scrollY 1562).
- Equivalent form: the gap between the amber bottom and the section
  bottom (facts top) = scrollY − ~1494, growing at exactly 1× scroll
  from scrollY ≈1494 (≈ the pin duration 1497px).
- So the visual chain moves at 1× RELATIVE TO THE SECTION from
  scrollY ≈1494 onward, on top of the section's own 1× scroll — two
  independent 1× motions summing to 2×. Any candidate mechanism must
  supply the second 1× motion, starting ~1494, still growing past
  pin release (rate stays 2.01× between 1697 and 1896, so it does NOT
  saturate at p=1).

## Verified in the deployed live bundles (29 Nov ~23:15 IST)

- Production serves round-8 code: index.html carries the round-8 (e)
  theme boot script; LandingPage-BoPVg8CW.js (238,541 B) +
  VaultScene-Df1KuqwQ.js (544,525 B) fetched from hcloud.pages.dev.
- The round-8 (a) fix IS in the deployed VaultScene chunk, both call
  sites: `r.setSize(t.clientWidth||640,t.clientHeight||420,!1)` (mount)
  and `r.setSize(re,J,!1)` (onResize). The fix is live and the band
  persists → definitively not the mechanism. Do not revisit setSize.
- `videos-2026` present in the deployed VaultScene chunk → round-8 (c)
  is live too. No `rise` / `SCROLL_RISE` / `.rise` in any deployed
  bundle → the round-8 rise removal reached production.

## (1) What moves at 2× — code audit (all landing files read)

- Hero.tsx: the visual chain carries NO scroll-linked transform. Only
  the copy (copyY −56px, opacity, saturates p=0.35), the hint and the
  strip (opacity only) are Motion-driven. The visual's motion.divs are
  entrance-only (y:16→0 once at mount). `pinned` is state, not motion.
- VaultScene loop: `scrollP` is clamped `Math.min(1, Math.max(0,
  scrollProgressRef.current))`; the host-rect fallback is also clamped.
  Motion 14.14.0's useScroll clamps progress to [0,1] at the library
  level (motion.dev.js: `axis.progress = clamp(0, 1, ...)` and
  `axisInfo.progress = clamp(0, 1, offsetsToProgress(...))`), so the
  ref itself saturates at 1.
- vaultRitualState(p) clamps q to [0,1] internally and EVERY output
  saturates by p=0.92: dolly 7.8, cameraY 2.0, lookY 1.5, scale 1.12,
  turn 0.15. The camera is PROVABLY static for scrollY ≥ ~1442. The
  round-8 claim "camera is static past p=1" VERIFIES against the code.
- `group.position` is X-only (vaultFrameOffsetX, 0 for p≥0.35); there
  is NO `group.position.y` assignment anywhere in VaultScene.tsx.
  `scroll.rise` was NEVER applied (no assignment existed) and is now
  fully removed from the tree AND the deployed bundles — the removal
  DID reach the applied path (there was none). The band being unchanged
  after the removal is consistent: rise was never the mechanism, and
  no second rise-like path survives (grep over landing files + deployed
  bundles: only prose mentions of "rises").
- Lenis (LandingPage.tsx): default config, `smoothWheel: true`, NO
  wrapper — it scrolls the window natively, no transform on content.
  It cannot supply the second 1× motion.
- Idle/time motion (sway fades to 0 by p=0.92, particles rotate
  0.02 rad/s, assemble settles by t=1.2s) is time-driven, not
  scroll-driven, and the band is STABLE across a 3s wait — time is
  ruled out.
- CONCLUSION OF THE AUDIT: no React/Motion/three value in the tree
  grows linearly with scrollY past p=1, and nothing in the code
  translates the visual chain. The second 1× motion has NO source in
  the application code. It must come from the BROWSER's handling of
  the sticky pin / composited WebGL canvas layer in the live
  environment (see §Rig gap + probe20 below).

## (2) Inside the canvas vs below it — decided by elimination + colour

- The renderer is created with `alpha: true` (default clear alpha 0):
  a transparent canvas region shows the page background (paper
  250,248,245) through it — so the band's paper colour is consistent
  with BOTH hypotheses and cannot decide between them.
- In-canvas is IMPOSSIBLE with the scene as built: the camera is
  static past p=0.92, the floor (12×10, front edge z=6.5, ~4 units
  behind the camera) covers the canvas bottom at p=1 by round-8 ray
  math (bottom-centre ray hits the floor at z≈−1.03, bottom-left
  corner at (−2.37, 0, −1.02), both well inside the floor), and the
  canvas bitmap is always stretched to the element's CSS box, so a
  short drawing buffer still paints to the element bottom. A static
  scene + full-height canvas CANNOT leave a 102–403px transparent
  strip at the canvas bottom. Even a stopped RAF loop cannot do it
  (a frozen canvas keeps its last full-amber frame).
- Colour check: in LIGHT theme (the verdict's theme — paper band,
  white facts) the floor is cream 0xefeae2 (239,234,226), 11 levels
  darker than the paper band (250,248,245). The band is exactly paper
  across its full 102–403px height — the cream floor is NOT visible
  in the band region. The canvas element really does end where the
  amber ends.
- VERDICT (pending probe20's live element boxes for the final
  confirmation): the band is BELOW the canvas element — the canvas
  (with the visual chain) has vacated upward at 2×, exposing the
  section/page background below it. The fix must therefore be in the
  DOM/layout/compositing of the visual chain, NOT in the scene.

## (3) Why the rig misses it — the gap, so far

- The rig's frozen dist-r8 is ROUND-7 code (pre-round-8 implementation);
  live 4c887389 is round-8 code. BUT the band existed on round-7 live
  too (80/205/435 on 669f87f9) while the rig measured round-7 code as
  a 1px DOM band — so the code version alone cannot be the gap.
- Remaining environmental differences: headless Chromium
  (headless=new) + SwiftShader software compositing vs the parent's
  headed/real-GPU browser; CDP wheel events vs a real wheel/trackpad;
  CDP getBoundingClientRect vs the parent's screenshots. The prime
  suspect is the COMPOSITOR's handling of the sticky inner + the
  accelerated WebGL canvas layer during scroll on a real GPU — the
  rig's software compositor rasterises synchronously and keeps the
  canvas glued to the inner, while the live compositor lets the
  canvas layer drift (see probe20 — if the rig reproduces the DOM
  gap on the LIVE deploy, the gap is NOT headless-vs-headed and the
  earlier miss was the frozen-dist code version after all).

## Probe20 — LIVE deploy chain measurement (running)

- probe20-live.mjs (adapted from probe19.mjs: same chain expr +
  timeouts, no screenshots) + probe20-live-driver.sh in
  ~/workspace/hero-rig/. Opens https://hcloud.pages.dev (round-8
  code, verified above) in full Chromium headless=new, fresh profile,
  1919×998, wheel-scrolls to the parent's exact settled positions
  1597 / 1697 / 1896, 3s settle, reads the full element chain
  (section/inner/visual/motion/enter/scene/canvas + proof) to
  probe20-live-chain.jsonl.
- Decisive question: does the rig's canvas bottom on LIVE sit at
  ~861/660/260 (DOM gap reproduced → the rig CAN see it on round-8
  code, and the earlier miss was the frozen-dist code version) or at
  963/863/664 (DOM band 1px → the gap is a headed/real-GPU
  compositor behaviour the rig cannot reproduce, and the fix must be
  verified live only)?

## Probe20 — LIVE deploy chain measurement (BLOCKED by sandbox TLS)

- probe20-live (full Chromium, https://hcloud.pages.dev): the page never
  loaded — Chrome's TLS handshake to Pages fails repeatedly
  (net_error -107, SSL error code 1; 24 handshake failures in the log)
  EVEN with --ignore-certificate-errors (that flag only bypasses cert
  validation, not a handshake failure). All reads null, scrollY stuck
  at 0, 2 page targets (the failed tab + the /json/new fallback).
  The sandbox intercepts TLS with something Chrome rejects; curl works
  (its TLS succeeds). A live-deploy rig probe is IMPOSSIBLE from this
  VM. This is a rig-environment limitation, not a product finding.
- The deployed bundles were still verified directly (curl): round-8
  code live, setSize(...,!1) at both call sites, no `rise` anywhere.

## Probe20-local — round-8 code, frozen dist, rig (DONE 29 Nov ~23:50 IST)

- Frozen ~/workspace/hero-rig/dist-r9/ = a copy of the tree's dist/
  (LandingPage 238,541 B + VaultScene 544,525 B — byte-identical sizes
  to live; "videos-2026" present). Frozen because the tree's dist/ was
  REBUILT between two listings (chunk hashes BOVSLbM2→DxX8e_Ra) by the
  parallel Windows round-3 track — never probe the live tree dist.
  Served on :8932 (python http.server; :8931 was dead). Full Chromium
  headless=new, fresh profile, 1919×998, wheel-scroll, 3s settle.
- Results (probe20-local-chain.jsonl) — the DOM is EXACTLY as modelled
  on round-8 code:

  | settled scrollY | inner bottom | visual bottom | canvas bottom | proof top | DOM band |
  |---|---|---|---|---|---|
  | 0 | 1063 | 1063 | 1063 | 2560 | 1497 (pin range) |
  | 1560 | 998 | 998 | 998 | 1000 | 2 |
  | 1680 | 879 | 879 | 879 | 880 | 1 |
  | 1920 | 639 | 639 | 639 | 640 | 1 |

  Every link (inner/visual/motion/enter/scene/canvas) is 998 tall and
  bottoms align exactly; visual offsetParent = inner, offsetTop 0;
  canvas offsetParent = visual, offsetTop 0, transform none; visual
  computed transform = matrix(1,0,0,1,-959.5,0) (the translateX(-50%),
  constant at all scrolls); section overflowX = clip, inner position
  = sticky. Canvas style height EMPTY (round-8 fix in effect), buffer
  998. (Wheel targets 1597/1697/1896 settled at 1560/1680/1920 —
  Lenis batching; the model predicts canvas bottom = 2560−scrollY and
  it matches to 1px at all three, so the comparison with live is valid.)
- CONCLUSION: the rig does NOT reproduce the band on round-8 code
  either. The DOM is provably correct in the rig on the exact deployed
  code. The gap is environmental: headless Chromium + SwiftShader
  software compositing keeps the canvas glued to its DOM box; the
  live (headed/real-GPU) browser displaces the canvas layer upward by
  (scrollY − ~1529). The code version is NOT the gap (band exists on
  round-7 live too, rig shows 1px on round-7 AND round-8 code).

## (1) FINAL — what moves at 2× (exhaustive elimination)

- NO application value moves the visual chain: no scroll-linked
  transform on the visual chain (Hero.tsx/CSS grep — only copyY −56px,
  hint/strip opacity, entrance y:16, poster drift ±6px); the camera is
  PROVABLY static past p=0.92 (vaultRitualState clamps q and every
  output saturates: dolly 7.8, cameraY 2.0, lookY 1.5, scale 1.12,
  turn 0.15; Motion 14.14.0 clamps scrollYProgress to [0,1] at the
  library level — motion.dev.js:17484, 17625 — and the loop clamps
  again); no group.position.y exists anywhere; `scroll.rise` was NEVER
  applied and is fully gone from tree + deployed bundles (the removal
  reached the only path — there was none); Lenis scrolls the window
  natively (no wrapper, no transform); no scroll listeners anywhere
  (reveal.tsx/LandingNav/App.tsx grep); time-based motion is ruled out
  by the band's stability across a 3s+3s wait (sway fades to 0 by
  p=0.92, assemble settles by t=1.2s).
- The nav is sticky top:0, 64px + 1px border = the 65px in-flow offset
  (facts-top fit). `.landing` is static, no transform/overflow. The
  section is 250vh (facts top pins it), the inner sticky top:0 100vh.
- The colour argument for (2) was re-checked against three.js
  lighting: in light mode the floor (0xefeae2) renders warm-grey
  ~(188,184,176) away from the pool and warm amber near it (ambient
  0.9 + sun 1.2 with the Lambertian /π, plus the amber point light) —
  NOT paper (250,248,245) and NOT white (255,255,255). The band is
  uniformly exact paper across 102–403px, so it is NOT the floor.
  The canvas element really does end where the amber ends.
- MECHANISM (stated plainly — the application code contributes
  NOTHING): in the live browser only, the canvas layer is displaced
  upward from its DOM box by (scrollY − ~1529) px, starting just
  before pin release (scrollY ≈1529, p ≈0.98) and growing at 1×
  scroll past release, on top of the section's own 1× scroll — hence
  the 2× rise in viewport coords. It is a browser-compositor
  behaviour of the sticky-inner → transformed-visual → WebGL-canvas
  layer chain in the live (headed/real-GPU) environment, which the
  rig's SwiftShader software compositor does not exhibit. The exact
  impl-thread value cannot be read from outside the live browser.
  What is PROVEN is the negative: no value, transform, camera motion
  or layout rule in the shipped code produces it.

## (2) FINAL — below the canvas (not inside it)

- In-canvas is impossible: the scene is static past p=0.92, the floor
  covers the canvas bottom by ray math, the canvas bitmap always
  stretches to the element box (a short buffer still paints to the
  bottom), and a stopped RAF loop keeps its last full-amber frame.
  The band is exactly paper (not the cream floor, which would render
  warm-grey/amber) across its full height. The canvas element has
  vacated upward; the band is the section/page background below it.
- The fix must therefore be in the DOM/layout/compositing of the
  visual chain, NOT in the scene, the camera, the floor, or setSize.

## PRECISE FIX (for a separate implementation step — NOT done here)

- File: src/index.css, rule `.landing-hero[data-pinned="true"]
  .landing-hero-visual`.
- Change: remove the ONLY transform on the visual chain —
  `left: 50%; width: 100vw; transform: translateX(-50%)` — and centre
  the full-viewport breakout WITHOUT a transform:
  `left: 50%; right: 50%; margin-left: -50vw; margin-right: -50vw`
  (keeping `position: absolute; inset: 0` for the vertical, so the
  visual stays 998 tall, full-viewport wide, centred on the inner).
  This removes the nested composited-layer boundary (sticky inner →
  TRANSFORMED visual → WebGL canvas) that the live compositor is
  mishandling, leaving a plain absolutely-positioned box in the sticky
  inner — the exact configuration the rig verifies as correct (1px
  band at every settled position). Geometry-preserving: same visual
  box, same canvas/poster sizing; the strip is a sibling (fixed) and
  the copy is a sibling, so neither is affected; the shell rules
  (justify-items) are unaffected.
- Honest status of this fix: it is a STRUCTURAL hypothesis, not a
  proven mechanism — the transform is the only composited-layer
  boundary on the chain, but a constant horizontal transform cannot
  by itself explain a vertical drift starting at ~1529 (a
  double-applied sticky offset would grow from scrollY 65, and the
  doorway is correctly framed at 0.7–1.4 pages). It is the minimal,
  testable change targeting the one structural difference between the
  visual chain and a plain sticky child. If the live settled-band
  measurement still shows a gap after it, do NOT guess again — run
  the live chain measurement first (below).
- Acceptance (live, Env 2, deployment after the fix, 1919×998,
  signed out, 3s stops): settled-band measurement at 1.6/1.7/1.9
  pages must be ~1px (canvas bottom = facts top, as in the rig) AND
  the round-8 regressions must still pass (doorway 1817–1848px,
  first-paint poster door ~553px, stack labels, strip at the 03 flip,
  dial 00→20→56→61). Rig gate before deploy: visual computed
  transform = none, visual/canvas bottoms = inner bottom at settled
  1597/1697/1896 (probe20-local re-run).
- Decisive live measurement if the band persists (run the probe20
  chain expr in Env 2 at settled 1597/1697/1896): inner bottom,
  visual bottom, motion/enter/scene bottoms, canvas bottom + computed
  transform per link, canvas offsetTop/offsetParent. Whichever link
  FIRST deviates from the inner bottom is where the displacement
  enters — that, not another blind fix, is the next step.

## Open / still unproven until the live check

- Whether removing the visual's transform removes the drift (only
  the live settled-band measurement can say — the rig cannot
  reproduce the drift on any code version).
- The exact impl-thread compositor value behind the displacement
  (unreadable from outside the live browser).
- Nothing else in this diagnosis is open: (b) first paint, (c) stack,
  (d) strip and the regressions all PASSED live and were not reopened.


## IMPLEMENTATION (agent, 29 Nov ~23:56 IST)

- Failing-first test written BEFORE the fix: src/test/heroRound9.test.ts
  (5 tests). Failed 3/5 as required (no-transform, margin-centring,
  no-transform-in-any-visual-rule); the vertical-geometry and
  margin-geometry-math tests passed on the old code (they pin
  invariants, not the change).
- THE FIX (src/index.css, `.landing-hero[data-pinned="true"]
  .landing-hero-visual`): `left: 50%; width: 100vw; transform:
  translateX(-50%)` → `left: 50%; right: 50%; margin-left: -50vw;
  margin-right: -50vw` (position:absolute, inset:0, min-height:0,
  z-index:0 unchanged). A round-9 comment on the rule records WHY
  (the transform was the only transform on the visual chain; do not
  put one back — heroRound9.test.ts pins it).
- After the fix: 5/5 round-9 tests PASS.
- Baseline: 1770/1770 in 111 files (parent brief + MEMORY.md round-3
  note). Expected after this change: 1775/1775 in 112 files (full
  suite run pending — a parent verify was running concurrently when
  the baseline count was started).

## RIG GATE (probe20-local re-run, round-9 frozen dist, 29 Nov ~18:00 IST)

- Frozen ~/workspace/hero-rig/dist-r9/ = fresh copy of the tree's
  dist/ AFTER the fix (LandingPage-C5IlUXZJ.js, VaultScene-DAwuP7FE.js;
  dist CSS: translateX(-50%) GONE from all chunks, margin-left:-50vw
  present once). The :8932 server had died (runtime restart) — restarted
  from dist-r9. probe20-local-driver.sh re-run on the frozen dist.
- NOTE: probe20-local-chain.jsonl APPENDS — it holds the round-8 run
  (visual transform matrix(1,0,0,1,-959.5,0)) followed by this run.
  The SECOND set is round 9:
  | settled scrollY | visual transform | visual bottom | canvas bottom | inner bottom | DOM band |
  |---|---|---|---|---|---|
  | 0 | none | 1063 | 1063 | 1063 | 1497 (pin range) |
  | 1560 | none | 998 | 998 | 998 | 2 |
  | 1680 | none | 879 | 879 | 879 | 1 |
  | 1800 | none | 759 | 759 | 759 | 1 |
  Visual/canvas bottoms = inner bottom at every settled position;
  motion/enter transforms none; canvas offsetParent = visual,
  offsetTop 0; visual offsetParent = inner, offsetTop 0.
- RIG GATE: PASS. The transform is gone and the geometry is exactly
  as modelled. The rig CANNOT prove the band is gone live (it never
  reproduced the drift on any code version — SwiftShader keeps the
  canvas glued). The live settled-band measurement is the verdict.

## REGRESSION FOUND + FIXED (full suite, 29 Nov ~18:03 IST)

- Full suite after the fix: 1774/1775 — ONE failure, and it was real:
  landing-hero.test.tsx, "the visual goes full-bleed on the pinned
  desktop hero", asserted `width: 100vw` in the pinned visual rule —
  the OLD centring mechanism my fix deliberately removed.
- Resolution: the assertion was updated to the NEW mechanism (same
  intent — the visual IS the viewport): position:absolute +
  left:50% + right:50% + margin-left/right:-50vw, plus pins that the
  rule carries NO transform and NO width. This is a mechanism update
  to a test that pinned the exact lines the prescribed fix removes,
  not a weakening: the intent (full-viewport box) is now pinned
  geometrically (heroRound9.test.ts, two viewports) AND in the rig.
  The ^ anchor on the extraction matters — the shell override
  contains the same selector substring but only sets justify-items.
- After the update: full suite 1775/1775 in 112 files (baseline
  1770/1770 in 111; delta +5 tests, the new heroRound9 file).
  `npm run verify` run pending at the time of this checkpoint.

## VERIFICATION (29 Nov ~18:10 IST)

- `npm run verify`: PASS (8 executed steps).
- Full vitest: 1775/1775 in 112 files (baseline 1770/1770 in 111;
  delta +5 = the new heroRound9.test.ts file).
- dist/ rebuilt with the fix (LandingPage-C5IlUXZJ.js,
  VaultScene-DAwuP7FE.js; bundle-secret check OK). dist NOT
  deployed by this agent — the parent deploys + browser-checks live.
- NO other files touched: index.css (rule + comment),
  src/test/heroRound9.test.ts (new), src/test/landing-hero.test.tsx
  (one assertion updated to the new mechanism — see regression
  note above). No Windows/Tauri/Worker/share/auth/Brand changes.
