import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';

/**
 * The IndexedDB adapter and the schema migrations.
 *
 * 🔴 THIS IS THE PATH THAT RUNS AGAINST REAL DATA. Every file already in the storage
 * channel has its manifest in this database on the owner's machine. If an upgrade
 * drops those rows or fails, the file list comes back empty while the bytes sit in
 * Telegram unreachable — the exact failure Task 2.4 exists to prevent, caused by us
 * instead.
 *
 * Two upgrades are covered: v1 -> v3 (a database that predates the index stores) and
 * v2 -> v3 (the one that will actually run on the owner's machine, where v2 already holds
 * the six recovered manifests and their entries).
 *
 * Commit 1 left this uncovered and cited §23 for the dependency. That was wrong on the
 * licence question: a devDependency is never linked into the web, Android or desktop
 * build, so the no-copyleft-in-a-shipped-build rule does not reach it. `fake-indexeddb`
 * is Apache-2.0 — read from `node_modules/fake-indexeddb/LICENSE` ("Apache License /
 * Version 2.0, January 2004", "Copyright 2017 Jeremy Scheff") and `"license":
 * "Apache-2.0"` in its package.json — which §23 permits outright. Pinned at 6.2.5.
 *
 * `vi.resetModules()` per test is load-bearing: `manifestStore` memoises its connection
 * at module scope, so without a fresh module graph the first test's database would be
 * handed to every later one.
 */

const DB_NAME = 'hcloud-manifests';

interface Row {
    id: string;
    name: string;
    [k: string]: unknown;
}

function manifestRow(id: string, name: string): Row {
    return {
        id,
        name,
        schemaVersion: 2,
        hashBlockSize: 1048576,
        hashDomain: 'plaintext',
        logicalPartSize: 1073741824,
        mimeType: 'video/mp4',
        size: 1234,
        sourceLastModified: 0,
        status: 'complete',
        contentRoot: 'a'.repeat(64),
        contentBlocks: ['a'.repeat(64)],
        durableBytes: 1234,
        encryption: null,
        uploadedAt: new Date(1000 + id.length).toISOString(),
        uploadMs: 5,
        parts: [
            {
                index: 0,
                size: 1234,
                chatId: '-1001',
                messageId: 7,
                fileId: '1',
                protocolParts: 1,
                sentBitmap: new Uint8Array(1),
            },
        ],
    };
}

/** Create a v1 database with only the `files` store, exactly as v1 shipped. */
function seedV1(rows: Row[]): Promise<void> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('files')) {
                db.createObjectStore('files', { keyPath: 'id' });
            }
        };
        req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('files', 'readwrite');
            for (const row of rows) tx.objectStore('files').put(row);
            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
    });
}

/** Create a v2 database with the stores v2 shipped, and rows in each. */
function seedV2(rows: Row[], entries: Array<{ id: string; name: string }>): Promise<void> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 2);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('entries')) db.createObjectStore('entries');
            if (!db.objectStoreNames.contains('shares')) db.createObjectStore('shares');
        };
        req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(['files', 'entries'], 'readwrite');
            for (const row of rows) tx.objectStore('files').put(row);
            for (const e of entries) {
                tx.objectStore('entries').put(
                    {
                        id: e.id,
                        name: e.name,
                        parentId: null,
                        kind: 'folder',
                        createdAt: new Date(0).toISOString(),
                        updatedAt: new Date(0).toISOString(),
                        trashedAt: null,
                    },
                    e.id
                );
            }
            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
    });
}

function versionAndStores(): Promise<{ version: number; stores: string[] }> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME);
        req.onsuccess = () => {
            const db = req.result;
            const out = { version: db.version, stores: [...db.objectStoreNames].sort() };
            db.close();
            resolve(out);
        };
        req.onerror = () => reject(req.error);
    });
}

beforeEach(() => {
    vi.resetModules();
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
});

