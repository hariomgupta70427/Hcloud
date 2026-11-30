# HCloud Landing — Hero Motion Rebuild, Round 3 Research

- **Date:** 2026-11-28 (live web research, same day). **Status:** Research only — no code
  changed, no repo touched, no dependency added, no spending, no accounts.
- **Brief:** Round 2 ("The Vault Opens") shipped and the user still calls the motion
  mediocre (28 Nov ~22:15 IST): "keep hunting different sites for better result and
  real wow jaw-dropping animation". This round hunts DIFFERENT sites than rounds 1–2
  (no repeat of the hireadrian/hontran roundups, utsubo/thanor/dappasol/tileio surveys,
  Linear/Vercel/Raycast/Dropbox/Notion/Arc/Stripe, Oryzo, Bruno Simon, Jeton, Lando
  Norris, Shopify Editions, Hubtown, Cartier, Igloo Inc, Lusion).
- **Identity (non-negotiable):** Ink & Pine — warm paper `#FAF8F5`, deep ink `#121110`,
  one pine accent `#15803D` / `#4ADE80`, Fraunces + IBM Plex Sans/Mono. No purple, no
  lavender, no AI-generic look. The hero must read handcrafted and editorial.
- **Verified weaknesses to fix (signed-out browser check 28 Nov ~21:30 IST):**
  1. Entrance masked by the ~2–3 s "Loading HCloud…" screen — hero already formed
     when it lifts.
  2. Scroll exit reads as quick flatten-and-leave; designed layers-spread + camera
     pull-back did NOT read.
  3. Vault reads as abstract low-poly grey/green; mid-scroll it briefly looks like a
     detached flat grey slab.

## 1. Fresh references — what actually works, and the one move each owns

### 1A. Camera flies INTO / THROUGH something — the closest pattern to the brief

- **United Carriers — https://unitedcarriers.com** (Bearplus, Awwwards SOTD Sep 2026;
  via https://thebranx.com/blog/best-tech-startup-websites). Opens on a dotted world
  map that loads into a glowing 3D globe, orange routes arcing between countries.
  **Signature move:** scrolling pushes the camera INTO the globe, through a blue
  atmosphere, and out into a white page. The scene change doubles as the topic
  change (network → proof). **Steal:** the fly-through is ONE continuous camera move
  with a destination (the white page IS the next section), not a camera that pulls
  back and leaves. **Warning:** "the loader and the globe take a few seconds before
  the first word appears" — the exact failure HCloud already has.
- **Seasats — https://www.seasats.com** (Raw Materials + Owls Department, SOTD Sep
  2026; via the Branx). Opens on a calm misty sea; as you scroll, the camera rides
  along ON the boat while mission lines light up. **Steal:** the camera has a
  vehicle — it rides something, it never just dollies in empty space. For HCloud
  the "vehicle" is the doorway: the camera rides the door swing.
- **Framer "Hallway" component — https://www.framer.com/marketplace/components/hallway/**
  (Koja Studios, free). Turns a hero into a 3D gallery you walk through: scroll
  carries you down a quiet hallway toward daylight in a doorway at the end. A lit
  room in live WebGL, "a doorway as thick as a real wall", light grows as you
  approach, and at the end you step THROUGH into the closing line and link. Scroll
  has inertia that slows at every card; reduced motion respected. **Steal:** the
  doorway is THICK, the light grows before you arrive, and the pass-through lands
  on a line of copy. This is the literal proof that "camera flies through a doorway"
  is a shipped, working pattern.
- **SharpLink — https://www.sharplink.com** (Studio Freight, SOTD Aug 2026; via the
  Branx). A chrome-and-glass machine comes apart in the hero and reassembles as an
  Ethereum crystal. **Signature move:** one object, many chapters — a metal cylinder
  stays on screen while the propositions change beside it; background moves from
  deep blue to almost white as you scroll. **Steal:** the object never leaves;
  chapters change around it. Round 2's failure #2 is the inverse — the vault leaves
  instead of staying and transforming. The Branx's 2026 trend line: "Abstract shapes
  are out; the product itself is in. 3D is no longer decoration. It is the explanation."

### 1B. The door / vault opening — it is a proven pattern, with a ritual

