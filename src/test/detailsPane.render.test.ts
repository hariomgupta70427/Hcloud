import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { DetailsPane } from '@/components/DetailsPane';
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
    activity: [
        { at: '2026-11-23T10:00:00.000Z', label: 'Share link created — expires Dec 23, 2026' },
        { at: '2026-11-20T10:00:00.000Z', label: 'File created' },
    ],
    thumbUrl: null,
    onClose: () => {},
    onOpen: () => {},
    onShare: () => {},
};

/**
 * Details pane (P5, research Top 10 #6): two tabs, Details + Activity.
 * The Details tab shows only facts the app knows; the Activity tab lists
 * only dated events the app recorded — never invented history.
 */
describe('DetailsPane', () => {
    it('shows the file name, size, kind and parent folder on the Details tab', () => {
        const html = renderToString(createElement(DetailsPane, props));
        expect(html).toContain('budget-2026.pdf');
        expect(html).toContain('240.0 KB');
        expect(html).toContain('Documents');
        expect(html).toContain('PDF');
    });

    it('shows the content hash so the file can be identified', () => {
        const html = renderToString(createElement(DetailsPane, props));
        expect(html).toContain('b'.repeat(16));
    });

    it('says "Not available" for the content hash when no checksum was recorded, never a bare ellipsis', () => {
        const html = renderToString(
            createElement(DetailsPane, { ...props, entry: { ...entry, contentRoot: '' } })
        );
        expect(html).toMatch(/Not available/);
        expect(html).not.toContain('>…<');
    });

    it('shows a large preview hero for images with a ready thumbnail', () => {
        const html = renderToString(
            createElement(DetailsPane, {
                ...props,
                kind: 'image' as const,
                kindLabel: 'Image',
                thumbUrl: '/hcloud-stream/mf-x/x.png?d=inline',
            })
        );
        expect(html).toContain('hc-details-hero');
        expect(html).toContain('/hcloud-stream/mf-x/x.png?d=inline');
    });

    it('offers a Download action for files and none for folders', () => {
        const fileHtml = renderToString(
            createElement(DetailsPane, { ...props, onDownload: () => {} })
        );
        expect(fileHtml).toMatch(/Download<\/button>/);
        const folderEntry: IndexEntry = { ...entry, kind: 'folder', name: 'docs', size: 0, contentRoot: '' };
        const folderHtml = renderToString(
            createElement(DetailsPane, {
                ...props,
                entry: folderEntry,
                kind: 'folder' as const,
                kindLabel: 'Folder',
                onDownload: () => {},
            })
        );
        expect(folderHtml).not.toMatch(/Download<\/button>/);
    });

    it('shows active share links with their expiry on the Details tab', () => {
        const html = renderToString(createElement(DetailsPane, props));
        expect(html).toMatch(/share link/i);
        expect(html).toMatch(/Dec 23, 2026/);
        expect(html).toContain('2 views');
    });

    it('has Details and Activity tabs and renders the Activity list', () => {
        const html = renderToString(createElement(DetailsPane, props));
        expect(html).toMatch(/role="tablist"/);
        expect(html).toContain('Details');
        expect(html).toContain('Activity');
        const activityHtml = renderToString(
            createElement(DetailsPane, { ...props, initialTab: 'activity' })
        );
        expect(activityHtml).toContain('File created');
        expect(activityHtml).toContain('Share link created');
    });

    it('says plainly when there is no activity yet instead of inventing any', () => {
        const html = renderToString(
            createElement(DetailsPane, { ...props, shares: [], activity: [], initialTab: 'activity' })
        );
        expect(html).toMatch(/No activity recorded/i);
    });

    it('offers Open and Share actions and a close button', () => {
        const html = renderToString(createElement(DetailsPane, props));
        expect(html).toMatch(/aria-label="Close details"/);
        expect(html).toMatch(/Open<\/button>/);
        expect(html).toMatch(/Share<\/button>/);
    });
});

describe('DetailsPane share-load failure', () => {
    it('says the share list could not be loaded instead of claiming there are none', () => {
        const html = renderToString(
            createElement(DetailsPane, { ...props, shares: null })
        );
        expect(html).toMatch(/could not be loaded/i);
        expect(html).not.toMatch(/No share links for this file yet/);
    });
});

describe('DetailsPane public link — sharing without an account, surfaced in the pane', () => {
    /**
     * Track D, item 6. The public link (R2 + Worker) already existed in the
     * preview only; the Details pane is where a person looks when they want
     * to know what a file is and what can be done with it. The section states
     * the plain fact — anyone with the link can open it, no HCloud account
     * needed — and shows the live link with copy + revoke, or the button that
     * creates one.
     */
    const publicShare = {
        url: 'https://hcloud-share.guptahariom049.workers.dev/f/MYmtvSxV4SlY_fG2Fekqpg',
        expiresAt: '2026-12-27T14:50:58.263Z',
    };

    it('shows the live public link, the no-account copy, and copy + revoke actions', () => {
        const html = renderToString(
            createElement(DetailsPane, { ...props, publicShare, onRevokePublicLink: () => {} })
        );
        expect(html).toMatch(/Public link/);
        expect(html).toContain(publicShare.url);
        expect(html).toMatch(/no HCloud account needed/i);
        expect(html).toMatch(/Copy public link/);
        expect(html).toMatch(/Revoke public link/);
    });

    it('offers to create a public link when none exists, with the same plain copy', () => {
        const html = renderToString(
            createElement(DetailsPane, { ...props, publicShare: null, onCreatePublicLink: () => {} })
        );
        expect(html).toMatch(/Public link/);
        expect(html).toMatch(/no HCloud account needed/i);
        expect(html).toMatch(/Create public link/);
        expect(html).not.toContain('hcloud-share.guptahariom049.workers.dev');
    });

    it('disables creation while one is being made, and shows a creation error plainly', () => {
        const busy = renderToString(
            createElement(DetailsPane, {
                ...props,
                publicShare: null,
                publicShareBusy: true,
                onCreatePublicLink: () => {},
            })
        );
        expect(busy).toMatch(/Creating public link/);
        expect(busy).toMatch(/disabled/);
        const failed = renderToString(
            createElement(DetailsPane, {
                ...props,
                publicShare: null,
                publicShareError: 'Public links are capped at 100 MB.',
                onCreatePublicLink: () => {},
            })
        );
        expect(failed).toContain('Public links are capped at 100 MB.');
    });

    it('folders get no public-link section — there is nothing to upload to R2', () => {
        const folderEntry = { ...entry, kind: 'folder' as const, name: 'Docs', size: 0 };
        const html = renderToString(
            createElement(DetailsPane, {
                ...props,
                entry: folderEntry,
                kind: 'folder' as const,
                kindLabel: 'Folder',
                publicShare,
            })
        );
        expect(html).not.toMatch(/Public link/);
    });
});
