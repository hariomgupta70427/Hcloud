import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { LocalFileIndex, MemoryStore, type LocalFileIndexPorts } from '@/index/localFileIndex';
import { TelegramFileIndex } from '@/index/telegramFileIndex';
import type { FileIndex } from '@/index/fileIndex';
import { beginManifest, type FileManifest } from '@/lib/fileManifest';
import { storePendingPurge, clearPendingPurges } from '@/index/pendingPurges';

/**
 * Batch 4I Track A — item 1 (stale counts) + item 3 (trash counts).
 *
 * The live audit (deployment e3cda60f, fresh signed-in session): after
 * "Delete forever" the Trash header kept reading "2 items · 184 B" for
 * ~10 s while only 1 row was visible, then corrected itself. The row
 * vanished at once (optimistic hide) but the counts came from `totals()`
 * and `listTrash()`, which still counted the entry until the purge
 * actually executed at the end of the undo window.
 *
 * The rule: a confirmed delete is already gone from every count the
 * moment it is confirmed — Trash header, sidebar badge, Account stats —
 * because the counts are read from the same two calls. The undo window
 * is the only exception that keeps the entry: undoing must bring the
 * counts straight back. And a purge whose window has elapsed but whose
 * execution FAILED keeps its intent queued — the entry must become
 * visible again, so the user can see it is still in Trash and retry.
 *
 * These tests drive the REAL index (LocalFileIndex over memory stores,
 * plus the TelegramFileIndex wrapper for the announce path), not a fake.
 */

function manifest(over: Partial<FileManifest> = {}): FileManifest {
    const m = beginManifest({
        id: over.id ?? crypto.randomUUID(),
        name: over.name ?? 'clip.mp4',
        mimeType: 'video/mp4',
        size: over.size ?? 1000,
        sourceLastModified: 0,
        chatId: '-1001',
    });
    m.status = 'complete';
    m.durableBytes = m.size;
    m.contentRoot = 'a'.repeat(64);
    m.parts[0].messageId = 7;
    return { ...m, ...over };
}

function ports(): LocalFileIndexPorts & { manifestMap: Map<string, FileManifest> } {
    const manifestMap = new Map<string, FileManifest>();
    return {
        entries: new MemoryStore(),
        shares: new MemoryStore(),
        manifests: {
            all: async () => [...manifestMap.values()],
            get: async (id) => manifestMap.get(id) ?? null,
            delete: async (id) => void manifestMap.delete(id),
        },
        manifestMap,
    };
}

let p: ReturnType<typeof ports>;
let index: FileIndex;

beforeEach(async () => {
    p = ports();
    index = new LocalFileIndex(p);
    await index.open();
});

afterEach(async () => {
    // A clean purge queue per test: an intent left behind would hide
    // entries in the next test's counts.
    await clearPendingPurges();
});

async function addFile(name: string, parentId: string | null = null, size = 1000) {
    const m = manifest({ name, size });
    p.manifestMap.set(m.id, m);
    return index.putFile(m, parentId);
}

describe('totals counts trashed items, not just trashed bytes', () => {
    it('counts trashed files and trashed folders separately', async () => {
        const folder = await index.createFolder('photos', null);
        await addFile('a.mp4', null, 1500);
        const trashedFile = await addFile('b.mp4', null, 2500);
        await index.trash(trashedFile.id);
        await index.trash(folder.id);
        const t = await index.totals();
        expect(t.files).toBe(1);
        expect(t.folders).toBe(0);
        expect(t.bytes).toBe(1500);
        expect(t.trashedBytes).toBe(2500);
        expect(t.trashedFiles).toBe(1);
        expect(t.trashedFolders).toBe(1);
    });

    it('counts a trashed folder with 0 B as a trashed folder, not as "nothing in Trash"', async () => {
        const folder = await index.createFolder('empty', null);
        await index.trash(folder.id);
        const t = await index.totals();
        expect(t.trashedFolders).toBe(1);
        expect(t.trashedBytes).toBe(0);
    });
});

