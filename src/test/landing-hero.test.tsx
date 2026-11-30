import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';

/**
 * Round 3 (28 Nov 2026) — the pinned hero: the section is ~250vh tall
 * with a sticky 100vh inner, so the scroll exit spans ~150vh of scrolling
 * instead of flattening away in one viewport. The VaultScene now gets the
 * smoothed scroll progress through a mutable ref (new contract with the
 * scene track), and the choreography is phased: copy out by p~0.35, vault
 * performs p 0.3–0.75, visual recedes/fades only after p 0.85.
 *
 * VaultScene is mocked here (hoisted capture): Hero lazy-loads it, so a
 * render test needs the mock to observe the prop it receives. The mock is
 * inert for the other tests in this file — the scene only mounts once an
 * IntersectionObserver fires, and jsdom has none unless a test stubs one.
 */
const vaultCapture = vi.hoisted(() => ({
    props: null as null | { scrollProgressRef?: { current: number } },
}));

vi.mock('@/components/landing/VaultScene', () => ({
    VaultScene: (props: { scrollProgressRef?: { current: number } }) => {
        vaultCapture.props = props;
        return <div data-testid="mock-vault-scene" />;
    },
}));

let ioCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;

class FakeIntersectionObserver {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        ioCallback = cb;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
}

/**
 * Track B — LandingPage composition (Phase 1).
 *
 * The Track C/D sections are stubbed with vi.mock factories: those files
 * are owned by other tracks and may not exist yet when this suite runs.
 * The factories assert the wiring (order, section ids, Lenis landing-only)
 * without depending on the other tracks' implementations. If a stubbed
 * module lands with a different export shape, this file fails loudly
 * instead of silently passing — that is the point.
 *
 * Render helper follows the repo convention (headerProfileMenu.test.tsx):
 * createRoot + act, no @testing-library/react (not installed).
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(ui: ReactNode): { container: HTMLElement; unmount: () => void } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => {
        root.render(ui);
    });
    return {
        container,
        unmount: () => {
            act(() => {
                root.unmount();
            });
            container.remove();
        },
    };
}

vi.mock('@/components/landing/Showcase', () => ({ Showcase: () => <section id="showcase" data-testid="stub-showcase">Showcase</section> }));
vi.mock('@/components/landing/FeaturesBento', () => ({
    FeaturesBento: () => <section id="features" data-testid="stub-features">Features</section>,
}));
vi.mock('@/components/landing/HowItWorks', () => ({
    HowItWorks: () => <section id="how-it-works" data-testid="stub-how">How it works</section>,
}));
vi.mock('@/components/landing/DownloadSection', () => ({
    DownloadSection: () => <section id="platforms" data-testid="stub-download">Download</section>,
}));
vi.mock('@/components/landing/PricingSection', () => ({
    PricingSection: () => <section id="pricing" data-testid="stub-pricing">Pricing</section>,
}));
vi.mock('@/components/landing/FaqSection', () => ({
    FaqSection: () => <section id="faq" data-testid="stub-faq">FAQ</section>,
}));
vi.mock('@/components/landing/LandingFooter', () => ({
    LandingFooter: () => <footer data-testid="stub-footer">Footer</footer>,
}));

import { LandingPage } from '@/pages/LandingPage';
import { Hero, heroScrollState, HERO_SCROLL_PHASES } from '@/components/landing/Hero';

/**
 * Hero rebuild (28 Nov 2026) — the Phase 1 hero read as a static image:
 * the proof strip also stated a false per-file cap. The rebuild adds a
 * staggered entrance, Motion scroll-linked parallax (copy rises and fades,
 * the scene scales/turns as it scrolls away), a scroll cue, and the
 * corrected no-limit proof item. Reduced motion renders everything plain.
 */
