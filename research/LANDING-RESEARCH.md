# HCloud landing page — research note (Track A)

**Date:** 28 November 2026. **Status:** research only — no product code written, no repo file changed.
**Verified against live sources on 28 Nov 2026** (npm registry, Bundlephobia, raw GitHub, live pages).
Anything marked **UNVERIFIED** was not confirmed and must not be stated as fact.
Supersedes the landing-page parts of `RESEARCH.md` §3 where versions or paths changed
(notably: shadcn/ui now defaults to Base UI, not Radix; React Bits SplitText/ScrollReveal
now run on GSAP, not Motion).

**Repo facts this note is built on** (read 28 Nov 2026):
- React **18.3.1**, Vite **7.3.7**, Tailwind **3.4.17** + `tailwindcss-animate` **^1.0.7**,
  `react-router-dom` **6.30.6**, `lucide-react` **^1.70.0**, `qrcode` **^1.5.4**.
  No `three`, `motion`, `lenis`, `gsap`, `clsx`, `tailwind-merge`, `radix-ui`,
  or `class-variance-authority` in `package.json` today.
- `src/App.tsx`: `/` redirects to `/app`; unknown paths redirect to `/app`
  (2026-11-07 owner decision "no landing page" — the reversal is Hariom's call, PLAN §5 Q1).
- Tokens live in `src/index.css` (`:root`/`.dark` = dark default, `.light` override):
  light paper `#FAF8F5`, ink `#191612`, pine accent light `#15803D` / dark `#4ADE80`,
  accent-strong light `#166534` / dark `#22C55E`, radius `8px`, borders light `#E7E2DA`.
  Fonts bundled in `public/fonts/`: Fraunces (display), IBM Plex Sans (body),
  IBM Plex Mono (metadata). Tailwind families: `font-display`, `font-sans`, `font-mono`.
- Logo is FINAL: reuse `LogoMark`/`Logo` from `src/components/Brand.tsx`. Never edit it.
  The logo's blue→purple gradient is the one exception to the no-purple rule (logo only).
- `vite.config.ts` already splits `vendor-react`; add a `vendor-motion` / lazy `three` chunk
  the same way. `chunkSizeWarningLimit` is 1600 (mtcute is ~1.2 MB); the landing chunks
  must be measured against the budget in §1, not against that limit.

---

## 0. Consolidated dependency list (the only installs the build track needs)

```sh
npm i three@0.187.0 motion@14.14.0 lenis@1.3.29 \
  @radix-ui/react-accordion@1.3.1 @radix-ui/react-tabs@1.2.1 \
  @radix-ui/react-icons@1.3.2 clsx@2.1.1 tailwind-merge@3.7.1
npm i -D @types/three@0.187.0
```

Do **NOT** install: `@react-three/fiber`, `@react-three/drei` (§1),
`gsap` / `@gsap/react` (only if the build track insists on the exact React Bits
SplitText/ScrollReveal behaviour — see §2, fallback), `@studio-freight/lenis`
(deprecated), `framer-motion` (old name; `motion` is the package),
`class-variance-authority` (Tabs variants are trivial to inline — §4).

Licences (all verified 28 Nov 2026): `three` MIT, `motion` MIT, `lenis` MIT,
`@radix-ui/*` MIT, `clsx` MIT, `tailwind-merge` MIT, `@types/three` MIT,
React Bits MIT + Commons Clause (§2), Magic UI MIT (§3), shadcn/ui MIT,
GSAP "Standard (no charge)" licence (§2 fallback). No licence blocks HCloud's
own landing page. Keep the React Bits and Magic UI copyright notices in the
copied files.

---

## 1. Three.js hero — "floating vault" — VERDICT: plain `three`, NO react-three-fiber

### Verdict
**Plain `three@0.187.0`, imperative, in one lazy chunk. Do not use
`@react-three/fiber` or `@react-three/drei` in this repo.**

Why, with numbers (all verified 28 Nov 2026 via npm registry + Bundlephobia):
- The repo is React **18.3.1**. `@react-three/fiber` **9.x requires React 19**;
  the React 18 line is **fiber 8.18.0** (peers `react >=18 <19`), a legacy line,
  and its matching drei is **9.122.0** (peers `react ^18`, `fiber ^8`).
- drei 9.122.0 is **1.6 MB minified / 498.9 kB min+gzip** on Bundlephobia and pulls
  `three-stdlib`, `troika-three-text`, `hls.js`, `camera-controls`,
  `@mediapipe/tasks-vision`, `@react-spring/three` — a whole second 3D stack for
  a scene that needs none of it.
- fiber 8.18.0 alone is 41.5 kB gzipped (plus `three` on top) for a scene with
  no interactivity beyond mouse parallax.
- Plain `three@0.187.0` is **724.9 kB min / 181.3 kB min+gzip for the whole
  package, tree-shakeable, zero dependencies** (MIT). The scene below imports
  only the classes it uses, so the real lazy chunk is smaller.
  **UNVERIFIED:** the exact tree-shaken gzipped size of the scene chunk —
  the build track must measure it from `vite build` output and record it;
  do not quote an estimate as a fact.
- Plain `three` has no React-version coupling: when the repo moves to React 19
  later, the scene is untouched.

### Versions (verified 28 Nov 2026, npm registry)
| Package | Version | Licence | Notes |
|---|---|---|---|
| `three` | **0.187.0** | MIT | `registry.npmjs.org/three/latest` |
| `@types/three` (dev) | **0.187.0** | MIT | matches `three` exactly |
| `@react-three/fiber` | 8.18.0 (React 18 line) / 9.8.x (React 19) | MIT | **do not install** |
| `@react-three/drei` | 9.122.0 (React 18 line) / 10.7.x (React 19) | MIT | **do not install** — 498.9 kB gz |

### The scene (exact sketch — build track implements this, no other shapes)
- **Renderer:** `WebGLRenderer({ antialias: true, alpha: true })`,
  `setPixelRatio(Math.min(devicePixelRatio, 2))`, `outputColorSpace = SRGBColorSpace`.
  Transparent canvas over the warm paper background (`#FAF8F5` light / `#121110`
  dark) — the page background is the scene background; no skybox, no fog.
- **Lights:** one soft ambient (`0xffffff`, 0.9) + one directional (`0xffffff`, 1.2)
  from top-right. No shadows (keeps it cheap and flat-craft, not gamey).
  **UNVERIFIED:** exact light intensities on the real page — tune by eye against
  the Ink & Pine palette; the numbers above are a starting point, not a spec.
- **The plane:** a large, thin `RoundedBoxGeometry` slab (or a `CircleGeometry`
  disc) in warm paper `#EFEAE2` light / `#221F1B` dark, lying flat at y = 0 —
  the "desk" the vault sits on. Matte `MeshStandardMaterial`, roughness 1.
- **The vault (5–6 objects, low-poly, matte `MeshStandardMaterial`, roughness ~0.85):**
  - 2 rounded file/folder slabs (`RoundedBoxGeometry`, verified present in
    `three@0.187.0` at `three/addons/geometries/RoundedBoxGeometry.js`,
    constructor `(width, height, depth, segments = 2, radius = 0.1)`) stacked
    slightly rotated, ink `#191612` and warm stone `#57534E`.
  - 1 upright folder shape (a rounded box + a smaller tab box on top), cream `#F3F0EB`.
  - 1 small document chip (thin rounded box, white `#FFFFFF`) leaning against the stack.
  - **1 pine-green accent object only:** a small rounded box or sphere in pine
    `#15803D` (light) / `#4ADE80` (dark) — the single accent in the whole scene.
  - 1 small cloud drifting above: 3 merged spheres (`SphereGeometry`, low segment
    count 16×12), white `#FFFFFF` with slight transparency (opacity 0.95),
    bobbing gently on a sine.
- **Motion:** no auto-spin. The whole group eases toward the pointer
  (`rotation.y` ±0.12 rad, `rotation.x` ±0.06 rad, lerped per frame); the cloud
  bobs `y += sin(t) * 0.05`. On touch devices there is no pointer — the group
  drifts almost imperceptibly (`rotation.y = sin(t * 0.1) * 0.05`) or stays still.
- **Frameloop:** render on demand — `requestAnimationFrame` only while the hero
  is in view (IntersectionObserver) and the tab is visible; stop entirely
  off-screen. This is what makes the "unmount off-screen" rule real.

### Lazy-load pattern (exact code shape — adapt paths, keep the gates)
```tsx
// src/pages/landing/HeroScene.tsx — the ONLY file that imports 'three'
import { lazy, Suspense, useEffect, useRef, useState } from 'react';

const VaultScene = lazy(() => import('./VaultScene')); // imports 'three'

export function HeroScene() {
  const ref = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (window.innerWidth < 768) return;               // desktop only
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) { setShow(true); io.disconnect(); } },
      { rootMargin: '200px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} className="hero-scene" aria-hidden="true">
      {show ? (
        <Suspense fallback={<HeroPoster />}>
          <VaultScene />
        </Suspense>
      ) : (
        <HeroPoster />
      )}
    </div>
  );
}
```
Rules the pattern enforces: (a) `three` is never in the initial bundle —
`VaultScene` is a separate chunk loaded only after the hero text has painted
and only on `≥768px` viewports; (b) `prefers-reduced-motion` never loads WebGL
at all; (c) the canvas unmounts when the hero scrolls out of view
(`VaultScene` itself owns an IntersectionObserver that disposes the renderer,
cancels rAF, and removes the canvas on unobserve — build track: `renderer.dispose()`
+ `geometry.dispose()` + `material.dispose()` on unmount, no leaks);
(d) `HeroPoster` is a **static inline SVG** of the same composition (paper plane,
stack, cloud, one pine object) — NOT a screenshot, NOT a PNG the build track
has to photograph. It is the mobile hero visual and the loading fallback.

### Performance budget (hard gates, measured on the built page)
- Initial JS **≤ ~200 KB gzipped excluding the lazy 3D chunk** (PLAN §2).
  Budget math (verified sizes): `motion` full package 62.8 kB gz (tree-shaken
  `motion/react` usage is less — **UNVERIFIED** exact figure, measure it);
  `lenis` ~3–5.3 kB gz, deferred after first paint so it is not in the initial
  figure at all; Radix accordion/tabs are small primitives (measure at build).
  The 200 KB figure is for the landing route's initial JS, not the whole app —
  the app's mtcute chunk (~1.2 MB) is a different route and must never load
  on `/`.
- **LCP < 2.5 s** on a mid-range Android phone on 4G (PLAN §2). The hero text
  and poster paint first; the 3D chunk loads after.
- The 3D chunk itself: `three` full package is 181.3 kB gz; the tree-shaken
  scene chunk must be measured at build — if it exceeds ~200 kB gz, cut
  geometry (fewer segments, no `RoundedBoxGeometry` addons beyond the one file)
  before anything else.

---

## 2. React Bits — VERDICT: take BlurText + CountUp (Motion). Do NOT take SplitText / ScrollReveal as-is

Repo: `DavidHDev/react-bits`, `main` branch, TS + Tailwind flavour lives at
`src/ts-tailwind/TextAnimations/<Name>/<Name>.tsx`.
Install path if ever used: `npx shadcn@latest add @react-bits/<Name>-TS-TW`
or `npx jsrepo@latest add https://reactbits.dev/r/<Name>-TS-TW`.
**This repo has no `components.json` / shadcn init, and running `shadcn init`
would fight the Tailwind 3 setup — hand-copy from the raw URLs below.**

### Licence — VERIFIED, allows HCloud's use
`LICENSE.md` (fetched 28 Nov 2026): **MIT + Commons Clause v1.0**.
Free for personal and commercial use **as part of an application, website, or
product**; you may **not** sell, sublicense, or redistribute the components
themselves (alone, in a bundle, or as a port). Using them in HCloud's own
landing page is allowed. Keep the copyright notice (`Copyright (c) 2026 David Haz`)
in each copied file.

### The engine problem (the reason for the verdict)
The four components do **not** share one engine on current `main`:

| Component | Engine (verified from source) | Size | Verdict |
|---|---|---|---|
| **SplitText** | **GSAP** — `gsap`, `gsap/ScrollTrigger`, `gsap/SplitText`, `@gsap/react` | 884 lines | **Do not copy as-is** |
| **BlurText** | **Motion** — `motion/react` | 838 lines | **Take** (headings) |
| **CountUp** | **Motion** — `animate`, `cubicBezier`, `useInView` from `motion/react` | 949 lines | **Take** (stats strip, `mode="count"` only) |
| **ScrollReveal** | **GSAP** — `gsap` + `gsap/ScrollTrigger` | 668 lines | **Do not copy as-is** |

Copying SplitText + ScrollReveal would add a second animation engine (GSAP)
and break PLAN D10/R8 ("one engine: Motion"). It would also add GSAP's weight
to the initial bundle. **Recommendation: BlurText + CountUp + a ~60-line
Motion-based split-text written for the hero headline** (pattern in §2.4).
BlurText already covers the heading-reveal job ScrollReveal was picked for.

### 2.1 SplitText — source + why not to copy it
- Raw source: https://raw.githubusercontent.com/DavidHDev/react-bits/main/src/ts-tailwind/TextAnimations/SplitText/SplitText.tsx
- What it is: splits text into chars/words/lines via GSAP's `SplitText` plugin,
  staggers them in with `power3.out`, optional accent-colour sweep, hover
  lift/wave spring physics (`STIFFNESS = 180`, `DAMPING = 19`), loop mode,
  `prefers-reduced-motion` respected (shows text at once).
- Defaults that matter: `delay = 50` (ms stagger), `duration = 1.25`,
  `from = { opacity: 0, y: 40 }`, `effect = 'rise'`, `trigger = 'view'`,
  `threshold = 0.1`, `rootMargin = '-100px'`. Waits for `document.fonts.ready`
  before splitting (good — Fraunces is bundled, so this is fast here).
- **Fallback only** (if the build track insists on the exact behaviour):
  `npm i gsap@3.15.1 @gsap/react@2.1.2`. GSAP licence is the free
  "Standard (no charge)" licence; the `SplitText` plugin ships in the npm
  package (all plugins became free in GSAP 3.13). **UNVERIFIED:** GSAP core +
  ScrollTrigger gzipped size for this exact usage — measure at build if taken.

### 2.2 BlurText — TAKE (section headings)
- Raw source: https://raw.githubusercontent.com/DavidHDev/react-bits/main/src/ts-tailwind/TextAnimations/BlurText/BlurText.tsx
- Engine: Motion. Props: `text`, `animateBy = 'words' | 'letters'`,
  `direction = 'top'`, `delay = 200` (ms stagger), `stepDuration = 0.35`,
  `blur = 10`, `distance = 50`, `effect = 'blur' | 'zoom' | 'tilt' | 'focus' | 'drift'`,
  `trigger = 'view' | 'load' | 'hover' | 'click'`, `threshold = 0.1`.
- Restyle notes: it hardcodes `CSS_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'`
  (line 124) — **that is already the shared easing token (§5); keep it**.
  Use `effect = 'blur'`, `animateBy = 'words'`, `direction = 'top'` only.
  Pass the heading's real classes via `className` (Fraunces, ink colour);
  do not use its demo styling. Drop `loop`, `focusOnHover`, `fromColor`/`color`
  unless a section genuinely needs them — HCloud headings do not.
- Reduced motion: BlurText has **no** `prefers-reduced-motion` check in the
  fetched source — the build track must wrap it: if reduced motion is set,
  render the plain text. **Flagged, not assumed.**

### 2.3 CountUp — TAKE (proof strip, `mode="count"` only)
- Raw source: https://raw.githubusercontent.com/DavidHDev/react-bits/main/src/ts-tailwind/TextAnimations/CountUp/CountUp.tsx
- Engine: Motion (`animate`, `cubicBezier`, `useInView`). Props:
  `to`, `from = 0`, `duration = 2`, `separator`, `prefix`, `suffix`,
  `decimals`, `format = 'standard' | 'compact'`, `trigger = 'view' | 'load'`,
  `easing = 'easeOut' | 'linear' | 'expo' | 'spring'`.
- It **does** respect `prefers-reduced-motion` (lines 724–730: finishes instantly).
  It renders `tabular-nums` and a `sr-only` final value (good for a11y).
- Restyle notes: use `mode="count"` only — the `mode="roll"` slot-machine variant
  is ~half the file (SVG blur filters, digit strips) and is wrong for honest
  stats. Numbers in IBM Plex Mono, ink colour. **Do not use it to animate a
  number HCloud cannot honestly state — see §7.**
- **UNVERIFIED:** whether `format="compact"` (K/M suffixes) is needed — the
  proof strip in §7 uses plain integers, so default `format="standard"`.

### 2.4 Hero headline split-text — write this instead of copying SplitText
A minimal Motion version (~60 lines) the build track writes once:
```tsx
// src/pages/landing/HeroHeadline.tsx
import { motion, useReducedMotion } from 'motion/react';
import { EASE } from './tokens'; // cubic-bezier(0.22, 1, 0.36, 1), see §5

export function HeroHeadline({ text, className }: { text: string; className?: string }) {
  const reduce = useReducedMotion();
  const words = text.split(' ');
  if (reduce) return <h1 className={className}>{text}</h1>;
  return (
    <h1 className={className} aria-label={text}>
      {words.map((w, i) => (
        <span key={i} className="inline-block overflow-hidden pb-[0.08em] -mb-[0.08em]" aria-hidden>
          <motion.span
            className="inline-block will-change-transform"
            initial={{ y: '110%', opacity: 0 }}
            animate={{ y: '0%', opacity: 1 }}
            transition={{ duration: 0.7, ease: EASE, delay: 0.08 + i * 0.06 }}
          >
            {w}
            {i < words.length - 1 ? '\u00A0' : ''}
          </motion.span>
        </span>
      ))}
    </h1>
  );
}
```
Why this instead of SplitText: same visual (words rise from a mask), one engine
(Motion), no GSAP, respects reduced motion, no font-loading race (words, not chars,
so no reflow risk), and the `aria-label` keeps the headline readable.

### 2.5 ScrollReveal — source + why not to copy it
- Raw source: https://raw.githubusercontent.com/DavidHDev/react-bits/main/src/ts-tailwind/TextAnimations/ScrollReveal/ScrollReveal.tsx
- GSAP + ScrollTrigger; default `mode = 'scrub'` (word-by-word reveal tied to
  scroll position), `effect = 'fade' | 'rise' | 'flip' | 'scale'`,
  `baseOpacity = 0.1`, `blurStrength = 4`, `baseRotation = 3`.
  It only accepts string/number children, renders a hardcoded
  `<h2 className="my-5 … text-[clamp(1.6rem,4vw,3rem)] …">`, and gates on
  `prefers-reduced-motion: no-preference` via `gsap.matchMedia`.
- **Do not use it.** BlurText (§2.2) is the heading reveal. If the build track
  wants one scrub-linked moment (the how-it-works diagram drawing itself),
  that is a single Motion `useScroll` + `useTransform` — not this file.

---

## 3. Magic UI — VERDICT: take Animated Beam + Bento Grid (both Motion-based)

Repo: `magicuidesign/magicui`, `main`. Registry install:
`npx shadcn@latest add @magicui/animated-beam` / `@magicui/bento-grid`
(or hand-copy from the raw URLs below — same recommendation as §2, this repo
has no shadcn init). **Licence: MIT — verified** from
https://raw.githubusercontent.com/magicuidesign/magicui/main/LICENSE.md
(full MIT text, "Copyright (c) Magic UI"). Free for HCloud's landing page.

Both components need the shadcn `cn()` util (`src/lib/utils.ts`):
```ts
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
export function cn(...inputs: ClassValue[]) { return twMerge(clsx(inputs)); }
```
`clsx@2.1.1` and `tailwind-merge@3.7.1` are in the §0 install list (both MIT,
verified via npm registry 28 Nov 2026).

### 3.1 Animated Beam — TAKE (how-it-works diagram)
- Raw source (364 lines, fetched whole):
  https://raw.githubusercontent.com/magicuidesign/magicui/main/apps/www/registry/magicui/animated-beam.tsx
- Registry: https://magicui.design/r/animated-beam.json
  (`"dependencies": ["motion"]` — no other runtime dep).
- What it does: draws an SVG quadratic path between two elements
  (`containerRef`, `fromRef`, `toRef`, measured with `getBoundingClientRect`
  + `ResizeObserver`), then animates a `motion.linearGradient` along it
  (default `duration = 5`, `repeat = Infinity`, ease `[0.16, 1, 0.3, 1]`).
  Props: `curvature`, `reverse`, `pathColor = "gray"`, `pathWidth = 2`,
  `pathOpacity = 0.2`, `gradientStartColor`, `gradientStopColor`, `delay`,
  `duration`, `startXOffset` / `startYOffset` / `endXOffset` / `endYOffset`.
- **Restyle (mandatory):** defaults are `gradientStartColor = "#ffaa40"`
  (orange) and `gradientStopColor = "#9c40ff"` (**purple — banned**).
  Set both to pine: light `#15803D` → `#166534`; dark `#4ADE80` → `#22C55E`
  (read the theme from the existing ThemeProvider / `.light` class — do not
  hardcode one theme). `pathColor`: use the border token (`#E7E2DA` light /
  `#2E2A24` dark) instead of `"gray"`. `pathWidth = 2`, `pathOpacity = 0.25`.
- **Reduced motion:** the component has **no** reduced-motion handling — it
  animates forever. The build track must gate it: if
  `prefers-reduced-motion` is set, render the static `<path>` only
  (same `pathD`, no `motion.linearGradient`).
- **Mapping to HCloud ("Phone → Telegram → Devices"):**
  Canonical demo (fetched):
  https://raw.githubusercontent.com/magicuidesign/magicui/main/apps/www/registry/example/animated-beam-demo.tsx
  — 7 `Circle` nodes (48px, `size-12`, white, `border-2`, soft shadow) with
  beams `curvature={±75}`, `reverse` on the return legs, `endYOffset={±10}`.
  HCloud uses **3 nodes in a row on desktop**, centre node larger (`size-16`):
  1. **Phone** (lucide `Smartphone`) — "Your files, on your phone".
  2. **Telegram** (centre, larger — the LogoMark or a lucide `Send`) — "Your
     Telegram cloud stores them". Beams: Phone → Telegram (`curvature={-60}`),
     Telegram → Devices (`curvature={60}`, `reverse` on the return leg to show
     sync going both ways).
  3. **Devices** (lucide `MonitorSmartphone` or `Laptop`) — "Web, Android,
     Windows — synced".
  Node style restyled: paper surface, 1px `--hc-border`, ink glyph, no coloured
  fills; the centre node gets the pine tint (`--hc-accent-soft`).
  **Mobile (<768px):** hide the SVG beams entirely; stack the 3 steps
  vertically with a plain pine arrow/line between them. Beam geometry depends
  on a measured relative container and breaks on narrow reflows — do not try
  to make it responsive, replace it.

### 3.2 Bento Grid — TAKE (features, 6 cards max)
- Raw source (211 lines, fetched whole):
  https://raw.githubusercontent.com/magicuidesign/magicui/main/apps/www/registry/magicui/bento-grid.tsx
- Registry: https://magicui.design/r/bento-grid.json
  (`"dependencies": ["@radix-ui/react-icons"]`, `"registryDependencies": ["button"]`).
- What it is: `BentoGrid` = 3-column grid (`grid-cols-3`, `auto-rows-[22rem]`,
  `gap-4`); `BentoCard` = card with `background` (visual slot), `Icon`,
  `name`, `description`, `href`, `cta` (a link button that reveals on hover).
- **Restyle (mandatory):** hardcoded `text-neutral-700` / `text-neutral-400` /
  `bg-background` + box-shadows must become Ink & Pine tokens
  (`--hc-surface`, `--hc-border`, `--hc-text`, `--hc-text-2`, radius 12px,
  the repo's `--hc-shadow` on hover only). The `background` slot is where each
  feature gets its one honest visual (e.g. a mini file row, a share-link chip,
  a seek bar) — keep them flat and ink-on-paper, no gradients.
  `auto-rows-[22rem]` is too tall for 6 text-led cards; use `auto-rows-auto`
  with `min-h` per card and let content set the height.
- **API change:** `href` + `cta` are required props, but HCloud feature cards
  link nowhere — make both optional and drop the CTA row when absent.
  The `Button` registry dependency is shadcn's button; this repo has no shadcn
  button — use the repo's own `.btn-sm-ghost` class (already in `index.css`)
  or a plain `<a>` with it. **Do not install shadcn's button for this.**
  `@radix-ui/react-icons@1.3.2` (MIT, verified) is only needed for the
  `ArrowRightIcon` in the CTA — if the CTA row is dropped, **do not install it**;
  card icons come from `lucide-react` (already installed).
- **Mobile:** single column, cards stacked, `background` visuals hidden or
  simplified (no hover reveal on touch — the CTA row is `lg:flex` only in the
  original; keep that behaviour).

---

## 4. shadcn/ui Accordion (+ Tabs) — VERDICT: take the Radix variant, adapted

### The July 2026 change (verified — this is the single most important update)
**Base UI is now the default in shadcn/ui** (changelog "July 2026 — Base UI as
the Default", https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default):
new projects default to `@base-ui/react` (stable 1.6.0 then; 1.8.0 by Sept 2026,
6M+ weekly downloads). **Radix is NOT deprecated** — still supported, updates
ship for both, `npx shadcn init -b radix` keeps Radix. The docs page for
Accordion now opens on the Base UI tab (`defaultValue={["item-1"]}` — an array).
- **Recommendation: Radix for HCloud.** Reasons: the repo is Tailwind 3.4 +
  `tailwindcss-animate` (the Radix accordion animation uses the
  `--radix-accordion-content-height` var, which fits that setup); Radix is the
  mature, stable choice; Base UI's accordion API differs (`Content` → `Panel`,
  no `type="single"`, `defaultValue` is an array, `data-open` attributes,
  `--accordion-panel-height` var) and would need a separate verification pass.
  If a later track prefers Base UI, the migration map is at
  https://skilld.dev/gh/shadcn-ui/ui/migrate-radix-to-base/-/universal-patterns.md
  — do not mix both libraries on one page.

### Source (fetched verbatim 28 Nov 2026, current `main`)
- Accordion: https://raw.githubusercontent.com/shadcn-ui/ui/main/apps/v4/registry/bases/radix/ui/accordion.tsx (189 lines)
- Tabs: https://raw.githubusercontent.com/shadcn-ui/ui/main/apps/v4/registry/bases/radix/ui/tabs.tsx (178 lines)
- Install: `npx shadcn@latest add accordion` / `npx shadcn@latest add tabs`
  (after a radix-based init) — **or hand-copy**, which is what this repo should do.
- Dependency: the current v4 source imports the **unified `radix-ui` package**
  (`import { Accordion as AccordionPrimitive } from "radix-ui"`).
  `radix-ui@1.8.1` (MIT, verified via npm registry) bundles
  `@radix-ui/react-accordion@1.3.1` and `@radix-ui/react-tabs@1.2.1`.
  **Leaner alternative (recommended):** install the two individual packages
  (`@radix-ui/react-accordion@1.3.1`, `@radix-ui/react-tabs@1.2.1`) instead of
  the umbrella — the umbrella pulls ~40 primitives. Both individual packages
  are MIT and peer `react ^16.8 || ^17 || ^18 || ^19`, so React 18.3.1 is fine.
  Either import form works with the copied source; change the import line to
  match whichever is installed.

### Adaptations the build track MUST make (the v4 source is not copy-pasteable as-is)
1. `import { cn } from "cn"` → the local `cn()` from §3 (`clsx` + `tailwind-merge`).
2. `IconPlaceholder` (a docs-site placeholder with lucide/tabler/hugeicons props)
   → `ChevronDown` from `lucide-react` (already installed), rotating 180° when open
   (`group-data-[state=open]:rotate-180` / the v4 `group-aria-expanded` pattern).
3. **`cn-*` class tokens are the new shadcn v4 theming system — they do not exist
   in this repo.** Replace every `cn-accordion*` / `cn-tabs*` class with real
   Tailwind 3 classes using the Ink & Pine tokens (`bg-[var(--hc-surface)]`,
   `border-[var(--hc-border)]`, `text-[var(--hc-text)]`, etc.). Do not invent a
   `cn` theme layer.
4. **Tailwind 4 syntax in the v4 source — translate to Tailwind 3:**
   `h-(--radix-accordion-content-height)` → `h-[var(--radix-accordion-content-height)]`.
   `data-active:` / `group-data-[variant=line]/tabs-list:` arbitrary variants
   need checking against Tailwind 3.4 — **UNVERIFIED** that every variant in the
   Tabs source compiles under Tailwind 3.4; simplify the Tabs styling to plain
   `data-[state=active]:` classes (Radix sets `data-state="active"`) rather
   than carrying the v4 variant soup.
5. Tabs uses `class-variance-authority` (`cva`) for two variants (`default`,
   `line`). **Do not install it** (version **UNVERIFIED** in this pass) — inline
   the two class strings; it is ~10 lines.
6. Accordion animation: the classic approach this repo can already do is
   `data-[state=open]:animate-accordion-down` /
   `data-[state=closed]:animate-accordion-up` — `tailwindcss-animate@^1.0.7`
   ships those keyframes. The v4 source instead sizes content with the
   `--radix-accordion-content-height` var; either works, pick one and be consistent.
7. FAQ usage: `type="single" collapsible` (Radix API), one item open at a time,
   5–6 questions (PLAN §2). Tabs usage: platform switcher in the download
   section (Web / Android / Windows) — or skip Tabs entirely if the three
   download cards render side-by-side; do not add Tabs just to use it.

---

## 5. Motion + Lenis — VERDICT: Motion is the one engine; Lenis desktop-only, deferred

### Motion (`motion` package, formerly Framer Motion)
- **Version: 14.14.0** (published 13 Nov 2026, MIT — verified via npm registry).
  Install `motion@14.14.0`. Import React bindings from **`motion/react`**
  (`import { motion, useScroll, useTransform, useReducedMotion } from 'motion/react'`).
  Do not install `framer-motion` (old name; `motion` depends on it internally
  at the same version — that is expected, not a second install).
  Peers: `react ^18.0.0 || ^19.0.0` — React 18.3.1 is fine.
- Bundle: **183.5 kB min / 62.8 kB min+gzip for the full package**
  (Bundlephobia, 28 Nov 2026); tree-shaken `motion/react` usage is less.
  **UNVERIFIED:** the exact tree-shaken figure for this page's imports —
  measure at build. Motion+ paid add-ons (Carousel, Ticker, Cursor, splitText)
  are **not** used; everything here is core MIT.
- Motion is the engine for: BlurText, CountUp, the hero split-text (§2.4),
  AnimatedBeam's gradient, all reveals, FAQ/platform-tab transitions.
  Nothing else animates. GSAP is not installed (§2).

### The one shared easing token
```ts
// src/pages/landing/tokens.ts — the single source of truth for motion
export const EASE = [0.22, 1, 0.36, 1] as const;          // Motion cubic-bezier
export const EASE_CSS = 'cubic-bezier(0.22, 1, 0.36, 1)'; // CSS / Lenis
export const DUR = { hover: 0.18, reveal: 0.6, hero: 0.7 } as const; // seconds
```
- `cubic-bezier(0.22, 1, 0.36, 1)` — recommended in PLAN §3.6 and **already
  hardcoded inside BlurText** (`CSS_EASE`, line 124), which is independent
  confirmation the token is the right one. Use it for every Motion transition,
  every CSS transition on the landing page, and Lenis (below). Durations:
  180–240 ms hovers, 500–700 ms reveals (PLAN §3.6). No springs except
  CountUp's optional `easing="spring"` — and the hero uses the cubic-bezier,
  not a spring, so the page has one feel.

### Lenis (`lenis` package — NOT `@studio-freight/lenis`)
- **Version: 1.3.29** (MIT, verified via npm registry 28 Nov 2026).
  **UNVERIFIED exact gzipped size:** sources say ~3 kB (devdreaming guide)
  to 5.3 kB (svg-scroll-draw measurement of 1.3.27) — either way it is tiny,
  and it is deferred, so it is not in the initial bundle regardless.
  `@studio-freight/lenis` and `@studio-freight/react-lenis` are deprecated —
  never install them.
- Import the React wrapper from **`lenis/react`** (`import { ReactLenis } from 'lenis/react'`),
  which ships inside the single `lenis` package since v1.0. `smoothTouch` was
  removed in v1.0; the replacement is `syncTouch: true` (do not enable it —
  phones keep native scrolling; Lenis is desktop-only here).
- Lenis 1.3 respects `prefers-reduced-motion: reduce` via its
  `respectReducedMotion` option (per the svg-scroll-draw source, 28 Nov 2026) —
  set it explicitly anyway; do not rely on the default.
- **Deferred-after-first-paint pattern (desktop only):**
```tsx
// src/pages/landing/SmoothScroll.tsx — mounts only on the landing route
import { useEffect } from 'react';

export function SmoothScroll({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    if (window.innerWidth < 768) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let lenis: { destroy: () => void } | undefined;
    let raf = 0;
    let cancelled = false;
    const start = () => {
      if (cancelled) return;
      void import('lenis').then(({ default: Lenis }) => {
        if (cancelled) return;
        lenis = new Lenis({
          duration: 1.1,
          easing: (t: number) => 1 - Math.pow(1 - t, 3), // easeOutCubic; keep the page's feel, do not use Lenis's default
          smoothWheel: true,
          respectReducedMotion: true,
        });
        const loop = (time: number) => { lenis?.['raf']?.(time); raf = requestAnimationFrame(loop); };
        // NOTE: call the instance as lenis.raf(time) — the bracket form above
        // is only to keep TS happy if the type import is skipped; prefer a
        // typed import in the real file.
        raf = requestAnimationFrame(loop);
      });
    };
    // After first paint, not before: hero text + poster must paint first.
    if ('requestIdleCallback' in window) {
      const id = (window as Window).requestIdleCallback(start, { timeout: 2000 });
      return () => { cancelled = true; cancelAnimationFrame(raf); lenis?.destroy(); (window as Window).cancelIdleCallback?.(id); };
    }
    const t = window.setTimeout(start, 800);
    return () => { cancelled = true; cancelAnimationFrame(raf); lenis?.destroy(); window.clearTimeout(t); };
  }, []);
  return <>{children}</>;
}
```
  Notes: `duration: 1.1` + `easeOutCubic` is a calm, non-seasick feel — tune
  once, then freeze it. Anchor links (`#features`, `#download`) must call
  `lenis.scrollTo(...)` instead of native jumps, or Lenis will fight the
  browser; the nav links are the only anchors on the page, so wire them once.
  Lenis must be destroyed on route change away from `/` (the effect cleanup
  above does that). **UNVERIFIED:** whether `lenis/react`'s `<ReactLenis root>`
  or the vanilla `new Lenis()` above is better for this Vite + React Router
  setup — the vanilla pattern above is the safer, smaller one (no wrapper
  component, explicit lifecycle); verify the wrapper only if the vanilla
  pattern shows a problem.

---

## 6. Premium landing pages — what was actually read (28 Nov 2026)

Fetched page text (not a live-browser walkthrough — nav CTAs and pricing
sections that render client-side may be under-represented; the section order
below is what the fetched text establishes).

### Linear — https://linear.app/
- Hero: one outcome line naming category + buyer —
  "The product development system for teams and agents" — then the product
  itself, immediately, as a live-looking UI (issue activity, triage, cycles).
- Social proof line: "Powering the companies building the future".
- Then "A new species of product tool" with **three numbered value props**,
  each one line + one sentence: Purpose-built / Powered by agents /
  Designed for speed. Each prop is repeated as a figure (Fig 0.1–0.3).
- Then a long **product showcase built from real in-product content**
  (issues, comments, code diffs) — the product is the proof, not a 3D scene.
- Closes with a Changelog section.
- **Steal:** headline names the category in one line; three value props, no
  more; the showcase is real product UI, not renders. **Avoid:** Linear's page
  is heavily animated and JS-driven; HCloud's budget (§1) forbids copying
  that motion density. Also Linear's hero assumes the reader already knows
  what Linear is — HCloud's headline must explain the product in the same line.

### Dropbox — https://www.dropbox.com/
- Hero: outcome headline ("Less uploading. Less explaining. More doing.") +
  one subhead sentence + one product visual (a real UI screenshot, not a render).
- "Do more with your files" section, then an **AI integrations logo wall**
  (OpenAI, Anthropic, Gemini, SpaceXAI, Meta Muse, Microsoft) — each with one
  line and a "Connect now" link.
- Then **alternating feature planks**, each: headline + one sentence + CTA
  ("Try Dropbox free" / "Learn more") + a real product screenshot
  (Organize / Find / Security). Same CTA repeated per plank.
- Then industries, resources, and a rating line: "4.8 (424,618 reviews)".
- **Steal:** one CTA repeated per section (HCloud: "Open Web App" repeated);
  alternating planks with real screenshots; one sentence per feature, not
  paragraphs. **Avoid:** the integrations logo wall (HCloud has no integrations
  — do not fake one with Telegram's logo repeated); the review rating (theirs,
  not ours — §7); the AI-first framing (HCloud has no AI features by design).

### Proton Drive (download page) — https://proton.me/drive/download
- Headline + one line + **trust line** ("Trusted by over 100,000 business
  users and 100 million accounts") — theirs, not ours.
- **Desktop apps** section: one card per OS (Windows / macOS), each one line
  of benefit + download. Then a **CLI** section. Then **mobile apps**
  (iOS / Android) with store badges. A **QR code** for the APK on desktop.
  Then an ecosystem cross-sell, then **FAQ (6 questions)** on the download page.
- **Steal (directly applicable to HCloud's Platforms/Download section):**
  one card per platform with one benefit line; QR code for the APK on desktop;
  FAQ on the same page as downloads; the honest line "or simply use our web app"
  next to the desktop downloads. **Avoid:** claiming any user/business counts;
  the Store-badge pattern (HCloud is sideloaded, not on Play — say so plainly
  instead of showing a dead badge).

### Section order for HCloud (unchanged from PLAN §2 — confirmed by all three)
Sticky nav → hero (one outcome, two CTAs) → honest proof strip → product
showcase (real screenshots) → features bento (6 max) → how-it-works
(3 steps, Animated Beam) → Platforms/Download (3 cards + QR + OS auto-detect)
→ pricing ("Free forever", one wide card) → FAQ (Accordion, 5–6 Qs) →
final CTA → footer. Every section answers one question; a section that does
not is cut.

---

## 7. Honest numbers — what the proof strip CAN and CANNOT say

**Rule: no invented user counts, no testimonials, no review scores, no
"unlimited" as HCloud's own promise.** Anything below marked with a source
is safe to print; anything else needs a real number the page cannot know
statically and must not appear.

### Safe to print (verified 28 Nov 2026)
| Copy | Source |
|---|---|
| "Free forever — every feature, every platform" | PLAN §2 pricing; no paid tier exists |
| "No account. No password." | Product fact (Telegram sign-in only); RESEARCH §4 |
| "Your Telegram is your cloud" | Product fact; files live in the user's own Telegram channel |
| "2 GiB per file free · 4 GiB with Telegram Premium" | Telegram's own limits — telegram.org blog, 19 Jun 2022: "Any user can upload large files … up to 2 GB … With Telegram Premium, subscribers will now be able to send 4 GB files" |
| "Public share links: up to 100 MB per file, expire after 30 days, revocable" | Repo: `workers/hcloud-share.js:52` (`MAX_BYTES = 100 * 1024 * 1024`), `src/lib/publicShare.ts:17,30` |
| "1 GiB logical file parts · 512 KiB protocol parts · resumable uploads" | Repo architecture (RESEARCH §1, verified 27 Nov 2026) |
| "Sign in with Telegram — QR or phone code" | Product fact (SignInPage) |
| "Not affiliated with Telegram" | Required footer disclaimer (PLAN §2) |
| "Session key stays on your device" + the honest encryption disclosure | Audit Critical #1 is still open (session unencrypted at rest, PIN encryption not built) — the page must say what is and is not encrypted, never overclaim |
| Feature list for the bento (6 max): storage via Telegram · no backend, no account · fast previews / real seeking · share links with expiry · syncs across devices · offline file index | RESEARCH §4 + repo features (transfer tray pause/resume/cancel, Trash + 30-day expiry, Details pane, CmdK, grid/list + density) |

### Must NOT appear
- Any user count, download count, "trusted by N", star rating, or testimonial
  quote — **HCloud has none to cite.** (For scale: Proton claims "100 million
  accounts", Dropbox "4.8 (424,618 reviews)" — those are theirs.)
- "Unlimited storage" as HCloud's promise. Telegram says its cloud storage is
  unlimited for free users, but HCloud must not re-promise it: state the
  per-file caps plainly ("2 GiB per file free · 4 GiB Premium") and say
  "your Telegram storage is the limit". An account can still be limited by
  Telegram for abuse — do not guarantee otherwise.
- Any live counter (files stored, GB stored, devices synced). There is **no
  backend and no public counter** the static page could read. The figures seen
  in testing (e.g. 11 files / 9.39 GB on the signed-in check) are **Hariom's
  personal account — not publishable**.
- "End-to-end encrypted" or "private by design" without qualification — the
  session-at-rest gap is open; the FAQ must state it plainly.
- iOS, a paid tier, or a Play Store listing — all out of scope / not yet existing.

### Needs a real number before it can be printed (flagged, not faked)
- APK/EXE **version + size + SHA-256** on the download cards (PLAN §2):
  unknowable until the first binaries exist — ship the cards with
  "Coming soon — version, size and checksum will be listed here" or omit the
  cards until v1 ships. Do not invent a version number.
- Any "X files synced" style stat: needs a real, citable source (e.g. a
  public status page) that does not exist today.

---

## 8. Screenshots — NONE exist. A browser pass must take them.

**Search performed 28 Nov 2026:** every `*.png / *.jpg / *.jpeg / *.webp`
under `~/workspace/hcloud-live/` and `~/workspace/hcloud-platform/`, plus a
workspace-wide filename search for `*screenshot*`, `*capture*`, `*hcloud*home*`.
**Result: no real screenshots of the live HCloud app UI exist anywhere.**

What does exist (not usable as showcase shots):
- App icon / splash assets only: `hcloud-live/resources/icon-*.png`,
  `splash*.png`, and the generated Android `drawable-*` / `mipmap-*` splash
  and launcher images.
- Logo files: `hcloud-live/logo-options/` and `HCLOUD-LOGO-OPTIONS.html`
  (logo rounds, not app UI).
- `ts-spaces/unified-virtual-drive/audits/2026-10-28T18-40-44Z-560097581/screenshot*.png`
  — audit captures from **28 Oct 2026 of the old Unified Virtual Drive
  prototype**, not the current live app. Do not reuse without verifying
  frame-by-frame against the current UI; treat as unusable until checked.

**Coordinator action required:** the showcase section (PLAN §2) needs real app
screenshots, so a **signed-in browser pass must capture them** before the build
track can finish that section:
1. Home/Recents (light theme, desktop 1440px) — the hero-adjacent shot.
2. Files list view + grid view (light theme).
3. Media player open on a video (seek bar visible) + audio disc view.
4. Share dialog / public-link state.
5. Mobile viewport (390px) Home shot for the responsive showcase.
Capture against the live app at `https://hcloud.pages.dev` (or a local build
of the same commit), with the demo account's real files — **do not stage fake
file names, fake sizes, or a fake storage meter**. Until those shots exist,
the showcase section ships with the 3D hero + poster only, and the build
track must not substitute a rendered mock-up and call it a screenshot.

---

## 9. UNVERIFIED — everything this note could not confirm

1. Exact tree-shaken gzipped size of the `three` scene chunk and of the
   `motion/react` usage — measure from `vite build` output at build time.
2. Exact light intensities / material values for the vault scene — tune by eye.
3. GSAP core + ScrollTrigger gzipped size (only relevant if the SplitText
   fallback in §2.1 is taken).
4. Whether every arbitrary variant in the shadcn v4 Tabs source compiles under
   Tailwind 3.4 — simplify to `data-[state=active]:` per §4.4.
5. Whether `lenis/react`'s `<ReactLenis root>` or vanilla `new Lenis()` is
   better for this Vite + React Router setup — vanilla pattern given in §5.
6. `class-variance-authority` latest version — not installed; inlined instead (§4.5).
7. React Bits BlurText reduced-motion handling — none found in source; wrap it (§2.2).
8. Linear's nav CTAs / pricing sections — the fetched page text did not include
   them (JS-rendered); section order in §6 is from what the fetch established.
9. Whether the `ts-spaces/unified-virtual-drive` Oct 2026 audit screenshots match
   the current UI — presumed not; verify before any reuse (§8).
10. APK/EXE version, size, SHA-256 — unknowable until binaries exist (§7).

## 10. File map for the build track (where landing code lives)

- `src/pages/landing/LandingPage.tsx` — route component for `/`.
- `src/pages/landing/HeroScene.tsx` + `VaultScene.tsx` — §1 (only `VaultScene`
  imports `three`).
- `src/pages/landing/HeroPoster.tsx` — static SVG poster (§1).
- `src/pages/landing/HeroHeadline.tsx` — §2.4.
- `src/pages/landing/tokens.ts` — easing + durations (§5).
- `src/pages/landing/SmoothScroll.tsx` — §5 (Lenis, landing route only).
- `src/components/landing/BlurText.tsx`, `CountUp.tsx` — copied React Bits (§2).
- `src/components/landing/AnimatedBeam.tsx`, `BentoGrid.tsx` — copied Magic UI (§3).
- `src/components/ui/accordion.tsx`, `tabs.tsx` — copied shadcn Radix (§4).
- `src/lib/utils.ts` — `cn()` (§3).
- `src/App.tsx` — routing change only: `/` → `<LandingPage />`,
  `/app/*` stays the app, unknown paths → landing (or a small 404 linking back).
  Do not touch `Brand.tsx`, the app pages, or the mtcute engine.
- `public/landing/` — the real app screenshots once the browser pass (§8)
  delivers them; the poster SVG lives inline in `HeroPoster.tsx`, not as a file.
- Privacy page `/privacy` (PLAN §2) is a separate build-track item, not covered
  by this note.

**Sources consulted (28 Nov 2026):** npm registry (`three`, `motion`, `lenis`,
`gsap`, `@gsap/react`, `radix-ui`, `@radix-ui/react-icons`, `clsx`,
`tailwind-merge`, `@types/three` — `/latest` endpoints); Bundlephobia
(`three@0.187.0`, `motion@14.14.0`, `@react-three/fiber@8.18.0`,
`@react-three/drei@9.122.0`); raw GitHub (React Bits SplitText/BlurText/CountUp/
ScrollReveal + `LICENSE.md`; Magic UI `animated-beam.tsx`, `bento-grid.tsx`,
`animated-beam-demo.tsx`, `LICENSE.md`; shadcn/ui `apps/v4/registry/bases/radix/ui/
accordion.tsx` + `tabs.tsx`; `three@0.187.0` `RoundedBoxGeometry.js` via unpkg);
live pages (`linear.app`, `dropbox.com`, `proton.me/drive/download`,
`ui.shadcn.com/docs/components/accordion`, `motion.dev/changelog`,
`magicui.design/r/animated-beam.json` + `r/bento-grid.json`,
`telegram.org/blog/700-million-and-premium`); repo files (`package.json`,
`src/App.tsx`, `src/index.css`, `tailwind.config.ts`, `vite.config.ts`,
`src/components/Brand.tsx`, `workers/hcloud-share.js`, `src/lib/publicShare.ts`,
`PLAN.md`, `RESEARCH.md`, `HCLOUD-DESIGN-RESEARCH.md`).
