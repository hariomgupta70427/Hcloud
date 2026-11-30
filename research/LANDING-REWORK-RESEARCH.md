# HCloud Landing — Hero Rework Research

- **Date:** 2026-11-28 (live web research, same day). **Status:** Research only — no code
  changed, no repo touched, no dependency added, no spending, no accounts.
- **Brief:** User has seen Phase 1 live and calls the hero "poor / not well crafted" — wants
  more motion graphics, cleaner yet jaw-dropping animation, scrollable animation.
- **Current hero (baseline to beat):** `src/components/landing/VaultScene.tsx` — the only
  file importing `three`. Spheres-on-blocks cloud + folder stack over a paper plane, gentle
  ±0.1 rad sway, cloud bob (~12 px, 6–7 s), mouse parallax. Copy: "Your Telegram is your
  cloud drive." with a Motion split-text reveal. One engine (Motion), one easing
  `cubic-bezier(0.22, 1, 0.36, 1)`. Lenis is installed (desktop only) but the hero itself
  is not scroll-driven.
- **Identity (non-negotiable):** Ink & Pine — warm paper light `#FAF8F5` / deep warm ink
  dark `#121110`, one pine-green accent `#15803D` / `#4ADE80`, Fraunces + IBM Plex
  Sans/Mono. NO purple-everywhere, no lavender tiles, no generic system-sans, no
  AI-generic look. The hero must look handcrafted and editorial, not a template with a
  3D widget bolted on.

## 0. Diagnosis — why the current hero reads as bland

1. **One object, one motion.** Everything sways at the same amplitude/period, so the eye
   reads a screensaver, not a scene. Winners give every layer a different speed, depth
   and job (§1–§2).
2. **No load choreography.** The split-text reveal is the only entrance. Winners run one
   timeline: nav → eyebrow → headline (word/char stagger) → subhead → CTAs → scene
   builds itself in — 0.8–1.25 s total, never 2 s+.
3. **No scroll story.** Scrolling does nothing to the hero except move it off-screen. In
   2026 the scroll *is* the hero: camera moves, object transforms, copy hands over to
   the next section.
4. **No interaction payoff.** Mouse parallax is the only response, and it is subtle.
   Winners give the pointer a visible job: reveal, orbit, scatter, drag, or a beam that
   travels a wire.
5. **No depth.** One plane, one stack, flat lighting. No foreground/background parallax,
   no fog, no particle field, no depth-of-field — nothing for a camera to travel through.
6. **Static frame looks like a template.** Strip the motion and the composition is centred
   headline + centred object. Winners' still frames already look deliberate: oversized
   editorial type, one bold field colour, a grid that breaks once on purpose.

## 1. Awwwards-winning heroes — what makes them memorable

Pattern across 2026 SOTD/SOTM winners: art direction first, directed motion second,
performance third. "Take away the animation and the static frames still look like
*someone* made them on purpose." Motion is choreography, not effects.

- https://hireadrian.com/award-winning-websites/ — 14 verified 2026 Awwwards winners with
  per-site breakdowns; shared pattern is oversized type + scroll-driven storytelling.
- https://www.hontran.dev/blog/best-award-winning-websites-2026 — Awwwards juror's 2026
  roundup; the gap between a 6.5 and a 9 lives in art direction, directed motion, 60 fps.
- https://github.com/juliobsz/skills/blob/main/awwwards/references/art-direction.md — Probed
  live Oct 2026: one grotesk + one contrasting serif, display type 60–200 px, tracking
  −0.02 to −0.05 em, colour from the work (mostly monochrome + one bold field colour).
