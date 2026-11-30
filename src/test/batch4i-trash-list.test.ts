import { describe, it, expect } from 'vitest';
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import type { IndexEntry } from '@/index/index';
import { TrashList, trashFolderSizes } from '@/components/TrashList';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Batch 4I Track A — item 18 (Trash page).
 *
 * The live audit: a trashed folder row showed no size at all, so the
 * header's "2 items in Trash · 7.80 KB in Trash" could not be checked
 * against the rows — and a trashed image showed a generic icon. The
 * folder's size is computable from the trash rows themselves (a trashed
 * folder's whole subtree is trashed with it, so its descendants are in
 * the same listing), so the row shows its total; a folder with nothing
 * countable in it shows "—", consistently.
 */

function entry(over: Partial<IndexEntry> & { id: string; name: string }): IndexEntry {
    return {
        parentId: null,
        kind: 'file',
        size: 1024,
        mimeType: 'text/plain',
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-11-22T10:00:00.000Z',
        trashedAt: '2026-11-27T10:00:00.000Z',
        status: 'complete',
        durableBytes: 1024,
        contentRoot: 'a'.repeat(64),
        manifest: null,
        ...over,
    };
}

describe('trashFolderSizes', () => {
    it('sums a folder subtree, including nested folders', () => {
        const rows = [
            entry({ id: 'folder', name: 'bundle', kind: 'folder', size: 0, mimeType: 'inode/directory' }),
            entry({ id: 'a', name: 'a.mp4', parentId: 'folder', size: 4000 }),
            entry({ id: 'sub', name: 'sub', kind: 'folder', size: 0, mimeType: 'inode/directory', parentId: 'folder' }),
            entry({ id: 'b', name: 'b.mp4', parentId: 'sub', size: 3800 }),
            entry({ id: 'other', name: 'other.mp4', size: 100 }),
        ];
        const sizes = trashFolderSizes(rows);
        expect(sizes.get('folder')).toBe(7800);
        expect(sizes.get('sub')).toBe(3800);
        expect(sizes.has('other')).toBe(false);
    });

    it('is cycle-safe: a folder that lists itself as its own parent counts 0', () => {
        const rows = [
            entry({ id: 'loop', name: 'loop', kind: 'folder', size: 0, mimeType: 'inode/directory', parentId: 'loop' }),
        ];
        expect(trashFolderSizes(rows).get('loop')).toBe(0);
    });
});

describe('TrashList folder rows show a size', () => {
    function mount(rows: IndexEntry[]) {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        act(() => {
            root.render(
                createElement(TrashList, {
                    rows,
                    thumbUrls: new Map(),
                    onRestoreAll: () => {},
                    onEmptyTrash: () => {},
                    onRestoreOne: () => {},
                    onPurgeOne: () => {},
                    onBack: () => {},
                })
            );
        });
        return {
            container,
            cleanup: () => {
                act(() => root.unmount());
                container.remove();
            },
        };
    }

    it('shows the folder total next to "Folder"', () => {
        const rows = [
            entry({ id: 'folder', name: 'bundle', kind: 'folder', size: 0, mimeType: 'inode/directory' }),
            entry({ id: 'a', name: 'a.mp4', parentId: 'folder', size: 7800 }),
        ];
        const { container, cleanup } = mount(rows);
        try {
            expect(container.textContent).toContain('Folder · 7.62 KB');
        } finally {
            cleanup();
        }
    });

    it('shows "—" for a folder with nothing countable in Trash', () => {
        const rows = [
            entry({ id: 'empty', name: 'empty', kind: 'folder', size: 0, mimeType: 'inode/directory' }),
        ];
        const { container, cleanup } = mount(rows);
        try {
            expect(container.textContent).toContain('Folder · —');
        } finally {
            cleanup();
        }
    });

    it('still shows a file size exactly as before', () => {
        const rows = [entry({ id: 'f', name: 'pic.png', size: 7800, mimeType: 'image/png' })];
        const { container, cleanup } = mount(rows);
        try {
            expect(container.textContent).toContain('7.62 KB');
        } finally {
            cleanup();
        }
    });
});