- **Vantor Private — https://marketplace.framer.com/marketplace/templates/vantor-private/**
  (Framer template, $99, for private banks/fintech). Built around five signature
  animations; the site OPENS with a full-screen vault door: the wheel spins, the
  bolts pull back, the door swings open onto the homepage. A vault dial in the hero
  rotates and ticks as visitors scroll. Intro plays once per visit, skippable,
  reduced-motion aware. **Strongest single precedent for the candidate direction:**
  a commercial template sells the vault-door intro as its headline feature, for
  exactly HCloud's trust/storage story.
- **Scroll Safe Dial Unlock — https://webdevpuneet.com/ui-snippets/scroll-safe-dial-unlock/**
  (also https://webdevpuneet.com/blog/6-free-scroll-and-cursor-interactions-you-havent-seen-zipper-receipt-printer-safe-dial-and-more/).
  A steel vault fills the stage. One GSAP timeline on a pinned ScrollTrigger:
  first 30% the combination dial turns clockwise to 24, back to 07, forward to 61;
  three LEDs light; bolts retract; door swings open on a 3D hinge
  (`perspective` + `transform-origin: left center`, `rotationY: -112`); then the
  contents. The dial is one rotation value; a function converts angle to one of 100
  numbers (3.6° each) so the readout always matches the marks. Author's note:
  "Make the visitor earn the reveal." **Steal:** the ritual BEFORE the door — dial,
  LEDs, bolts — is what makes the swing feel earned. The door alone, without the
  ritual, is just a panel rotating.
- **Combination-Lock OTP: three.js 3D Vault Door —
  https://www.dev3.tech/item/dev3-motion-combination-lock-otp** (Nov 2026). A full
  three.js/WebGL one-time-code input: every digit is a turn of a numbered safe dial
  with a click and a spark; a WRONG code rattles the vault; the RIGHT one retracts
  four bolts and swings the door open on gold light. **Steal:** failure feedback
  (rattle) and the light change (gold light spilling out) are what sell weight.
### 1C. One object, rendered with weight — 2026 SOTD winners in "boring" categories

- **Shift5 — https://shift5.io** (Non-Linear Studio, SOTD Mar 2026; via the Branx).
  Defence software; red-orange, warm grey, black, and a headline so large it barely
  fits ("Op/ Intelligence"). Next to it, a "System Status" list counts ten systems
  in monospaced type — a cockpit instrument panel, which IS the product's world.
  **Steal:** the mono instrument layer — a dial readout / hash fragment / chapter
  strip in IBM Plex Mono next to the vault makes it feel engineered, not decorated.
- **Terminal Industries — https://terminal-industries.com** (REJOUICE + Propagande,
  SOTD Sep 2025, 2026 Webby UX nominee; via the Branx). Homepage plays like a film
  opening: a truck crosses at sunset, headline types itself, then the SAME scene
  switches to how the computer vision sees it — wireframes, points, data.
  **Steal:** show the product's point of view. For HCloud: the same file seen two
  ways — the paper file, then its 1 GiB hashed parts — is the honest version.
  (ZettaJoule, https://zetta-joule.com, SOTD May 2026: the reactor sits INSIDE the
  headline — a small ring-and-spokes vault glyph inside the Fraunces headline
  would do more for legibility than a bigger 3D scene.)
- **TypeSafe AI — https://typesafe.ai** (Fuzzco, Framer, 4 build days, Sep 2026; via
  the Branx). Opens with a loading window from an early personal computer, grainy
  pink/blue clouds, one of the biggest headlines on the list; 4.8M unique visitors
  in weeks (Framer). **Steal:** a loading screen that IS the concept instead of a
  spinner hiding the page. If HCloud keeps any loader, it should be a vault dial
  ticking, not "Loading HCloud…" text.
### 1D. Product-as-object, scroll as chapters — Stripe Press & Zentry

- **Stripe Press — https://stripe.press/** (relaunched Nov 2026; Three.js/WebGL,
  via https://webgpu.com/showcase/3d-books-by-stripe-press/ and
  https://www.madebywho.com/projects/devin-jacoviello/stripe-press-3d-bookshelf/).
  Every book is a 3D hardcover on a shelf; scrolling rotates each book so you see
  spine, cover, back; click to pull it off the shelf and read page by page, with
  page-turn sound and changeable lighting. The whole site is one vertical stack of
  physical objects you fly down — no hero, no card grid. Each book carries exactly
  two colours taken from the physical object (cloth + foil). **Steal:** (a) the
  object IS the navigation — scrolling rotates the thing, it never just translates
  away; (b) colour taken from the thing, not from a brand deck — the vault door's
  colours should come from the vault (ink steel, pine glow).
