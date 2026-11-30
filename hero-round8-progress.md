# Hero round 8 — diagnosis + plan (READ-ONLY phase)

Agent: round-8 coordinator. Started 29 Nov ~19:05 IST. Rule: diagnosis first,
NO source edits until the parent's go-ahead (Windows round-2 build comes first).
Landing files only. Checkpoints appended per finished step; a runtime kill
must lose nothing.

## Baseline (29 Nov ~19:05 IST)

- Tree landing code = round-7 code: `src/components/landing/*` mtimes all
  round-7 (Hero 04:55 UTC, HeroPoster 10:06, VaultScene 10:12, vaultRitual
  11:16 UTC 29 Nov). No landing source changed since round 7.
- dist/ was rebuilt TWICE after round 7's build (11:34 UTC): 13:22 UTC
  (LandingPage-DgN8A2KO.js / VaultScene-BbNyxlGa.js) and 13:46 UTC
  (LandingPage-DzOFOYtz.js / VaultScene-C5FFdF-5.js) — both 238,401 B /
  543,968 B, byte-identical sizes to round 7's build, round-7 markers present
  (`photos-2026.zip`, `defaultTheme:"dark"` in the index chunk). The rebuilds
  are the parent's `npm run verify` runs (verify rebuilds dist); landing code
  is unchanged, only chunk hashes moved.
- Rig: headless-shell Chromium 158 (ms-playwright cache) via raw CDP on
  :9222, server on :8931. `~/workspace/hero-rig/probe15.mjs` /
  `probe15-driver.sh` (round 8), `probe16.mjs` / `probe16-driver.sh`
  (clean re-runs), `door-project.mjs`, `mote-project.mjs`,
  `label-occlusion.mjs`. Shots in `shots6/`.

## (b) FIRST PAINT — measured, mechanism found

- Slow-network probe (probe15 `fp`: 400 ms latency, 50 KB/s, cold cache,
  fresh profile): poster absent at +100/+500/+1000 ms (page black/empty —
  the entry chunk itself had not arrived), poster present at +2000 ms
  (x=1005.5, w=760, h=498.8), canvas STILL absent at +4000 ms (the 544 KB
  VaultScene chunk needs ~11 s at 50 KB/s). So on a slow connection the
  poster's window is ~2 s → ~11 s+, not ~300–500 ms as on localhost.
- Poster door, measured in the live page (SVG rect): the outer-ring circle's
  axis-aligned bbox is 453 px — that is a MEASUREMENT ARTIFACT (the bbox of
  the -14°-rotated square around the circle: 374 × 1.212). The TRUE door
  diameter is 374 px at 760 px poster width (315 units in a 640 viewBox).
  The parent's "~350 px" eyeball was essentially right.
- 3D door at rest, projected with the app's own constants (FOV 38°,
  camera (0,3.4,10), lookAt (0,1.0,0), frameOffsetX 3.178): 529 px wide,
  x 1152–1681, y 114–638, centre (1416, 376). `door-project.mjs`.
- Poster door centre (true circle centre, hinge-rotated): ~(1378, 523).
  Handover jump: door grows 374 → 529 px (+155) AND rises ~147 px.
  Round 7 scaled the wrong variable twice over: the door is 374 px inside
  a 760 px poster, but the 3D door it stands in for is 529 px and sits
  higher. To match, the poster door needs ~446 units in the 640 viewBox
  (70% of poster width, vs 49% now) AND to sit higher in the composition.
  A 446-unit door centred at (320,215) would span viewBox y −8..438 —
  it does not fit the 640×420 viewBox: the viewBox/composition must change
  with it (door bleeding off the poster's top, or a taller viewBox).
- The fp-2000 frame (read directly) confirms the reading: a flat 2D ship's
  wheel, white face, grey ring, green bolts, small file cards at its foot —
  an illustration, not a vault. No dial numbers, no amber, no frame/wall.
- FIX DIRECTION (for the implementation phase): recompose HeroPoster so the
  door reads as the large 3D vault — door ~446 units, raised toward the 3D
  door's screen position, composition rebalanced (clouds/cards moved out of
  the way). Alternative: full-bleed poster (SVG sized to the visual, door at
  the exact 3D screen geometry) — best match, bigger change. Hiding the
  poster / waiting for the 3D frame does NOT fix the slow-network case
  (the frame is 10+ s away there). Test-first: unit tests on the poster
  geometry (door displayed px + centre vs the projected 3D door) + rig
  first-paint captures under throttling.

## (c) STACK — mechanism PROVEN by raycast (no screenshot needed)

- `label-occlusion.mjs`: builds the stack exactly as VaultScene.tsx does,
  camera at the p=0.85 pose (dollyT≈1, cam (0,2.00,2.20), lookAt y 1.5,
  turn 0.113, scale 1.12), raycasts camera → sample grids on each label
  plane, occluders = all stack cards + folded door disc:
  - label-tall "photos-2026.zip": glyph 32/32 visible (100%), name 0/32 (0%), sub 0/32 (0%)
  - label-folder "Invoices": glyph 16/32 (50%), name 0/32 (0%), sub 0/32 (0%)
  - label-slab "HCloud backup — 2026": glyph/name/sub 100% visible
  - slab-stone front face: NO label plane exists — blank by construction
- This is EXACTLY the verdict: back cards show outline icons only, no file
  names or text; only the front card is labelled; the tan block below the
  front card is blank. Mechanism: the front slab-ink (z −0.70, y 0.5–0.9)
  occludes the LOWER (text) part of the back cards' label planes at close
  range; the glyphs sit high enough to peek above it (folder glyph half
  occluded: its lower half is below the slab top).
- FIX DIRECTION: move the text to the TOP of the portrait label textures
  (name/sub above the glyph, or glyph below text) and/or raise the label
  planes on the tall card + folder so the text clears the slab-ink top
  (y≈0.9 in stack space) at p 0.85–0.92; add a label to slab-stone's front
  face (needs a 4th name — the three names are round-7 inventions, verify
  the assignment: tall=photos-2026.zip, folder=Invoices, ink slab=HCloud
  backup — 2026; stone slab gets the remaining/4th name). Test-first: extend
  the raycast into a unit test (label text zones visible at p 0.85/0.92) +
  the existing label tests. Rendered-frame acceptance still needs a real
  browser (rig scrolled-WebGL captures hang — see below).

## (d) STRIP — lag measured: the PROGRESS SOURCE lags, not the fill