describe('a confirmed delete leaves every count at once (Batch 4I item 1)', () => {
    it('listTrash and totals drop the entry the moment the purge is confirmed', async () => {
        const txt = await addFile('hcloud-qa-20261124.txt', null, 184);
        const img = await addFile('image_2026-10-25_00-29-14.png', null, 7800);
        await index.trash(txt.id);
        await index.trash(img.id);
        expect((await index.listTrash()).map((e) => e.id).sort()).toEqual([txt.id, img.id].sort());
        expect((await index.totals()).trashedBytes).toBe(184 + 7800);

        // The user confirmed "Delete forever" for the 184 B file.
        await index.requestPurge([txt.id]);

        // The undo window has NOT elapsed yet — but the counts must already
        // read as if the file is gone: 1 row, 7.80 KB, not "2 items · 184 B".
        expect((await index.listTrash()).map((e) => e.id)).toEqual([img.id]);
        const t = await index.totals();
        expect(t.trashedFiles).toBe(1);
        expect(t.trashedBytes).toBe(7800);
    });

    it('a confirmed folder purge drops its whole subtree from the counts', async () => {
        const folder = await index.createFolder('bundle', null);
        await addFile('inside.mp4', folder.id, 4000);
        const other = await addFile('other.mp4', null, 1000);
        await index.trash(folder.id);
        await index.trash(other.id);
        await index.requestPurge([folder.id]);
        expect((await index.listTrash()).map((e) => e.id)).toEqual([other.id]);
        const t = await index.totals();
        expect(t.trashedFiles).toBe(1);
        expect(t.trashedBytes).toBe(1000);
        expect(t.trashedFolders).toBe(0);
    });

    it('undo inside the window brings the entry and its counts straight back', async () => {
        const f = await addFile('undo-me.txt', null, 184);
        await index.trash(f.id);
        await index.requestPurge([f.id]);
        expect(await index.listTrash()).toHaveLength(0);
        expect((await index.totals()).trashedBytes).toBe(0);

        await index.cancelPendingPurge([f.id]);

        expect((await index.listTrash()).map((e) => e.id)).toEqual([f.id]);
        expect((await index.totals()).trashedBytes).toBe(184);
    });

    it('an intent whose window has elapsed but whose purge never ran stops hiding the entry', async () => {
        // The purge failed (channel unreachable) and the intent stayed queued:
        // the file is still in Trash, so the counts must say so again — the
        // user needs to see it to retry, not watch it stay invisible.
        const f = await addFile('stuck.txt', null, 500);
        await index.trash(f.id);
        await storePendingPurge({
            ids: [f.id],
            deadlineMs: Date.now() - 1000,
            requestedAtMs: Date.now() - 11_000,
        });
        expect((await index.listTrash()).map((e) => e.id)).toEqual([f.id]);
        expect((await index.totals()).trashedBytes).toBe(500);
    });
});

describe('a confirmed delete announces itself, so the page reloads at once', () => {
    it('requestPurge emits on the local index', async () => {
        const f = await addFile('emit.txt', null, 100);
        await index.trash(f.id);
        const listener = vi.fn();
        const off = index.subscribe(listener);
        try {
            await index.requestPurge([f.id]);
            expect(listener).toHaveBeenCalled();
        } finally {
            off();
        }
    });

    it('cancelPendingPurge emits on the local index', async () => {
        const f = await addFile('emit2.txt', null, 100);
        await index.trash(f.id);
        await index.requestPurge([f.id]);
        const listener = vi.fn();
        const off = index.subscribe(listener);
        try {
            await index.cancelPendingPurge([f.id]);
            expect(listener).toHaveBeenCalled();
        } finally {
            off();
        }
    });

    it('requestPurge announces through the Telegram wrapper', async () => {
        const innerPorts = ports();
        const inner = new LocalFileIndex(innerPorts);
        await inner.open();
        const wrapped = new TelegramFileIndex(inner, async () => {
            throw new Error('no transport in this test');
        });
        const m = manifest({ name: 'wrapped.txt', size: 100 });
        innerPorts.manifestMap.set(m.id, m);
        const f = await inner.putFile(m, null);
        await inner.trash(f.id);
        const listener = vi.fn();
        const off = wrapped.subscribe(listener);
        try {
            // requestPurge needs no transport: it only records the intent.
            await wrapped.requestPurge([f.id]);
            expect(listener).toHaveBeenCalled();
        } finally {
            off();
        }
    });
});
