import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { Showcase, SHOWCASE_SHOTS } from '../components/landing/Showcase';
import { FeaturesBento } from '../components/landing/FeaturesBento';
import { HowItWorks } from '../components/landing/HowItWorks';

const htmlOf = (el: React.ReactElement) => renderToString(el);

/**
 * Track C — Landing Page Build (Phase 1): Showcase, FeaturesBento,
 * HowItWorks.
 *
 * NOTE (28 Nov 2026): these tests import the sections, which import
 * `Reveal` from `../components/landing/reveal` — a shared contract file
 * owned by Track B. At the time this suite was written `reveal.tsx` did
 * NOT exist yet, so the suite cannot even load until Track B lands it
 * (Vite fails to resolve the import). That is a missing-shared-contract
 * blocker, not a failure of any section: the sections were verified
 * against a throwaway passthrough stand-in that was deleted afterwards,
 * and this suite must be re-run once the real `reveal.tsx` exists.
 * Do not weaken these tests to work around the missing file.
 */

describe('Showcase — no real screenshots exist yet', () => {
    it('SHOWCASE_SHOTS starts empty: no screenshot is faked', () => {
        expect(SHOWCASE_SHOTS).toEqual([]);
    });

    it('renders an honest placeholder, not a fake screenshot', () => {
        const html = htmlOf(createElement(Showcase));
        expect(html).toContain('id="showcase"');
        // The placeholder says plainly what it is.
        expect(html).toMatch(/screenshots are on their way/i);
        expect(html).toMatch(/not a screenshot/i);
        // The real logo mark, not a drawn mock-up of the app.
        expect(html).toContain('hc-logo-mark');
        // No image element and no invented file names, sizes or meters.
        expect(html).not.toContain('<img');
        expect(html).not.toMatch(/IMG_|\.mp4|9\.39 GB|GB stored/i);
    });

    it('documents the exact screenshot swap in the source', () => {
        const src = readFileSync('src/components/landing/Showcase.tsx', 'utf8');
        expect(src).toContain('public/shots/');
        expect(src).toContain('/shots/home.png');
        expect(src).toContain('/shots/files-list.png');
        expect(src).toContain('/shots/files-grid.png');
        expect(src).toContain('/shots/player.png');
        expect(src).toContain('/shots/share-dialog.png');
    });

    it('renders browser frames when shots are configured', () => {
        SHOWCASE_SHOTS.push(
            { src: '/shots/home.png', alt: 'HCloud Home view', caption: 'Home' },
            { src: '/shots/player.png', alt: 'HCloud media player with seek bar', caption: 'Player' },
        );
        try {
            const html = htmlOf(createElement(Showcase));
            expect(html).toContain('/shots/home.png');
            expect(html).toContain('/shots/player.png');
            expect(html).toContain('HCloud Home view');
            expect(html.match(/<img/g)?.length).toBe(2);
            expect(html).toContain('hc-shot-frame');
            expect(html).not.toMatch(/screenshots are on their way/i);
        } finally {
            SHOWCASE_SHOTS.length = 0;
        }
        expect(SHOWCASE_SHOTS).toEqual([]);
    });
});

