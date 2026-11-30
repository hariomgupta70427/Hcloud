/**
 * Tests for the desktop sync driver (`src/lib/desktopSyncDriver.ts`).
 *
 * The driver is the piece that turns the engine + executor into folder
 * sync: it starts the engine, converges the channel against the local
 * state DB, and drains the op queue. Tested against injected fakes — no
 * Tauri shell, no Rust, no Telegram. What is pinned here:
 *
 *   1. start() is a no-op outside the Tauri shell (no fake "synced");
 *   2. convergeRemote() enqueues a download for a remote file with no
 *      local row, and for a remote file whose content root moved — but
 *      never when a live op already owns the file;
 *   3. convergeRemote() records a conflict (never a download) when both
 *      sides edited from the same base;
 *   4. convergeRemote() applies a remote delete only when the local file
 *      is unchanged since its row — a changed local file becomes a
 *      conflict, never a silent delete;
 *   5. pause stops the watcher and the loop; resume restarts them;
 *   6. an engine that failed to open at startup is reported as an error
 *      state, never as "synced" and never as a crash.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    DesktopSyncDriver,
    getDesktopSyncDriver,
    resetDesktopSyncDriverForTests,
    type DesktopSyncDriverDeps,
    type SyncEngineClient,
} from '@/lib/desktopSyncDriver';
import type { EngineFileRow, SyncConflictInput, SyncTransferExecutor, WatchedFolder } from '@/lib/desktopSync';
import type { SyncOp, SyncStatus } from '@/lib/desktopSync';
import type { SyncIndex } from '@/lib/desktopSyncExecutor';
import type { IndexEntry } from '@/index/fileIndex';
import type { FileManifest } from '@/lib/fileManifest';

const ROOT = 'C:\\Users\\test\\HCloud';

function row(partial: Partial<EngineFileRow> & { file_id: string; path: string }): EngineFileRow {
    return {
        parent_id: null,
        size: 11,
        mtime_ns: 1_000_000_000,
        hash: 'root-abc',
        remote_rev: 42,
        state: 'synced',
        updated_at_ms: 1,
        ...partial,
    };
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
        contentRoot: 'root-abc',
        durableBytes: 11,
        status: 'complete',
        uploadMs: 0,
        ...partial,
    } as FileManifest;
}

class FakeClient implements SyncEngineClient {
    rows: EngineFileRow[] = [];
    pending: SyncOp[] = [];
    enqueuedRemote: Array<{ fileId: string; kind: string; path: string; totalBytes: number; baseRev: number | null }> = [];
    conflicts: Array<Record<string, unknown>> = [];
    started = false;
    stopped = false;
    restarted = false;
    failStartWith: Error | null = null;
    failRestartWith: Error | null = null;
    statusValue: SyncStatus = {
        running: true,
        root: ROOT,
        pending_ops: 0,
        open_conflicts: 0,
        flood_wait_remaining_secs: 0,
        js_bridge_online: true,
        device_name: 'test-device',
        watched_folders: [],
    };

    async start(): Promise<{ scanned: number; added: number; modified: number; deleted: number; unchanged: number; enqueued: number }> {
        if (this.failStartWith) throw this.failStartWith;
        this.started = true;
        return { scanned: 0, added: 0, modified: 0, deleted: 0, unchanged: 0, enqueued: 0 };
    }
    async stop(): Promise<SyncStatus> {
        this.stopped = true;
        return { ...this.statusValue, running: false };
    }
    async restart(): Promise<{ scanned: number; added: number; modified: number; deleted: number; unchanged: number; enqueued: number }> {
        if (this.failRestartWith) throw this.failRestartWith;
        this.restarted = true;
        return { scanned: 0, added: 0, modified: 0, deleted: 0, unchanged: 0, enqueued: 0 };
    }
    async status(): Promise<SyncStatus> {
        return { ...this.statusValue, pending_ops: this.pending.length, open_conflicts: this.conflicts.length };
    }
    async syncNow(): Promise<{ scanned: number; added: number; modified: number; deleted: number; unchanged: number; enqueued: number }> {
        return { scanned: 0, added: 0, modified: 0, deleted: 0, unchanged: 0, enqueued: 0 };
    }
    async listFiles(): Promise<EngineFileRow[]> {
        return [...this.rows];
    }
    async listPendingOps(): Promise<SyncOp[]> {
        return [...this.pending];
    }
    async nextOp(): Promise<SyncOp | null> {
        return this.pending[0] ?? null;
    }
    async reportProgress(opId: number, durableBytes: number): Promise<SyncOp> {
        const op = this.pending.find((o) => o.id === opId);
        if (!op) throw new Error(`no such op: ${opId}`);
        op.durable_bytes = durableBytes;
        return { ...op };
    }
    async completeOp(opId: number): Promise<SyncOp> {
        const op = this.pending.find((o) => o.id === opId);
        if (!op) throw new Error(`no such op: ${opId}`);
        this.pending = this.pending.filter((o) => o.id !== opId);
        return { ...op, status: 'done' };
    }
    async failOp(opId: number, error: string): Promise<SyncOp> {
        const op = this.pending.find((o) => o.id === opId);
        if (!op) throw new Error(`no such op: ${opId}`);
        return { ...op, status: 'failed', error };
    }
    async enqueueRemoteOp(op: { fileId: string; kind: string; path: string; newPath?: string | null; totalBytes: number; baseRev?: number | null }): Promise<number> {
        this.enqueuedRemote.push({ fileId: op.fileId, kind: op.kind, path: op.path, totalBytes: op.totalBytes, baseRev: op.baseRev ?? null });
        // Like the real queue, an enqueued op is live immediately, so a
        // second convergence pass skips it.
        this.pending.push({
            id: this.enqueuedRemote.length,
            file_id: op.fileId,
            kind: op.kind as SyncOp['kind'],
            path: op.path,
            new_path: op.newPath ?? null,
            batch_id: null,
            status: 'pending',
            durable_bytes: 0,
            total_bytes: op.totalBytes,
            base_rev: op.baseRev ?? null,
            error: null,
            flood_wait_until_ms: null,
        });
        return this.enqueuedRemote.length;
    }
    async reportConflict(conflict: SyncConflictInput): Promise<number> {
        this.conflicts.push(conflict as unknown as Record<string, unknown>);
        return this.conflicts.length;
    }
    async listConflicts(): Promise<[]> {
        return [];
    }
    async resolveConflict(): Promise<number[]> {
        return [];
    }
    pickedFolder: string | null = null;
    async registerWatchedFolder(path: string, remoteFolderId: string): Promise<SyncStatus> {
        const kept = this.statusValue.watched_folders.filter((w) => w.path !== path);
        this.statusValue = {
            ...this.statusValue,
            watched_folders: [...kept, { path, remote_folder_id: remoteFolderId, added_at_ms: 1 }],
        };
        return { ...this.statusValue };
    }
    async unregisterWatchedFolder(path: string): Promise<SyncStatus> {
        this.statusValue = {
            ...this.statusValue,
            watched_folders: this.statusValue.watched_folders.filter((w) => w.path !== path),
        };
        return { ...this.statusValue };
    }
    async pickFolder(): Promise<string | null> {
        return this.pickedFolder;
    }
}

function fakeDeps(overrides: Partial<DesktopSyncDriverDeps> = {}): {
    deps: DesktopSyncDriverDeps;
    client: FakeClient;
    indexEntries: IndexEntry[];
    trashedEntries: IndexEntry[];
    localIo: {
        stats: Map<string, { size: number; mtime_ns: number; file_id: string }>;
        remoteDeleted: string[];
    };
} {
    const client = new FakeClient();
    const indexEntries: IndexEntry[] = [];
    const trashedEntries: IndexEntry[] = [];
    const localIo = {
        stats: new Map<string, { size: number; mtime_ns: number; file_id: string }>(),
        remoteDeleted: [] as string[],
    };
    const deps: DesktopSyncDriverDeps = {
        createClient: () => client as unknown as SyncEngineClient,
        createExecutor: () => ({
            upload: vi.fn(),
            download: vi.fn(),
            delete: vi.fn(),
            rename: vi.fn(),
            trashMove: vi.fn(),
        }),
        getIndex: async () =>
            ({
                listAll: async () => [...indexEntries],
                listTrash: async () => [...trashedEntries],
            }) as unknown as SyncIndex,
        localIo: {
            stat: async (relPath: string) => {
                const s = localIo.stats.get(relPath);
                if (!s) throw new Error(`no such file: ${relPath}`);
                return s;
            },
            readRange: async () => new Uint8Array(0),
            writeChunk: async () => 0,
            move: async () => {},
            delete: async () => {},
            applyRemoteDelete: async (relPath: string) => {
                localIo.remoteDeleted.push(relPath);
                return true;
            },
        },
        runLoop: async () => ({ completed: 0, failed: 0, stopped: 'empty' as const }),
        convergenceIntervalMs: 60_000,
        log: () => {},
        ...overrides,
    };
    return { deps, client, indexEntries, trashedEntries, localIo };
}

const TAURI_KEY = '__TAURI_INTERNALS__';
type GlobalWithTauri = typeof globalThis & { [TAURI_KEY]?: unknown };

beforeEach(() => {
    resetDesktopSyncDriverForTests();
    delete (globalThis as GlobalWithTauri)[TAURI_KEY];
});

afterEach(() => {
    delete (globalThis as GlobalWithTauri)[TAURI_KEY];
    vi.useRealTimers();
});

function inShell(): void {
    (globalThis as GlobalWithTauri)[TAURI_KEY] = { invoke: vi.fn(), transformCallback: vi.fn() };
}

describe('start', () => {
    it('is a no-op outside the Tauri shell', async () => {
        const { deps, client } = fakeDeps();
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(client.started).toBe(false);
        expect(driver.getState().available).toBe(false);
        expect(driver.getState().running).toBe(false);
    });

    it('starts the engine and runs an initial convergence inside the shell', async () => {
        inShell();
        const { deps, client } = fakeDeps();
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(client.started).toBe(true);
        expect(driver.getState().available).toBe(true);
        expect(driver.getState().running).toBe(true);
        expect(driver.getState().root).toBe(ROOT);
        await driver.stop();
    });

    it('an engine that failed to open is an error state, never "synced" and never a crash', async () => {
        inShell();
        const { deps } = fakeDeps();
        const client = new FakeClient();
        client.failStartWith = new Error('sync engine failed to open: database is locked');
        const driver = new DesktopSyncDriver({ ...deps, createClient: () => client as unknown as SyncEngineClient });
        await driver.start();
        const state = driver.getState();
        expect(state.running).toBe(false);
        expect(state.openError).toMatch(/database is locked/);
        await driver.stop();
    });

    it('a later successful start clears a stale openError from an earlier failed open', async () => {
        inShell();
        const { deps } = fakeDeps();
        const client = new FakeClient();
        client.failStartWith = new Error('sync engine failed to open: database is locked');
        const driver = new DesktopSyncDriver({ ...deps, createClient: () => client as unknown as SyncEngineClient });
        await driver.start();
        expect(driver.getState().openError).toMatch(/database is locked/);
        await driver.stop();
        client.failStartWith = null;
        await driver.start();
        expect(driver.getState().running).toBe(true);
        // The card shows openError whenever it is set: a stale reason
        // from the earlier failed open must not survive a good one.
        expect(driver.getState().openError).toBeNull();
        await driver.stop();
    });
});

describe('convergeRemote — initial convergence at start()', () => {
    it('enqueues a download for a remote file with no local row', async () => {
        inShell();
        const { deps, client, indexEntries } = fakeDeps();
        const m = manifest({ id: 'mf-new', name: 'new.txt', size: 5, contentRoot: 'root-new' });
        indexEntries.push(entry({ id: 'mf-new', name: 'new.txt', size: 5, contentRoot: 'root-new', manifest: m }));
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(client.enqueuedRemote.length).toBe(1);
        expect(client.enqueuedRemote[0].kind).toBe('download');
        expect(client.enqueuedRemote[0].path).toBe(`${ROOT}\\new.txt`);
        expect(client.enqueuedRemote[0].totalBytes).toBe(5);
        await driver.stop();
    });

    it('enqueues a download when the remote content root moved', async () => {
        inShell();
        const { deps, client, indexEntries } = fakeDeps();
        client.rows.push(row({ file_id: '1:5', path: `${ROOT}\\a.txt`, hash: 'root-old', remote_rev: 42 }));
        indexEntries.push(entry({ id: 'mf-1', name: 'a.txt', contentRoot: 'root-new', manifest: manifest({ id: 'mf-1' }) }));
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(client.enqueuedRemote.length).toBe(1);
        expect(client.enqueuedRemote[0].baseRev).toBe(42);
        await driver.stop();
    });

    it('does not enqueue anything when the local row already matches the remote root', async () => {
        inShell();
        const { deps, client, indexEntries } = fakeDeps();
        client.rows.push(row({ file_id: '1:5', path: `${ROOT}\\a.txt`, hash: 'root-abc', remote_rev: 42 }));
        indexEntries.push(entry({ id: 'mf-1', name: 'a.txt', contentRoot: 'root-abc', manifest: manifest({ id: 'mf-1' }) }));
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(client.enqueuedRemote.length).toBe(0);
        expect(client.conflicts.length).toBe(0);
        await driver.stop();
    });

    it('skips a remote file that already has a live op', async () => {
        inShell();
        const { deps, client, indexEntries } = fakeDeps();
        indexEntries.push(entry({ id: 'mf-1', name: 'a.txt', contentRoot: 'root-new', manifest: manifest({ id: 'mf-1' }) }));
        client.pending.push({
            id: 3,
            file_id: '0:999',
            kind: 'download',
            path: `${ROOT}\\a.txt`,
            new_path: null,
            batch_id: null,
            status: 'pending',
            durable_bytes: 0,
            total_bytes: 11,
            base_rev: null,
            error: null,
            flood_wait_until_ms: null,
        });
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(client.enqueuedRemote.length).toBe(0);
        await driver.stop();
    });

    it('both sides edited from the same base records a conflict, never a download', async () => {
        inShell();
        const { deps, client, indexEntries } = fakeDeps();
        client.rows.push(row({ file_id: '1:5', path: `${ROOT}\\a.txt`, hash: 'root-old', remote_rev: 42 }));
        // A live upload op means the local side edited since the base.
        client.pending.push({
            id: 4,
            file_id: '1:5',
            kind: 'upload',
            path: `${ROOT}\\a.txt`,
            new_path: null,
            batch_id: null,
            status: 'pending',
            durable_bytes: 0,
            total_bytes: 11,
            base_rev: 42,
            error: null,
            flood_wait_until_ms: null,
        });
        indexEntries.push(entry({ id: 'mf-1', name: 'a.txt', contentRoot: 'root-new', manifest: manifest({ id: 'mf-1' }) }));
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(client.conflicts.length).toBe(1);
        expect(client.enqueuedRemote.length).toBe(0);
        await driver.stop();
    });

    it('applies a remote delete only when the local file is unchanged since its row', async () => {
        inShell();
        const { deps, client, localIo } = fakeDeps();
        client.rows.push(row({ file_id: '1:5', path: `${ROOT}\\gone.txt`, hash: 'root-abc', remote_rev: 42, size: 11, mtime_ns: 1_000_000_000 }));
        localIo.stats.set('gone.txt', { size: 11, mtime_ns: 1_000_000_000, file_id: '1:5' });
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(localIo.remoteDeleted).toEqual(['gone.txt']);
        await driver.stop();
    });

    it('a changed local file is a conflict, never a silent remote delete', async () => {
        inShell();
        const { deps, client, localIo } = fakeDeps();
        client.rows.push(row({ file_id: '1:5', path: `${ROOT}\\gone.txt`, hash: 'root-abc', remote_rev: 42, size: 11, mtime_ns: 1_000_000_000 }));
        localIo.stats.set('gone.txt', { size: 99, mtime_ns: 2_000_000_000, file_id: '1:5' });
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(localIo.remoteDeleted).toEqual([]);
        expect(client.conflicts.length).toBe(1);
        await driver.stop();
    });

    it('skips uploading entries (status uploading) — they are not remote facts yet', async () => {
        inShell();
        const { deps, client, indexEntries } = fakeDeps();
        indexEntries.push(entry({ id: 'mf-1', name: 'a.txt', status: 'uploading', durableBytes: 3, contentRoot: '', manifest: manifest({ id: 'mf-1', status: 'uploading' }) }));
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(client.enqueuedRemote.length).toBe(0);
        await driver.stop();
    });

    it('does not download remote files under a watched folder — the watched folder owns the upload direction', async () => {
        inShell();
        const { deps, client, indexEntries } = fakeDeps();
        client.statusValue.watched_folders = [
            { path: 'D:\\Photos', remote_folder_id: 'folder-9', added_at_ms: 1 },
        ];
        indexEntries.push(
            entry({ id: 'folder-9', name: 'Photos', parentId: null, kind: 'folder', size: 0, mimeType: '', contentRoot: '', manifest: null }),
            entry({ id: 'folder-10', name: 'Vacation', parentId: 'folder-9', kind: 'folder', size: 0, mimeType: '', contentRoot: '', manifest: null }),
            entry({ id: 'mf-img', name: 'img.jpg', parentId: 'folder-10', contentRoot: 'root-img', manifest: manifest({ id: 'mf-img', name: 'img.jpg', contentRoot: 'root-img' }) }),
            entry({ id: 'mf-new', name: 'new.txt', size: 5, contentRoot: 'root-new', manifest: manifest({ id: 'mf-new', name: 'new.txt', size: 5, contentRoot: 'root-new' }) }),
        );
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        // Only the root file downloads; the watched file is skipped, never
        // downloaded into ~/HCloud alongside its watched copy.
        expect(client.enqueuedRemote.map((o) => o.path)).toEqual([`${ROOT}\\new.txt`]);
        expect(driver.getState().watchedFolders).toEqual([
            { path: 'D:\\Photos', remote_folder_id: 'folder-9', added_at_ms: 1 },
        ]);
        await driver.stop();
    });

    it('start() hands the watched folders to the executor', async () => {
        inShell();
        const setWatchedCalls: WatchedFolder[][] = [];
        const { deps, client } = fakeDeps({
            createExecutor: () =>
                ({
                    upload: vi.fn(),
                    download: vi.fn(),
                    delete: vi.fn(),
                    rename: vi.fn(),
                    trashMove: vi.fn(),
                    setWatchedFolders: (w: readonly WatchedFolder[]) => {
                        setWatchedCalls.push([...w]);
                    },
                }) as unknown as SyncTransferExecutor,
        });
        client.statusValue.watched_folders = [
            { path: 'D:\\Photos', remote_folder_id: 'folder-9', added_at_ms: 1 },
        ];
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        // Called at start() and again by the post-converge status refresh —
        // every call carries the same list.
        expect(setWatchedCalls.length).toBeGreaterThanOrEqual(1);
        for (const call of setWatchedCalls) {
            expect(call).toEqual([
                { path: 'D:\\Photos', remote_folder_id: 'folder-9', added_at_ms: 1 },
            ]);
        }
        await driver.stop();
    });

    it('a second convergence pass does not re-enqueue the same download', async () => {
        inShell();
        const { deps, client, indexEntries } = fakeDeps();
        indexEntries.push(entry({ id: 'mf-1', name: 'a.txt', manifest: manifest({ id: 'mf-1' }) }));
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(client.enqueuedRemote.length).toBe(1);
        const summary = await driver.convergeRemote();
        expect(summary.downloadsEnqueued).toBe(0);
        expect(client.enqueuedRemote.length).toBe(1);
        await driver.stop();
    });
});

describe('watched folders', () => {
    it('registerWatchedFolder registers through the client and refreshes state', async () => {
        inShell();
        const { deps } = fakeDeps();
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        await driver.registerWatchedFolder('D:\\Photos', 'folder-9');
        expect(driver.getState().watchedFolders).toEqual([
            { path: 'D:\\Photos', remote_folder_id: 'folder-9', added_at_ms: 1 },
        ]);
        await driver.stop();
    });

    it('unregisterWatchedFolder removes it from state', async () => {
        inShell();
        const { deps, client } = fakeDeps();
        client.statusValue.watched_folders = [
            { path: 'D:\\Photos', remote_folder_id: 'folder-9', added_at_ms: 1 },
        ];
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(driver.getState().watchedFolders).toHaveLength(1);
        await driver.unregisterWatchedFolder('D:\\Photos');
        expect(driver.getState().watchedFolders).toEqual([]);
        await driver.stop();
    });

    it('pickFolder returns the picked path, or null on cancel', async () => {
        inShell();
        const { deps, client } = fakeDeps();
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(await driver.pickFolder()).toBe(null);
        client.pickedFolder = 'D:\\Photos';
        expect(await driver.pickFolder()).toBe('D:\\Photos');
        await driver.stop();
    });

    it('registerWatchedFolder before start throws instead of inventing state', async () => {
        const { deps } = fakeDeps();
        const driver = new DesktopSyncDriver(deps);
        await expect(driver.registerWatchedFolder('D:\\Photos', 'folder-9')).rejects.toThrow(
            /not started/,
        );
    });
});

describe('pending counts', () => {
    it('a status missing its counts still yields 0 operations, never undefined', async () => {
        // 29 Nov 2026: the Account card showed a bare "operations" with no
        // number while the engine was down. The driver coerces non-finite
        // counts to 0 at every status intake.
        inShell();
        const { deps, client } = fakeDeps();
        client.status = async () => ({
            ...client.statusValue,
            pending_ops: undefined as unknown as number,
            open_conflicts: undefined as unknown as number,
            flood_wait_remaining_secs: undefined as unknown as number,
        });
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(driver.getState().pendingOps).toBe(0);
        expect(driver.getState().openConflicts).toBe(0);
        expect(driver.getState().floodWaitRemainingSecs).toBe(0);
        await driver.stop();
    });
});

describe('pause / resume / syncNow', () => {
    it('pause stops the watcher; resume restarts it', async () => {
        inShell();
        const { deps, client } = fakeDeps();
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        await driver.pause();
        expect(driver.getState().paused).toBe(true);
        expect(client.stopped).toBe(true);
        await driver.resume();
        expect(driver.getState().paused).toBe(false);
        expect(client.restarted).toBe(true);
        await driver.stop();
    });

    it('a failed restart on resume stays paused and records the reason instead of throwing', async () => {
        inShell();
        const { deps, client } = fakeDeps();
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        await driver.pause();
        expect(driver.getState().paused).toBe(true);
        client.failRestartWith = new Error('sync engine failed to restart: database is locked');
        // The Account page calls this as `void onResume()` — a throw here
        // is an unhandled rejection and the switch flips to "Syncing"
        // while the engine is actually still stopped.
        await driver.resume();
        const state = driver.getState();
        expect(state.paused).toBe(true);
        expect(state.running).toBe(false);
        expect(state.openError).toMatch(/database is locked/);
        await driver.stop();
    });

    it('syncNow rescans, converges, and drains — a file added after start is picked up', async () => {
        inShell();
        const { deps, client, indexEntries } = fakeDeps();
        const driver = new DesktopSyncDriver(deps);
        await driver.start();
        expect(client.enqueuedRemote.length).toBe(0);
        indexEntries.push(entry({ id: 'mf-1', name: 'a.txt', manifest: manifest({ id: 'mf-1' }) }));
        const result = await driver.syncNow();
        expect(client.enqueuedRemote.length).toBe(1);
        expect(result.downloadsEnqueued).toBe(1);
        await driver.stop();
    });
});

describe('singleton', () => {
    it('getDesktopSyncDriver returns the same driver until reset', () => {
        const first = getDesktopSyncDriver();
        expect(getDesktopSyncDriver()).toBe(first);
        resetDesktopSyncDriverForTests();
        expect(getDesktopSyncDriver()).not.toBe(first);
    });
});
