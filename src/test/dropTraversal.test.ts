import { describe, it, expect } from 'vitest';
import {
    collectDroppedFiles,
    droppedFilesNeedFolderFlow,
    withRelativePath,
    type DroppedFile,
} from '@/lib/dropTraversal';
import { planFolderUpload } from '@/pages/uploadView';

/**
 * Windows round 2 item 4: a dropped folder must upload whole, with its
 * structure — not arrive as a single zero-byte "file" that the flat planner
 * refuses with "use Upload folder". The traversal walks the dropped entries
 * (webkitGetAsEntry), reads directory contents in batches until empty (the
 * Chrome readEntries quirk), and hands the existing folder planner files
 * whose webkitRelativePath carries the dropped path.
 *
 * The entry objects here are fakes that implement the same callbacks the
 * browser calls — no real drag is involved, so these run in jsdom.
 */

function fileEntry(name: string, fullPath: string, file: File): FileSystemFileEntry {
    return {
        isFile: true,
        isDirectory: false,
        name,
        fullPath,
        file: (ok: (f: File) => void) => ok(file),
    } as unknown as FileSystemFileEntry;
}

function failingFileEntry(name: string, fullPath: string): FileSystemFileEntry {
    return {
        isFile: true,
        isDirectory: false,
        name,
        fullPath,
        file: (_ok: (f: File) => void, err?: (e: DOMException) => void) =>
            err?.(new DOMException('NotFoundError')),
    } as unknown as FileSystemFileEntry;
}

function dirEntry(
    name: string,
    fullPath: string,
    batches: FileSystemEntry[][]
): FileSystemDirectoryEntry {
    const queue = [...batches];
    return {
        isFile: false,
        isDirectory: true,
        name,
        fullPath,
        createReader: () => ({
            readEntries: (ok: (entries: FileSystemEntry[]) => void) => {
                ok(queue.shift() ?? []);
            },
        }),
    } as unknown as FileSystemDirectoryEntry;
}

function item(entry: FileSystemEntry | null, file?: File | null): DataTransferItem {
    return {
        kind: 'file',
        type: file?.type ?? '',
        webkitGetAsEntry: () => entry,
        getAsFile: () => file ?? null,
    } as unknown as DataTransferItem;
}

function stringItem(): DataTransferItem {
    return { kind: 'string', type: 'text/plain' } as unknown as DataTransferItem;
}

const f = (name: string, size = 10) => new File(['x'.repeat(size)], name, { type: 'text/plain' });

describe('collectDroppedFiles — folder drops become files with paths', () => {
    it('🔴 a single dropped file comes back with its name as the relative path', async () => {
        const got = await collectDroppedFiles([item(fileEntry('a.txt', '/a.txt', f('a.txt')))]);
        expect(got).toHaveLength(1);
        expect(got[0].relativePath).toBe('a.txt');
        expect(got[0].file.webkitRelativePath).toBe('a.txt');
    });

    it('🔴 a dropped folder yields every nested file with its full relative path', async () => {
        const photos = dirEntry('Photos', '/Photos', [
            [
                fileEntry('a.jpg', '/Photos/a.jpg', f('a.jpg')),
                dirEntry('2025', '/Photos/2025', [[fileEntry('b.jpg', '/Photos/2025/b.jpg', f('b.jpg'))]]),
            ],
        ]);
        const got = await collectDroppedFiles([item(photos), item(fileEntry('root.txt', '/root.txt', f('root.txt')))]);
        expect(got.map((d) => d.relativePath).sort()).toEqual([
            'Photos/2025/b.jpg',
            'Photos/a.jpg',
            'root.txt',
        ]);
    });

    it('🔴 readEntries is called until it returns empty — Chrome delivers children in batches', async () => {
        const folder = dirEntry('Docs', '/Docs', [
            [fileEntry('one.txt', '/Docs/one.txt', f('one.txt'))],
            [fileEntry('two.txt', '/Docs/two.txt', f('two.txt'))],
            [],
        ]);
        const got = await collectDroppedFiles([item(folder)]);
        expect(got.map((d) => d.relativePath).sort()).toEqual(['Docs/one.txt', 'Docs/two.txt']);
    });

    it('falls back to getAsFile when the entry API is absent (old browser)', async () => {
        const got = await collectDroppedFiles([item(null, f('plain.txt'))]);
        expect(got).toHaveLength(1);
        expect(got[0].relativePath).toBe('plain.txt');
    });

    it('skips non-file items and unreadable entries without failing the batch', async () => {
        const folder = dirEntry('Mix', '/Mix', [
            [failingFileEntry('gone.txt', '/Mix/gone.txt'), fileEntry('kept.txt', '/Mix/kept.txt', f('kept.txt'))],
        ]);
        const got = await collectDroppedFiles([stringItem(), item(folder)]);
        expect(got.map((d) => d.relativePath)).toEqual(['Mix/kept.txt']);
    });

    it('an empty dropped folder yields nothing (no files, no folders to create)', async () => {
        const got = await collectDroppedFiles([item(dirEntry('Empty', '/Empty', [[]]))]);
        expect(got).toEqual([]);
    });
});

describe('withRelativePath + planFolderUpload — the drop feeds the existing folder planner', () => {
    it('withRelativePath makes the planner read the dropped path off a real File', () => {
        const file = withRelativePath(f('a.jpg', 5), 'Photos/a.jpg');
        expect(file.webkitRelativePath).toBe('Photos/a.jpg');
        const plan = planFolderUpload([file]);
        expect(plan.folders).toEqual([['Photos']]);
        expect(plan.uploads[0].label).toBe('Photos/a.jpg');
    });

    it('🔴 dropped files plan into the same folders the picker would create', async () => {
        const photos = dirEntry('Photos', '/Photos', [
            [
                fileEntry('a.jpg', '/Photos/a.jpg', f('a.jpg', 5)),
                fileEntry('b.jpg', '/Photos/b.jpg', f('b.jpg', 5)),
            ],
        ]);
        const dropped = await collectDroppedFiles([item(photos)]);
        const plan = planFolderUpload(dropped.map((d: DroppedFile) => d.file));
        expect(plan.folders).toEqual([['Photos']]);
        expect(plan.uploads.map((u) => u.label)).toEqual(['Photos/a.jpg', 'Photos/b.jpg']);
        expect(plan.refused).toEqual([]);
    });
});

describe('droppedFilesNeedFolderFlow — routing between the flat and folder upload', () => {
    it('a drop with any folder segment takes the folder flow; flat files take the flat flow', () => {
        expect(
            droppedFilesNeedFolderFlow([
                { file: f('a.txt'), relativePath: 'a.txt' },
                { file: f('b.txt'), relativePath: 'Docs/b.txt' },
            ])
        ).toBe(true);
        expect(droppedFilesNeedFolderFlow([{ file: f('a.txt'), relativePath: 'a.txt' }])).toBe(false);
        expect(droppedFilesNeedFolderFlow([])).toBe(false);
    });
});