// Generous timeout: these are real IndexedDB round trips through fake-indexeddb, and
// under the full suite they compete with 14 other files for the same worker pool.
//
// The 5022/5015/5005 ms figures that forced this timeout up were ARTEFACTS of that
// contention, not durations. Measured in isolation on 2026-09-05 with --reporter=verbose,
// all nine tests take 150 ms in total: 22, 4, 3, 5, 69, 10, 16, 8 and 13 ms. The slowest
// is the end-to-end adapter case at 69 ms. So the real cost is ~1.5% of the 5 s a reader
// of the timeout would assume, and the 30 s ceiling is headroom against a starved worker
// rather than a description of the work.
describe('migration keeps every existing manifest', { timeout: 30000 }, () => {
    it('upgrades an existing v1 database and still lists all its manifests', async () => {
        await seedV1([manifestRow('a', 'one.mp4'), manifestRow('bb', 'two.mp4'), manifestRow('ccc', 'three.mp4')]);
        const before = await versionAndStores();
        expect(before.version).toBe(1);
        expect(before.stores).toEqual(['files']);

        const store = await import('@/lib/manifestStore');
        const rows = await store.listManifests();

        // The whole point: pre-existing files survive the upgrade.
        expect(rows.map((r) => r.name).sort()).toEqual(['one.mp4', 'three.mp4', 'two.mp4']);

        const after = await versionAndStores();
        expect(after.version).toBe(3);
        expect(after.stores).toEqual(['entries', 'files', 'pendingOps', 'shares']);
    });

    it('reads one migrated manifest back by id, intact', async () => {
        await seedV1([manifestRow('a', 'one.mp4')]);
        const store = await import('@/lib/manifestStore');
        const row = await store.getManifest('a');
        expect(row?.name).toBe('one.mp4');
        expect(row?.contentRoot).toBe('a'.repeat(64));
        expect(row?.parts[0].messageId).toBe(7);
    });

    it('creates the database at v3 when none exists', async () => {
        const store = await import('@/lib/manifestStore');
        expect(await store.listManifests()).toEqual([]);
        const after = await versionAndStores();
        expect(after.version).toBe(3);
        expect(after.stores).toEqual(['entries', 'files', 'pendingOps', 'shares']);
    });

    it('opens an already-v3 database without touching its contents', async () => {
        const first = await import('@/lib/manifestStore');
        await first.putManifest(manifestRow('a', 'one.mp4') as never);
        expect((await versionAndStores()).version).toBe(3);

        vi.resetModules();
        const second = await import('@/lib/manifestStore');
        expect((await second.listManifests()).map((r) => r.name)).toEqual(['one.mp4']);
        expect((await versionAndStores()).version).toBe(3);
    });

    /**
     * 🔴 THE UPGRADE THAT WILL ACTUALLY RUN ON THE OWNER'S MACHINE. His database is at v2
     * today, holding the manifests of the six recovered files AND their index entries. The
     * v3 upgrade adds the pending-op store; if it dropped either existing store, the file
     * list would come back empty while the bytes sat in Telegram — the §27 failure caused
     * by us instead of by a browser wipe.
     */
    it('upgrades v2 to v3, keeping manifests and index entries', async () => {
        await seedV2([manifestRow('a', 'one.mp4'), manifestRow('bb', 'two.mp4')], [{ id: 'd1', name: 'Movies' }]);
        const before = await versionAndStores();
        expect(before.version).toBe(2);
        expect(before.stores).toEqual(['entries', 'files', 'shares']);

        const store = await import('@/lib/manifestStore');
        expect((await store.listManifests()).map((r) => r.name).sort()).toEqual(['one.mp4', 'two.mp4']);

        const after = await versionAndStores();
        expect(after.version).toBe(3);
        expect(after.stores).toEqual(['entries', 'files', 'pendingOps', 'shares']);

        // The folder that existed before the upgrade is still there afterwards.
        const { getFileIndex } = await import('@/index/index');
        const index = await getFileIndex();
        expect((await index.list(null)).map((r) => r.name).sort()).toEqual(['Movies', 'one.mp4', 'two.mp4']);
    });
});

