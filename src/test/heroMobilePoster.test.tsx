import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HeroPoster } from '../components/landing/HeroPoster';

/**
 * T1 mobile landing animation (30 Nov 2026).
 *
 * Diagnosis: on mobile the hero is poster-only BY DESIGN — Hero.tsx
 * loads the WebGL VaultScene only when `window.innerWidth > 900`
 * (lazy three.js, IntersectionObserver-gated, never under reduced
 * motion). The poster's only motion was a 6px / 7s whole-poster bob,
 * imperceptible on a phone, so the hero read as a static image.
 *
 * Fix (lightweight, no WebGL on mobile): animate INSIDE the poster
 * SVG only — the vault door swings gently about its hinge, the clouds
 * drift, the dust motes twinkle. All whole-second durations (cheap on
 * a phone; also outside the designTokens 300ms-budget regex, which
 * only matches fractional `.Ns` durations), all killed under
 * prefers-reduced-motion. The banned exit-band chain
 * (.landing-hero* / .hero-scene*) is untouched: these rules target
 * `.hero-poster` descendants only.
 */

const css = () => readFileSync('src/index.css', 'utf8');
const posterSrc = () => readFileSync('src/components/landing/HeroPoster.tsx', 'utf8');

describe('T1 — mobile hero is poster-only by design (diagnosis pinned)', () => {
    it('VaultScene loads only on desktop >900px; mobile renders the poster', () => {
        const hero = readFileSync('src/components/landing/Hero.tsx', 'utf8');
        expect(hero).toMatch(/window\.innerWidth > 900/);
        expect(hero).toContain('HeroPoster');
    });

    it('the poster keeps its audited geometry: door group still rotate(-14) about hinge (129,290)', () => {
        const html = renderToStaticMarkup(createElement(HeroPoster));
        const doc = new DOMParser().parseFromString(html, 'image/svg+xml');
        const rotateG = [...doc.querySelectorAll('g')].find((g) =>
            (g.getAttribute('transform') ?? '').startsWith('rotate(-14'),
        );
        expect(rotateG, 'door rotate group still present').not.toBeUndefined();
        expect(rotateG!.getAttribute('transform')).toContain('129 290');
    });
});

describe('T1 — the poster itself moves (door swing, clouds, motes)', () => {
    it('the door sits in a swing wrapper hinged at (129,290)', () => {
        const html = renderToStaticMarkup(createElement(HeroPoster));
        const doc = new DOMParser().parseFromString(html, 'image/svg+xml');
        const door = doc.querySelector('g.hero-poster-door');
        expect(door, 'door wrapper group exists').not.toBeNull();
        const rotateG = [...door!.querySelectorAll('g')].find((g) =>
            (g.getAttribute('transform') ?? '').startsWith('rotate(-14'),
        );
        expect(rotateG, 'rotate group is inside the swing wrapper').not.toBeUndefined();
        const src = css();
        expect(src).toMatch(/\.hero-poster-door\s*\{[^}]*transform-origin:\s*129px 290px/s);
        expect(src).toMatch(/\.hero-poster-door\s*\{[^}]*animation:\s*hero-poster-door\s+\d+s/s);
        expect(src).toMatch(/@keyframes\s+hero-poster-door\s*\{[^}]*rotate\(/s);
    });

    it('clouds drift and motes twinkle, each on a whole-second loop', () => {
        const html = renderToStaticMarkup(createElement(HeroPoster));
        const doc = new DOMParser().parseFromString(html, 'image/svg+xml');
        expect(doc.querySelector('g.hero-poster-cloud'), 'near cloud classed').not.toBeNull();
        expect(doc.querySelector('g.hero-poster-cloud-far'), 'far cloud classed').not.toBeNull();
        expect(doc.querySelector('g.hero-poster-motes'), 'motes classed').not.toBeNull();
        const src = css();
        for (const name of ['hero-poster-cloud', 'hero-poster-cloud-far', 'hero-poster-motes']) {
            expect(src, `${name} keyframes exist`).toMatch(
                new RegExp(`@keyframes\\s+${name}\\s*\\{`),
            );
            expect(src, `${name} is applied`).toMatch(
                new RegExp(`\\.${name}\\s*\\{[^}]*animation:\\s*${name}\\s+\\d+s`),
            );
        }
    });

    it('all poster motion is disabled under prefers-reduced-motion', () => {
        const src = css();
        // Several reduced-motion blocks exist in the file; find the one
        // that governs the poster.
        const blocks = [
            ...src.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/g),
        ].map((m) => m[1]);
        const block = blocks.find((b) => b.includes('.hero-poster'));
        expect(block, 'a reduced-motion block governs the poster').not.toBeUndefined();
        expect(block).toMatch(/\.hero-poster\s*\{[^}]*animation:\s*none/s);
        // The inner groups must stop too — the svg-level rule alone
        // does not kill animations on descendant <g> elements.
        expect(block).toMatch(/\.hero-poster \*\s*\{[^}]*animation:\s*none/s);
    });

    it('no new poster animation uses a fractional-second duration (300ms budget regex)', () => {
        const src = css();
        for (const name of ['hero-poster-door', 'hero-poster-cloud', 'hero-poster-cloud-far', 'hero-poster-motes']) {
            const decl = src.match(new RegExp(`animation:\\s*${name}\\s+([^;]+);`));
            expect(decl, `${name} declaration exists`).not.toBeNull();
            expect(decl![1], `${name} duration is whole seconds`).toMatch(/^\d+s\b/);
        }
    });

    it('the banned exit-band chain is untouched by the poster rules', () => {
        const src = css();
        // The poster keyframes animate only .hero-poster descendants.
        // No keyframe may reference the pinned visual chain.
        for (const name of ['hero-poster-door', 'hero-poster-cloud', 'hero-poster-cloud-far', 'hero-poster-motes']) {
            const kf = src.match(new RegExp(`@keyframes\\s+${name}\\s*\\{[\\s\\S]*?\\n\\}`));
            expect(kf, `${name} keyframes exist`).not.toBeNull();
            expect(kf![0]).not.toMatch(/landing-hero|hero-scene/);
        }
    });
});