describe('FeaturesBento — exactly 6 cards, honest encryption wording', () => {
    const TITLES = [
        'Your files, your own cloud',
        'No backend. No account.',
        'Honest about encryption',
        'Previews that play, seeks that work',
        'Share links that expire',
        'Synced across devices',
    ];

    it('renders exactly 6 cards, each with one title and one sentence', () => {
        const html = htmlOf(createElement(FeaturesBento));
        expect(html).toContain('id="features"');
        expect(html.match(/hc-bento-card/g)?.length).toBe(6);
        for (const title of TITLES) {
            expect(html).toContain(title);
        }
        // One restrained icon per card, no coloured tiles.
        expect(html.match(/hc-bento-icon/g)?.length).toBe(6);
        expect(html).not.toContain('hc-bento-cta');
    });

    it('states the encryption gap plainly and never overclaims', () => {
        // NOTE (S0, 28 Nov 2026): the PIN lock shipped, so the card no longer
        // says the session key is stored unencrypted "until PIN encryption
        // ships" — it says the key can be locked with a PIN, and that file
        // contents are not end-to-end encrypted. Changed with the feature
        // itself, not as a weakening: the gap is still disclosed, never
        // overclaimed.
        const html = htmlOf(createElement(FeaturesBento));
        expect(html).toMatch(/locked with a PIN in Settings/i);
        expect(html).toMatch(/files themselves are not end-to-end encrypted/i);
        expect(html).toMatch(/do not claim/i);
        expect(html).not.toMatch(/military-grade|bank-grade|fully encrypted|private by design/i);
    });

    it('states the real share limits and no per-file cap', () => {
        // 28 Nov 2026: the "2 GiB free / 4 GiB Premium" per-file caps were
        // FALSE and are gone. The truth: no per-file size limit — files are
        // split into 1 GiB parts and verified by content hash. The 100 MB
        // public-share limit stays; it is real (R2 shares).
        const html = htmlOf(createElement(FeaturesBento));
        expect(html).toContain('100 MB');
        expect(html).toContain('30 days');
        expect(html).toMatch(/no per-file size limit/i);
        expect(html).toMatch(/1 GiB/i);
        expect(html).toMatch(/hash/i);
        expect(html).not.toContain('2 GiB');
        expect(html).not.toContain('4 GiB');
        expect(html).not.toMatch(/unlimited storage/i);
    });

    it('is single-column on phones (CSS) and carries no purple or gradient', () => {
        const css = readFileSync('src/components/landing/FeaturesBento.css', 'utf8');
        expect(css).toMatch(/@media[^{]*max-width:\s*767px[\s\S]*grid-template-columns:\s*1fr/);
        for (const banned of ['#9c40ff', '#ffaa40', '#8b5cf6', 'linear-gradient', 'purple']) {
            expect(css.toLowerCase()).not.toContain(banned);
        }
        const src = readFileSync('src/components/landing/FeaturesBento.tsx', 'utf8');
        for (const banned of ['#9c40ff', '#ffaa40', '#8b5cf6', 'linear-gradient']) {
            expect(src).not.toContain(banned);
        }
    });
});

describe('HowItWorks — three steps, pine beam, reduced-motion aware', () => {
    it('renders the three steps in order', () => {
        const html = htmlOf(createElement(HowItWorks));
        expect(html).toContain('id="how-it-works"');
        const first = html.indexOf('Sign in once');
        const second = html.indexOf('Your files live in your own cloud');
        const third = html.indexOf('Open them on web, Android or Windows');
        expect(first).toBeGreaterThan(-1);
        expect(second).toBeGreaterThan(first);
        expect(third).toBeGreaterThan(second);
        // Three labelled steps, nothing more: count the <li> elements,
        // not the hc-step-* helper classes (node, number, title, body).
        expect(html.match(/<li class="hc-step/g)?.length).toBe(3);
    });

    it('renders the beam diagram on desktop and stacks the same steps on phones', () => {
        const html = htmlOf(createElement(HowItWorks));
        expect(html).toContain('hc-beam');
        expect(html).toContain('<svg');
        // The phone fallback is the same <ol>, restyled to one column —
        // the beam SVG is hidden, not squeezed (CSS, not a second list).
        const css = readFileSync('src/components/landing/HowItWorks.css', 'utf8');
        expect(css).toMatch(/@media[^{]*max-width:\s*767px[\s\S]*\.hc-beam\s*\{\s*display:\s*none/);
        expect(css).toMatch(/@media[^{]*max-width:\s*767px[\s\S]*\.hc-steps\s*\{\s*grid-template-columns:\s*1fr/);
    });

    it('the beam is pine, never the Magic UI orange-to-purple default', () => {
        const src = readFileSync('src/components/landing/HowItWorks.tsx', 'utf8');
        const css = readFileSync('src/components/landing/HowItWorks.css', 'utf8');
        for (const banned of ['#ffaa40', '#9c40ff', '#8b5cf6', 'linear-gradient', 'purple']) {
            expect(src).not.toContain(banned);
            expect(css.toLowerCase()).not.toContain(banned);
        }
        // The beam uses the Ink & Pine accent token.
        expect(css).toContain('var(--hc-accent)');
    });

    it('respects prefers-reduced-motion: static diagram, no animation', () => {
        const css = readFileSync('src/components/landing/HowItWorks.css', 'utf8');
        expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
        const src = readFileSync('src/components/landing/HowItWorks.tsx', 'utf8');
        expect(src).toContain('prefers-reduced-motion');
    });
});
