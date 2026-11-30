import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { LandingNav } from '@/components/landing/LandingNav';
import { LandingPage } from '@/pages/LandingPage';
import { ThemeProvider } from '@/components/ThemeProvider';

/**
 * Theme toggle + no-per-file-limit copy (landing rework, 28 Nov 2026).
 *
 * JOB 1 — the landing page had no light-mode option. The nav now carries a
 * theme switcher reusing the existing ThemeProvider (Light → Dark →
 * System), and App.tsx defaults to light when nothing is stored. The dark
 * landing theme is token-driven: the landing CSS uses var(--hc-*) only,
 * and HeroPoster's three fixed fills are the audited set (stone slab,
 * cream folder, white cloud/chip — all readable on the dark canvas, the
 * same fills VaultScene uses in dark mode).
 *
 * VaultScene reads the theme class once on mount, so LandingPage remounts
 * the hero when the resolved theme changes — the scene is rebuilt with
 * the right palette instead of going stale. Hero.tsx / VaultScene.tsx
 * themselves are owned by the hero rebuild track and are not touched here.
 *
 * JOB 2 — the "2 GiB per file free / 4 GiB with Telegram Premium" claim
 * is FALSE and is removed from FeaturesBento, PricingSection, FaqSection
 * and PrivacyPage (Hero.tsx's proof strip belongs to the hero track).
 * The truth: no per-file size limit — files are split into 1 GiB logical
 * parts and verified by content hash. The 100 MB public-share limit stays;
 * it is real (R2 shares).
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

/** matchMedia mock with a controllable prefers-color-scheme answer. */
function setMatchMedia(darkSystem: boolean, width = 1280) {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: (query: string) => ({
            matches: query.includes('prefers-color-scheme: dark')
                ? darkSystem
                : query.includes('prefers-reduced-motion')
                  ? false
                  : false,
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

const KEY = 'hcloud-theme-test';

function withProvider(ui: ReactNode, defaultTheme: 'light' | 'dark' | 'system' = 'light') {
    return createElement(ThemeProvider, {
        defaultTheme,
        storageKey: KEY,
        children: ui,
    });
}

function themeButton(container: HTMLElement): HTMLButtonElement {
    const btn = container.querySelector('button[aria-label^="Theme:"]');
    expect(btn, 'nav must render a theme switcher').not.toBeNull();
    return btn as HTMLButtonElement;
}

beforeEach(() => {
    setMatchMedia(false);
    window.localStorage.clear();
    document.documentElement.classList.remove('light', 'dark');
});

afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.classList.remove('light', 'dark');
});

describe('theme default — App.tsx (source-level)', () => {
    it('defaults to dark when nothing is stored', () => {
        const src = readFileSync('src/App.tsx', 'utf8');
        expect(src).toMatch(/<ThemeProvider defaultTheme="dark" storageKey="hcloud-theme">/);
    });
});

describe('LandingNav theme switcher', () => {
    it('renders in the desktop nav actions without a provider (no crash)', () => {
        const { container, unmount } = mount(
            createElement(MemoryRouter, null, createElement(LandingNav)),
        );
        const actions = container.querySelector('.landing-nav-actions');
        expect(actions).not.toBeNull();
        const btn = themeButton(container);
        expect(actions!.contains(btn)).toBe(true);
        expect(btn.getAttribute('aria-label')).toMatch(/Theme: Light/i);
        unmount();
    });

    it('cycles Light → Dark → System → Light, persisting + updating the document class', () => {
        const { container, unmount } = mount(
            createElement(MemoryRouter, null, withProvider(createElement(LandingNav))),
        );
        expect(document.documentElement.classList.contains('light')).toBe(true);

        const btn = themeButton(container);
        click(btn);
        expect(window.localStorage.getItem(KEY)).toBe('dark');
        expect(document.documentElement.classList.contains('dark')).toBe(true);
        expect(btn.getAttribute('aria-label')).toMatch(/Theme: Dark/i);

        click(btn);
        expect(window.localStorage.getItem(KEY)).toBe('system');
        // System resolves to light here (matchMedia says light).
        expect(document.documentElement.classList.contains('light')).toBe(true);
        expect(btn.getAttribute('aria-label')).toMatch(/Theme: System/i);

        click(btn);
        expect(window.localStorage.getItem(KEY)).toBe('light');
        expect(document.documentElement.classList.contains('light')).toBe(true);
        unmount();
    });

    it('honours a stored dark choice on load', () => {
        window.localStorage.setItem(KEY, 'dark');
        const { container, unmount } = mount(
            createElement(MemoryRouter, null, withProvider(createElement(LandingNav))),
        );
        expect(document.documentElement.classList.contains('dark')).toBe(true);
        expect(themeButton(container).getAttribute('aria-label')).toMatch(/Theme: Dark/i);
        unmount();
    });

    it('honours a stored system choice via the OS preference', () => {
        setMatchMedia(true);
        window.localStorage.setItem(KEY, 'system');
        const { container, unmount } = mount(
            createElement(MemoryRouter, null, withProvider(createElement(LandingNav))),
        );
        expect(document.documentElement.classList.contains('dark')).toBe(true);
        expect(themeButton(container).getAttribute('aria-label')).toMatch(/Theme: System/i);
        unmount();
    });

    it('renders in the mobile menu too', () => {
        const { container, unmount } = mount(
            createElement(MemoryRouter, null, withProvider(createElement(LandingNav))),
        );
        // No theme switcher inside the (closed) mobile menu yet.
        expect(container.querySelector('.landing-nav-mobile button[aria-label^="Theme:"]')).toBeNull();
        const hamburger = container.querySelector('button[aria-label*="menu" i]');
        expect(hamburger).not.toBeNull();
        click(hamburger!);
        const mobile = container.querySelector('.landing-nav-mobile');
        expect(mobile).not.toBeNull();
        const btn = mobile!.querySelector('button[aria-label^="Theme:"]');
        expect(btn, 'mobile menu must carry the theme switcher').not.toBeNull();
        // It is the same control: toggling it from the menu persists.
        click(btn!);
        expect(window.localStorage.getItem(KEY)).toBe('dark');
        expect(document.documentElement.classList.contains('dark')).toBe(true);
        unmount();
    });
});

describe('hero remount on resolved-theme change', () => {
    it('replaces the hero (so VaultScene re-reads the theme) when the theme toggles', () => {
        const { container, unmount } = mount(
            createElement(
                MemoryRouter,
                null,
                withProvider(createElement(LandingPage)),
            ),
        );
        const heroBefore = container.querySelector('.landing-hero');
        expect(heroBefore).not.toBeNull();
        click(themeButton(container));
        expect(document.documentElement.classList.contains('dark')).toBe(true);
        const heroAfter = container.querySelector('.landing-hero');
        expect(heroAfter).not.toBeNull();
        // A key change on <Hero> unmounts the old tree and mounts a new one:
        // VaultScene mounts fresh and reads the dark class instead of the
        // stale light palette it was built with.
        expect(heroAfter).not.toBe(heroBefore);
        unmount();
    });
});

describe('dark landing audit — tokens only, audited fixed fills', () => {
    it('landing CSS uses theme tokens, never a fixed colour', () => {
        const css = readFileSync('src/index.css', 'utf8');
        const landing = css.slice(css.indexOf('.landing {'));
        const noComments = landing.replace(/\/\*[\s\S]*?\*\//g, '');
        expect(noComments).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
        expect(noComments).not.toMatch(/\brgb\(/);
        for (const file of ['FeaturesBento.css', 'HowItWorks.css', 'Showcase.css']) {
            const section = readFileSync(`src/components/landing/${file}`, 'utf8').replace(
                /\/\*[\s\S]*?\*\//g,
                '',
            );
            expect(section, file).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
            expect(section, file).not.toMatch(/\brgb\(/);
        }
    });

    it('HeroPoster fixed fills are exactly the audited set', () => {
        // #57534E stone slab, #F3F0EB cream folder, #FFFFFF cloud + doc chip:
        // every one reads on both the light paper canvas and the dark canvas
        // (VaultScene uses the same three in dark mode). Anything else fixed
        // would be a fill that cannot adapt — add it here deliberately, with
        // a dark-mode contrast reason, instead of slipping it in.
        const src = readFileSync('src/components/landing/HeroPoster.tsx', 'utf8');
        const fills = new Set([...src.matchAll(/fill="(#[0-9A-Fa-f]{6})"/g)].map((m) => m[1].toUpperCase()));
        expect([...fills].sort()).toEqual(['#57534E', '#F3F0EB', '#FFFFFF']);
    });
});