- **Zentry — https://zentry.com/** (gaming universe; clones documented at
  https://github.com/lawalOyinlola/zentry-clone-awwwards and
  https://github.com/ChandanYdv0402/zentry-award-ui). Full-screen video hero;
  scroll morphs the video container's clip-path (a small frame expands to
  full-bleed); animated titles split into words with 3D rotation
  (`translate3d(10px, 51px, -60px) rotateY(60deg) rotateX(-40deg)`); pinned About
  section with image reveal; bento features with tilt. **Steal:** the clip-path
  morph — a frame that GROWS to swallow the screen is a cheaper, more reliable
  "entering" than a camera dolly, and it works in 2D. If the 3D dolly keeps failing
  to read, a clip-path expansion of the doorway frame is the fallback that still
  feels like passing through.
### 1E. Technique sources — Codrops & the studio teardowns

- **Codrops, "More Than a Portfolio" —
  https://tympanus.net/codrops/2026/04/28/more-than-a-portfolio-building-a-scroll-driven-3d-world-with-something-to-say/**
  A scroll-driven Three.js world (GSAP + ScrollTrigger + Observer + SplitText,
  Blender-baked scenes): hero is an architectural 3D environment; scroll shifts the
  world, camera drifts, the line fades to something more personal. Each section is
  its own scene; scroll maps to camera movement, object animation and reveal timing.
  Input via GSAP Observer (unifies mouse/touch/trackpad); 144 fps on capable
  hardware. **Steal:** snap-scroll via Observer; "each section is its own scene" —
  the vault scene should END at the doorway, the next section is a NEW scene. And
  sync WebGL to DOM: the 3D door and the HTML headline must share ONE progress
  value, or they drift apart (a plausible cause of round 2's "did not read").
- **Codrops, "Scroll-Driven 3D Gallery Along Blender Path"** (Jul 2026, via
  https://tympanus.net/codrops/hub/tag/scroll/): camera on a Blender-authored path,
  scroll = progress along the path. **Steal:** author the camera path in a tool,
  don't hand-tune keyframes in code.
- **Awwwards 3D dossier — https://github.com/drrobotk/drrobotk.github.io/blob/HEAD/docs/superpowers/specs/2026-06-07-awwwards-3d-research.md**
  (Jun 2026): apechain.com (Makemepulse, SOTD Jun 2026) — "1–2 colour palette +
  one moving spotlight behind text — restraint > noise"; Unseen — "Render 2 scenes
  to RenderTargets, blend in a full-screen GLSL noise mask" (portal blend).
  **Steal:** the portal-blend — passing through the door can be a shader dissolve
  between the outside and inside scenes, which reads even when the camera move is
  subtle.

## 2. Verdict on the candidate direction: the bank-vault door

**Verdict: GO — it is a proven jaw-dropping pattern, but only as a RITUAL, not as
a rotating panel. The current round-2 failure modes are exactly the ways this
pattern fails when the ritual is skipped.**

Evidence it is proven (not a guess): Vantor sells it as the headline of a $99
commercial template (wheel spins → bolts retract → door swings open onto the
homepage, once per visit, skippable). Scroll Safe Dial Unlock ships the full
scroll-driven version with exact numbers: dial 24/07/61, 3 LEDs, bolts, door
`rotationY: -112`, contents after. The dev3 three.js OTP component (Nov 2026)
proves it in live Three.js: dial turns, wrong code rattles, right code opens on
gold light. The glyph is pre-loaded: 335 stock vault-door clips on Getty; a round
door + spokes + hub reads as "vault" in under a second with no caption.

Why round 2 read as "grey slab" — the pattern's known failure modes, all visible
in the precedents by their absence:
1. **No mechanism before the move.** A door that just swings is a panel. Every
   working version earns it first: dial turns with ticking numbers, LEDs light one
   by one, bolts retract VISIBLY. The mechanism is the animation; the swing is the
   payoff. Budget the pin as: 0–30% dial, 30–40% bolts, 40–70% swing, 70–100%
   dolly-through. Never spend the whole pin on the swing.
2. **No material.** Grey/green low-poly reads as "slab" because a real vault door
   reads through material cues, not shape: radial brushed-steel texture, rivets /
   bolts around the ring, tick marks + numbers on the dial ring, a heavy hinge
   barrel, a handle that turns. Shape alone (ring + spokes + hub) is necessary but
   not sufficient — the ring needs rivets and ticks to stop being a grey circle.
   Ink steel + pine glow beats grey because the door is DARK and the interior is
   LIGHT — contrast, not colour.
3. **No light change.** In every working version the interior is a different world:
   gold light (dev3), the homepage (Vantor), the contents (Safe Dial). The swing
   must change the lighting — pine glow spilling OUT onto the door face and the
   paper ground, growing as the gap widens. If the interior is the same grey as
   the exterior, the door opened onto nothing.
4. **No interior payoff.** The reveal must contain something legible: the file
   stack, visible as silhouettes through the widening gap BEFORE the camera moves,
   then full Drive-style rows once through. Hallway's rule: light grows as you
   approach, and you step through into a line of copy. The dolly-through must land
   on something — the first feature line, not a blank.
5. **No weight in the ease.** A linear scrub of a 112° swing feels like a
   PowerPoint transition. The precedents use `power2.inOut` on the swing and let
   the dial turns accelerate/decelerate. Scrub the APPROACH (dial + bolts, 1:1 with
   scroll); let the SWING have its own eased timing inside the scrub, so it feels
   heavy, not dragged.

What would make THIS one read instantly as "vault" instead of "grey slab":
- **The dial is the hero glyph, not the door.** A numbered dial ring (00–99 tick
  marks, mono numerals at 12/3/6/9, a top notch) with a spinning spoked wheel in
  the centre is unmistakable at any size, even in the poster.
- **Bolts that move.** Four bolts retracting into the frame is a 10-line animation
  and the clearest "this is a vault" signal after the dial — a MECHANISM, and
  mechanisms are what low-poly scenes lack.
- **Thick doorway.** Hallway: "a doorway as thick as a real wall". A flat plane
  swinging reads as a card; a thick slab swinging reads as a vault.
- **Pine glow + file silhouettes inside, before the swing finishes.** The viewer
  should see the glow and the stack through a 10° gap and already know what is
  inside; the swing then only confirms it.
- **Mono instrument layer.** A dial readout ticking 24 → 07 → 61 and chapter
  captions (`01 / dial`, `02 / bolts`, `03 / open`, `04 / inside`) in IBM Plex
  Mono, Shift5-style — it makes the mechanism feel engineered and gives the pin a
  visible progress signal (see §4).

**One clearly better signature moment, if the door still tests flat:** the
SharpLink move — the vault door never leaves; instead the DOOR ITSELF transforms
chapter by chapter (closed door → dial spins → door opens → door becomes the file
stack → stack becomes a share link). One object, many chapters, pinned while the
copy changes beside it. It is strictly easier to read than a camera dolly because
nothing ever leaves the frame. Try the door ritual first — it has three shipped
precedents; the transform has one.

## 3. The loading-screen-vs-entrance problem — what the best sites do

Source: https://thanor.ai/blog/loading-animation-for-website (Nov 2026; Strix /
Zoomies / Lorikeet / Caravan / Grumps / Kickflip as named cases) + NN/g limits
cited there. Core finding: **a loader cannot paint before the HTML/CSS that
contains it, so it never hides a slow server — it only hides a page that has
already arrived. Most pages need no loader; a 3D scene needs a hand-over, not a
wait.**

Patterns, ranked for HCloud:
1. **The poster IS the first frame (Strix / Zoomies / Lorikeet).** The hero film's
   own frame sits on screen from first paint; the moving version crossfades in
   over 250 ms linear once it can paint (`seeked` + `readyState >= 2`, or
   `loadeddata`). Zoomies goes one earlier: before even the poster paints, the
   page ground is the poster's own sky colour. **For HCloud:** the page ground is
   already paper `#FAF8F5`; the HeroPoster must be pixel-identical to the 3D
   scene's first frame (closed vault door, same angle, same light) so the swap is
   invisible. The poster is not a placeholder — it is frame 0.
2. **Gate the entrance on decode + fonts, with a hard cap (Caravan / Grumps).**
   `img.decode()` promises + `document.fonts.ready`, capped at 2500 ms for images
   and 1200–1500 ms for fonts — whichever comes first, the page shows itself.
   Entrance then runs: scene fades in 1300 ms, settles from 4% higher over 1800 ms,
   copy rises 18 px over 700 ms starting 150 ms in, 90 ms apart, all on
   `cubic-bezier(0.16, 1, 0.3, 1)`. **For HCloud:** the entrance timeline must
   START from the poster state (door closed, copy at rest) — never run while a
   loader covers it, and never hold the page past 1500 ms. A failed asset counts
   as arrived (`.catch(() => {})`) so one broken file cannot hold the page.
3. **An honest percentage loader, ONLY for the 3D scene (Kickflip).** A 300 px
   glass ring with the percentage in wide digits; the count eases toward the REAL
   share of arrivals (images loaded-or-failed + fonts), capped by elapsed time over
   1200 ms so a fast load still reads as a count, never backwards, and after 9 s
   treats everything as arrived. At 100 it holds 200 ms, then the ring scales to
   1.06 and blurs out over 600 ms. Under reduced motion it shows the real share
   and leaves in 250 ms. Loader has `role="progressbar"` + aria values; hidden in
   CSS unless the root has the `js` class, so a failed script can never strand a
   reader behind a ring. **For HCloud:** IF any loader survives, it must be this —
   counting the real three.js chunk + fonts, never backwards, gone by ~1 s, with
   the poster visible behind it. The current "Loading HCloud…" text on a timer is
   the exact anti-pattern the source names: "a timer instead of a count makes a
   cached visit wait as long as a cold one."
4. **LCP consequence (web.dev, via the same source).** Chromium excludes
   `opacity: 0` elements and full-viewport covering elements from LCP. A hero held
   invisible behind a full-screen loader cannot count for LCP until the loader
   leaves — the 2–3 s loader is directly costing the LCP budget. A poster that is
   the scene's real frame can count from the moment it paints. **Fixing the loader
   is also fixing LCP.**
5. **What NOT to do (same source):** a spinner for a sub-second wait (NN/g:
   distracting under 1 s); a loader on every page/route; hiding a page that has
   arrived ("animate on top of it"); stalling at 99 or counting backwards; no
   timeout; loader exits that shift layout (reserve every box, move only with
   transform/opacity). **For HCloud:** no loader on `/app` or repeat visits; the
   vault intro (if kept as a once-per-visit moment, Vantor-style) must be
   skippable and must never replay on theme toggle.

## 4. Pinned heroes (200–300 vh) without feeling like scroll-jacking

Sources: https://github.com/sandrohub013/awwwards-skill/blob/HEAD/references/07-scroll.md
(Awwwards skill); https://www.studiofieldwork.in/insights/scroll-storytelling-without-scrolljacking
(Sep 2026); https://freedesignmd.com/lexicon/horizontal-scroll-section and
https://freedesignmd.com/lexicon/sticky-pin. Agreement across all four is unusually tight:

1. **The test:** if the user can scroll past the animation at their own pace —
   fast, slow, straight through — with the normal scroll gesture, it is not
   scroll-jacking. `scrub` ties progress to scroll position, not time, so there is
   no "animation finishes, then scroll resumes" state. (Studio Fieldwork.)
2. **One progress value.** Drive ONE normalized 0–1 progress per scene and derive
   everything from it; never ten independent triggers. Sub-ranges keep the
   choreography readable (dial 0–0.3, bolts 0.3–0.4, swing 0.4–0.7, dolly 0.7–1.0).
   Scrub 0.4–1.0 adds inertia; scrub `true` (1:1) feels rigid. (Awwwards skill.)
3. **Length from beats, not from vibes.** Pinned length = 1.5–3 vh per beat; a
   4-beat door ritual justifies ~250–300 vh and no more. "Too long and users feel
   trapped." Total pinned travel under ~5 vh; pin no more than one thing at a time.
   (Awwwards skill; freedesignmd: ~300 vh for three or four steps.)
4. **A visible progress signal converts complaints into pacing.** A counter, a
   rule, a chapter label — "this single detail converts 'scroll-jacking' complaints
   into 'considered pacing'." (Awwwards skill.) For HCloud: the mono chapter strip
   (`01 / dial — 02 / bolts — 03 / open — 04 / inside`) + a thin pine progress rule.
   This is the cheapest fix in the whole note.
5. **Lenis discipline.** `duration` 1.0–1.2; above ~1.4 the page feels laggy and
   jurors call it scroll-jacking. Keep the native scrollbar and scroll position;
   `syncTouch: false` on touch; destroy Lenis under `prefers-reduced-motion`;
   anchor links must still work. (Awwwards skill.)
6. **Never mix scrub and toggleActions on one trigger** — the single most common
   source of the jumpy fighting-the-user feeling. Pick one. (Studio Fieldwork.)
   Round 2 mixed a scrubbed scene transform with time-based entrance/pointer motion
   on the same scroll range; keep the pin purely scrubbed.
7. **Build the finished state first, rewind for motion-OK only.** Server-render
   the finished state (readable with JS disabled); Motion then rewinds it for
   motion-OK visitors, scoped with `matchMedia`, so reduced-motion and small-screen
   visitors get simple once-only reveals instead of a pinned sequence. Under
   `prefers-reduced-motion: reduce` the finished state appears immediately — no
   pin, no scrub, not a slower version of the same effect. (Studio Fieldwork.)
8. **Safest high-value pattern (if the pin still feels risky): sticky + scrolling
   text column.** Media column `position: sticky; top: 0; height: 100svh`, text
   column scrolls past. Zero scroll-jacking, high perceived craft. On mobile,
   replace the pin with a native vertical stack, never a pinned hijack on touch.
   (Awwwards skill; freedesignmd.)
9. **Exit with a destination.** The pin must release INTO the next section, not
   into a void: the dolly-through lands on the first feature line / HowItWorks
   (United Carriers' white page, Hallway's closing line). Round 2's "flatten and
   leave" is what happens when the exit has no destination — the scene shrinks
   because it has nowhere to go.

## 5. Steal / avoid (round 3 deltas only — round 2 §6 still stands)

**Steal:** the door RITUAL (dial → LEDs → bolts → swing → dolly), not the door
alone; a thick doorway; pine glow spilling out as the gap widens; file silhouettes
visible through a 10° gap; the dial as hero glyph (numbered ring, mono readout
ticking 24/07/61); mono chapter strip as the pin's progress signal; poster = frame
0 with the paper ground already correct; entrance gated on `decode()` +
`fonts.ready` capped at 1500 ms; an honest % loader only if the 3D chunk needs one
(real arrivals, never backwards, gone by ~1 s); one 0–1 progress value, sub-ranged;
Lenis 1.0–1.2; the exit lands on copy. **Also steal:** Zentry's clip-path
frame-expansion as the 2D fallback for the dolly; Stripe Press's "colour from the
object" rule; Shift5's mono instrument layer; Terminal's "show the product's point
of view" (file → hashed parts) as the inside-the-vault beat.

**Avoid:** a timer-based "Loading HCloud…" screen of any length; a hero held at
`opacity: 0` behind a loader (kills LCP); a door that swings with no dial/bolts/
light change (a grey panel); a flat-plane doorway; a camera that pulls back into
nothing; scrub `true` 1:1 on the swing (rigid) or a linear swing (weightless);
mixing scrub + toggleActions on one trigger; pinning past ~300 vh; Lenis duration
above 1.4; a loader on repeat visits or on `/app`; replaying the entrance on theme
toggle (the door ritual must not replay either).

## 6. Ranked recommendation

1. **Build the door ritual (first, and the only signature moment).** Pinned
   ~250–300 vh hero, one 0–1 progress: dial turns with ticking mono readout
   (0–30%), bolts retract (30–40%), door swings on a thick hinge with eased
   sub-range timing and pine glow spilling out (40–70%), camera dollies through
   the doorway onto the file stack and lands on the first feature line (70–100%).
   Door in ink steel with rivets + dial ticks; interior pine-lit with file
   silhouettes visible from a 10° gap; mono chapter strip + pine progress rule.
   Highest-evidence direction in this round: three shipped precedents (Vantor,
   Safe Dial, dev3 OTP) + two fly-through precedents (United Carriers, Hallway).
2. **Fix the load handoff in the same build, before any more scene work.** Kill
   the 2–3 s loader; paint the poster (frame 0: closed door, same angle/light) on
   the paper ground instantly; gate the entrance on `fonts.ready` + first-frame
   decode, cap 1500 ms; entrance starts FROM the poster state. No entrance can
   read while a loader covers it — this is the fix for weakness #1.
3. **Make the exit land.** The dolly-through ends on a line of copy (HowItWorks
   head or the first feature), the way Hallway ends on its closing line and United
   Carriers ends on its white page. If the dolly cannot be made to read in the
   user's browser, fall back to Zentry's clip-path frame expansion (doorway frame
   grows to full-bleed) — same "passing through" feeling, 2D, deterministic.
4. **Hedge (only if the live door still tests flat):** the SharpLink variant —
   the door never leaves; it transforms chapter by chapter in place. Do not build
   both; the door ritual is the bet, the in-place transform is the fallback.
5. **Do not build:** a pre-rendered Apple-style image-sequence scrub as the
   primary (sharper and deterministic — 60–200 WebP frames, binary-priority
   loading — but it costs a render pipeline HCloud does not have, and the live
   door has stronger precedents for THIS metaphor). Keep it as the documented
   fallback if live WebGL cannot hold 60 fps.

## 7. Sources consulted (live, 2026-11-28; all different from rounds 1–2)

- 2026 SOTD winners + analysis: https://thebranx.com/blog/best-tech-startup-websites (United Carriers, SharpLink, Shift5, Terminal Industries, TypeSafe AI, Cerebrium, Seasats, ZettaJoule); https://www.awwwards.com/websites/winner_category_no-code/
- Door / vault precedents: https://marketplace.framer.com/marketplace/templates/vantor-private/ ; https://webdevpuneet.com/ui-snippets/scroll-safe-dial-unlock/ ; https://webdevpuneet.com/blog/6-free-scroll-and-cursor-interactions-you-havent-seen-zipper-receipt-printer-safe-dial-and-more/ ; https://www.dev3.tech/item/dev3-motion-combination-lock-otp ; https://motionarray.com/stock-motion-graphics/big-round-golden-vault-door-opening-1848766/
- Fly-through / doorway: https://www.framer.com/marketplace/components/hallway/ ; https://unitedcarriers.com ; https://www.seasats.com ; https://www.sharplink.com
- Product-as-object: https://stripe.press/ ; https://webgpu.com/showcase/3d-books-by-stripe-press/ ; https://www.madebywho.com/projects/devin-jacoviello/stripe-press-3d-bookshelf/ ; https://zentry.com/ ; https://github.com/lawalOyinlola/zentry-clone-awwwards ; https://www.realexis.com/portfolio-collections/selection/keepers (KPR Verse)
- Technique: https://tympanus.net/codrops/2026/04/28/more-than-a-portfolio-building-a-scroll-driven-3d-world-with-something-to-say/ ; https://tympanus.net/codrops/2026/02/02/building-a-scroll-revealed-webgl-gallery-with-gsap-three-js-astro-and-barba-js/ ; https://tympanus.net/codrops/hub/tag/scroll/ ; https://github.com/goodman-pro/helm/blob/HEAD/workspace/builder/research/craft/teardowns.md ; https://github.com/drrobotk/drrobotk.github.io/blob/HEAD/docs/superpowers/specs/2026-06-07-awwwards-3d-research.md ; https://dappasol.com/guides/best-cinematic-website-studios/ (Active Theory, Resn, Obys, Locomotive, Basement Studio)
- Apple-style scrub (fallback): https://ui.wensity.com/blog/how-to-recreate-apples-scroll-driven-product-pages-in-react ; https://www.flowedgeai.com/en/insights/apple-scroll-animation-engineering ; https://scrollytelling.ai/apple-style-scroll-animation/ ; https://www.aicssanimations.com/guides/apple-style-scroll-animations
- Load handoff: https://thanor.ai/blog/loading-animation-for-website (Strix, Zoomies, Lorikeet, Caravan, Grumps, Kickflip; NN/g limits; LCP/CLS)
- Pinned-hero / anti-scroll-jacking: https://github.com/sandrohub013/awwwards-skill/blob/HEAD/references/07-scroll.md ; https://www.studiofieldwork.in/insights/scroll-storytelling-without-scrolljacking ; https://freedesignmd.com/lexicon/horizontal-scroll-section ; https://freedesignmd.com/lexicon/sticky-pin
- Spline (checked, not recommended — paid Hobby $12/mo, excluded by no-pay rule; free tier watermarks): https://www.samdespo.com/tools/spline
- Not used: no citable FWA winners page was reachable in this pass, so no FWA entry is claimed. Stripe Sessions' own page was not needed — Stripe Press (Nov 2026 relaunch) is the stronger, citable Stripe reference.
