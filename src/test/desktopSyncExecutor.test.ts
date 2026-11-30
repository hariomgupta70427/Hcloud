/**
 * Tests for the desktop sync transfer executor
 * (`src/lib/desktopSyncExecutor.ts`) — the piece Phase 3 shipped without.
 *
 * The executor is tested against injected fakes — no Tauri shell, no Rust,
 * no Telegram, no IndexedDB. What is pinned here:
 *
 *   1. an upload reads the local file through the Rust range bridge (the
 *      fake `File`'s slice() is the only thing `runUpload` ever touches)
 *      and announces the entry to the index on first persist;
 *   2. an upload of an edited file starts a fresh manifest and trashes the
 *      old entry instead of splicing two different files together;
 *   3. a download writes 1 MiB chunks to a `.hcloud-download` temp file,
 *      verifies the Merkle root, and only then moves it into place — a
 *      hash mismatch deletes the temp and fails the op, never a partial
 *      file in place;
 *   4. a delete compares-and-sets: a remote that moved since `base_rev`
 *      records a conflict and never deletes; a pending download for the
 *      same path does the same;
 *   5. a rename moves the index entry (rename + move as needed) and a
 *      trash-move trashes the remote entry.
 */

import { describe, it, expect, vi } from 'vitest';
import type { TelegramClient } from '@mtcute/web';
import {
    DesktopSyncExecutor,
    buildIndexPathMap,
    downloadTempPath,
    placeholderFileIdKey,
    relativeSyncPath,
    remoteFolderPath,
    remoteRevStamp,
    resolveUploadBase,
    splitSyncPath,
    type DesktopSyncExecutorDeps,
    type EngineFileRow,
} from '@/lib/desktopSyncExecutor';
import type { SyncOp, WatchedFolder } from '@/lib/desktopSync';
import type { FileIndex, IndexEntry } from '@/index/fileIndex';
import type { FileManifest } from '@/lib/fileManifest';

const ROOT = 'C:\\Users\\test\\HCloud';

function op(partial: Partial<SyncOp> = {}): SyncOp {
    return {
        id: 1,
        file_id: '1:1',
        kind: 'upload',
        path: `${ROOT}\\a.txt`,
        new_path: null,
        batch_id: null,
        status: 'pending',
        durable_bytes: 0,
        total_bytes: 11,
        base_rev: null,
        error: null,
        flood_wait_until_ms: null,
        ...partial,
    };
}

function manifest(partial: Partial<FileManifest> & { id: string }): FileManifest {
    return {
        name: 'a.txt',
        mimeType: 'text/plain',
        size: 11,
        sourceLastModified: 1000,
        chatId: '1',
        logicalPartSize: 1024 * 1024 * 1024,
        parts: [],
        contentBlocks: [],
        contentRoot: '',
        durableBytes: 0,
        status: 'uploading',
        uploadMs: 0,
        ...partial,
    } as FileManifest;
}

function entry(partial: Partial<IndexEntry> & { id: string }): IndexEntry {
    return {
        name: 'a.txt',
        parentId: null,
        kind: 'file',
        size: 11,
        mimeType: 'text/plain',
        createdAt: '2026-11-29T00:00:00.000Z',
        updatedAt: '2026-11-29T00:00:00.000Z',
        trashedAt: null,
        status: 'complete',
        durableBytes: 11,
        contentRoot: 'root-abc',
        manifest: null,
        ...partial,
    };
}

/** Minimal in-memory FileIndex for the executor's index calls. */
class FakeIndex {
    entries: IndexEntry[] = [];
    putFileCalls: Array<{ manifest: FileManifest; parentId: string | null }> = [];
    trashed: string[] = [];
    renamed: Array<{ id: string; name: string }> = [];
    moved: Array<{ id: string; parentId: string | null }> = [];
    flushed = 0;
    folders = new Map<string, IndexEntry>();