- probe15 `strip` (scrollY settled 713, light): <li> rects dial
  x407.5 w93.2 / bolts x516.7 w78.9 / open x611.6 w70.6 / inside x698.2 w87.2;
  olX 407.5, olW 377.9. Stops = [0.247, 0.498, 0.727] — identical to round
  7 probe12's [0.246, 0.497, 0.728]. Active chapter: BOLTS (02), readout 61,
  ruleW 165 px (fill ends at olX+165 = 572.5, inside 02's span 516.7–595.6).
- True progress at scrollY 713: p = (713−65)/1497 = 0.433 (section 250vh,
  viewport 998, nav ~65 px in flow; Motion range 1497 px, p=1 at scrollY
  ~1562 — matches round 6's measured ~1564). At p=0.433 the chapter MUST
  be OPEN (03, boundary 0.4) and the fill MUST be ~207 px
  (ritualRuleFill with the sqrt ease: 0.498+0.229×√0.11). Measured: chapter
  bolts, fill 165 px — both consistent with p≈0.37. THE WHOLE STRIP LAGS
  THE TRUE SCROLL BY ~0.06 in p (~90 px of scroll, ~0.09 pages).
- The sqrt ease is NOT the problem: the fill matches the keyframe math for
  the p the strip thinks it is at (at p=0.37 the fill should be ~173 px,
  measured 165 px — within settle noise). Round 7 fixed the mapping; the
  remaining lag is in the progress SOURCE (Motion useScroll) or in the
  React state update path — the strip reads a stale progress value after
  the scroll has settled (my settle wait was ≥750 ms of stable scrollY).
- Note the 16 px flex gap between chapters: the fill's span [stops[i-1],
  stops[i]] includes the gap, so even a correct fill spends its first
  ~16 px crossing empty gap after activation — a secondary contributor to
  the "fill still under 02" reading right at activation.
- FIX DIRECTION (pending probe16 sweep): characterise the lag curve first
  (strip-p vs true-p at settled scrollYs 0–1562 + a 3 s convergence check
  at 699). If the lag is a constant ~0.06p offset that never converges,
  the fix is to drive chapter+fill from a directly measured scroll
  position (window scroll listener computing p from the section rect)
  instead of Motion's useScroll — or find why useScroll trails (Lenis RAF
  vs Motion frameloop ordering is the prime suspect). If it converges
  after ~1–2 s, the fix is a settle/refresh (re-emit the fill after the
  scroll settles). Also key the fill to the chapters' LEFT edges (or the
  label text starts) so the gap does not eat the early fill. Test-first:
  a test asserting chapter+fill at settled scroll positions (needs a
  scroll-position-driven test harness, not just the pure ritualRuleFill
  unit test — the pure function is already correct).

## (e) DARK DEFAULT — code is CORRECT for a fresh visitor; verdict is a stored choice

- probe15 `fp` (TRUE fresh profile, cold cache, throttled): at +2000/+4000
  ms htmlClass="dark", theme button "Theme: Dark — switch to System",
  bodyBg rgb(19,18,16) — dark first paint, dark default WORKS. The fp-100
  frame is black/empty (entry chunk not arrived) — NO light flash before
  React mounts on a fresh profile.
- probe15 `theme` (light result) is INVALID — rig artifact, see "Rig
  lessons" below: it drove the fp Chrome's page, which had 'light' stored
  by the stack probe's setThemeLight. Disregard its light reading.
- The verdict's "first load LIGHT + Theme: System" therefore means Env 2
  had a STORED 'system' choice in localStorage (stored choices win over
  the default by design — ThemeProvider state init reads localStorage
  first). Env 2 cycled the theme during earlier checks and was left on
  'system'; on a light OS, system = light. The App.tsx defaultTheme="dark"
  IS in the deployed build (dist grep confirms).
- Remaining real defect (minor): ThemeProvider's `resolvedTheme` initial
  state is 'light' and the class is added by an effect after mount, so a
  returning visitor with a stored 'dark' choice (or the dark default) can
  flash light for 1–2 frames before the effect runs; and Hero's
  `key={resolvedTheme}` remounts the whole hero (entrance replays) when the
  effect flips resolvedTheme light→dark on first load. FIX DIRECTION: an
  inline boot script in index.html that reads localStorage/default and sets
  the `dark`/`light` class BEFORE first paint (the standard theme-flash
  prevention), and/or initialise resolvedTheme from the same stored/default
  value instead of hardcoded 'light'. Do NOT change the cycle
  (Light→Dark→System) — it works. Re-verify with a clean fresh profile
  (probe16 `theme` re-run) + a stored-'system' repro.
- NOTE: the parent's re-check must use a CLEARED profile (or a fresh
  browser) to see the dark default — Env 2's stored 'system' will keep
  winning until cleared. That is by design, not a bug, but the parent
  should know.

## (f) DOTS at 0.7–0.8 pages — same motes, pre-fade

- `mote-project.mjs`: at p≈0.45 (scrollY ~700–800) the 28 motes project to
  screen with 4–5 in the lower-half floor region — (623,559), (1204,539),
  (404,592), (1072,511), plus (603,475) just above the cutoff — each ~6.5 px
  at 10 units, colour 0x57534e dark grey. That is "a few tiny dark dots on
  the grey floor" exactly. The round-7 fade starts at p=0.55; at p 0.40–0.47
  the motes are at FULL opacity 0.55 — same mechanism as the 1.2–1.5 specks,
  earlier in the scroll, before the fade.
- FIX DIRECTION: fade the motes earlier (start the vaultLayerFade at
  p≈0.30–0.35 instead of 0.55, or fade only the LOW motes (y<1.2, the ones
  that read as dirt on the floor) earlier) — or shrink them. Keep some
  atmosphere at rest (the fade must not kill the dust at p=0 entirely
  unless the parent wants it gone). Test-first: extend the vaultLayerFade
  tests with the new start point. Pixel confirmation pending probe16
  `stack2` (dots capture).

## (a) EXIT BAND — STILL UNREPRODUCED in the rig (probe15 run invalid)

- Code model says the DOM gap MUST be 0 after pin release: section
  250vh, inner sticky top:0 height 100vh, canvas absolute inset:0 of the
  inner (full-viewport), proof strip `margin: 0 auto; padding: 0 24px 40px`
  (no top margin) directly after the section; after release the inner's
  bottom = section's bottom = proof top, all moving 1:1 with scroll.
  Round 6's floor fix (12×10 floor, front edge z=6.5, ~4 units behind the
  camera at p=1) also cannot explain a band that GROWS 80→435 px while the
  camera is static (p=1 from scrollY ~1562) — a static in-canvas gap would
  be constant, and the verdict's band is not even monotonic (435→400).
- Round 7's rect evidence (1 px constant gap at 1597/1697/1796) is now
  SUSPECT: those probes used window.scrollTo, which Lenis fights (its RAF
  re-asserts its own animatedScroll) — the strip froze at the 470 reading
  in probe12 for the same reason. The rects were likely measured while
  Lenis was pulling the scroll back, i.e. at the WRONG scroll positions.
- probe15 `exit` produced NO usable data (all rects null, scrollY stuck
  at 0) — rig failure, see "Rig lessons": it drove the wrong Chrome
  (port conflict) during the 13:46 dist rebuild.
