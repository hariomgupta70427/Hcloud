import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { LogoMark } from '@/components/Brand';

/**
 * The live logomark (27 Nov 2026, his FINAL direction): a vector
 * conversion of the file Hariom supplied himself
 * (`Glossy_Gradient_Cloud_H_Logo.webp`) — a glossy blue -> purple
 * gradient cloud with a bold white H cut through it and a purple
 * lightning bolt below, on a transparent background. He ended four
 * rounds of redesigns with "forget it, convert that file into svg and
 * use that as logo". The Chat Cloud (11, picked earlier the same day)
 * is superseded by this direct instruction — this file pins the webp
 * vector instead. The geometry was traced from the file with sharp
 * pixel scans (cloud outline, white H runs, purple bolt runs) and the
 * gradient stops sampled from the file; see
 * `logo-options/14-webp-vector/logo.svg`.
 */
describe('LogoMark — the webp vector (Glossy Gradient Cloud H)', () => {
    it('renders the gradient cloud, white H and purple bolt, no tile, transparent bg', () => {
        const html = renderToString(createElement(LogoMark, { size: 40 }));
        expect(html).toContain('<svg');
        expect(html).toContain('viewBox="0 0 120 100"');
        // The cloud: one smooth path, filled by the sampled gradients —
        // a top-to-bottom blue gradient plus a violet radial on the right
        // lobe and a white sheen on the dome.
        expect(html).toContain('id="hc-cloud"');
        expect(html).toContain('id="hc-violet"');
        expect(html).toContain('id="hc-sheen"');
        expect(html).toContain('M 60 2 C 70 2, 78 3.5, 83 7');
        // The bolt: a purple gradient lightning bolt below the cloud.
        expect(html).toContain('id="hc-bolt"');
        expect(html).toContain('M 63.3 57.3');
        // The H: the bold white H from his file, on top of cloud and bolt.
        expect(html).toContain('M 57 24.4');
        expect(html).toContain('fill="#FFFFFF"');
        // No tile, no background rect: the mark is transparent, so it sits
        // on light paper and dark ink alike.
        expect(html).not.toMatch(/<rect[^>]*width="120"[^>]*height="100"/);
        // Not the Chat Cloud any more: no ink cloud, no pine tail.
        expect(html).not.toContain('var(--hc-ink)');
        expect(html).not.toContain('var(--hc-accent-strong)');
        expect(html).not.toContain('<polygon points="12,34 7,44 20,35"');
    });

    it('respects the requested size — the mark is 6:5, so height follows width', () => {
        const html = renderToString(createElement(LogoMark, { size: 44 }));
        expect(html).toContain('width="44"');
        expect(html).toContain('height="37"');
    });

    it('the bolt tip is inside the viewBox — nothing is clipped at any size', () => {
        const html = renderToString(createElement(LogoMark, { size: 40 }));
        // The bolt tip is the lowest point of the mark (22.7, 95.6); the
        // viewBox is 120x100, so it has padding on every side.
        expect(html).toContain('22.7 95.6');
        expect(html).toContain('viewBox="0 0 120 100"');
        // The cloud top starts at y 2, the bolt tip ends at y 95.6.
        expect(html).toContain('M 60 2');
    });
});

describe('favicon.svg — the same mark on an ink tile, for tab legibility', () => {
    it('carries the webp vector on the ink tile, bolt included', () => {
        const svg = readFileSync('public/favicon.svg', 'utf8');
        expect(svg).toContain('<rect width="48" height="48"');
        expect(svg).toContain('fill="#191612"');
        // The full mark scaled into the tile (0.32x), gradients included.
        expect(svg).toContain('id="hc-cloud"');
        expect(svg).toContain('id="hc-bolt"');
        expect(svg).toContain('M 60 2 C 70 2, 78 3.5, 83 7');
        expect(svg).toContain('M 63.3 57.3');
        expect(svg).toContain('M 57 24.4');
        expect(svg).toContain('transform="translate(4.8,8) scale(0.32)"');
        // Not the Chat Cloud: no paper cloud, no pine tail.
        expect(svg).not.toContain('fill="#FAF8F5"');
        expect(svg).not.toContain('<polygon points="12,34 7,44 20,35"');
        expect(svg).not.toContain('fill="#22C55E"');
    });
});
