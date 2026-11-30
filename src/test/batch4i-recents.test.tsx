import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { RowThumb } from '@/components/RowThumb';
import { RecentsGrid } from '@/components/RecentsGrid';
import type { IndexEntry } from '@/index/index';

function entry(id: string, name: string, updatedAt: string): IndexEntry {
    return {
        id,
        name,
        parentId: null,
        kind: 'file',
        size: 1024,
        mimeType: 'application/octet-stream',
        createdAt: updatedAt,
        updatedAt,
        trashedAt: null,
        status: 'complete',
        durableBytes: 1024,
        contentRoot: '',
        manifest: null,
    };
}

/**
 * Batch 4I Track C item 15 — Home Recents: cards are mostly empty white
 * space with a tiny ~40px icon at top-left; image thumbnails are dark
 * cropped squares; video/exe/pdf get only generic icons. Cards must lead
 * with a real, large preview tile and far less dead space.
 */
describe('RowThumb card variant (Batch 4I item 15)', () => {
    it('renders a large full-width preview tile, not the 40px row tile', () => {
        const html = renderToString(
            createElement(RowThumb, {
                kind: 'image',
                url: '/hcloud-stream/mf-x/x.png?d=inline',
                name: 'x.png',
                variant: 'card',
            })
        );
        expect(html).toContain('<img');
        expect(html).toMatch(/width:\s*100%/);
        expect(html).toMatch(/aspect-ratio:\s*16\s*\/\s*10/);
    });

    it('labels a generic file tile with its extension so exe/pdf are not just a glyph', () => {
        const html = renderToString(
            createElement(RowThumb, { kind: 'file', url: null, name: 'setup.exe', variant: 'card' })
        );
        expect(html).toContain('EXE');
        // The glyph is still there (row tests pin it); the badge adds meaning.
        expect(html).toContain('📄');
    });

    it('the row variant is unchanged: a plain 40px tile with no badge', () => {
        const html = renderToString(
            createElement(RowThumb, { kind: 'file', url: null, name: 'setup.exe' })
        );
        expect(html).not.toMatch(/width:\s*100%/);
        expect(html).not.toContain('>EXE<');
    });
});

describe('RecentsGrid large thumbnails (Batch 4I item 15)', () => {
    const recents = [
        {
            entry: entry('r1', 'sunset.png', '2026-11-24T10:00:00.000Z'),
            parentName: 'My Files',
            kind: 'image' as const,
            thumbUrl: '/hcloud-stream/mf-x/sunset.png?d=inline',
        },
        {
            entry: entry('r2', 'setup.exe', '2026-11-23T10:00:00.000Z'),
            parentName: 'My Files',
            kind: 'file' as const,
            thumbUrl: null,
        },
    ];

    it('cards lead with a large preview tile and the exe card is labelled', () => {
        const html = renderToString(
            createElement(RecentsGrid, {
                recents,
                hasMore: false,
                onViewAll: () => {},
                onOpen: () => {},
                menuItemsFor: () => [],
            })
        );
        expect(html).toContain('sunset.png');
        expect(html).toContain('setup.exe');
        expect(html).toMatch(/aspect-ratio:\s*16\s*\/\s*10/);
        expect(html).toContain('EXE');
        expect(html).toContain('hc-recent-name');
    });
});