    async listAll(): Promise<IndexEntry[]> {
        return this.entries.filter((e) => e.trashedAt === null);
    }
    async listTrash(): Promise<IndexEntry[]> {
        return this.entries.filter((e) => e.trashedAt !== null);
    }
    async get(id: string): Promise<IndexEntry | null> {
        return this.entries.find((e) => e.id === id) ?? null;
    }
    async createFolder(name: string, parentId: string | null): Promise<IndexEntry> {
        const key = `${parentId ?? 'root'}/${name}`;
        const existing = this.folders.get(key);
        if (existing) return existing;
        const folder = entry({
            id: `folder-${this.folders.size + 1}`,
            name,
            parentId,
            kind: 'folder',
            size: 0,
            mimeType: '',
            status: 'complete',
            durableBytes: 0,
            contentRoot: '',
        });
        this.folders.set(key, folder);
        this.entries.push(folder);
        return folder;
    }
    async putFile(m: FileManifest, parentId: string | null): Promise<IndexEntry> {
        this.putFileCalls.push({ manifest: m, parentId });
        const existing = this.entries.find((e) => e.manifest?.id === m.id);
        if (existing) {
            existing.manifest = m;
            existing.updatedAt = new Date().toISOString();
            return existing;
        }
        const e = entry({
            id: m.id,
            name: m.name,
            parentId,
            size: m.size,
            mimeType: m.mimeType,
            status: m.status,
            durableBytes: m.durableBytes,
            contentRoot: m.contentRoot,
            manifest: m,
        });
        this.entries.push(e);
        return e;
    }
    async rename(id: string, name: string): Promise<void> {
        this.renamed.push({ id, name });
        const e = this.entries.find((x) => x.id === id);
        if (e) e.name = name;
    }
    async move(id: string, parentId: string | null): Promise<void> {
        this.moved.push({ id, parentId });
        const e = this.entries.find((x) => x.id === id);
        if (e) e.parentId = parentId;
    }
    async trash(id: string): Promise<void> {
        this.trashed.push(id);
        const e = this.entries.find((x) => x.id === id);
        if (e) e.trashedAt = new Date().toISOString();
    }
    async flushNow(): Promise<void> {
        this.flushed++;
    }
}

interface FakeDepsOptions {
    localBytes?: Uint8Array;
    localSize?: number;
    localMtimeNs?: number;
    localFileId?: string;
    index?: FakeIndex;
    pendingOps?: SyncOp[];
    uploadImpl?: DesktopSyncExecutorDeps['uploadLocalFile'];
    readerBytes?: Uint8Array;
}