- https://github.com/ibrahimhandour/divi-skill/blob/HEAD/references/teardowns/motion-analysis-report.md — Full teardown of Jeton (Bürocratik, Awwwards SOTD ~7.55): Lenis +
  GSAP + Rive + Matter.js; hero is one always-moving object (a coin — "money never stands
  still") on a solid field colour; signature moment is a *single* scroll-scrubbed device
  morph (desktop → mobile → physical card), not ten small animations.
- https://github.com/hosnainrafi/designgate/blob/HEAD/docs/award-winners-2025-2026.md — 2025–26
  record book: Lando Norris (SOTY 2025, one acid accent `#D2FF00` on black, Rive + WebGL),
  Oryzo (SOTM Apr 2026), Bruno Simon (SOTM Jan 2026, playable Three.js world).

**Named winners worth opening and watching (not copying):**
- **Lando Norris (OFF+BRAND, SOTY 2025)** — Editorial/magazine art direction, oversized
  condensed type, drifting topographic lines, cinematic scroll; one neon accent only.
- **Jeton (jeton.com, Bürocratik)** — One brand object always in motion; pre-rendered 3D
  scrubbed to scroll beats live WebGL for sharpness; Matter.js flag physics as a play moment.
- **Noomo, "The Power of Storytelling" (SOTD 2026)** — WebGL manifesto flying through fire
  and ice; the studio demonstrates storytelling instead of describing it.
- **Victor Furuya '26 (SOTD 2026)** — Kinetic typography + physics-feeling scroll; letters
  stretch, snap and recombine on scroll; the page is a playable instrument.
- **Scout Motors (E-commerce of the Year 2026)** — Cinematic 3D vehicle configurator; the
  product *is* the hero and the scroll is the showroom.
- **By-Kin (SOTD + Developer Award + FWA)** — Restraint as craft: confident editorial type,
  weighted smooth scroll, transitions that never call attention to themselves.
- **Iventions (SOTD + Developer Award)** — Three.js scene treats each project like a spotlit
  installation; GSAP paces reveals like a guided walk-through, not a grid.
- **Mat Voyce (SOTD, GSAP Site of the Year 2025 nominee)** — Type-in-motion only: letters
  stretch, snap and recombine on scroll, timeline-driven, never blocking reading.

**What winners share (steal the pattern, not the site):**
1. Something moves at rest — on 16 of 19 probed winners pixels kept changing with the
   pointer still (WebGL, video, drifting shapes, slow type). A still page is the exception.
2. One signature transform beats ten effects — Jeton's device morph, Oryzo's single object,
   Lando's scroll story. Pick one, budget everything around it.
3. A short loader / choreographed handoff on first visit (counter, bar, logo build), then
   the hero timeline. HCloud needs its own 0.6–1.0 s version, not a blank paint.
4. Native cursor kept on 19 of 19 probed winners; a follower dot appears on only 4. Do not
   replace the cursor — HCloud is a utility, not a portfolio.
5. Colour comes from the work: mostly monochrome + one bold field colour. That is exactly
   Ink & Pine (paper/ink + one pine accent) if the hero commits to it instead of hedging.
6. Performance is judged: jurors throttle CPU 4× and Fast 3G; a 3D hero dropping to 18 fps
   or a 9 MB first paint will not win. Beauty *at 60 fps* is the discipline.

## 2. Three.js showpieces — techniques that read as craft

- https://www.utsubo.com/blog/best-threejs-websites-2026 — Best single survey for this
  brief: 8 live 2026 sites, one nameable technique each, with "what to steal" per site.
- https://thanor.ai/blog/three-js-website-examples — Rebuild notes on Bruno Simon, abeto,
  Lusion/Oryzo, Why Zero; scroll = camera on a rail, reader controls only the speed.
- https://thanor.ai/blog/best-3d-websites — Eight 3D sites with published stacks; pinned
  scroll stages of 3.6–4.6 screens are the directed length for a scrubbed sequence.
- https://dappasol.com/guides/3d-website-examples/ — 12 live 3D sites re-checked Nov 2026;
  rule: "if nothing reacts to scroll/cursor/thumb, a video would have done it cheaper."
- https://tileio.com/c/3d-website-templates — 12 template deconstructions; Grid City (scroll
  flies camera aerial → street level) and Orbital (dotted globe + arcs — a small scene can
  carry a hero) are the useful ones for HCloud.
- https://openlandingpage.vercel.app/landing-page-templates/category/threejs — 29 MIT
  Three.js landing templates (Next.js + Lenis/Motion); SURFACE/08 is a hero-background lab
  of 8 GPU surfaces — a *technique* catalogue, not a design to lift.
- https://github.com/AleBrito124356/threejs-hero-collection — Five single-file Three.js hero
  backgrounds (particles, waves, aurora, terrain, orb) with teaching comments; correct
  hygiene: pixel-ratio cap at 2, dispose geometry/material/renderer on unmount.

**Named showpieces (one line each):**
- **Oryzo (Lusion, oryzo.ai, SOTM Apr 2026)** — A cork coaster rendered like a flagship
  device: real weight/inertia easing, scroll moves the camera through true Z-depth, film
  grain + light leaks; restraint is the point, every frame is about the one object.
- **Bruno Simon (bruno-simon.com, SOTM Jan 2026)** — Drivable Three.js island with weather /
  seasons / lap leaderboard (WebGPU + TSL + Rapier); the portfolio *is* a playable artifact.
- **Igloo Inc (abeto + Bureaux, SOTY 2024)** — Scroll past projects as uniquely-shaped blocks
  of ice, ending in a particle field with sound; custom ice shaders do the heavy lifting.
- **Hubtown (hubtown.co.in, SOTD Jun 2026, Unseen Studio)** — Glowing 3D monolith over a dark
  reflective landscape + mouse-reveal; one well-lit object dignifies a "boring" B2B brand.