- NEW probe for this round (probe15, wheel-driven): real CDP wheel events
  (Input.dispatchMouseEvent mouseWheel) drive Lenis coherently; settle
  detection polls scrollY until stable. probe16 `exit` re-runs this
  against the FROZEN dist with a verified single Chrome. If the DOM band
  still measures 0 at settled 1597/1697/1896/2096, the band is either
  inside the canvas (transparent region below the 3D floor — measure the
  floor's lowest painted row from the band screenshots) or a mid-settle /
  real-browser-only effect (Lenis overshoot while the parent screenshots
  mid-animation) — and the plan will say so with the numbers.
- The chapter strip "disappearing after ~1.5 pages" is BY DESIGN (round 5:
  stripOpacity fades 0.92→1 so it never floats over the facts section).
  p=1 at scrollY ~1562 = 1.56 pages. If the parent wants it visible
  through the release, that is a design change, not a defect — flag it,
  do not "fix" it unasked.
- ALSO NOTED (not a band cause, but dead code): `scroll.rise`
  (SCROLL_RISE_MAX 1.2, vaultRitualState) is NEVER applied in VaultScene's
  loop — no `group.position.y` assignment exists. The ritual's "rise" is a
  no-op. Either wire it or remove it; it is not the band (the floor is in
  the group, so a rise would lift the floor WITH the camera target — but
  since it is never applied, it cannot explain anything).

## Rig lessons (round 8, hard-won — for the next round)

- `pkill -x chrome-headless-shell` NEVER matches: the kernel comm is
  truncated to 15 chars ("chrome-headles"). Every probe15 Chrome survived;
  all shared DevTools port 9222; later probes drove the FIRST Chrome's
  page; orphaned SwiftShader GPU processes spun the load to ~34 and are
  the likely cause of the scrolled-WebGL capture hangs. Kill by PID +
  `pkill -f 'chrome-headless-shel[l]'` (bracket trick — self-excluding).
  probe16-driver.sh does this and asserts exactly 1 page target on :9222.
- A fresh profile creates NO page target in chrome-headless-shell until a
  URL is opened: pass the URL on the Chrome command line (and keep the
  /json/new PUT fallback in the probe).
- `npm run verify` rebuilds dist mid-probe (13:46 UTC rebuild during
  probe15) — a mid-load page can 404 chunks. The rig now serves a FROZEN
  copy (`~/workspace/hero-rig/dist-r8/`, byte-identical sizes/markers to
  the live dist) on :8931.
- Scrolled-WebGL `Page.captureScreenshot` hangs: reproduced 3× in probe15
  (stack/strip/dots, 60 s guards) — always with the canvas mounted AND the
  page scrolled; captures at scroll 0 work (fp shots ok). probe16 `stack2`
  tries the FULL Chromium (headless=new) as an alternative compositor path.
  If it also hangs, rendered-frame acceptance for (c)/(f) stays with the
  parent's real-browser check — report it honestly, do not force it.

## Open / still unproven until the parent's real-browser check

- (a) exit band mechanism (probe16 `exit` pending).
- (c) stack labels rendered frame (probe16 `stack2` pending; raycast is
  the mechanism proof, not a rendered frame).
- (f) dots pixel confirmation (probe16 `stack2` pending).
- (e) dark default on a truly fresh profile (probe16 `theme` pending;
  fp run already says dark, the re-run is confirmation + stored-system repro).
- (d) strip lag curve (probe16 `sweep` pending).
- Pre-existing, out of scope for round 8: no error boundary around the
  lazy VaultScene (a failed chunk blanks the whole landing — round 7
  finding, still open).

## Plan (implementation phase — AFTER the parent's go-ahead; test-first)

1. (d) Strip: implement the sweep's verdict. If source-lag: drive
   chapter+fill from a directly measured scroll position (or fix the
   useScroll/Lenis interaction); key the fill to chapter LEFT edges so the
   16 px gap does not eat the early fill. Tests: settled-scroll
   chapter+fill assertions at the 03/04 boundaries (new harness) +
   existing ritualRuleFill tests stay green.
2. (b) Poster: recompose HeroPoster (door ~446 units, raised, composition
   rebalanced). Tests: poster geometry (door displayed px + centre vs the
   projected 3D door at rest) + throttled first-paint rig captures.
3. (c) Stack: portrait label textures — text to the top of the canvas,
   glyph below (or raise the planes); add a label to slab-stone (4th name).
   Tests: raycast-visibility unit test for the text zones at p 0.85/0.92
   (the label-occlusion script becomes the test) + existing label tests.
4. (a) Exit band: implement ONLY the mechanism probe16 reproduces. If the
   DOM band is 0 and the band is in-canvas, the fix is in the scene
   (floor/pool/camera at p=1); if it does not reproduce at settled
   positions, report it as a mid-settle/real-browser-only effect and do
   NOT ship a blind fix. Tests: rect-based exit-band assertions at
   settled 1.6–2.1 pages (new) + doorway tests stay green.
5. (e) Theme: inline boot script in index.html (class before first paint)
   + initialise resolvedTheme from stored/default instead of 'light';
   keep the cycle. Tests: landing-theme tests extended (fresh = dark,
   stored wins, no flash). Parent re-checks with a CLEARED profile.
6. (f) Dots: fade motes earlier (vaultLayerFade start 0.55 → ~0.30–0.35,
   or low-motes-only early fade). Tests: vaultLayerFade tests re-pinned.
7. Housekeeping: wire or remove the dead `scroll.rise` (separate,
   trivial); do NOT touch the error-boundary finding (out of scope unless
   the parent adds it).
8. Gates: `npm run verify` PASS; vitest 1667/1667 in 105 files (baseline).
   NO dist rebuild, NO deploy (parent deploys after the Windows round-2
   build). Report per item: root cause + measured evidence, what the fix
   covers, what is still unproven until a real-browser check.

## Probe16 status

- [x] sweep — strip lag curve (DONE 29 Nov ~19:35 IST, see §Probe16 results)
- [x] exit — exit-band rects re-run, frozen dist (DONE, same run)
- [x] theme — dark-default fresh re-run + stored-system repro (DONE, same run)
- [x] stack2 — stack + dots captures on full Chromium (DONE 29 Nov ~19:50 IST, probe16b — see §Probe16b results)
- [x] mid — mid-scroll band check + poster-phase strip/pinned probe (DONE 29 Nov ~19:50 IST, probe16b — see §Probe16b results)
- [x] probe17 — mid-flight exit-band visual on full Chromium, continuous scroll (DONE 29 Nov ~20:05 IST — see §Probe17 results)

## Probe16 results (29 Nov ~19:30–19:45 IST, frozen dist-r8, headless-shell, single Chrome per subcommand, wheel-driven)

### (d) Strip — NARROWED to a ~20 px boundary transient at 03; settled positions are CORRECT
Sweep at settled scrollYs (section 250vh = 2495 px, viewport 998, nav 65 px in flow; pTrue = −top/(2495−998)):

| settled scrollY | pTrue | chapter | ruleW | expected fill at pTrue | verdict |
|---|---|---|---|---|---|
| 0 | −0.043 | dial | 0 | 0 | ✓ |
| 240 | 0.117 | dial | 58 | 58.3 | ✓ |
| 480 | 0.277 | dial | 89.4 | 89.7 | ✓ |
| 600 | 0.357 | bolts | 165 | 165.1 | ✓ |
| 669 | 0.403 | open | 218.8 | 197.5 | **+21 px ahead** |
| 720 | 0.438 | open | 218.8 | 219.1 | ✓ |
| 990 | 0.618 | open | 258.6 | 261.9 | ✓ (≈3 px) |
| 1200 | 0.758 | inside | 320.4 | 320.1 | ✓ |
| 1440 | 0.919 | inside | 362.9 | 362.8 | ✓ |
| 1560 | 0.999 | inside | 377.7 | ~377.9 | ✓ |

- The strip tracks true progress to within ~3 px of fill at every settled position. The chapter flips at the right boundary (open at pTrue 0.403, just past 0.40).
- The ONLY anomaly: at scrollY 669 (pTrue 0.403, just past the 03 boundary) the fill is 218.8 px — the value it should have at p≈0.438 — i.e. ~21 px (≈0.05 page) ahead; by scrollY 720 it is exactly right. The fill reached its 720-value early and stayed.
- Convergence check: sitting at 699 for +3 s changes NOTHING (218.8, open, pTrue 0.438) — the value is stable once settled; there is no slow catch-up.
- probe15's strip reading (BOLTS + fill 165 at scrollY 713) does NOT reproduce: at settled 720 the sweep reads OPEN + 218.8. The probe15 reading was a rig artifact (port-conflict page + mid-rebuild dist).
- Mechanism (updated): the residual (d) issue is a boundary transient of ~20 px at the 03 activation, not a 0.1-page lag. Prime suspect remains the stops re-measure race on chapter flip (fill set with pre-flip stops, corrected only on the next scroll event) and/or Motion/Lenis update ordering during continuous scrolling. The parent's verdict ("at 0.7 pages 03 bold, fill under 02; by 0.8 caught up") was sampled mid-scroll, where the transient shows. FIX: after re-measuring stops on chapter change, re-set the fill from the current progress in the same effect (verify the effect actually does this on the flip path — Hero.tsx effect deps [pinned, ritualChapterId] does measure + set, so if the transient persists the fix is to compute the fill from a directly measured p in the same handler, or to measure stops from non-bold widths so they cannot change on flip). Small, targeted change; settled behaviour already correct.
- Note: wheelTo targets 750/800 both settled at 720 (scroll did not move) — Lenis/wheel batching quirk, not a product finding; the readings duplicate the 720 row.

### (a) Exit band — NO DOM band at any settled position; captures blank (compositor fails on scrolled WebGL)
Exit readings (wheel-driven, frozen dist):

| target | settled scrollY | pTrue | canvas bottom | proof top | DOM band | inner bottom | section bottom | stripOp |
|---|---|---|---|---|---|---|---|---|
| 1597 | 1680 | 1.079 | 879 | 880 | **1 px** | 879 | 880 | 0 |
| 1697 | 1680 | 1.079 | 879 | 880 | **1 px** | 879 | 880 | 0 |
| 1896 | 1920 | 1.239 | 639 | 640 | **1 px** | 639 | 640 | 0 |
| 2096 | 2040 | 1.319 | 519 | 520 | **1 px** | 519 | 520 | 0 |

- The DOM band is a CONSTANT 1 px at all four positions (the section's 1 px border-bottom). The canvas bottom tracks the proof top exactly. There is NO layout gap, NO sticky failure, NO section-height mismatch in the DOM.
- The two successful exit captures (r8b-exit-1597, r8b-exit-2096) are IDENTICAL blank-white 1919×500 frames (same sha256) — the headless-shell compositor returns a blank surface for scrolled WebGL instead of the page. The other two captures hung (120 s guards). So the rig CANNOT see whether the 3D content reaches the canvas bottom at p≥1; the in-canvas band question is unanswerable from this rig.
- Floor geometry (ray math, camera at p=1: (0,2.0,2.2), lookAt (0,1.5,0), FOV 38°): the floor (12×10, front edge z=6.5) covers the frame's bottom edge AND bottom corners at p=1 — bottom-centre ray hits the floor at z≈−1.03, bottom-left corner ray hits at (−2.37, 0, −1.02), both well inside the floor. So the scene geometry does NOT leave a transparent strip at the canvas bottom at p=1 either.
- Remaining hypotheses for the parent's 80–435 px band, ranked: (1) TRANSIENT compositor/raster lag during scrolling — the WebGL canvas layer lags the DOM scroll by a frame or more; the lagging region shows the page background (pale cream / near-black — exactly the band's colours), grows with scroll depth/speed (80→435 px) and shrinks as the scroll slows (435→400). It would appear in every screenshot taken right after scrolling (the parent's method, rounds 6 AND 7) and be gone once settled — which is why the rig, measuring only settled positions, sees a 1 px gap. (2) A real-GPU compositing artifact the SwiftShader rig cannot reproduce. (3) A drawing-buffer resize lag on scroll (buffer momentarily shorter than the element). All three are transient, none is a layout or scene-geometry defect.
- The `mid` probe (running) tests hypothesis (1) directly: rects + capture at +250 ms mid-Lenis-animation vs settled. If the mid-scroll DOM band is still 1 px, the band is a raster/compositor lag invisible to DOM measurement — the implementation-phase test is the parent's real browser with a SETTLE-THEN-SCREENSHOT protocol (scroll, wait 3 s, screenshot: band gone = transient lag, no fix to ship; band persists settled = a real defect this rig cannot see). NO blind fix either way.
- The strip "disappearing after ~1.5 pages" is BY DESIGN (round 5: stripOpacity fades 0.92→1; measured stripOp 0.017 at pTrue 0.999, 0 at pTrue ≥1.079) — a design change if the parent wants it visible, not a defect.

### (e) Dark default — CONFIRMED dark on a fresh profile, on the FROZEN dist; light first paint is a stored choice
- theme-fresh: stored=null at +300/+1000/+3000 ms; canvas mounted by +1000 ms. Screenshot r8b-theme-fresh.png: DARK first paint (dark bg rgb(19,18,16) range, moon icon in nav, strip "01 / DIAL 00" visible, live 3D dial with numbers 90–10). Fresh = dark, second confirmation (probe15 fp was the first).
- theme-stored-system: stored=system read back ✓. Screenshot r8b-theme-stored-system.png reproduces the verdict EXACTLY: pale cream background, flat 2D poster wheel (~400 px on screen, centre ~(1365,545)), light theme. This is what Env 2 shows because Env 2 has a stored 'system' choice (left over from earlier theme cycling); on a light OS, system = light. Stored choices win by design.
- Probe bug (fixed in probe16.mjs for the re-run): POSTER_EXPR early-returned without htmlClass/themeLabel/bodyBg when the poster SVG was absent (canvas already mounted) — the theme-fresh numeric theme fields are missing from the log; the screenshot is the evidence. The fixed expression now always returns theme + pinned + strip state.
- NEW finding from the stored-system shot: during the poster phase the chapter strip is ABSENT (bottom 130 px crop is uniformly cream; the fresh shot's strip crop shows "01 / DIAL 00 02 / BOLTS 03 / OPEN 04 / INSIDE"). The strip is `{pinned && …}` in Hero.tsx (pinned = !reduce && isDesktop) and `position: fixed; bottom: 20px` — it should render during the poster phase. Why it does not is UNRESOLVED: candidates are (i) the shot was taken in the first frame(s) after React mounted (measurement at +2000 ms found poster:null + canvas:false, i.e. React had not mounted yet; the screenshot caught the just-mounted poster), (ii) `pinned` false in that run (reduced-motion quirk in headless-shell). The `mid` probe reads `data-pinned`, `matchMedia('(prefers-reduced-motion: reduce)')`, `matchMedia('(min-width: 768px)')` and the strip's rect/opacity at +500/+1000 ms to settle this. If the strip genuinely does not render during the poster phase, that is a first-paint fidelity defect to fix with (b) (render the strip outside the scene-mount gate / in the fallback).
- (e) fix direction stands: inline boot script in index.html (class before first paint) + initialise resolvedTheme from stored/default instead of hardcoded 'light'. Parent re-check MUST use a cleared profile — Env 2's stored 'system' will keep winning until cleared (by design, not a bug).

### (b) First paint — poster on-screen size measured from the stored-system shot
- The poster wheel reads ~400 px wide on screen (x≈1130–1600, centre ~(1365,545)); the 3D door at rest is 529 px wide, centre (1416,376). Handover jump: +~130 px size, ~170 px up. The round-7 scaling (door 249→374 px in a 760 px poster) did not fix the first paint because the poster is displayed smaller than its 760 px design width AND lower than the 3D door's screen position.
- Fix direction stands: recompose HeroPoster — door ~446 units in the 640 viewBox (70% of poster width vs 49% now), raised toward the 3D door's screen position (viewBox/composition must change; a 446-unit door does not fit the 640×420 viewBox centred). Plus render the strip during the poster phase if the `mid` probe confirms it is missing (see (e)).
- Poster rect + door rect during the poster phase are being measured by the `mid` probe (POSTER_EXPR now returns them even when the canvas is absent).

### (c) Stack / (f) Dots — still pending
- Await probe16b `stack2` (full Chromium, headless=new) for the stack + dots captures. If it also hangs/blanks, rendered-frame acceptance for (c)/(f) stays with the parent's real-browser check — report honestly, do not force it.
- (f) mechanism stands from diagnosis: 4–5 of 28 motes project into the lower-half floor region at p≈0.45, full opacity 0.55 (fade starts p=0.55).

## Probe16b results (29 Nov ~19:50 IST, frozen dist-r8, probe16 driver)

### stack2 — full Chromium (headless=new) captures scrolled WebGL; headless-shell cannot
- stack2-dots-750: scrollY 720, pTrue 0.438, chapter open, readout 61, ruleW 209.9, olW 363.1 (narrower than headless-shell's 377.9 — font metrics differ between the two Chromiums; the fill FRACTION is identical: 209.9/363.1 = 0.578 vs 218.8/377.9 = 0.579), stops [0.246,0.497,0.727]. Shot r8b-dots-750.png OK.
- stack2-stack-1497: settled scrollY 1560 (target 1497, +63 overshoot), pTrue 0.999, chapter inside, ruleW 363, olW 363.1, stripOp 0.0167. Shot r8b-stack-1497.png OK.
- (c) CONFIRMED VISUALLY (r8b-stack-1497, p≈1.0, light): the stack shows the back-left tall cream card with a FILE OUTLINE only, the back-right cream folder card with a FOLDER OUTLINE only, the front dark slab labelled "HCloud backup — 2026" + "3.4 GB", and the tan/brown slab-stone below it BLANK. Exactly the verdict. The raycast mechanism stands: the front slab-ink occludes the lower (text) part of the back cards' label planes; only the glyphs peek above its top edge.
- (f) CONFIRMED VISUALLY (r8b-dots-750, p≈0.438, light): tiny dark dots ARE visible on the grey floor (e.g. ~(565,655), ~(575,722), ~(355,420) on the wall) — the dust motes at full opacity 0.55 before the p=0.55 fade starts. The verdict's range (0.7–0.8 pages = scrollY ~700–800) matches this shot exactly. Fix: fade motes earlier (vaultLayerFade start 0.55 → ~0.30–0.35).
- (d) visually confirmed in the same shot: the strip reads "01 / DIAL 61 02 / BOLTS 03 / OPEN 04 / INSIDE" with 03 bold and the green fill ending under 03 — correct at pTrue 0.438.

### mid — poster-phase strip/pinned + mid-scroll DOM band (headless-shell)
- mid-poster-500: eval FAILED (TypeError, document.body null — the page was still parsing at +500 ms; too early, not a product finding).
- mid-poster-1000: poster {x:1005.5, y:330.6, w:760, h:498.8}, door bbox {x:1153.2, y:322.3, w:453.4, h:453.4} (rotated-square artifact; true door 374 px), canvas:false, **strip {x:407.5, y:952.5, w:377.9, op:"1"}**, pinned:"true", reducedMotion:false, desktopMQ:true, **htmlClass:"dark", themeLabel:"Theme: Dark — switch to System", bodyBg:"rgb(19, 18, 16)"**.
  - (e) THIRD confirmation: fresh profile = dark, this time with the numeric fields the earlier runs missed (POSTER_EXPR early-return bug fixed).
  - The strip DOES render during the poster phase (opacity 1, correct position). The stored-system screenshot's missing strip is a first-frame capture artifact (that run's measurement at +2000 ms found poster:null + canvas:false — React had not mounted yet; the screenshot caught the first painted frame(s), before the fixed-position strip composited; the theme button in the same shot is a solid black square, i.e. also mid-paint). No strip-in-poster-phase fix needed. `isDesktop` initialises true from the first render (`window.innerWidth > 900`), so `pinned` is true from the first commit.
  - (b) poster displayed at the FULL 760 px design width (not ~700 px as the parent's hint assumed) — but the DOOR inside it is only 374 px true diameter, centred low (door bbox y 322–776 in a poster spanning y 331–829). The handover jump vs the 3D door (529 px wide, centre (1416,376)) is +~155 px size, ~147 px up. Recomposition direction stands.
- mid-scroll-250ms: scrollY=1908 (the 16-event burst had already converged — Lenis's lerp reaches the target in ~400 ms), canvas bottom 651, proofTop 652, DOMband=1. Shot r8b-mid-scroll.png BLANK (headless-shell compositor, same sha256 as the other blanks). The burst test did not catch true mid-flight; probe17 re-tests it properly.
- mid-settled-1900: scrollY 1920, DOMband=1.

## Probe17 results (29 Nov ~20:05 IST, full Chromium, continuous scroll — the decisive (a) test)

- Stream: scrollY 233 → 1440 → 1680, deltas ~240 px per 120 ms (~2000 px/s) — genuinely moving when the capture fired.
- MID-FLIGHT (scrollY 1680, still moving): canvasBottom=879, proofTop=880, DOMband=1. Shot r8c-midflight-1900.png OK (full viewport).
- SETTLED (scrollY 1680, same position): identical rects, DOMband=1. Shot r8c-settled-1900.png OK.
- BOTH frames show NO exit band: the amber interior + floor run down to y≈879 and the proof strip starts immediately at y≈880 with all five facts ("Free forever / No account / No per-file size limit / Public shares / Session key stays on your device"). The mid-flight and settled frames are visually identical — the canvas kept up with the scroll even at ~2000 px/s in this rig.
- (a) CONCLUSION: the band does not exist in the DOM (1 px at 6 settled positions + mid-flight), in the scene geometry (floor covers the canvas bottom at p=1 by ray math), or in rendered frames (settled AND mid-scroll at ~2000 px/s, headless-shell AND full Chromium). The compositor-lag hypothesis is NOT reproduced in this rig. Remaining explanations all require the parent's real-GPU/browser environment (SwiftShader's compositor may rasterise synchronously where a real GPU defers the huge WebGL layer). NO blind fix — there is nothing in the code to fix without a reproduced mechanism. Decisive parent-side test (real browser, live deployment): scroll to ~1.9 pages, WAIT 3 s, screenshot. Band gone = transient compositing effect of that GPU/browser (no code fix; optionally note it as a known transient). Band persists settled = a real defect this rig cannot see — report the canvas's bounding rect + a console dump so the next round has a measurement. A second check: the same scroll in Firefox — Chrome-only points at the compositor, both browsers points at the page.
- Note: the live deployment 669f87f9 serves the 13:22 UTC rebuild chunks (LandingPage-DgN8A2KO) while dist-r8 holds the 13:46 UTC rebuild (LandingPage-DzOFOYtz) — same source, only hashes moved (parent verify rebuild). The band cannot be a code difference between live and frozen.

## Rig lesson (round 8, hard-won — add to AGENTS.md later)
- An inline `pkill -f 'chrome-linux64/chrom[e]'` SUICIDES the exec session (SIGTERM): the bracket trick protects only the pattern argument itself, but the shell's own command line contains the literal path `.../chrome-linux64/chrome` (in the FULL_BIN assignment), which the regex matches. Three probe17 launches died at 40–80 ms / 11.5 s from this. Fix: never pkill by a pattern whose literal appears in the same command line — put Chrome lifecycle in a DRIVER SCRIPT (its cmdline is just the script name) or kill by tracked PID only. (The probe16 driver was safe for exactly this reason.)

## DIAGNOSIS COMPLETE — final per-item summary (29 Nov ~20:10 IST)
- [x] (a) Exit band — NO mechanism reproduced after 6 settled positions, 1 mid-flight position, ray math, and 4 rendered frames (2 headless-shell blank, 2 full-Chromium clean). No fix to ship. Parent-side settle-then-screenshot test specified above.
- [x] (b) First paint — poster wheel ~400 px on screen (door 374 px true, poster 760 px displayed) vs 3D door 529 px, ~170 px higher. Fix: recompose HeroPoster (door ~446 units in the 640 viewBox, raised toward the 3D door's screen position; viewBox/composition must change). Strip renders during the poster phase (no fix needed there).
- [x] (c) Stack — CONFIRMED visually + raycast: back cards show glyphs only (text occluded by front slab-ink), tan slab-stone blank by construction. Fix: text to the top of the portrait label textures / raise the label planes so text clears the slab-ink top (y≈0.9); add a label to slab-stone (needs a 4th name); raycast-visibility unit test for the text zones at p 0.85/0.92.
- [x] (d) Strip — settled-correct within ~3 px at 10 positions; residual is a ~21 px boundary transient at the 03 activation (fill reads the p≈0.438 value at pTrue 0.403). Fix: re-set the fill from current progress after re-measuring stops on chapter flip (verify the [pinned, ritualChapterId] effect path), or measure stops from non-bold widths so they cannot change on flip.
- [x] (e) Dark default — fresh = dark, confirmed 3× (probe15 fp, theme-fresh screenshot, mid-poster-1000 numerics). Verdict's light first paint = Env 2's stored 'system' choice (stored wins by design). Fix (minor, first-paint hardening): inline boot script in index.html + initialise resolvedTheme from stored/default instead of hardcoded 'light'. Parent re-check MUST use a cleared profile.
- [x] (f) Dots — CONFIRMED visually (r8b-dots-750): the dots are the dust motes at full opacity 0.55 before the p=0.55 fade. Fix: fade motes earlier (vaultLayerFade start 0.55 → ~0.30–0.35).
- Housekeeping: wire or remove dead `scroll.rise` (never applied in VaultScene's loop).

## Implementation plan (unchanged from §Plan, with (a) and (d) narrowed as above)
1. (d) strip fill re-set on chapter flip + test. 2. (b) poster recomposition + first-paint frame measurement. 3. (c) label texture/plane rework + slab-stone label + raycast-visibility test. 4. (a) NO code change — parent-side test only. 5. (e) boot script + resolvedTheme init + landing-theme tests. 6. (f) earlier mote fade + re-pinned tests. 7. Housekeeping: scroll.rise. Gates: `npm run verify` PASS; vitest 1667/1667 in 105 files baseline. NO dist rebuild, NO deploy. NO source edits until the parent's go-ahead.

## Status for the parent
- DIAGNOSIS COMPLETE. No source file was edited in this phase (read-only + rig probes), so no verify/vitest run was triggered by this agent; baseline stands at 1667/1667 in 105 files (round 7, parent-verified). Verification runs belong to the implementation phase, after the go-ahead.
- Waiting on: parent's go-ahead (after the Windows round-2 build finishes) to implement items (b)–(f) + housekeeping. Item (a) needs the parent's settle-then-screenshot test on the live deployment, not code.

## (d) STRIP — IMPLEMENTED 29 Nov 2026 ~21:50 IST (agent, this session)
- **Root cause (revised):** NOT the stops changing on flip. Verified: the active chapter is opacity + colour ONLY — there is NO bold weight anywhere in the chapter CSS (`.landing-ritual-chapters li.is-active` sets opacity/color, no font-weight), and the rig's measured stops are identical to ±0.001 whichever chapter is active. The 21px transient (fill 218.8px = the p=0.438 value at a true p of 0.403, settled scrollY 669, stable 3s) was the wiring feeding `ritualRuleFill` a stale Motion `scrollYProgress` value at the flip. The pure function is correct; the flip-time re-set's progress source was wrong.
- **Fix:** new pure helper `stripProgressFromSection(sectionTop, sectionHeight, viewportHeight)` in vaultRitual.ts — p = clamp01(-top / (height - viewport)), the same formula the diagnosis used for pTrue; returns null for degenerate rects (jsdom all-0, or a section shorter than the viewport). Hero.tsx's `[pinned, ritualChapterId]` effect now re-sets the fill via `syncFill()` reading the section rect (ground truth — can never be ahead of the real scroll position), falling back to the Motion value only when the rect is degenerate. Applied to mount, resize, and fonts-ready paths. Stale "active chapter goes bold" comment corrected.
- **Tests (failing first, then green):** `src/test/heroRound8.test.ts` — 3 new tests: helper returns the true p at scrollY 669 (0.403) and 720 (0.438), clamps at rest/release; the fill at the settled 03 flip is ~0.520 (~197px), not the buggy 0.579 (218.8px); null on degenerate rects. Suite: heroRound8 + landing-hero + vaultRitual + heroRound7 = 59 passed.
- **Limit:** the handler during continuous scrolling still uses Motion's v (correct there per the sweep, ~3px); only the flip-time re-set changed. Live proof = a settled wheel sweep showing the fill within ~3px at the 03 flip.

## (b) FIRST PAINT — IMPLEMENTED 29 Nov 2026 ~22:05 IST (agent, this session)
- **Root cause:** the poster door was 374px (315 units in a 640 viewBox) centred at (1378,523), while the 3D door at rest is 529px centred at (1416,376) — handover jump +155px size, ~147px up. Round 7 scaled the wrong variable (the door inside a 760px poster) without matching the 3D door's size or position. A 446-unit door cannot fit the old 640×420 viewBox (it would bleed and cut the bolts), so the viewBox and the whole composition had to change with it.
- **Fix (HeroPoster.tsx only, no CSS change):** viewBox 640×660; door scale 1.5→2.124 on the r=105 authoring (true r 223, diameter 446 units → ~530px on screen); centre shifted right and up (translate 32 75, hinge (129,290)) so the hinge-rotated centre lands at (345,236) → screen (1416,387) vs the 3D (1416,376). Handover jump now ~1px of size and ~11px up (was +155px, ~147px up). Bolts shortened to ~15 units protrusion (authored 7 past the ring) so the top bolt clears the viewBox top by ~2 units after the -14° hinge rotation. Composition rebalanced: desk moved down under the door's foot (cy 545), back cards moved to the desk flanking the waiting stack (the old floating cards are fully behind the 446 door), clouds moved to the top corners, motes repositioned outside the door disc, orbit ring removed (it would be hidden behind the door), recess grown to r 228 at (345,246) for the bottom crescent, waiting stack moved down with the desk. No new fixed fills (theme audit set unchanged).
- **Tests (failing first, then green):** `src/test/heroRound8.test.ts` — 3 new tests that render the actual HeroPoster SVG, compose its nested transform chain (rotate/translate/scale) with a small affine-matrix parser, and assert the screen geometry under the measured pinned-desktop display model (poster x=1005.5, w=760, centred in 998): door ~446 units / ~530px, centre within 15px x / 25px y of (1416,376), door + top bolt inside the viewBox. The failing run confirmed the old geometry (315 units, centre x 1379.9 — matching the diagnosis's 1378, which validates the transform math). Suite: heroRound8 + landing-theme + landing-shell = 38 passed.
- **Limit:** the poster door centre is 11px below the 3D door centre (387 vs 376) — the top bolt's headroom in the viewBox is the binding constraint; a taller viewBox would close it but makes the poster 800px+ tall (clips on 768px-tall viewports). Live proof = a first-paint capture under throttling showing the poster door ~530px near the 3D door's position.

## Probe18 — HUNG, killed 29 Nov 2026 ~22:15 IST
- The chain probe (full Chromium headless=new, fresh profile, frozen dist-r8 on :8931) ran 16+ min with zero output and was killed. Chrome was alive (PID 35238) but the GPU process spun at ~140% CPU for 22 min of CPU time; the probe's CDP call never returned (no output file, no log line past the Vulkan warnings). Likely a scrolled-WebGL capture/evaluate stall (the rig's known hang mode). The DOM-chain measurement for the exit band (a) was NOT obtained from probe18 — the exit-band fix must be built from the live coordinates alone, as the task directs.

## (c) STACK — IMPLEMENTED 29 Nov 2026 ~22:30 IST (agent, this session)
- **Root cause (proven by raycast):** the front slab-ink (front face z=-0.70, y 0.5–0.9) occludes the LOWER part of the back cards' label planes at close range. The portrait texture put the name at canvas y 200–224 and the sub at 237–256 of 320 (v 0.30–0.375 / 0.20–0.26, bottom third) — exactly where the slab occludes. The glyphs (top of the texture) peeked above it. Slab-stone had no label plane by construction, so it read as a blank tan block.
- **Fix (VaultScene.tsx only):** (1) the portrait texture is reordered — name + sub at the TOP (name baseline canvas y 40, sub y 72), glyph below (y 109–227), rules at the bottom. The zones are an exported constant `PORTRAIT_LABEL_ZONES` (name v 0.83–0.92, sub v 0.74–0.81, glyph v 0.29–0.66) and the drawing derives its y-values from it, so the layout and the test share one source of truth. (2) The label layout is now data: exported `stackLabelSpecs(light)` (the component loops over it), so a moved label cannot silently desync the test. (3) A 4th label on slab-stone: strip texture "videos-2026.mp4" / "2.1 GB · mp4" (a consistent 4th name in the year-tagged style; the three existing names are round-7 inventions), 1.5×0.375 at (0,0.3,-0.69), rotY -0.07, ink flipping by theme (dark on the mid-tan stone in light mode, light on the dark stone in dark mode). Its front face sits below the ink slab, so nothing occludes it.
- **Tests (failing first, then green):** `src/test/heroRound8.test.ts` — a real-three.js raycast test (the diagnosis's label-occlusion.mjs as a unit test: stack built from the exported specs, camera at the p=0.85/0.92 poses from vaultRitualState, 8×4=32 samples per zone, visible iff nothing is hit before the label plane). The failing run reproduced the diagnosis exactly (label-tall name 0% visible at p=0.85/0.92); after the fix the name/sub zones are ≥90% visible at both p values for both back cards, and the slab + stone labels stay visible. The existing vaultScene.test.tsx label-set test was updated to 4 labels (intentional addition, not a weakening). Suite: heroRound8 + vaultScene + heroRound7 = 57 passed.
- **Limit:** the glyphs are now the occluded part (folder glyph fully below the slab top, tall glyph only its top half above) — the text is the payoff, the generic icons are expendable. Rendered-frame acceptance still needs a real browser (rig scrolled-WebGL captures hang).

## (f) DOTS — IMPLEMENTED 29 Nov 2026 ~22:40 IST (agent, this session)
- **Root cause:** 4–5 of 28 dust motes project into the lower-half floor region at p≈0.45 at full opacity 0.55, reading as dark-grey dirt on the grey floor. They shared `vaultLayerFade` (0.55→0.75) with the card layers, so they were at full opacity exactly where the dots are seen.
- **Fix (NOT a moved vaultLayerFade):** the layers' fade is pinned by the round-7 test AND must not move — the layers are the establishing shot during the dial phase, and fading them at p 0.30 would strip the scene while the dial is still turning. So the motes get their own fade: new `vaultMoteFade` (0.30→0.50) in vaultRitual.ts, wired to `particleMat.opacity` in VaultScene; the layers keep `vaultLayerFade` (0.55→0.75). At p=0.45 (where the dots are seen) the motes are at 0.25 (effective opacity 0.14, vs 0.55 before); gone by p=0.50, well before the camera is inside.
- **Tests (failing first, then green):** `src/test/heroRound8.test.ts` — 3 new tests: vaultMoteFade is 1 at rest, ≤0.3 at p=0.45, 0 by p=0.50, monotonic; vaultLayerFade untouched (round-7 pin re-asserted). The existing vaultScene.test.tsx mote test was updated to the new window (mid-fade now at p=0.4 → 0.275, gone at p=0.65 and p=0.8) — the intent (full at rest, gone inside) is unchanged; only the fade window moved earlier. Suite: heroRound8 + vaultRitual + vaultScene + heroRound7 + landing-theme = 95 passed.

## (e) DARK DEFAULT — IMPLEMENTED 29 Nov 2026 ~22:55 IST (agent, this session)
- **Root cause (hardening, not a code bug):** FRESH = DARK was already correct, but two first-paint gaps remained. (1) `resolvedTheme` initialised to a hardcoded `'light'` in ThemeProvider — so a fresh visitor (default dark) mounted the Hero keyed `'light'`, then the effect flipped resolvedTheme to `'dark'` and the Hero REMOUNTED keyed `'dark'` (a flash + a wasted VaultScene rebuild). (2) No boot script: the `dark`/`light` class on `<html>` was only set by the provider's effect after the bundle loaded, so the first paint could be light.
- **Fix:** (1) `resolvedTheme` now initialises from the stored/default choice (mirroring the effect's resolution exactly: stored value, else defaultTheme; `'system'` resolved via matchMedia). The effect still owns updates after mount (toggles, OS changes). (2) An inline boot script in index.html `<head>` sets the class before first paint — reads localStorage `'hcloud-theme'`, defaults to `'dark'`, resolves `'system'` via matchMedia, try/catch falls back to dark. It mirrors ThemeProvider exactly; the effect re-applies the same class idempotently. Stored choices still win (unchanged behaviour); theme cycling (Light→Dark→System) untouched.
- **Tests (failing first, then green):** `src/test/heroRound8.test.ts` — 3 new tests: a FirstResolvedProbe captures the resolvedTheme the FIRST render sees (before the effect corrects it) — fresh visitor (default dark, nothing stored) is `'dark'` on first render (was `'light'`); stored `'system'` + dark OS resolves `'dark'` on first render; index.html carries the boot script (reads the key, defaults dark, resolves system, adds the class). Suite with landing-theme + landing-hero: 113 passed (heroRound8 + vaultRitual + vaultScene + landing-theme + landing-hero).
- **Limit:** the parent re-check must use a cleared profile — Env 2's stored `'system'` will keep winning until cleared (by design, not a bug).

## Housekeeping — scroll.rise REMOVED 29 Nov 2026 ~22:55 IST (agent, this session)
- `vaultRitualState` computed `rise` (dollyT × 1.2) but VaultScene's loop never applied it (no `group.position.y` assignment). Wiring it would lift the whole scene up to 1.2 units during the dolly and break the tuned level-entry framing (doorway width, dial, level entry were all verified WITHOUT it), so it is REMOVED, not wired: `rise` field + `SCROLL_RISE_MAX` deleted from vaultRitual.ts, the re-export dropped from VaultScene.tsx, and the 5 test assertions on `rise` (vaultRitual.test.ts ×3, vaultScene.test.tsx ×2) removed with a round-8 note (the fields they tested no longer exist; every other assertion in those tests is unchanged). A pin test in heroRound8.test.ts asserts `'rise' in vaultRitualState(...)` is false at p 0/0.85/1. TypeScript clean.

## (a) EXIT BAND — IMPLEMENTED 29 Nov 2026 ~23:15 IST (agent, this session)
- **Rig verdict (probe19, this session): the rig CANNOT reproduce the band.** Timeout-guarded retry of the hung probe18 (every CDP call 20s timeout, no awaitPromise, no screenshots, results to probe19-chain.jsonl). Full Chromium headless=new, fresh profile, frozen dist-r8 on :8931, wheel-scroll + 3s settle. Settled scrollY 1680: section top -1615, inner bottom 879 (H 998), visual/motion/enter/scene all bottom 879 H 998, hostClientH 998, canvas bottom 879 H 998, canvasStyleH 998px, canvasBufH 998, proof top 880, DOMband=1, pinned=true. Settled scrollY 1800: canvas bottom 759, proof top 760, DOMband=1. The whole chain is 998 tall and the canvas inline height is correct — the DOM layout is exactly as modelled. Live at the same scrollY (~1681) shows a 205px band. So the rig has a fidelity gap; the fix is built from the LIVE coordinates, not the rig.
- **Root cause (from the live coordinates):** the section + proof layout is exactly as modelled (facts top = 2560 − scrollY at all three live scrolls), so the gap is confined to the visual chain. The camera is provably static past the pin (clamped to p≤1 in vaultRitualState AND in VaultScene's loop), the floor is large enough (round-6: 12×10, front edge z=6.5 behind the camera), and `pinned` is true from the first render (synchronous useState) — so the render cannot be the growing gap, and the CSS height chain (visual absolute inset:0 → motion/enter/scene 100% → canvas 100%) is definite at 998. The ONE link JavaScript can override is the canvas's INLINE px height, written by renderer.setSize (updateStyle defaults to true), which overrides the stylesheet's height: 100%. A stale inline height — captured at mount or on a resize while the host was short — locks the canvas short even though the host is 998 tall, and the ResizeObserver only heals it when the host's size changes again. That is the only mechanism consistent with a canvas that is full-height in the rig but short in live, with the gap growing past pin release.
- **Fix (VaultScene.tsx only, both setSize call sites):** `renderer.setSize(w, h, false)` at mount and in onResize — the third argument is updateStyle. setSize still sizes the DRAWING BUFFER from the host, but the DISPLAYED size now comes from CSS (`.hero-scene canvas { display: block; width: 100%; height: 100%; }`, base rule, line 2571) and can never be locked short by a JS-measured value. The buffer stays in sync via the existing ResizeObserver + window-resize onResize (same call, same false). No CSS change, no layout change, no camera/scene change.
- **Tests (failing first, then green):** `src/test/vaultScene.test.ts` — the mock WebGLRenderer.setSize now records its args (probe.setSizeCalls, test-only observability). 2 new tests in a "ROUND 8 (a)" describe: mount and window-resize both assert every setSize call passes updateStyle=false, and the canvas carries no inline style height/width. The failing run confirmed the old wiring (setSize(640,420), third arg undefined). Suite: vaultScene 42/42; landing suites (heroRound8 + landing-hero + vaultRitual + heroRound7 + landing-theme + landing-shell + vaultScene) 146/146.
- **Limit (honest):** the rig cannot verify this fix removes the band — it never reproduced the band in the first place. The fix removes the entire stale-inline-height failure class structurally, but the live settled-band measurement at 1.6/1.7/1.9 after deploy is the verdict for this item. If the band persists live, the next step is a live-browser measurement of the canvas's inline style height + host clientHeight at the settled positions (probe19's chain, run live), not another rig probe.
- **Full `npm run verify`: PASS** (29 Nov 2026 ~23:20 IST, exit 0, "HCloud verification PASS: 8 executed steps"; licence gate PASS, text scan PASS, golden/scope/gitleaks skipped as before).
- **Final counts (29 Nov 2026 ~23:25 IST):** full vitest **1770/1770 in 111 files** (baseline 1741/1741 in 109; delta +29 tests / +2 files — of which round 8 (a) is +2 tests, 0 files; the other +27 tests / +2 files are the parallel Windows round-3 track's additions in the same tree during this session). `npm run verify` PASS (8 steps). Round 8 implementation is now COMPLETE in tree — items (a)–(f) + housekeeping all done. No deploy, no git mutation, no .env reads. Parent deploys + browser-checks live.