describe('Hero rebuild — entrance, scroll, honest proof', () => {
    it('proof strip states the real file-size story: no per-file limit, 1 GiB parts, hash-verified', () => {
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(Hero)));
        const strip = container.querySelector('[data-testid="proof-strip"]');
        expect(strip).not.toBeNull();
        const text = strip!.textContent ?? '';
        expect(text).toMatch(/no per-file size limit/i);
        expect(text).toMatch(/1 GiB parts/i);
        expect(text).toMatch(/hash-verified/i);
        // The old copy was false: the engine splits every file into 1 GiB
        // logical parts with an uncapped count, so no per-file cap exists.
        expect(text).not.toMatch(/2 GiB per file/i);
        expect(text).not.toMatch(/4 GiB with Telegram Premium/i);
        // The real limits stay.
        expect(text).toMatch(/100 MB per file/i);
        expect(text).toMatch(/30-day expiry/i);
        expect(text).toMatch(/revocable/i);
        unmount();
    });

    it('shows a scroll cue on desktop and none under prefers-reduced-motion', () => {
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(Hero)));
        expect(container.querySelector('[data-testid="hero-scroll-hint"]')).not.toBeNull();
        unmount();
        setMatchMedia(true);
        const reduced = mount(createElement(MemoryRouter, null, createElement(Hero)));
        expect(reduced.container.querySelector('[data-testid="hero-scroll-hint"]')).toBeNull();
        expect(reduced.container.querySelector('h1')).not.toBeNull();
        reduced.unmount();
    });

    it('exposes the copy and visual regions the scroll parallax targets', () => {
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(Hero)));
        expect(container.querySelector('[data-testid="hero-copy"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="hero-visual"]')).not.toBeNull();
        unmount();
    });
});

function setMatchMedia(reduce: boolean, width = 1280) {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: (query: string) => ({
            matches: query.includes('prefers-reduced-motion') ? reduce : false,
            media: query,
            onchange: null,
            addListener: () => {},
            removeListener: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => false,
        }),
    });
}

describe('LandingPage composition', () => {
    beforeEach(() => setMatchMedia(false));

    it('renders every section in PLAN order: nav, hero, showcase, features, how-it-works, download, pricing, faq, final CTA, footer', () => {
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(LandingPage)));
        const html = container.innerHTML;
        const markers = [
            'landing-nav',
            'landing-hero',
            'stub-showcase',
            'stub-features',
            'stub-how',
            'stub-download',
            'stub-pricing',
            'stub-faq',
            'final-cta',
            'stub-footer',
        ];
        let last = -1;
        for (const marker of markers) {
            const at = html.indexOf(marker);
            expect(at, `missing section ${marker}`).toBeGreaterThan(last);
            last = at;
        }
        unmount();
    });

    it('exposes the anchor targets the nav links point at', () => {
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(LandingPage)));
        for (const id of ['features', 'how-it-works', 'platforms', 'faq']) {
            expect(container.querySelector(`#${id}`), `#${id} must exist`).not.toBeNull();
        }
        unmount();
    });

    it('final CTA repeats the Open Web App action', () => {
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(LandingPage)));
        const cta = container.querySelector('[data-testid="final-cta"]');
        expect(cta).not.toBeNull();
        expect(cta!.querySelector('a[href="/app"]')).not.toBeNull();
        unmount();
    });

    it('renders intact under prefers-reduced-motion (native scrolling, no Lenis)', async () => {
        setMatchMedia(true);
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(LandingPage)));
        expect(container.querySelector('[data-testid="stub-showcase"]')).not.toBeNull();
        // Give the deferred idle/timeout path a chance to fire, then confirm
        // nothing threw and the page is still intact.
        await new Promise((r) => setTimeout(r, 50));
        expect(container.querySelector('.landing')).not.toBeNull();
        unmount();
    });
});