- **Shopify Editions (shopify.com/editions/spring2026)** — Scroll-sequenced reveal, each
  section its own staged moment, type scatters and reforms; Winter '26 pairs Three.js
  headline scenes with plain HTML cards for the 150 updates — 3D for the moment, HTML
  for the list. (60 screens of scroll; the cautionary scale reference, not a target.)
- **Sleep Well Creative (SOTD Jan 2026)** — Scroll-driven illustrated 3D narrative; hand-drawn
  art direction + Three.js stage, each scroll beat advances narrative and visuals together.
- **Explore Primland (SOTD Feb 2026)** — Cinematic aerial flythrough of real terrain with fog
  and a gliding scroll camera; a place made explorable from the air.
- **Cartier Watches & Wonders 2026 (Immersive Garden, SOTD)** — Six self-contained 3D alcoves,
  one per watch, scrolled like museum rooms; hidden gestures reward curiosity.
- **IVRESS (FWA SOTM May 2026)** — WebGPU renderer + WebGL fallback, shaders authored once in
  TSL for both backends; motion deliberate, scene graph budgeted not brute-forced.
- **Lusion v3 (lusion.co, SOTY 2023)** — Houdini-baked vertex-animation 3D + generative cloth
  and particles in real-time Three.js; editorial-clean type lockups over the 3D.

**Techniques to steal (ranked by effort):**
1. **One object, rendered with weight (low–medium)** — Single hero object, real inertia,
   lighting, reveal-on-interaction. Out-performs a busy scene. *Directly applicable: the
   HCloud vault/cloud is the one object; give it mass, not sway.*
2. **Scroll as narrative device (medium)** — Stage each section as a beat: entrance, hold,
   exit. Dense pages feel premium instead of like a wall of cards.
3. **Scroll-driven camera on a rail (medium)** — Camera path is authored (keyframes), scroll
   only controls speed/progress. Never let scroll drive raw rotation — it feels seasick.
4. **Layered depth + fog + particles (low–medium)** — Foreground/midground/background at
   different parallax speeds, a soft particle field (file shards / paper motes), fog for
   depth cueing. Cheap GPU cost, huge perceived depth.
5. **Mouse-reveal / pointer as light (low)** — Cursor uncovers detail, acts as a light
   source, or pulls a field (Hubtown, Tileio Stormbox lightning). One clear verb.
6. **Pre-rendered scrub instead of live WebGL (medium)** — Jeton/Apple model: render the
   hero move once (image sequence / Rive), scrub frames to scroll. Sharper, cheaper,
   deterministic on weak GPUs. Keep as the fallback if live WebGL cannot hold 60 fps.
7. **A scene per item (high)** — Cartier's alcoves. Overkill for the hero; relevant only if
   the Features bento ever gets a 3D treatment (not in this rework).

## 3. React Bits / Magic UI / Lenis — scroll-driven work

- https://reactbits.dev/ (component pages at `reactbits.dev/text-animations/<Name>`,
  `/backgrounds/<Name>`, `/components/<Name>`) — 130+ copy-paste MIT components; the model
  is *port the effect, don't bulk-import the library*.
- https://github.com/kmshihab7878/claude-code-setup/blob/HEAD/claude-code-setup/skills/react-bits/SKILL.md — Full 130-component catalogue + dependency map: `motion` for most
  text/UI, `gsap` + `@gsap/react` for scroll text (ScrollFloat, ScrollVelocity, SplitText).
- https://motion.dev/examples/react-lenis-smooth-scroll — Canonical Motion + Lenis example:
  `ReactLenis` + `useScroll` + `useTransform`, scroll-linked progress bar and parallax,
  `scrollTo` with 1.6 s `easeInOut`. The exact pattern HCloud already has the deps for.
- https://pro.reactbits.dev/docs/templates/ai-app-template — AI App template: WebGL orbit
  field behind the hero, video that grows on scroll, pinned phone walkthrough,
  velocity-reactive marquee, Lenis auto-disabled for reduced motion. Closest single
  template to this brief.
- https://magicui.design/docs (registry `https://magicui.design/r/<name>.json`) — ~80
  copy-paste components, Tailwind + Motion native, almost no WebGL (better LCP). HCloud
  already uses Animated Beam in HowItWorks — stay in that family.
- https://github.com/badmuriss/incredibly-pretty-websites/blob/HEAD/reference/component-libs.md — "Magic UI is the default, React Bits the curated secondary"; one feature accent
  per section, never five; heavy WebGL is spectacle-only.
- https://github.com/winchxyz/loupe/blob/HEAD/baseline/library/techniques/magic-ui-components.md — Per-component technique notes: Animated Beam = SVG quadratic-bezier +
  travelling gradient pulse; Marquee = duplicated flex row translated linearly; Particles =
  100–200 canvas dots, one brand tint, behind the hero.
