import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { RowThumb } from '@/components/RowThumb';

/**
 * Render smoke tests for the row tile. The interesting properties: media kinds
 * render a real <img>/<video> with the given URL (client-side thumbnails from the
 * file's own stream), everything else renders the glyph, and no variant ever
 * renders a broken-image placeholder or an empty tile.
 */
describe('RowThumb', () => {
    it('image with a URL renders an <img> pointed at that URL, lazy-loaded', () => {
        const html = renderToString(createElement(RowThumb, { kind: 'image', url: '/hcloud-stream/mf-x/x.png?d=inline', name: 'x.png' }));
        expect(html).toContain('<img');
        expect(html).toContain('src="/hcloud-stream/mf-x/x.png?d=inline"');
        expect(html).toContain('loading="lazy"');
    });

    it('🔴 video always renders the glyph — a row never mounts its own <video> stream', () => {
        // The ONLY <video> allowed to open a file's stream is the player. A per-row
        // metadata <video> (old behaviour) opened N concurrent full-bridge reads in a
        // folder of videos, and opening a file queued behind the very thumbnails it had
        // asked for — the reported "long files never open". Even if a URL were passed
        // (defence in depth), a video row renders the glyph, never a media element.
        const html = renderToString(createElement(RowThumb, { kind: 'video', url: '/hcloud-stream/mf-c/c.mp4?d=inline', name: 'c.mp4' }));
        expect(html).not.toContain('<video');
        expect(html).not.toContain('preload');
        expect(html).not.toContain('muted');
        expect(html).toContain('🎬');
    });

    it('media kind WITHOUT a url (gate not ready / fallback) renders the glyph, not an empty tile', () => {
        const html = renderToString(createElement(RowThumb, { kind: 'image', url: null, name: 'n' }));
        expect(html).not.toContain('<img');
        expect(html).not.toContain('<video');
        expect(html.length).toBeGreaterThan(20); // a real glyph tile
    });

    it('folder, audio and plain file render glyphs and never a media element', () => {
        for (const [kind, glyph] of [['folder', '📁'], ['audio', '🎵'], ['file', '📄']] as const) {
            const html = renderToString(createElement(RowThumb, { kind, url: null, name: 'n' }));
            expect(html).toContain(glyph);
            expect(html).not.toContain('<img');
            expect(html).not.toContain('<video');
        }
    });

    it('a URL on a non-media kind is ignored (defence in depth: only image/video may stream)', () => {
        const html = renderToString(createElement(RowThumb, { kind: 'file', url: '/hcloud-stream/x/y.bin?d=inline', name: 'y.bin' }));
        expect(html).not.toContain('<img');
        expect(html).not.toContain('<video');
        expect(html).toContain('📄');
    });
});

describe('RowThumb with a capture request — lazy poster, never an eager media element', () => {
    const capture = {
        entryId: 'e1',
        kind: 'video' as const,
        url: '/hcloud-stream/mf-c/c.mp4?d=inline',
        name: 'c.mp4',
    };

    it('renders the glyph on first paint: the poster starts only when the tile is visible, in the browser', () => {
        const html = renderToString(createElement(RowThumb, { kind: 'video', url: null, name: 'c.mp4', capture }));
        expect(html).not.toContain('<img');
        expect(html).not.toContain('<video');
        expect(html).toContain('🎬');
    });

    it('a PDF capture request also renders the glyph on first paint', () => {
        const pdfCapture = { entryId: 'e2', kind: 'pdf' as const, url: '/hcloud-stream/mf-d/d.pdf?d=inline', name: 'd.pdf' };
        const html = renderToString(createElement(RowThumb, { kind: 'file', url: null, name: 'd.pdf', capture: pdfCapture }));
        expect(html).not.toContain('<img');
        expect(html).not.toContain('<video');
        expect(html).toContain('📄');
    });
});