function fakeDeps(opts: FakeDepsOptions = {}): {
    deps: DesktopSyncExecutorDeps;
    index: FakeIndex;
    local: {
        written: Map<string, Array<{ offset: number; data: Uint8Array; truncate: boolean }>>;
        moved: Array<{ from: string; to: string }>;
        deleted: string[];
        remoteDeleted: string[];
        reads: Array<{ path: string; start: number; end: number }>;
        conflicts: Array<unknown>;
        manifestSaves: FileManifest[];
    };
} {
    const index = opts.index ?? new FakeIndex();
    const local = {
        written: new Map<string, Array<{ offset: number; data: Uint8Array; truncate: boolean }>>(),
        moved: [] as Array<{ from: string; to: string }>,
        deleted: [] as string[],
        remoteDeleted: [] as string[],
        reads: [] as Array<{ path: string; start: number; end: number }>,
        conflicts: [] as Array<unknown>,
        manifestSaves: [] as FileManifest[],
    };
    const bytes = opts.localBytes ?? new TextEncoder().encode('hello world');
    const deps: DesktopSyncExecutorDeps = {
        getTelegramClient: vi.fn(async () => ({ tg: {} as TelegramClient })),
        getChannelId: vi.fn(async () => 123),
        getIndex: vi.fn(async () => index as unknown as FileIndex),
        localStat: vi.fn(async () => ({
            size: opts.localSize ?? bytes.length,
            mtime_ns: opts.localMtimeNs ?? 1_000_000_000,
            file_id: opts.localFileId ?? '1:1',
        })),
        readLocalRange: vi.fn(async (path: string, start: number, end: number) => {
            local.reads.push({ path, start, end });
            return bytes.slice(start, end);
        }),
        writeLocalChunk: vi.fn(async (path: string, offset: number, data: Uint8Array, truncate: boolean) => {
            const list = local.written.get(path) ?? [];
            list.push({ offset, data, truncate });
            local.written.set(path, list);
            return data.length;
        }),
        moveLocal: vi.fn(async (from: string, to: string) => {
            local.moved.push({ from, to });
        }),
        deleteLocal: vi.fn(async (path: string) => {
            local.deleted.push(path);
        }),
        applyRemoteDelete: vi.fn(async (path: string) => {
            local.remoteDeleted.push(path);
            return true;
        }),
        listPendingOps: vi.fn(async () => opts.pendingOps ?? []),
        reportConflict: vi.fn(async (conflict: unknown) => {
            local.conflicts.push(conflict);
            return 7;
        }),
        saveManifest: vi.fn(async (m: FileManifest) => {
            local.manifestSaves.push(m);
        }),
        uploadLocalFile: opts.uploadImpl ?? (async (args) => {
            // Mimic the real startUpload contract: read the file through
            // slice().arrayBuffer(), report acked bytes, then hand back a
            // complete manifest.
            const file = args.source;
            const buf = await file.slice(0, file.size).arrayBuffer();
            // Compare as plain arrays: vitest's toEqual on Uint8Array also
            // compares the underlying ArrayBuffer, and TextEncoder's
            // output sits in a pooled buffer — the bytes are what matter.
            expect(Array.from(new Uint8Array(buf))).toEqual(Array.from(bytes));
            args.onProgress(file.size);
            const m = manifest({
                id: 'mf-1',
                name: file.name,
                size: file.size,
                sourceLastModified: file.lastModified,
                status: 'complete',
                contentRoot: 'root-abc',
                durableBytes: file.size,
            });
            await args.save(m);
            return { manifest: m };
        }),
        openReader: vi.fn(async () => ({
            readAll: async (start: number, end: number) => {
                const all = opts.readerBytes ?? bytes;
                return all.slice(start, end);
            },
        })),
        log: () => {},
    };
    return { deps, index, local };
}

function executor(deps: DesktopSyncExecutorDeps, watched: WatchedFolder[] = []): DesktopSyncExecutor {
    return new DesktopSyncExecutor(ROOT, deps, watched);
}

const WATCHED = 'D:\\Photos';
const WATCHED_FOLDER: WatchedFolder = { path: WATCHED, remote_folder_id: 'folder-9', added_at_ms: 1 };

/** Seed the fake index with the remote folder chain Photos/ (id folder-9) > Vacation/ (folder-10). */
function seedWatchedChain(index: FakeIndex): void {
    index.entries.push(
        entry({ id: 'folder-9', name: 'Photos', parentId: null, kind: 'folder', size: 0, mimeType: '', contentRoot: '', manifest: null }),
        entry({ id: 'folder-10', name: 'Vacation', parentId: 'folder-9', kind: 'folder', size: 0, mimeType: '', contentRoot: '', manifest: null }),
    );
}