- https://github.com/fastuber/award-winning-web-design/blob/HEAD/skills/award-winning-web-design/references/recipes/hero-lenis-gsap-webgl.md — Canonical wiring: ONE RAF loop
  (GSAP ticker drives Lenis *and* shader uniforms), `lenis.on('scroll', ScrollTrigger.update)`,
  SplitText headline, scrubbed `uProgress` uniform. "Double-RAF is the #1 source of hero
  jitter." GSAP ≥3.13 is 100% free incl. SplitText + ScrollTrigger (Webflow, Apr 2025).
- https://github.com/fastuber/award-winning-web-design/blob/HEAD/skills/award-winning-web-design/references/motion-and-scroll.md — Motion model: animate only `transform` /
  `opacity` / `filter` / `@property`; never `top`/`left`/`width`; `clip-path` for wipes;
  reveals `power3.out`/`expo.out`/`cubic-bezier(0.16,1,0.3,1)`; page transitions 0.8–1.25 s;
  char stagger 0.01–0.02 s, line stagger 0.04 s. Every pattern ships a
  `prefers-reduced-motion` fallback — non-negotiable.

**Components worth studying for HCloud (copy-paste source, restyle to Ink & Pine):**
- **React Bits — ScrollStack** (needs Lenis) — Cards pin and stack on scroll with depth
  layering. The Features/HowItWorks story in one gesture.
- **React Bits — ScrollReveal / ScrollFloat** (GSAP) — Text unblurs / floats word-by-word
  on scroll. The manifesto line should *arrive* this way, not just fade in on load.
- **React Bits — ScrollVelocity** (Motion) — Marquee whose speed/distortion scales with
  scroll velocity. Use once, for the proof strip, never in the hero itself.
- **React Bits — BlurText / SplitText** (Motion / GSAP) — Blur-to-focus and staggered
  char/word entrance. BlurText is the cheaper, softer upgrade to the current split-text.
- **React Bits — TextPressure / VariableProximity** — Type responding to pointer proximity.
  Reserve for one word only ("Telegram" or "drive") or skip — gimmicky across a headline.
- **React Bits — Silk / Threads / DotGrid / LightRays** (backgrounds) — GPU backgrounds in
  restrained palettes. Silk in warm paper + pine could be the *static* hero texture under
  the 3D scene; DotGrid is the Linear-style paper texture HCloud already leans on.
- **Magic UI — Animated Beam** (already in use) — Extend the HowItWorks beam upward into
  the hero: phone → Telegram → vault, one travelling pulse. The "how it works" in one line.
- **Magic UI — Text Reveal / Blur Fade** — Scroll-linked word-by-word opacity reveal (the
  Linear/Notion manifesto pattern). Zero WebGL cost, huge editorial payoff.
- **Magic UI — Marquee / Number Ticker / Border Beam** — Proof strip (honest numbers only),
  count-up stats, travelling light on the hero card border. One per section, max.
- **Magic UI — Orbiting Circles** — Pure Motion + SVG, could ring the vault with file-type
  chips. (Globe needs `cobe` — a new dep; avoid, see §8.)

## 4. Premium cloud / product landing pages — how their heroes move

- https://framerwebsites.com/blog/framer-landing-page-examples — 2026 patterns: Linear is
  the archetype (scroll animates the product mockup through use cases without a click);
  Notion/Cron/Raycast use the vertical step-by-step scroll sequence.
- https://github.com/xxtomm/spell-ui/blob/HEAD/content/blog/best-saas-landing-pages.mdx — 25
  SaaS landings: Linear (hero is pure text, copy that confident), Vercel (terminal animation
  showing deployment in real time), Raycast (actual product UI, features revealed by smooth
  purposeful scroll), Arc (playful type, unconventional layout), Rive/Spline (the page *is*
  the demo).
- https://simstim.astrel.sh/research/website/ — Headless-Chrome study (Oct 2026): first
  screen shows the product; motion has a still twin; weight comes from PNG screenshots /
  video, not code; Linear hero = large left headline + big HTML product mockup on a soft
  glow; Vercel hero = Three.js with a still twin; Raycast = 2.6 MB first load, 41.7 MB
  scrolled (PNG screenshots — the cautionary tale).
- https://docs.aiblueprint.dev/landing-page — Screenshot gallery (Jul 2026, 1440×1000):
  Raycast = premium dark polish + command-surface visuals; Linear = precision storytelling;
  Arc = expressive launch energy; Screen Studio = dark demo-first hero, giant promise,
  centred product video.

