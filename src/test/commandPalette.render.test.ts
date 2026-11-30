import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { CommandPalette } from '@/components/CommandPalette';
import type { IndexEntry } from '@/index/index';

const entry = (over: Partial<IndexEntry>): IndexEntry => ({
    id: over.id ?? 'e1',
    name: 'file.bin',
    parentId: null,
    kind: 'file',
    size: 1024,
    mimeType: 'application/octet-stream',
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-11-20T10:00:00.000Z',
    trashedAt: null,
    status: 'complete',
    durableBytes: 1024,
    contentRoot: 'a'.repeat(64),
    manifest: null,
    ...over,
});

const folders = [
    entry({ id: 'fld-docs', name: 'Documents', kind: 'folder', size: 0, mimeType: '' }),
    entry({ id: 'fld-pics', name: 'Photos', kind: 'folder', size: 0, mimeType: '' }),
];
const files = [
    entry({ id: 'f1', name: 'budget-2026.pdf', mimeType: 'application/pdf' }),
    entry({ id: 'f2', name: 'notes.txt', mimeType: 'text/plain' }),
];

const props = {
    folders,
    files,
    onClose: () => {},
    onNavigate: () => {},
    onOpenEntry: () => {},
};

/**
 * CmdK palette (P6, research Top 10 #7): hand-rolled, no cmdk dependency
 * (installing is broken as root in this VM and the free-only rule holds).
 * "Jump to folder" is a first-class group and comes FIRST — that is the
 * point of the palette for a drive.
 */
describe('CommandPalette', () => {
    it('renders nothing when closed', () => {
        const html = renderToString(createElement(CommandPalette, { ...props, open: false }));
        expect(html).toBe('');
    });

    it('lists Jump to folder BEFORE Files', () => {
        const html = renderToString(createElement(CommandPalette, { ...props, open: true }));
        const jumpAt = html.indexOf('Jump to folder');
        const filesAt = html.indexOf('Files');
        expect(jumpAt).toBeGreaterThan(-1);
        expect(filesAt).toBeGreaterThan(-1);
        expect(jumpAt).toBeLessThan(filesAt);
    });

    it('shows folder and file names with their parent context', () => {
        const html = renderToString(createElement(CommandPalette, { ...props, open: true }));
        expect(html).toContain('Documents');
        expect(html).toContain('Photos');
        expect(html).toContain('budget-2026.pdf');
        expect(html).toContain('notes.txt');
    });

    it('filters by the typed query across both groups', () => {
        const html = renderToString(
            createElement(CommandPalette, { ...props, open: true, initialQuery: 'budget' })
        );
        expect(html).toContain('budget-2026.pdf');
        expect(html).not.toContain('notes.txt');
        expect(html).not.toContain('Photos');
    });

    it('says plainly when nothing matches instead of an empty box', () => {
        const html = renderToString(
            createElement(CommandPalette, { ...props, open: true, initialQuery: 'zzz-no-match' })
        );
        expect(html).toMatch(/No matches for/i);
    });

    it('labels the dialog and its keyboard contract', () => {
        const html = renderToString(createElement(CommandPalette, { ...props, open: true }));
        expect(html).toMatch(/role="dialog"/);
        expect(html).toMatch(/aria-label="Search files and folders"/);
        expect(html).toMatch(/Enter to open/);
        expect(html).toMatch(/Esc to close/);
    });
});