describe('pure helpers', () => {
    it('relativeSyncPath rejects paths outside the root', () => {
        expect(relativeSyncPath(ROOT, `${ROOT}\\sub\\a.txt`)).toBe('sub/a.txt');
        expect(() => relativeSyncPath(ROOT, 'C:\\Other\\a.txt')).toThrow(/outside the sync root/);
        expect(() => relativeSyncPath(ROOT, `${ROOT}\\..\\escape.txt`)).toThrow(/outside the sync root/);
    });

    it('splitSyncPath rejects absolute paths and dot segments', () => {
        expect(splitSyncPath('photos/a.jpg')).toEqual(['photos', 'a.jpg']);
        expect(() => splitSyncPath('/etc/passwd')).toThrow();
        expect(() => splitSyncPath('../escape.txt')).toThrow();
        expect(() => splitSyncPath('a//b')).toThrow();
    });

    it('placeholderFileIdKey is deterministic, namespaced to volume 0, and distinct per manifest', () => {
        const a = placeholderFileIdKey('11111111-1111-1111-1111-111111111111');
        const b = placeholderFileIdKey('22222222-2222-2222-2222-222222222222');
        expect(a).toBe(placeholderFileIdKey('11111111-1111-1111-1111-111111111111'));
        expect(a.startsWith('0:')).toBe(true);
        expect(a).not.toBe(b);
    });

    it('remoteRevStamp is the entry updatedAt as milliseconds', () => {
        expect(remoteRevStamp('2026-11-29T00:00:00.000Z')).toBe(Date.parse('2026-11-29T00:00:00.000Z'));
    });

    it('downloadTempPath keeps the temp next to the target, under the root', () => {
        expect(downloadTempPath('photos/a.jpg')).toBe('photos/a.jpg.hcloud-download');
    });

    it('buildIndexPathMap resolves nested paths through parent folders', () => {
        const folder = entry({ id: 'f1', name: 'photos', parentId: null, kind: 'folder', size: 0, manifest: null });
        const file = entry({ id: 'e1', name: 'a.jpg', parentId: 'f1', manifest: manifest({ id: 'mf-1', name: 'a.jpg' }) });
        const map = buildIndexPathMap([folder, file, entry({ id: 'e2', name: 'top.txt', parentId: null })]);
        expect(map.get('photos/a.jpg')?.id).toBe('e1');
        expect(map.get('top.txt')?.id).toBe('e2');
        expect(map.get('photos')?.id).toBe('f1');
    });
});

describe('upload', () => {
    it('uploads a new local file: stats it, reads it through the fake File, announces it to the index', async () => {
        const { deps, index, local } = fakeDeps();
        const ex = executor(deps);
        const reported: number[] = [];
        const result = await ex.upload(op({}), async (b) => {
            reported.push(b);
        });
        expect(result.contentHash).toBe('root-abc');
        expect(result.remoteRev).toBeGreaterThan(0);
        expect(index.putFileCalls.length).toBeGreaterThanOrEqual(1);
        expect(index.putFileCalls[0].parentId).toBe(null);
        expect(index.flushed).toBeGreaterThanOrEqual(1);
        expect(local.reads.length).toBeGreaterThan(0);
        expect(local.reads[0].path).toBe('a.txt');
        expect(reported).toEqual([11]);
    });

    it('refuses to upload a file whose size changed under the pending op', async () => {
        const { deps } = fakeDeps({ localSize: 999 });
        const ex = executor(deps);
        await expect(ex.upload(op({ total_bytes: 11 }), async () => {})).rejects.toThrow(
            /changed under the pending upload/
        );
    });

    it('an upload op for a file that is already complete and unchanged returns the existing revision without re-uploading', async () => {
        const index = new FakeIndex();
        const m = manifest({ id: 'mf-1', status: 'complete', sourceLastModified: 1000, size: 11, contentRoot: 'root-abc', durableBytes: 11 });
        index.entries.push(entry({ id: 'mf-1', name: 'a.txt', contentRoot: 'root-abc', manifest: m }));
        let uploaded = false;
        const { deps } = fakeDeps({
            index,
            uploadImpl: async () => {
                uploaded = true;
                throw new Error('must not upload an unchanged file');
            },
        });
        const ex = executor(deps);
        const result = await ex.upload(op({}), async () => {});
        expect(uploaded).toBe(false);
        expect(result.remoteRev).toBe(Date.parse('2026-11-29T00:00:00.000Z'));
        expect(result.contentHash).toBe('root-abc');
    });

    it('resumes from an interrupted manifest instead of starting a fresh upload', async () => {
        const index = new FakeIndex();
        const interrupted = manifest({
            id: 'mf-old',
            name: 'a.txt',
            size: 11,
            sourceLastModified: 1000,
            status: 'uploading',
            durableBytes: 5,
            contentRoot: '',
        });
        index.entries.push(entry({ id: 'mf-old', name: 'a.txt', parentId: null, status: 'uploading', durableBytes: 5, contentRoot: '', manifest: interrupted }));
        let resumedWith: string | null = null;
        const { deps } = fakeDeps({
            index,
            localMtimeNs: 1_000_000_000, // 1000 ms — matches sourceLastModified
            uploadImpl: async (args) => {
                resumedWith = args.resumeManifest?.id ?? null;
                const m = manifest({ id: 'mf-old', name: 'a.txt', status: 'complete', contentRoot: 'root-abc', durableBytes: 11 });
                await args.save(m);
                return { manifest: m };
            },
        });
        const ex = executor(deps);
        await ex.upload(op({}), async () => {});
        expect(resumedWith).toBe('mf-old');
    });

    it('an edited file starts a fresh manifest and trashes the old entry', async () => {
        const index = new FakeIndex();
        const old = manifest({
            id: 'mf-old',
            name: 'a.txt',
            size: 11,
            sourceLastModified: 500,
            status: 'complete',
            contentRoot: 'root-old',
            durableBytes: 11,
        });
        index.entries.push(entry({ id: 'mf-old', name: 'a.txt', parentId: null, contentRoot: 'root-old', manifest: old }));
        const { deps } = fakeDeps({ index, localMtimeNs: 2_000_000_000 }); // mtime 2000 ms != 500
        const ex = executor(deps);
        await ex.upload(op({}), async () => {});
        expect(index.trashed).toContain('mf-old');
        expect(index.putFileCalls.some((c) => c.manifest.id === 'mf-1')).toBe(true);
    });

    it('creates missing parent folders, reusing existing ones by name', async () => {
        const { deps, index } = fakeDeps();
        const ex = executor(deps);
        await ex.upload(op({ path: `${ROOT}\\photos\\2026\\a.txt` }), async () => {});
        const folderNames = index.entries.filter((e) => e.kind === 'folder').map((e) => e.name);
        expect(folderNames).toEqual(['photos', '2026']);
        expect(index.putFileCalls[0].parentId).toBeTruthy();
    });
});

