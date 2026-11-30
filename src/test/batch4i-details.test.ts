import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { DetailsPane, hasSubstantiveActivity } from '@/components/DetailsPane';
import type { IndexEntry } from '@/index/index';
import type { ShareRecord } from '@/index/fileIndex';

const entry: IndexEntry = {
    id: 'f1',
    name: 'budget-2026.pdf',
    parentId: 'fld',
    kind: 'file',
    size: 245760,
    mimeType: 'application/pdf',
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-11-22T10:00:00.000Z',
    trashedAt: null,
    status: 'complete',
    durableBytes: 245760,
    contentRoot: 'b'.repeat(64),
    manifest: null,
};

const createdOnly = [
    { at: '2026-11-20T10:00:00.000Z', label: 'File created' },
    { at: '2026-11-22T10:00:00.000Z', label: 'File modified' },
];

const withShare = [
    ...createdOnly,
    { at: '2026-11-23T10:00:00.000Z', label: 'Share link created — expires Dec 23, 2026' },
];

const shares: ShareRecord[] = [
    {
        token: 'live-token',
        entryId: 'f1',
        createdAt: '2026-11-23T10:00:00.000Z',
        revokedAt: null,
        expiresAt: '2026-12-23T10:00:00.000Z',
        views: 2,
        downloads: 0,
        passwordSalt: null,
    },
];

const props = {
    entry,
    parentName: 'Documents',
    kind: 'file' as const,
    kindLabel: 'PDF',
    shares,
    activity: withShare,
    thumbUrl: null,
    onClose: () => {},
    onOpen: () => {},
    onShare: () => {},
};

/**
 * Batch 4I Track C item 13 — Details pane: the content hash is truncated
 * with an ellipsis and has no copy; the Public-link copy runs to the pane
 * edge; the Activity tab only repeats Created/Modified.
 */
describe('hasSubstantiveActivity', () => {
    it('is false when the only events are created/modified', () => {
        expect(hasSubstantiveActivity(createdOnly)).toBe(false);
        expect(hasSubstantiveActivity([])).toBe(false);
    });

    it('is true when a share (or any other) event is recorded', () => {
        expect(hasSubstantiveActivity(withShare)).toBe(true);
    });
});

describe('DetailsPane content hash (Batch 4I item 13)', () => {
    it('shows the full hash, not a truncated slice, with a copy button', () => {
        const html = renderToString(createElement(DetailsPane, props));
        expect(html).toContain('b'.repeat(64));
        expect(html).toContain('aria-label="Copy content hash"');
        expect(html).not.toContain('…');
    });

    it('still says "Not available" when no checksum was recorded', () => {
        const html = renderToString(
            createElement(DetailsPane, { ...props, entry: { ...entry, contentRoot: '' } })
        );
        expect(html).toMatch(/Not available/);
        expect(html).not.toContain('aria-label="Copy content hash"');
    });
});

describe('DetailsPane Activity tab (Batch 4I item 13)', () => {
    it('drops the Activity tab when it would only repeat Created/Modified', () => {
        const html = renderToString(createElement(DetailsPane, { ...props, activity: createdOnly }));
        expect(html).not.toContain('>Activity<');
        expect(html).not.toContain('role="tablist"');
        // Details still shows the dates — nothing is lost.
        expect(html).toContain('Nov 20, 2026');
    });

    it('keeps the Activity tab when a share event gives it real content', () => {
        const html = renderToString(createElement(DetailsPane, props));
        expect(html).toContain('>Activity<');
        const activityHtml = renderToString(
            createElement(DetailsPane, { ...props, initialTab: 'activity' })
        );
        expect(activityHtml).toContain('Share link created');
    });

    it('keeps the tab and its honest empty state when nothing is recorded at all', () => {
        const html = renderToString(
            createElement(DetailsPane, { ...props, shares: [], activity: [], initialTab: 'activity' })
        );
        expect(html).toMatch(/No activity recorded/i);
    });
});

describe('DetailsPane Public link padding (Batch 4I item 13)', () => {
    it('gives the Public-link section breathing room from the pane edge', () => {
        const html = renderToString(
            createElement(DetailsPane, {
                ...props,
                publicShare: {
                    url: 'https://hcloud-share.example.dev/f/abc',
                    expiresAt: '2026-12-27T14:50:58.263Z',
                },
            })
        );
        expect(html).toMatch(/Public link/);
        // The section carries right padding so its copy never touches the edge.
        expect(html).toMatch(/hc-details-public[^"]*pr-2|pr-2[^"]*hc-details-public/);
    });
});