describe('Hero round 3 — pinned scroll choreography', () => {
    beforeEach(() => {
        setMatchMedia(false);
        vaultCapture.props = null;
        ioCallback = null;
    });
    afterEach(() => vi.unstubAllGlobals());

    it('copy exits early and the visual NEVER fades: the exit is the pin release, not a washout', () => {
        expect(HERO_SCROLL_PHASES.COPY_EXIT_END).toBeLessThanOrEqual(0.35);
        expect(HERO_SCROLL_PHASES.HINT_FADE_END).toBeLessThanOrEqual(0.1);
        // Copy: fully there at the top, gone by p~0.35.
        expect(heroScrollState(0).copyOpacity).toBe(1);
        expect(heroScrollState(0.35).copyOpacity).toBe(0);
        expect(heroScrollState(0.5).copyOpacity).toBe(0);
        // Visual: fully visible through the WHOLE pin, including p=1.
        // SCALE FIX (29 Nov 2026) — the browser check (02:10 IST) saw
        // the inside view wash out to pale cream at the end of the pin
        // and a dead empty gap before the facts section: the old
        // 0.92→1 fade WAS the washout. The exit is now the pin release
        // (the whole hero scrolls away), so the doorway stays at full
        // size until the release.
        for (const p of [0, 0.35, 0.5, 0.75, 0.85, 0.92, 0.96, 1]) {
            expect(heroScrollState(p).visualOpacity).toBe(1);
        }
        // Scroll cue: gone almost immediately.
        expect(heroScrollState(0).hintOpacity).toBe(1);
        expect(heroScrollState(0.1).hintOpacity).toBe(0);
        // ROUND 5 (29 Nov 2026, bug 4) — the chapter strip is a DOM
        // element, not the scene: it leaves with the pin like the copy
        // does, fading out over the last 8% of the pin so it never
        // floats over the facts section as the hero scrolls away.
        expect(heroScrollState(0).stripOpacity).toBe(1);
        expect(heroScrollState(0.9).stripOpacity).toBe(1);
        expect(heroScrollState(0.96).stripOpacity).toBeCloseTo(0.5, 6);
        expect(heroScrollState(1).stripOpacity).toBe(0);
    });

    it('pins the hero on desktop: 250vh section, sticky 100vh inner', () => {
        const css = readFileSync('src/index.css', 'utf8');
        expect(css).toMatch(/\.landing-hero\s*\{[^}]*height:\s*250vh/);
        expect(css).toMatch(/\.landing-hero-inner\s*\{[^}]*position:\s*sticky[^}]*top:\s*0[^}]*height:\s*100vh/);
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(Hero)));
        expect(container.querySelector('.landing-hero')?.getAttribute('data-pinned')).toBe('true');
        unmount();
    });

    it('does NOT pin under prefers-reduced-motion or on mobile: height auto, normal flow', () => {
        const css = readFileSync('src/index.css', 'utf8');
        expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.landing-hero\s*\{[^}]*height:\s*auto/);
        expect(css).toMatch(/@media\s*\(max-width:\s*900px\)[\s\S]*?\.landing-hero\s*\{[^}]*height:\s*auto/);
        setMatchMedia(true);
        const reduced = mount(createElement(MemoryRouter, null, createElement(Hero)));
        expect(reduced.container.querySelector('.landing-hero')?.getAttribute('data-pinned')).toBe('false');
        reduced.unmount();
        setMatchMedia(false, 390);
        const mobile = mount(createElement(MemoryRouter, null, createElement(Hero)));
        expect(mobile.container.querySelector('.landing-hero')?.getAttribute('data-pinned')).toBe('false');
        expect(mobile.container.querySelector('[data-testid="hero-scroll-hint"]')).toBeNull();
        mobile.unmount();
    });

    it('passes the smoothed scroll-progress ref to VaultScene', async () => {
        vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(Hero)));
        expect(ioCallback).not.toBeNull();
        act(() => {
            ioCallback!([{ isIntersecting: true }]);
        });
        // The lazy VaultScene chunk resolves asynchronously.
        await act(async () => {
            await new Promise((r) => setTimeout(r, 100));
        });
        expect(container.querySelector('[data-testid="mock-vault-scene"]')).not.toBeNull();
        expect(vaultCapture.props).not.toBeNull();
        expect(vaultCapture.props!.scrollProgressRef).not.toBeNull();
        expect(typeof vaultCapture.props!.scrollProgressRef!.current).toBe('number');
        unmount();
    });

    it('passes the ref in source too, so the contract survives a mock change', () => {
        const src = readFileSync('src/components/landing/Hero.tsx', 'utf8');
        expect(src).toContain('scrollProgressRef');
        // ROUND 5 (29 Nov 2026) — the scene ref is driven by the RAW
        // scrollYProgress, NOT the spring-smoothed progress. The strip
        // (chapter + readout + rule) already reads RAW, so with the
        // scene on the spring the scene lagged the strip by up to ~0.1
        // in p during continuous scrolling — the strip could say
        // "inside" while the scene was still mid-dolly, which is part
        // of why the doorway looked smaller than the model predicted.
        // Lenis already smooths wheel input and the scene's own
        // rotation lerp smooths the turn, so the raw value is not
        // jerky. smoothProgress still drives the DOM copy/hint
        // transforms, where the spring's softness belongs. The regex
        // pins the REF handler specifically (not the strip's handler,
        // which already reads raw): the handler that assigns
        // scrollProgressRef.current must subscribe to scrollYProgress.
        expect(src).toMatch(/useMotionValueEvent\(scrollYProgress,\s*'change',\s*\(v\)\s*=>\s*\{[^}]*scrollProgressRef\.current\s*=\s*v/s);
        expect(src).not.toMatch(/useMotionValueEvent\(smoothProgress,\s*'change',\s*\(v\)\s*=>\s*\{[^}]*scrollProgressRef\.current\s*=\s*v/s);
        // FINAL FIX (28 Nov 2026) — the offset IS the dolly: the old
        // ['start start', 'end start'] maps progress 0→1 over the
        // section's full 250vh (motion resolves 'end start' to the
        // section's bottom edge meeting the viewport's top), but the
        // sticky pin only lasts 150vh (250vh section − 100vh inner) —
        // so at pin release progress was 0.6, the dolly window (0.7–
        // 0.92) was unreachable while pinned, and the vault only shrank
        // (door swinging edge-on, camera never moving). 'end end' maps
        // progress 1 to the section's end meeting the viewport's END
        // (bottom) — exactly pin release — so progress 0→1 spans the
        // 150vh pin and the dolly completes while the hero is pinned.
        expect(src).toMatch(/offset:\s*\['start start',\s*'end end'\]/);
    });

    it('theme key remount still works: LandingPage remounts Hero on resolved-theme change', () => {
        const src = readFileSync('src/pages/LandingPage.tsx', 'utf8');
        expect(src).toMatch(/<Hero key=\{themeApi\?\.resolvedTheme/);
    });
});

describe('Hero ritual strip — the mono chapter instrument (round 3 follow-up)', () => {
    beforeEach(() => {
        setMatchMedia(false);
    });

    it('shows the four ritual chapters with 01 / dial active at rest', () => {
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(Hero)));
        const strip = container.querySelector('[data-testid="hero-ritual-strip"]');
        expect(strip, 'the ritual strip must render when the hero is pinned').not.toBeNull();
        expect(strip!.getAttribute('aria-label')).toMatch(/dial/i);
        for (const [num, label] of [
            ['01', 'dial'],
            ['02', 'bolts'],
            ['03', 'open'],
            ['04', 'inside'],
        ]) {
            expect(strip!.textContent).toContain(num);
            expect(strip!.textContent).toContain(label);
        }
        const dial = strip!.querySelector('[data-chapter="dial"]');
        expect(dial?.getAttribute('aria-current')).toBe('step');
        // Dial readout at rest: the combination starts at 00.
        expect(dial?.textContent).toMatch(/00/);
        // The progress rule is there: a thin pine fill driven by scroll.
        expect(strip!.querySelector('.landing-ritual-rule')).not.toBeNull();
        unmount();
    });

    it('does NOT render under prefers-reduced-motion or on mobile — the pin does not exist there', () => {
        setMatchMedia(true);
        const reduced = mount(createElement(MemoryRouter, null, createElement(Hero)));
        expect(reduced.container.querySelector('[data-testid="hero-ritual-strip"]')).toBeNull();
        reduced.unmount();
        setMatchMedia(false, 390);
        const mobile = mount(createElement(MemoryRouter, null, createElement(Hero)));
        expect(mobile.container.querySelector('[data-testid="hero-ritual-strip"]')).toBeNull();
        mobile.unmount();
    });

    it('is wired to the scroll progress in source: chapter + readout follow the RAW progress, never the spring', () => {
        // VISIBILITY FIX finding 5 (28 Nov 2026) — the readout ticked
        // 45 → 47 at the SAME scroll position: the strip was driven by
        // the spring-smoothed progress, which keeps settling (and
        // re-emitting) after the scroll stops. The chapter + readout
        // must be a pure function of the raw scroll position, so they
        // move only when the visitor actually scrolls. The scene keeps
        // the smoothed ref for its butter-smooth motion; the strip is
        // the instrument of record.
        const src = readFileSync('src/components/landing/Hero.tsx', 'utf8');
        expect(src).toContain('ritualChapter');
        expect(src).toContain('vaultDialPose');
        expect(src).toMatch(/useMotionValueEvent\(scrollYProgress,\s*'change'/);
        // The strip must not pull three into the landing chunk: the
        // helpers come from the three-free vaultRitual module, never
        // from VaultScene (the only three importer).
        expect(src).toContain("from './vaultRitual'");
        expect(src).not.toMatch(/from '\.\/VaultScene'/);
    });

    it('pins the strip styling in CSS: fixed, mono, no animation — and inside the viewport on short screens', () => {
        const css = readFileSync('src/index.css', 'utf8');
        // ROUND 5 (29 Nov 2026, bug 6d) — the strip was absolute,
        // bottom:20px of the sticky inner, but the inner starts 65px
        // below the nav, so at rest the strip rendered at y=1018 —
        // fully below the 998px fold (and cut off at the bottom edge
        // after a reload). It is now FIXED to the viewport bottom, so
        // it is visible and consistent from the first frame, and
        // pointer-events:none so it never intercepts clicks.
        expect(css).toMatch(/\.landing-ritual-strip\s*\{[^}]*position:\s*fixed/);
        expect(css).toMatch(/\.landing-ritual-strip\s*\{[^}]*pointer-events:\s*none/);
        expect(css).toMatch(/\.landing-ritual-strip\s*\{[^}]*IBM Plex Mono/);
        // VISIBILITY FIX finding 6 (28 Nov 2026) — at 1024×514 the strip
        // sat below the fold: the sticky inner's min-height (620px) was
        // taller than the viewport, so its absolute bottom:20px strip
        // rendered 106px past the fold. The inner's min-height must
        // never exceed the viewport height.
        expect(css).toMatch(/\.landing-hero-inner\s*\{[^}]*min-height:\s*min\(620px,\s*100vh\)/);
        // And short viewports get tighter vertical padding so the copy
        // still fits inside the shortened inner.
        expect(css).toContain('@media (max-height: 640px)');
    });
});