describe('download', () => {
    it('downloads in 1 MiB chunks to the temp file, verifies the root, then moves it into place', async () => {
        const index = new FakeIndex();
        const m = manifest({ id: 'mf-1', name: 'a.txt', status: 'complete', contentRoot: '' });
        // The fake reader returns 'hello world'; compute the real root the
        // test expects by hashing with the production helpers.
        const { hashBlock, merkleRoot } = await import('@/lib/contentHash');
        const digest = await hashBlock(new TextEncoder().encode('hello world'));
        m.contentRoot = await merkleRoot([digest]);
        index.entries.push(entry({ id: 'mf-1', name: 'a.txt', parentId: null, contentRoot: m.contentRoot, manifest: m }));
        const { deps, local } = fakeDeps({ index });
        const ex = executor(deps);
        const result = await ex.download(op({ kind: 'download', file_id: '0:123', total_bytes: 11 }), async () => {});
        expect(result.contentHash).toBe(m.contentRoot);
        expect(result.downloadedFileId).toBe('1:1');
        expect(local.written.get('a.txt.hcloud-download')?.length).toBe(1);
        expect(local.written.get('a.txt.hcloud-download')?.[0].truncate).toBe(true);
        expect(local.moved).toEqual([{ from: 'a.txt.hcloud-download', to: 'a.txt' }]);
    });

    it('a hash mismatch deletes the temp file and fails the op — no partial file in place', async () => {
        const index = new FakeIndex();
        const m = manifest({ id: 'mf-1', name: 'a.txt', status: 'complete', contentRoot: 'root-that-does-not-match' });
        index.entries.push(entry({ id: 'mf-1', name: 'a.txt', parentId: null, contentRoot: m.contentRoot, manifest: m }));
        const { deps, local } = fakeDeps({ index });
        const ex = executor(deps);
        await expect(
            ex.download(op({ kind: 'download', file_id: '0:123', total_bytes: 11 }), async () => {})
        ).rejects.toThrow(/integrity check|content root/i);
        expect(local.deleted).toContain('a.txt.hcloud-download');
        expect(local.moved).toEqual([]);
    });

    it('a download with no index entry throws instead of inventing a manifest', async () => {
        const { deps } = fakeDeps();
        const ex = executor(deps);
        await expect(
            ex.download(op({ kind: 'download', file_id: '0:123', total_bytes: 11 }), async () => {})
        ).rejects.toThrow(/no index entry|unknown file/i);
    });

    it('reports progress per chunk written', async () => {
        const index = new FakeIndex();
        const m = manifest({ id: 'mf-1', name: 'a.txt', status: 'complete', contentRoot: '' });
        const { hashBlock, merkleRoot } = await import('@/lib/contentHash');
        const digest = await hashBlock(new TextEncoder().encode('hello world'));
        m.contentRoot = await merkleRoot([digest]);
        index.entries.push(entry({ id: 'mf-1', name: 'a.txt', parentId: null, contentRoot: m.contentRoot, manifest: m }));
        const { deps } = fakeDeps({ index });
        const ex = executor(deps);
        const reported: number[] = [];
        await ex.download(op({ kind: 'download', file_id: '0:123', total_bytes: 11 }), async (b) => {
            reported.push(b);
        });
        expect(reported).toEqual([11]);
    });
});