**Per-product notes (open the live sites; feel the behaviour, don't copy screenshots):**
- **Linear (linear.app)** — Restraint as luxury. Headline + HTML product mockup animating
  *through use cases* on scroll (issue → sprint → roadmap). No 3D, no noise; the motion
  *is* the product demo. Lesson: the vault UI itself, animated through real flows
  (drop file → chunk → Telegram → appear in Drive), beats any abstract cloud.
- **Vercel (vercel.com)** — Black triangle lit by 72 LEDs, pointer-reactive edges, drag a
  file and it becomes a prism ("Drop to deploy"). WebGPU where possible, WebGL fallback,
  same shaders in a worker. Lesson: one interactive verb (drag a file onto the hero) can
  carry the whole page — and HCloud's verb is literally "drop a file."
- **Raycast (raycast.com)** — Website mirrors app speed: near-instant hovers, keyboard-first,
  features revealed by scroll with zero wasted motion. Lesson: density without overwhelm.
- **Dropbox (dropbox.com)** — The cloud-storage hero reference: bold flat colour fields,
  huge type, product UI as illustration, playful but disciplined. Lesson: cloud products
  win on *clarity + one colour field*, not 3D spectacle; HCloud's paper/ink/pine is
  already this language — commit to it harder.
- **Notion (notion.so)** — Minimal hero, razor typography, scroll-driven step sequence (the
  product explains itself as you scroll). Lesson: manifesto line + three scroll beats can
  replace a whole features section.
- **Arc (arc.net)** — Breaks SaaS conventions: playful type, unconventional layout, hero
  animations that double as product demos. Lesson: personality in the pauses, not the
  noise — one witty beat (the vault *catching* a falling file) beats a particle storm.
- **Stripe (stripe.com)** — Gradient animations tied to scroll, not decoration; code blocks
  that morph on scroll; colour leads the eye. Lesson: tie every gradient/beam to a scroll
  position or a real data flow, never to decoration.
- **Apple AirPods Pro page** — Pre-rendered scroll sequences (not live 3D) + AR Quick Look.
  Lesson: the highest-polish scroll stories are often *played back*, not rendered live —
  keep this as the fallback if live WebGL cannot hold 60 fps on mid-range hardware.

## 5. Design directions for HCloud — 5 concrete options (all Ink & Pine)

All five keep the existing stack (three 0.187, Motion 14.14, Lenis 1.3.29), the warm paper /
ink palette, Fraunces + Plex Sans/Mono, and the live logo. They differ in what the *one
signature moment* is. Pick one as the hero; the others become supporting beats or are cut.

### A — "The Vault Opens" (RECOMMENDED: lowest risk, highest craft per effort)
The hero is a single object with weight — the vault/cloud — and scroll *opens* it. On load
the cloud assembles (spheres settle with inertia, staggered, expo-out); on scroll the camera
dollies through true Z-depth *into* the vault (pinned 250–300 vh hero, authored camera
rail, scrub 0.3–0.8), file cards fan out past the camera, and the headline hands over to
HowItWorks. Idle: slow orbit drift + one pine pulse travelling the vault rim (BorderBeam
idiom in 3D). Pointer: orbit drag with inertia (not just parallax), cursor as a warm light.
*Fit:* Oryzo + Hubtown pattern; the vault *is* the product metaphor. *Effort:* medium —
rework VaultScene camera rig + scroll progress via Motion `useScroll`/`useTransform`;
no new deps. *Risk:* camera-through-object clipping needs authored keyframes, not raw
scroll mapping.

### B — "Drop a File" (highest wow, most HCloud-specific)
Vercel's drag verb, rebuilt for HCloud. The hero *is* the product demo: a file chip falls,
the vault catches it, it splits into 1 GiB hashed parts (visible paper slips fanning out,
each stamped with a mono hash fragment), the parts fly to Telegram (Animated Beam pulse),
and the file appears in a Drive-style row. On scroll the sequence replays as a scrubbed
timeline; on desktop the user can drag one of three file chips into the vault themselves.
Chapters with mono captions (`01 / drop`, `02 / split`, `03 / send`, `04 / stored`).
*Fit:* the product's true story (Telegram *is* the drive, files split with no 2 GiB cap)
told as motion, not copy; honest proof, not decoration. *Effort:* medium-high — new
choreography + drag + pinned scroll; still zero new deps. *Risk:* most complex to tune;
drag must degrade to auto-play on touch.

### C — "Paper, Ink & Pine — editorial scroll story" (lowest WebGL risk)
Demote 3D to atmosphere, promote type to hero. Oversized Fraunces headline with
ScrollReveal word-by-word unblur; behind it a restrained Silk/DotGrid paper texture + a
slow pine particle drift (100–200 dots, one tint); the VaultScene becomes a small,
beautifully-lit object at the side that *rotates through its faces* as you scroll
(front → open → files → share link). Below, a pinned manifesto (Text Reveal) and a
ScrollStack of three feature cards. Pointer: VariableProximity on one word only.
*Fit:* By-Kin / Linear restraint; the static frame alone looks designed; fastest to ship
and safest on perf/LCP. *Effort:* low–medium, mostly 2D Motion + existing scene reused
small. *Risk:* least spectacular — only pick if A/B prove too heavy, or as the *mobile*
hero (see §7).

### D — "The Telegram Wire" (best storytelling, reuses existing Animated Beam)
The hero visual is a living diagram: phone (left) → Telegram (centre) → vault (right),
connected by beams with travelling pine pulses. On scroll the camera follows the pulse
along the wire: files visibly travel it, the vault fills (real file rows appearing, hash
stamps, a 30-day share expiry ticking on one link). The 3D scene is the *wire itself* —
a ribbon/beam in 3D space with depth, not a flat SVG. Load: beams draw in (clip-path
wipe), pulses start. Pointer: hovering a node pauses its pulse and shows its real detail.
*Fit:* extends the HowItWorks Animated Beam the user already approved; explains the
product in one glance; the wire gives the camera a natural rail. *Effort:* medium — 3D
ribbon + camera rail + beam sync; zero new deps. *Risk:* can read as "explainer graphic"
rather than "hero" unless type and lighting are confident enough.

### E — "Particle Vault" (most spectacle, highest perf risk)
The cloud is not a mesh — it is ~2,000–4,000 pine/ink paper-mote particles in a
Fibonacci-sphere distribution (structured, not random cloud) that *forms* the vault on
load, disperses and reforms on scroll (Shopify Editions particle-dispersing type), and
reacts to the pointer like a field. One points geometry + custom shader; headline sits
over it in Fraunces. Load: particles converge scattered → vault (1.2 s, expo-out). Idle:
slow breathing displacement via layered noise. Scroll: vault disperses into a stream
flowing toward Features.
*Fit:* most "jaw-dropping" at first glance; the most reusable Three.js hero pattern.
*Effort:* medium — one points geometry + shader, well-trodden path. *Risk:* highest GPU
cost; easiest to slip into generic "particle hero" AI-template look — only works if the
particle *shape* is unmistakably the HCloud vault/logo and the palette stays
paper/ink/pine; needs the strictest perf budget (§7) and a poster fallback.

**Recommendation:** Build **A first** (fixes the actual complaint — weight, depth, scroll —
with the least new risk), **fold B's drop → split → send beats into A's scroll chapters**
as the pinned sequence, and keep **C as the mobile/reduced-motion hero**. D is the
fallback if the vault object cannot carry the scene alone; E only if A tests flat in the
user's browser and he still wants more spectacle.

## 6. Steal vs avoid

**Steal:** one signature transform, one hard idea, budget everything around it (Oryzo,
Jeton). Scroll as narrative: pinned hero 250–300 vh, camera on an authored rail, scrub
0.3–0.8, chapters with mono captions. Single RAF loop: GSAP ticker *or* Motion frame loop
drives Lenis *and* the scene; never two `requestAnimationFrame` loops (the #1 hero-jitter
source). Load choreography as one timeline (0.8–1.25 s): nav → eyebrow → headline → CTAs
→ scene; char stagger 0.01–0.02 s, line stagger 0.04 s, expo-out easing. Animate only
`transform` / `opacity` / `filter` / `clip-path`; never layout properties. Something moves
at rest — but it must be the *concept* moving (vault breathing, pulse travelling the wire),
not decoration. The product UI as the hero (Linear, Raycast): real Drive-style rows, real
hash fragments, real 30-day expiry — motion that demonstrates, not decorates. One
interactive verb (Vercel drag, Hubtown mouse-reveal): HCloud's verb is "drop a file."
Pre-rendered scrub as a legitimate alternative to live WebGL (Jeton, Apple): sharper,
cheaper, deterministic on weak GPUs. Honest proof strip: no invented numbers (Phase 1
rule stands).

**Avoid:** stacking effects (aurora + particles + beams + tilt + marquee in one hero — one
accent per fold; two reads as a demo, five as a template). Generic particle/gradient hero:
the aurora/waves look is exactly the AI-generic look the user rejected; particles must
form the vault/logo shape in paper/ink/pine or be cut. Purple/indigo/lavender anywhere
(except the live logo file itself, his asset, stays as-is); no gradient-heavy backgrounds,
no pastel icon tiles. Cursor replacement / follower dots / magnetic-everything — winners
keep the native cursor; HCloud is a utility. Scroll-jacking: pinning > ~300 vh, trapping
the user, disabling native scroll; Lenis `lerp` ~0.1, auto-disabled for reduced motion,
anchor links must still work. Type that blocks reading: kinetic type across the whole
headline, glitch/decrypt effects on the value proposition, VariableProximity on every
word — one word, max. Fake UI: invented storage %, fake file names/testimonials/logos
(motion makes fake content worse, not better). Autoplay video as hero: heavy,
unscrubbable, terrible LCP — a scrubbed sequence is fine, a looping video is not.
WebGL on mobile (see §7): the mobile hero is C (editorial), not a shrunken A/B/E.

## 7. Performance guardrails (hard budgets for the build track)

- **LCP < 2.0 s** on desktop Fast-3G lab run; repo Lighthouse CI gates (LCP < 2 s,
  CLS < 0.05) must keep passing. The 3D chunk must not be in the critical path: headline /
  CTAs render first, canvas fades in after.
- **Lazy 3D chunk (already the pattern):** `VaultScene` stays `React.lazy` /
  dynamic-imported, `ssr: false`, behind an `IntersectionObserver` (50% root margin).
  Do not build the scene until the hero is near the viewport; stop the render loop when
  off-screen or tab hidden.
- **Desktop-only WebGL:** gate on `(pointer: fine)` + viewport ≥ 1024 px + WebGL available.
  Mobile/tablet/touch get the static poster (`HeroPoster.tsx` already exists — extend it
  to the Direction C editorial composition) + 2D Motion reveals only. No WebGL on phones.
- **Pixel-ratio cap:** `Math.min(devicePixelRatio, 2)`; 1.5 on ≤4-core devices or
  `Save-Data`. A 3× phone screen asks the GPU for 9× the fragments — that is where heroes die.
- **Frame budget:** hold 60 fps on a mid-range desktop; if the scene cannot, cut particle
  count / shadow maps / post-processing first (bloom/DOF go first — "material realism and
  easing discipline carry the reveal, not model count"). Instanced meshes where counts
  grow, baked lighting where possible, no per-frame allocations.
- **Bundle budget:** 3D chunk ≤ ~320 KB gz (precedent: a full WebGPU particle world in
  304.6 KB after first paint, Lighthouse 99–100 mobile on the poster path —
  https://dangeti-portfolio.vercel.app/projects/this-site/). Three.js is already in the
  bundle; the rework must not grow *initial* JS — only the lazy chunk.
- **Reduced motion (non-negotiable):** `prefers-reduced-motion: reduce` → Lenis off, WebGL
  off (poster only), all reveals become instant, scrubbed sequences become static
  keyframes. Copy the gate from the React Bits Pro template.
- **Pause control:** WCAG 2.2.2 — looping hero motion needs a visible pause/play control
  on the hero (also helps the "is it still animating?" user test).
- **Lifecycle hygiene:** dispose geometry/material/texture/renderer on unmount; single RAF;
  `ScrollTrigger.refresh()` after fonts load (font swap is the classic CLS source — hide
  page until fonts load, capped at 2 s, or reserve headline space with CSS).
- **Verification (standing rule):** unit tests passing is not verification. The rework is
  done only when the user confirms it in *his* browser — desktop + his phone — with the
  exact check steps handed over (load, scroll the pinned hero, drag, reduced-motion on).

## 8. Dependencies — what would be new, and what is not needed

**Already installed — no new dependency for any direction A–E:** `three@0.187.0`,
`motion@14.14.0`, `lenis@1.3.29`. These cover every technique in §5: scroll-linked camera
(`useScroll`/`useTransform`), pinned scrubbed timelines (Lenis + Motion frame loop),
particles (plain Three.js points + shader), beams/pulses (Motion + SVG, proven in
HowItWorks).

**Flagged — would be new, decide before the build track touches them:**
- **`gsap` (+ `@gsap/react`, `ScrollTrigger`, `SplitText`)** — FREE since Apr 2025
  (Webflow open-sourced all plugins incl. SplitText; 3.13 rewrote SplitText at half size
  with `autoSplit` + aria baked in). The *only* new dependency worth considering, and
  only if Motion's scroll APIs prove insufficient for pinned, multi-chapter scrubbing.
  $0, no account. **Preference: try Motion + Lenis first; add GSAP only on a
  demonstrated gap, not on speculation.** If added, it must own the single RAF loop
  (GSAP ticker drives Lenis) — never GSAP ticker *and* Motion frame loop together.
- **React Bits / Magic UI components** — NOT dependencies. Both are copy-paste source
  (MIT; Magic UI via shadcn registry `https://magicui.design/r/<name>.json`, React Bits
  via `npx shadcn@latest add @react-bits/<Name>-TS-TW`). Vendored files become ours to
  edit and restyle to Ink & Pine. Copy at most 2–3 components (e.g. ScrollStack,
  BlurText, Text Reveal); never bulk-import.
- **`cobe`** (Magic UI Globe) — DO NOT ADD. Orbiting Circles (pure Motion + SVG) covers
  the same beat with zero new deps.
- **`@react-three/fiber` / `drei`** — DO NOT ADD. The scene is vanilla Three.js in one
  file; R3F would be a rewrite for no benefit at this scale (vanilla is what Oryzo /
  Cartier use for bespoke heroes).
- **Rive / Lottie / Spline** — DO NOT ADD. Rive is the right tool for a pre-rendered scrub
  *if* that route is chosen, but it is a new runtime + authoring tool; the image-sequence
  scrub (plain `<canvas>` + scroll progress) achieves the same with zero new deps. Spline
  Hobby is $12/mo — **paid, excluded by the no-pay rule**. No account creation for any.
- **OGL** — DO NOT ADD unless the hero shrinks to a fullscreen shader only; Three.js is
  already paid for in the bundle.

**Net:** the recommended build (A + B beats, C as mobile) needs **zero new dependencies**.
GSAP is the single flagged optional addition ($0, free licence), gated on a demonstrated
gap in Motion's scroll handling.

## 9. Build order (for the build track — not this note)

1. **Foundation first:** single RAF wiring (Lenis + Motion frame loop), reduced-motion gate,
   poster path, pixel-ratio cap, pause control. Verify LCP/CLS budgets before any spectacle.
2. **Load choreography:** one timeline, BlurText headline, vault assembles with inertia.
   User-check #1 in his browser (desktop): "does the load feel crafted?"
3. **Scroll chapters:** pinned 250–300 vh hero, authored camera rail, drop → split → send →
   stored beats with mono captions. User-check #2: "does scrolling feel like a story?"
4. **Pointer verb:** orbit-drag with inertia + vault glow on hover (desktop only).
   User-check #3: "does it respond to me?"
5. **Mobile/reduced-motion hero (Direction C)** + poster refresh. User-check #4 on his phone.
6. **Polish pass:** fog, particle motes (≤200, one pine tint), rim pulse, grain. Only after
   2–5 hold 60 fps. Cut anything that drops frames — restraint is the craft.

**Open decisions for the user (one at a time, do not bundle):** Direction A (+B beats) as
the hero with C as mobile — confirm, or pick D/E instead. GSAP: only if Motion proves
insufficient — no decision needed now. Pinned-hero length: 250 vs 300 vh (300 vh risks
feeling trapped — test in his browser).

## 10. Sources consulted (live, 2026-11-28)

- Awwwards winners: https://hireadrian.com/award-winning-websites/ ;
  https://www.hontran.dev/blog/best-award-winning-websites-2026 ;
  https://github.com/juliobsz/skills/blob/main/awwwards/references/art-direction.md ;
  https://github.com/ibrahimhandour/divi-skill/blob/HEAD/references/teardowns/motion-analysis-report.md ;
  https://github.com/hosnainrafi/designgate/blob/HEAD/docs/award-winners-2025-2026.md
- Three.js showpieces: https://www.utsubo.com/blog/best-threejs-websites-2026 ;
  https://thanor.ai/blog/three-js-website-examples ; https://thanor.ai/blog/best-3d-websites ;
  https://dappasol.com/guides/3d-website-examples/ ; https://tileio.com/c/3d-website-templates ;
  https://openlandingpage.vercel.app/landing-page-templates/category/threejs ;
  https://github.com/AleBrito124356/threejs-hero-collection
- Scroll / component libraries: https://motion.dev/examples/react-lenis-smooth-scroll ;
  https://pro.reactbits.dev/docs/templates/ai-app-template ;
  https://github.com/kmshihab7878/claude-code-setup/blob/HEAD/claude-code-setup/skills/react-bits/SKILL.md ;
  https://github.com/badmuriss/incredibly-pretty-websites/blob/HEAD/reference/component-libs.md ;
  https://github.com/winchxyz/loupe/blob/HEAD/baseline/library/techniques/magic-ui-components.md ;
  https://github.com/fastuber/award-winning-web-design/blob/HEAD/skills/award-winning-web-design/references/recipes/hero-lenis-gsap-webgl.md ;
  https://github.com/fastuber/award-winning-web-design/blob/HEAD/skills/award-winning-web-design/references/motion-and-scroll.md
- Product landings: https://framerwebsites.com/blog/framer-landing-page-examples ;
  https://github.com/xxtomm/spell-ui/blob/HEAD/content/blog/best-saas-landing-pages.mdx ;
  https://simstim.astrel.sh/research/website/ ; https://docs.aiblueprint.dev/landing-page
- Performance: https://fuadhasanemon.vercel.app/blog/three-js-in-production-adding-3d-without-sacrificing-performance ;
  https://dangeti-portfolio.vercel.app/projects/this-site/ ; https://reanimate.niazmorshed.dev/
- Live sites named in the text (Linear, Vercel, Raycast, Dropbox, Notion, Arc, Stripe, Oryzo,
  Bruno Simon, Shopify Editions, Hubtown, Cartier, Lusion) were studied via the survey /
  teardown sources listed here, not re-fetched individually in this pass.