describe('Hero round 5 (29 Nov 2026) — the strip must track the chapter, the scene must track the strip', () => {
    it('the rule fill is piecewise, keyed to the chapter boundaries — not a linear function of p', () => {
        // Browser check 29 Nov ~02:41 IST, bug 5: the underline lagged
        // the bold chapter by 0.1–0.3 page — it was a linear function
        // of p (useTransform [0,1] → ['0%','100%']) while the chapters
        // switch at uneven p-boundaries (0.3/0.4/0.7). The fill now
        // comes from ritualRuleFill(p, stops), where the stops are the
        // chapters' measured right-edge fractions, so the fill reaches
        // each chapter's right edge exactly when that chapter activates.
        const src = readFileSync('src/components/landing/Hero.tsx', 'utf8');
        expect(src).toContain('ritualRuleFill');
        expect(src).not.toMatch(/useTransform\(scrollYProgress,\s*\[0,\s*1\],\s*\['0%',\s*'100%'\]/);
        // The stops are measured from the rendered chapters (their
        // right edges), not hard-coded — the rule is a true instrument.
        expect(src).toMatch(/offsetLeft\s*\+\s*el\.offsetWidth/);
    });
});

describe('Hero scale/composition pass (29 Nov 2026) — the doorway must fill the viewport', () => {
    it('the visual goes full-bleed on the pinned desktop hero: the canvas IS the viewport', () => {
        const css = readFileSync('src/index.css', 'utf8');
        // The doorway never filled the viewport because the canvas lived
        // in the right grid column (~27% of a 1919px viewport). Pinned,
        // the visual breaks out of the 1152px container: absolute,
        // full-viewport width, anchored to the sticky inner — and the
        // inner stops clipping it.
        // ROUND 9 (29 Nov 2026) — the centring mechanism changed, the
        // intent did not: the old `width: 100vw; transform:
        // translateX(-50%)` is replaced by the margin breakout
        // (left:50% + right:50% + margin-left/right:-50vw), which
        // yields exactly the same box — 100vw wide, left edge at the
        // viewport edge (pinned geometrically in heroRound9.test.ts
        // and verified in the rig: visual/canvas bottoms = inner
        // bottom, computed transform none). The transform was the
        // ONLY transform on the visual chain, and the live diagnosis
        // pins the exit band on the sticky-inner → TRANSFORMED-visual
        // → WebGL-canvas layer chain — so the rule must carry NO
        // transform at all. Do not restore width/transform here.
        expect(css).toMatch(/\.landing-hero\[data-pinned="true"\]\s+\.landing-hero-visual\s*\{[^}]*position:\s*absolute[^}]*left:\s*50%[^}]*right:\s*50%[^}]*margin-left:\s*-50vw[^}]*margin-right:\s*-50vw/s);
        // (The ^ anchor matters: the shell override
        // `.landing-shell .landing-hero[data-pinned="true"]
        // .landing-hero-visual` contains the same substring but only
        // sets justify-items — the rule pinned here is the one that
        // starts at line start.)
        const visualRule = css.match(/^\.landing-hero\[data-pinned="true"\] \.landing-hero-visual \{([^}]*)\}/m)![1];
        expect(visualRule).not.toMatch(/transform\s*:/);
        expect(visualRule).not.toMatch(/width\s*:/);
        expect(css).toMatch(/\.landing-hero\[data-pinned="true"\]\s+\.landing-hero-inner\s*\{[^}]*overflow:\s*visible/s);
        // The 100vw breakout must not create a horizontal scrollbar on
        // classic-scrollbar systems: the section clips the overhang.
        // (clip, not hidden — hidden would break the sticky pin.)
        expect(css).toMatch(/\.landing-hero\[data-pinned="true"\]\s*\{[^}]*overflow-x:\s*clip/s);
        // The full height chain, so the canvas fills the viewport
        // instead of collapsing to its 320px floor.
        expect(css).toMatch(/\.landing-hero\[data-pinned="true"\]\s+\.landing-hero-visual-motion[\s\S]*?height:\s*100%/);
        // The copy paints above the canvas.
        expect(css).toMatch(/\.landing-hero\[data-pinned="true"\]\s+\.landing-hero-copy\s*\{[^}]*z-index:\s*1/s);
    });

    it('the chapter strip rule spans the whole strip, so its fill tracks the active chapter', () => {
        const css = readFileSync('src/index.css', 'utf8');
        // The old 180px rule sat under 01/dial only, so the green fill
        // stayed under 01/DIAL 61 even when 03/open or 04/inside was
        // bold. At 100% of the strip the fill's leading edge sits under
        // the chapter the scroll has reached.
        expect(css).toMatch(/\.landing-ritual-rule\s*\{[^}]*width:\s*100%/);
    });

    it('the poster is framed like the scene on the pinned hero: right of the copy, large', () => {
        const css = readFileSync('src/index.css', 'utf8');
        // The reload flash was a small flat poster centred in the grid
        // column swapping to a full-bleed right-framed scene. The poster
        // now sits where the scene sits (right, large), so the handover
        // is a like-for-like swap.
        expect(css).toMatch(/\.landing-hero\[data-pinned="true"\]\s+\.hero-poster\s*\{[^}]*width:\s*min\(760px,\s*46vw\)[^}]*max-width:\s*none/s);
    });

    it('the visual carries no exit fade/sink/scale in source: the pin release is the exit', () => {
        const src = readFileSync('src/components/landing/Hero.tsx', 'utf8');
        expect(src).not.toContain('VISUAL_FADE_START');
        expect(src).not.toContain('VAULT_PERFORM_END');
        expect(src).not.toMatch(/useTransform\(smoothProgress,\s*\[HERO_SCROLL_PHASES\.VAULT_PERFORM_END/);
        expect(src).not.toMatch(/useTransform\(smoothProgress,\s*\[HERO_SCROLL_PHASES\.VISUAL_FADE_START/);
    });
});