describe('delete', () => {
    it('trashes the remote entry when the compare-and-set passes', async () => {
        const index = new FakeIndex();
        const e = entry({ id: 'mf-1', name: 'a.txt', parentId: null, updatedAt: '2026-11-29T00:00:00.000Z' });
        index.entries.push(e);
        const { deps } = fakeDeps({ index });
        const ex = executor(deps);
        const stamp = Date.parse('2026-11-29T00:00:00.000Z');
        const result = await ex.delete(op({ kind: 'delete', base_rev: stamp }));
        expect(result.remoteRev).toBeGreaterThanOrEqual(stamp);
        expect(index.trashed).toContain('mf-1');
        expect(index.flushed).toBeGreaterThanOrEqual(1);
    });

    it('a remote that moved since base_rev records a conflict and never deletes', async () => {
        const index = new FakeIndex();
        index.entries.push(entry({ id: 'mf-1', name: 'a.txt', parentId: null, updatedAt: '2026-11-29T00:00:00.000Z' }));
        const { deps, local } = fakeDeps({ index });
        const ex = executor(deps);
        await expect(ex.delete(op({ kind: 'delete', base_rev: 1 }))).rejects.toThrow(/remote .*moved|conflict/i);
        expect(index.trashed).toEqual([]);
        expect(local.conflicts.length).toBe(1);
    });

    it('a pending download for the same path records a conflict instead of deleting', async () => {
        const index = new FakeIndex();
        const e = entry({ id: 'mf-1', name: 'a.txt', parentId: null, updatedAt: '2026-11-29T00:00:00.000Z' });
        index.entries.push(e);
        const pendingDownload = op({ id: 99, kind: 'download', file_id: '0:999', base_rev: Date.parse('2026-11-29T00:00:00.000Z') });
        const { deps } = fakeDeps({ index, pendingOps: [pendingDownload] });
        const ex = executor(deps);
        await expect(
            ex.delete(op({ kind: 'delete', base_rev: Date.parse('2026-11-29T00:00:00.000Z') }))
        ).rejects.toThrow(/conflict/i);
        expect(index.trashed).toEqual([]);
    });

    it('a remote that is already gone completes the op without touching the index', async () => {
        const { deps, index } = fakeDeps();
        const ex = executor(deps);
        const result = await ex.delete(op({ kind: 'delete', base_rev: 5 }));
        expect(result.remoteRev).toBe(5);
        expect(index.trashed).toEqual([]);
    });
});