describe('the IndexedDB adapter, through the composition root', { timeout: 30000 }, () => {
    it('adopts a v1 database of manifests into a listable index', async () => {
        // The end-to-end version of the migration case: real IndexedDB, the real
        // adapter, the real backfill, and a file list a page could render.
        await seedV1([manifestRow('a', 'one.mp4'), manifestRow('bb', 'two.mp4')]);
        const { getFileIndex } = await import('@/index/index');
        const index = await getFileIndex();
        const rows = await index.list(null);
        expect(rows.map((r) => r.name).sort()).toEqual(['one.mp4', 'two.mp4']);
        expect(rows.every((r) => r.parentId === null)).toBe(true);
        expect(rows.every((r) => r.manifest !== null)).toBe(true);
    });

    it('round-trips a folder, a rename and a move through IndexedDB', async () => {
        await seedV1([manifestRow('a', 'one.mp4')]);
        const { getFileIndex } = await import('@/index/index');
        const index = await getFileIndex();

        const folder = await index.createFolder('Holiday', null);
        await index.rename('a', 'renamed.mp4');
        await index.move('a', folder.id);

        expect((await index.list(null)).map((r) => r.name)).toEqual(['Holiday']);
        const inside = await index.list(folder.id);
        expect(inside.map((r) => r.name)).toEqual(['renamed.mp4']);
        // The Telegram document keeps its own name; only the index label changed.
        expect(inside[0].manifest!.name).toBe('one.mp4');
        expect((await index.path(folder.id)).map((r) => r.name)).toEqual(['Holiday']);
    });

    it('persists across a fresh module graph, which is what a page reload is', async () => {
        await seedV1([manifestRow('a', 'one.mp4')]);
        const first = await import('@/index/index');
        const folder = await (await first.getFileIndex()).createFolder('Keep', null);

        vi.resetModules();
        const second = await import('@/index/index');
        const index = await second.getFileIndex();
        const rows = await index.list(null);
        expect(rows.map((r) => r.name).sort()).toEqual(['Keep', 'one.mp4']);
        expect(rows.find((r) => r.kind === 'folder')!.id).toBe(folder.id);
    });

    it('round-trips a share record through IndexedDB', async () => {
        const { getFileIndex } = await import('@/index/index');
        const index = await getFileIndex();
        await index.putShare({
            token: 'dG9rZW4',
            entryId: 'a',
            createdAt: new Date(0).toISOString(),
            revokedAt: null,
            expiresAt: null,
            views: 0,
            downloads: 0,
            passwordSalt: null,
        });
        expect((await index.getShare('dG9rZW4'))!.entryId).toBe('a');
        expect((await index.listShares('a')).map((s) => s.token)).toEqual(['dG9rZW4']);
    });

    it('trash, restore and purge survive the adapter', async () => {
        await seedV1([manifestRow('a', 'one.mp4')]);
        // §16 hard delete needs a reachable channel, so the composition root's transport
        // is mocked here: purge must delete the part document (messageId 7) BEFORE the
        // record goes. `doMock` (not `mock`) because this file re-imports per test.
        const deleted: number[] = [];
        vi.doMock('@/lib/mtprotoPort', () => ({
            getMtprotoClient: async () => ({
                tg: {
                    deleteMessagesById: async (_chatId: number, ids: number[]) => {
                        deleted.push(...ids);
                    },
                    call: async (req: { _: string; id?: number[] }) => {
                        if (req._ === 'messages.deleteMessages') deleted.push(...(req.id ?? []));
                        return { _: 'messages.affectedMessages', pts: 0, ptsCount: 0 };
                    },
                },
            }),
        }));
        vi.doMock('@/lib/storageChannel', () => ({
            resolveStorageChannel: async () => ({ id: -1001 }),
        }));
        const { getFileIndex } = await import('@/index/index');
        const index = await getFileIndex();

        await index.trash('a');
        expect(await index.list(null)).toHaveLength(0);
        expect((await index.listTrash()).map((r) => r.name)).toEqual(['one.mp4']);
        // Trashed bytes are still in Telegram (§16), so they must not read as reclaimed.
        expect((await index.totals()).trashedBytes).toBe(1234);
        expect((await index.totals()).bytes).toBe(0);

        await index.restore('a');
        expect((await index.list(null)).map((r) => r.name)).toEqual(['one.mp4']);

        await index.purge('a');
        // The document really went to the channel first, then the record.
        expect(deleted).toEqual([7]);
        expect(await index.get('a')).toBeNull();
        const store = await import('@/lib/manifestStore');
        expect(await store.getManifest('a')).toBeNull();
    });
});
