import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { LandingNav } from '@/components/landing/LandingNav';
import { Hero } from '@/components/landing/Hero';
import { LandingShell } from '@/components/landing/LandingShell';
import { Reveal, EASE } from '@/components/landing/reveal';

/**
 * Track B — landing shell + hero (Phase 1, HCloud three-platform program).
 *
 * Written test-first, before the components existed. Routing is pinned at
 * source level (the pattern trackC-shell.test.ts uses): App.tsx mounts the
 * whole app behind a Telegram session, so rendering it in jsdom is not a
 * routing test. The landing page itself is rendered in isolation.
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

function click(el: Element) {
    act(() => {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
}

const APP = 'src/App.tsx';
const app = () => readFileSync(APP, 'utf8');

function setMatchMedia(reduce: boolean, width = 1024) {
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

describe('routing — App.tsx (source-level)', () => {
    it('renders the landing page at / instead of redirecting to /app', () => {
        const src = app();
        expect(src).toContain('LandingPage');
        // No redirect off the root any more (the 2026-11-07 "no landing
        // page" decision is reversed by PLAN §2).
        expect(src).not.toMatch(/path="\/"\s+element=\{<Navigate to="\/app"/);
    });

    it('keeps the app untouched at /app and behind its session guard', () => {
        const src = app();
        expect(src).toContain('path="/app"');
        expect(src).toContain('path="/app/files/*"');
        expect(src).toContain('path="/app/share"');
        expect(src).toContain('RequireSession');
    });

    it('serves the privacy page at /privacy', () => {
        const src = app();
        expect(src).toContain('path="/privacy"');
        expect(src).toContain('PrivacyPage');
    });

    it('sends unknown paths to the landing page (or a 404 linking back to it)', () => {
        const src = app();
        expect(src).not.toMatch(/path="\*"\s+element=\{<Navigate to="\/app"/);
        expect(src).toMatch(/path="\*"/);
    });
});

describe('LandingNav', () => {
    beforeEach(() => setMatchMedia(false));
    afterEach(() => vi.restoreAllMocks());

    it('links Features / How it works / Platforms / FAQ to their anchors', () => {
        const { container, unmount } = mount(
            createElement(MemoryRouter, null, createElement(LandingNav)),
        );
        const links = [...container.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]);
        expect(links).toContainEqual(['Features', '#features']);
        expect(links).toContainEqual(['How it works', '#how-it-works']);
        expect(links).toContainEqual(['Platforms', '#platforms']);
        expect(links).toContainEqual(['FAQ', '#faq']);
        unmount();
    });

    it('sends "Open Web App" to /app', () => {
        const { container, unmount } = mount(
            createElement(MemoryRouter, null, createElement(LandingNav)),
        );
        const cta = [...container.querySelectorAll('a')].find((a) => a.textContent === 'Open Web App');
        expect(cta?.getAttribute('href')).toBe('/app');
        unmount();
    });

    it('shows the brand and opens a hamburger menu on mobile', () => {
        const { container, unmount } = mount(
            createElement(MemoryRouter, null, createElement(LandingNav)),
        );
        expect(container.textContent).toContain('HCloud');
        const toggle = container.querySelector('button[aria-label*="menu" i]');
        expect(toggle).not.toBeNull();
        expect(toggle?.getAttribute('aria-expanded')).toBe('false');
        click(toggle!);
        expect(toggle?.getAttribute('aria-expanded')).toBe('true');
        // The menu links are reachable once open.
        expect([...container.querySelectorAll('a')].filter((a) => a.textContent === 'Features').length).toBeGreaterThanOrEqual(1);
        unmount();
    });

    it('anchor clicks call the smooth-scroll handler instead of jumping', () => {
        const onNavigate = vi.fn();
        const { container, unmount } = mount(
            createElement(MemoryRouter, null, createElement(LandingNav, { onNavigate })),
        );
        const link = [...container.querySelectorAll('a')].find((a) => a.textContent === 'Features');
        click(link!);
        expect(onNavigate).toHaveBeenCalledWith('features');
        unmount();
    });
});

describe('Hero', () => {
    beforeEach(() => setMatchMedia(false));

    it('names the outcome in one headline and carries the exact eyebrow', () => {
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(Hero)));
        // The split-text headline joins words with non-breaking spaces.
        const headline = (container.querySelector('h1')?.textContent ?? '').replace(/\u00A0/g, ' ');
        expect(headline).toMatch(/your files, your own cloud drive/i);
        expect(container.textContent).toMatch(/free forever · no account · your files, your drive/i);
        unmount();
    });

    it('primary CTA goes to /app, secondary CTA to the platforms section', () => {
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(Hero)));
        const ctas = [...container.querySelectorAll('a')];
        expect(ctas.find((a) => a.textContent === 'Open Web App')?.getAttribute('href')).toBe('/app');
        expect(ctas.find((a) => /download for windows \/ android/i.test(a.textContent ?? ''))?.getAttribute('href')).toBe('#platforms');
        unmount();
    });

    it('trust line states the honest terms', () => {
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(Hero)));
        expect(container.textContent).toMatch(/free · no credit card · sign in with telegram/i);
        unmount();
    });

    it('shows the static poster (never WebGL) under prefers-reduced-motion', () => {
        setMatchMedia(true);
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(Hero)));
        expect(container.querySelector('canvas')).toBeNull();
        expect(container.querySelector('[data-testid="hero-poster"]')).not.toBeNull();
        unmount();
    });

    it('shows the static poster (never WebGL) on a narrow viewport', () => {
        setMatchMedia(false, 390);
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(Hero)));
        expect(container.querySelector('canvas')).toBeNull();
        expect(container.querySelector('[data-testid="hero-poster"]')).not.toBeNull();
        unmount();
    });

    it('proof strip states honest facts only — no invented numbers, no testimonials, no "unlimited"', () => {
        const { container, unmount } = mount(createElement(MemoryRouter, null, createElement(Hero)));
        const strip = container.querySelector('[data-testid="proof-strip"]');
        expect(strip).not.toBeNull();
        const text = strip!.textContent ?? '';
        expect(text).toMatch(/free forever/i);
        expect(text).toMatch(/no account/i);
        // Corrected 28 Nov 2026 (hero rebuild + theme/copy track): the old
        // "2 GiB per file free / 4 GiB with Telegram Premium" was false —
        // the engine splits every file into 1 GiB logical parts with an
        // uncapped count, so there is no per-file size limit. All five
        // spots (Hero, Features, Pricing, FAQ, Privacy) now state that.
        expect(text).toMatch(/no per-file size limit/i);
        expect(text).toMatch(/1 GiB parts/i);
        expect(text).not.toMatch(/2 GiB per file/i);
        expect(text).not.toMatch(/4 GiB with Telegram Premium/i);
        expect(text).toMatch(/100 MB per file/i);
        expect(text).toMatch(/30-day expiry/i);
        expect(text).toMatch(/revocable/i);
        expect(text).not.toMatch(/trusted by/i);
        expect(text).not.toMatch(/unlimited/i);
        expect(text).not.toMatch(/users/i);
        expect(text).not.toMatch(/downloads/i);
        expect(text).not.toMatch(/★|stars|rating/i);
        unmount();
    });
});

describe('Reveal (shared by Tracks C and D)', () => {
    it('exports the shared easing token cubic-bezier(0.22, 1, 0.36, 1)', () => {
        expect([...EASE]).toEqual([0.22, 1, 0.36, 1]);
    });

    it('renders its children', () => {
        const { container, unmount } = mount(createElement(Reveal, null, 'hello'));
        expect(container.textContent).toContain('hello');
        unmount();
    });

    it('renders plainly (no hidden initial state) under prefers-reduced-motion', () => {
        setMatchMedia(true);
        const { container, unmount } = mount(createElement(Reveal, null, 'plain'));
        expect(container.textContent).toContain('plain');
        // No Motion inline style hiding the content.
        expect(container.firstElementChild?.getAttribute('style') ?? '').not.toMatch(/opacity:\s*0/);
        unmount();
    });
});

describe('LandingShell — instant static hero shell (round 3)', () => {
    beforeEach(() => setMatchMedia(false));

    it('renders the real hero first paint: logo + wordmark, headline, subhead, poster — no Loading text, no spinner', () => {
        const { container, unmount } = mount(
            createElement(MemoryRouter, null, createElement(LandingShell)),
        );
        expect(container.querySelector('[data-testid="landing-shell"]')).not.toBeNull();
        expect(container.textContent).toContain('HCloud');
        const headline = (container.querySelector('h1')?.textContent ?? '').replace(/\u00A0/g, ' ');
        expect(headline).toMatch(/your files, your own cloud drive/i);
        expect(container.textContent).toMatch(/turns your own storage into a real drive/i);
        expect(container.querySelector('[data-testid="hero-poster"]')).not.toBeNull();
        expect(container.textContent).not.toMatch(/loading/i);
        expect(container.querySelector('.animate-spin')).toBeNull();
        expect(container.querySelector('[role="status"]')).toBeNull();
        // The CTAs are already the real ones, so the shell-to-hero handover
        // never swaps a dead link for a live one.
        const ctas = [...container.querySelectorAll('a')];
        expect(ctas.find((a) => a.textContent === 'Open Web App')?.getAttribute('href')).toBe('/app');
        unmount();
    });

    it('is a static shell: no three, no VaultScene, no Motion, no lazy LandingPage import', () => {
        const src = readFileSync('src/components/landing/LandingShell.tsx', 'utf8');
        // The doc comment names the things the shell must NOT import, so
        // strip comments before asserting absence — the check is about
        // code, not prose.
        const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
        expect(code).not.toMatch(/from ['"]three['"]/);
        expect(code).not.toContain('VaultScene');
        expect(code).not.toContain('LandingPage');
        expect(code).not.toMatch(/motion\/react|from ['"]motion['"]/);
        expect(code).not.toMatch(/Loading/);
        expect(src).toContain('HeroPoster');
        // Ink & Pine tokens only: the shell reuses the hero classes, so no
        // new colours of its own.
        expect(code).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    });

    it('App.tsx uses the shell as the Suspense fallback for / and * — and only there', () => {
        const src = app();
        expect(src).toMatch(/import \{ LandingShell \} from '\.\/components\/landing\/LandingShell'/);
        const fallbacks = src.match(/fallback=\{<LandingShell \/>\}/g) ?? [];
        expect(fallbacks.length).toBe(2);
        // The old "Loading HCloud…" spinner screen is gone from the landing
        // routes (the phrase survives only in the comment explaining the
        // change, so strip comments); the other routes keep their own
        // Loading fallbacks.
        const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
        expect(code).not.toContain('Loading HCloud');
        expect(src).toContain('Loading privacy');
        expect(src).toContain('Loading sign-in');
    });

    it('the shell never scroll-pins: its section stays height auto and its inner is never sticky', () => {
        const css = readFileSync('src/index.css', 'utf8');
        expect(css).toMatch(/\.landing-shell\s+\.landing-hero\s*\{[^}]*height:\s*auto/);
        // SCALE FIX (29 Nov 2026) — the shell matches the live hero's
        // LAYOUT on desktop (data-pinned selects the full-bleed visual),
        // but it never becomes the 250vh scroll track: the inner is
        // relative, never sticky.
        // ROUND 5 (29 Nov 2026, bug 2) — the selector this test used to
        // pin was itself broken TWICE. First `.landing-shell[data-pinned="true"]`
        // (one element with the class AND the attribute); then
        // `.landing-shell.landing-hero[data-pinned="true"]` (one element
        // with both classes AND the attribute). Neither exists:
        // landing-shell is on the OUTER div, while landing-hero +
        // data-pinned are on the <section> (a descendant) — so both
        // rules NEVER matched and the poster rendered centred (the
        // ~250px flat wheel the browser saw). The selector must be a
        // DESCENDANT chain: .landing-shell .landing-hero[data-pinned]
        // — the outer div, then the section — with a further descendant
        // for the inner/visual. Both broken compound forms must not
        // reappear.
        expect(css).toMatch(/\.landing-shell\s+\.landing-hero\[data-pinned="true"\]\s+\.landing-hero-inner\s*\{[^}]*position:\s*relative/);
        expect(css).toMatch(/\.landing-shell\s+\.landing-hero\[data-pinned="true"\]\s+\.landing-hero-visual\s*\{[^}]*justify-items:\s*end/);
        expect(css).not.toMatch(/\.landing-shell\[data-pinned="true"\]/);
        expect(css).not.toMatch(/\.landing-shell\.landing-hero\[data-pinned="true"\]/);
    });

    it('renders the real nav on first paint: links, theme toggle and CTA — no logo-only header', () => {
        // SCALE FIX (29 Nov 2026) — the reload flash showed a flat
        // poster with an incomplete (logo-only) nav. The shell renders
        // the real LandingNav now: it carries no Motion/three, so the
        // shell's import budget still holds.
        const { container, unmount } = mount(
            createElement(MemoryRouter, null, createElement(LandingShell)),
        );
        expect(container.querySelector('.landing-nav-links')).not.toBeNull();
        expect(container.textContent).toMatch(/Features/);
        expect(container.querySelector('.landing-nav-theme')).not.toBeNull();
        expect(container.querySelector('.landing-nav-cta')).not.toBeNull();
        unmount();
    });

    it('matches the live hero layout on desktop: data-pinned, so the poster is framed like the scene', () => {
        setMatchMedia(false, 1280);
        const { container, unmount } = mount(
            createElement(MemoryRouter, null, createElement(LandingShell)),
        );
        expect(container.querySelector('.landing-hero')?.getAttribute('data-pinned')).toBe('true');
        unmount();
        setMatchMedia(false, 390);
        const mobile = mount(createElement(MemoryRouter, null, createElement(LandingShell)));
        expect(mobile.container.querySelector('.landing-hero')?.getAttribute('data-pinned')).toBe('false');
        mobile.unmount();
    });
});