describe('rename and trashMove', () => {
    it('renames the entry and moves it when the parent chain changes', async () => {
        const index = new FakeIndex();
        index.entries.push(entry({ id: 'mf-1', name: 'a.txt', parentId: null, updatedAt: '2026-11-29T00:00:00.000Z' }));
        const { deps } = fakeDeps({ index });
        const ex = executor(deps);
        const stamp = Date.parse('2026-11-29T00:00:00.000Z');
        const result = await ex.rename(
            op({ kind: 'rename', path: `${ROOT}\\a.txt`, new_path: `${ROOT}\\photos\\b.txt`, base_rev: stamp })
        );
        expect(result.remoteRev).toBeGreaterThanOrEqual(stamp);
        expect(index.renamed).toEqual([{ id: 'mf-1', name: 'b.txt' }]);
        expect(index.moved.length).toBe(1);
        expect(index.moved[0].id).toBe('mf-1');
    });

    it('a rename whose remote moved records a conflict and changes nothing', async () => {
        const index = new FakeIndex();
        index.entries.push(entry({ id: 'mf-1', name: 'a.txt', parentId: null, updatedAt: '2026-11-29T00:00:00.000Z' }));
        const { deps } = fakeDeps({ index });
        const ex = executor(deps);
        await expect(
            ex.rename(op({ kind: 'rename', path: `${ROOT}\\a.txt`, new_path: `${ROOT}\\b.txt`, base_rev: 1 }))
        ).rejects.toThrow(/conflict/i);
        expect(index.renamed).toEqual([]);
        expect(index.moved).toEqual([]);
    });

    it('trashMove trashes the remote entry (a delete that lost to an edit)', async () => {
        const index = new FakeIndex();
        index.entries.push(entry({ id: 'mf-1', name: 'a.txt', parentId: null, updatedAt: '2026-11-29T00:00:00.000Z' }));
        const { deps } = fakeDeps({ index });
        const ex = executor(deps);
        const stamp = Date.parse('2026-11-29T00:00:00.000Z');
        await ex.trashMove(op({ kind: 'trash_move', base_rev: stamp }));
        expect(index.trashed).toContain('mf-1');
    });
});

describe('watched folders', () => {
    it('resolveUploadBase: root files stay on the root, watched files resolve within their base', () => {
        expect(resolveUploadBase(ROOT, [WATCHED_FOLDER], `${ROOT}\\a.txt`)).toEqual({
            rel: 'a.txt',
            remoteFolderId: null,
        });
        expect(resolveUploadBase(ROOT, [WATCHED_FOLDER], `${WATCHED}\\Vacation\\img.jpg`)).toEqual({
            rel: 'Vacation/img.jpg',
            remoteFolderId: 'folder-9',
        });
        expect(() => resolveUploadBase(ROOT, [WATCHED_FOLDER], 'C:\\Other\\a.txt')).toThrow(
            /outside the sync root/,
        );
        // A lookalike prefix is not a base (D:\\Photos2 vs D:\\Photos).
        expect(() => resolveUploadBase(ROOT, [WATCHED_FOLDER], 'D:\\Photos2\\a.txt')).toThrow(
            /outside the sync root/,
        );
    });

    it('remoteFolderPath walks the parent chain; a missing id or a broken chain is null', () => {
        const index = new FakeIndex();
        seedWatchedChain(index);
        expect(remoteFolderPath(index.entries, 'folder-9')).toBe('Photos');
        expect(remoteFolderPath(index.entries, 'folder-10')).toBe('Photos/Vacation');
        expect(remoteFolderPath(index.entries, 'nope')).toBe(null);
        const broken = new FakeIndex();
        broken.entries.push(
            entry({ id: 'folder-10', name: 'Vacation', parentId: 'folder-9', kind: 'folder', size: 0, mimeType: '', contentRoot: '', manifest: null }),
        );
        expect(remoteFolderPath(broken.entries, 'folder-10')).toBe(null);
    });

    it('upload under a watched folder lands in the watched subtree and stats the absolute path', async () => {
        const { deps, index, local } = fakeDeps();
        seedWatchedChain(index);
        const ex = executor(deps, [WATCHED_FOLDER]);
        await ex.upload(op({ path: `${WATCHED}\\Vacation\\img.jpg` }), async () => {});
        expect(index.putFileCalls[0].parentId).toBe('folder-10');
        expect(vi.mocked(deps.localStat).mock.calls[0][0]).toBe(`${WATCHED}\\Vacation\\img.jpg`);
        expect(local.reads[0].path).toBe(`${WATCHED}\\Vacation\\img.jpg`);
    });

    it('an upload for a watched file that is already complete and unchanged does not re-upload', async () => {
        const index = new FakeIndex();
        seedWatchedChain(index);
        const m = manifest({ id: 'mf-1', name: 'img.jpg', status: 'complete', sourceLastModified: 1000, size: 11, contentRoot: 'root-abc', durableBytes: 11 });
        index.entries.push(entry({ id: 'mf-1', name: 'img.jpg', parentId: 'folder-10', contentRoot: 'root-abc', manifest: m }));
        let uploaded = false;
        const { deps } = fakeDeps({
            index,
            uploadImpl: async () => {
                uploaded = true;
                throw new Error('must not upload an unchanged file');
            },
        });
        const ex = executor(deps, [WATCHED_FOLDER]);
        const result = await ex.upload(op({ path: `${WATCHED}\\Vacation\\img.jpg` }), async () => {});
        expect(uploaded).toBe(false);
        expect(result.contentHash).toBe('root-abc');
    });

    it('upload under a watched folder whose remote folder is gone refuses with a re-register error', async () => {
        const { deps, index } = fakeDeps();
        // No seed: folder-9 is not in the index any more.
        expect(index.entries).toEqual([]);
        const ex = executor(deps, [WATCHED_FOLDER]);
        await expect(ex.upload(op({ path: `${WATCHED}\\img.jpg` }), async () => {})).rejects.toThrow(
            /no longer exists in HCloud|re-register/,
        );
    });

    it('delete under a watched folder trashes the entry at the remote path', async () => {
        const index = new FakeIndex();
        seedWatchedChain(index);
        index.entries.push(entry({ id: 'mf-1', name: 'img.jpg', parentId: 'folder-10' }));
        const { deps } = fakeDeps({ index });
        const ex = executor(deps, [WATCHED_FOLDER]);
        await ex.delete(op({ kind: 'delete', path: `${WATCHED}\\Vacation\\img.jpg` }));
        expect(index.trashed).toContain('mf-1');
    });

    it('rename under a watched folder resolves the new parent inside the watched chain', async () => {
        const index = new FakeIndex();
        seedWatchedChain(index);
        index.entries.push(entry({ id: 'mf-1', name: 'old.jpg', parentId: 'folder-10' }));
        index.entries.push(
            entry({ id: 'folder-11', name: 'Other', parentId: 'folder-9', kind: 'folder', size: 0, mimeType: '', contentRoot: '', manifest: null }),
        );
        const { deps } = fakeDeps({ index });
        const ex = executor(deps, [WATCHED_FOLDER]);
        await ex.rename(
            op({
                kind: 'rename',
                path: `${WATCHED}\\Vacation\\old.jpg`,
                new_path: `${WATCHED}\\Other\\new.jpg`,
            }),
        );
        expect(index.renamed).toContainEqual({ id: 'mf-1', name: 'new.jpg' });
        expect(index.moved).toContainEqual({ id: 'mf-1', parentId: 'folder-11' });
    });
});

describe('engine rows (driver diff input)', () => {
    it('EngineFileRow is the state-DB row shape the driver diffs against', () => {
        const row: EngineFileRow = {
            file_id: '1:1',
            path: `${ROOT}\\a.txt`,
            parent_id: null,
            size: 11,
            mtime_ns: 1_000_000_000,
            hash: 'root-abc',
            remote_rev: 42,
            state: 'synced',
            updated_at_ms: 1,
        };
        expect(row.state).toBe('synced');
    });
});
