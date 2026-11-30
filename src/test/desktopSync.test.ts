/**
 * Tests for the desktop sync bridge (`src/lib/desktopSync.ts`).
 *
 * The bridge is tested against a fake `DesktopTauriApi` — no Tauri shell,
 * no Rust, no Telegram. What is pinned here:
 *
 *   1. outside the Tauri shell the bridge refuses honestly (no fake client);
 *   2. `start()` awaits every `listen()` BEFORE the first `invoke` that
 *      can emit (S2–S3 §4 lesson 8 — Tauri events are not queued);
 *   3. a failed invoke is never mistaken for success (offline handling);
 *   4. bulk enqueue passes files through as one batch;
 *   5. the reference driver (`runDesktopSyncLoop`) pulls → executes →
 *      reports per part, completes, and stops dead on a FLOOD_WAIT
 *      instead of retrying hot.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    DesktopSyncClient,
    DesktopSyncUnavailableError,
    JsBridgeOfflineError,
    defaultTauriApi,
    isTauriShell,
    runDesktopSyncLoop,
    SYNC_EVENTS,
    type DesktopTauriApi,
    type SyncOp,
    type SyncTransferExecutor,
} from '@/lib/desktopSync';

type Listener = (event: { payload: unknown }) => void;

class FakeTauriApi implements DesktopTauriApi {
    calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    listeners = new Map<string, Listener>();
    listenOrder: string[] = [];
    invokeOrder: string[] = [];
    /** Interleaved listen/invoke log, for the lesson-8 ordering test. */
    order: string[] = [];
    failNext: Record<string, Error> = {};
    nextOpQueue: Array<SyncOp | null> = [];
    status = {
        running: true,
        root: '/home/test/HCloud',
        pending_ops: 0,
        open_conflicts: 0,
        flood_wait_remaining_secs: 0,
        js_bridge_online: true,
        device_name: 'test-device',
        watched_folders: [],
    };

    async invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
        this.calls.push({ cmd, args });
        this.invokeOrder.push(cmd);
        this.order.push(`invoke:${cmd}`);
        if (this.failNext[cmd]) {
            const err = this.failNext[cmd];
            delete this.failNext[cmd];
            throw err;
        }
        switch (cmd) {
            case 'sync_start':
                return { scanned: 0, added: 0, modified: 0, deleted: 0, unchanged: 0, enqueued: 0 } as T;
            case 'sync_bridge_hello':
            case 'sync_status':
            case 'sync_stop':
            case 'sync_register_watched_folder':
            case 'sync_unregister_watched_folder':
                return this.status as T;
            case 'sync_list_watched_folders':
                return this.status.watched_folders as T;
            case 'sync_pick_folder':
                return null as T;
            case 'sync_next_op':
                return (this.nextOpQueue.shift() ?? null) as T;
            case 'sync_enqueue_batch':
                return { batch_id: 'batch-1', op_ids: [1, 2], skipped: [] } as T;
            case 'sync_report_progress':
                return { id: (args?.opId as number) ?? 0, durable_bytes: args?.durableBytes } as T;
            case 'sync_complete_op':
                return { id: (args?.opId as number) ?? 0, status: 'done' } as T;
            case 'sync_fail_op':
                return { id: (args?.opId as number) ?? 0, status: 'failed' } as T;
            default:
                return undefined as T;
        }
    }

    async listen<T>(event: string, handler: (event: { payload: T }) => void): Promise<() => void> {
        this.listenOrder.push(event);
        this.order.push(`listen:${event}`);
        this.listeners.set(event, handler as Listener);
        return () => {
            this.listeners.delete(event);
        };
    }

    emit(event: string, payload: unknown): void {
        this.listeners.get(event)?.({ payload });
    }
}

function op(partial: Partial<SyncOp> & { id: number }): SyncOp {
    return {
        file_id: '1:1',
        kind: 'upload',
        path: '/home/test/HCloud/a.txt',
        new_path: null,
        batch_id: null,
        status: 'pending',
        durable_bytes: 0,
        total_bytes: 1024,
        base_rev: null,
        error: null,
        flood_wait_until_ms: null,
        ...partial,
    };
}

const TAURI_KEY = '__TAURI_INTERNALS__';
type GlobalWithTauri = typeof globalThis & {
    [TAURI_KEY]?: { invoke: unknown; transformCallback: unknown };
};

beforeEach(() => {
    delete (globalThis as GlobalWithTauri)[TAURI_KEY];
});

afterEach(() => {
    delete (globalThis as GlobalWithTauri)[TAURI_KEY];
});

describe('isTauriShell / defaultTauriApi', () => {
    it('is false in a plain browser (no __TAURI_INTERNALS__)', () => {
        expect(isTauriShell()).toBe(false);
    });

    it('refuses to build a default transport outside the shell', () => {
        expect(() => defaultTauriApi()).toThrow(DesktopSyncUnavailableError);
    });

    it('is true when __TAURI_INTERNALS__ is present', () => {
        (globalThis as GlobalWithTauri)[TAURI_KEY] = {
            invoke: vi.fn(),
            transformCallback: vi.fn(),
        };
        expect(isTauriShell()).toBe(true);
    });
});

describe('DesktopSyncClient.start', () => {
    it('awaits every listen() before the first invoke that can emit', async () => {
        const api = new FakeTauriApi();
        const client = new DesktopSyncClient({ api });
        await client.start();

        // All four listens precede sync_bridge_hello and sync_start: an
        // event emitted by either cannot be lost (lesson 8).
        const order = api.order;
        const firstInvoke = order.findIndex((s) => s.startsWith('invoke:'));
        const listens = order.slice(0, firstInvoke);
        expect(listens).toHaveLength(4);
        expect(listens).toEqual([
            `listen:${SYNC_EVENTS.status}`,
            `listen:${SYNC_EVENTS.progress}`,
            `listen:${SYNC_EVENTS.conflict}`,
            `listen:${SYNC_EVENTS.transferRequest}`,
        ]);
        expect(order[firstInvoke]).toBe('invoke:sync_bridge_hello');
        expect(order).toContain('invoke:sync_start');
        await client.disconnect();
    });

    it('routes progress and conflict events to the handlers', async () => {
        const api = new FakeTauriApi();
        const onProgress = vi.fn();
        const onConflict = vi.fn();
        const client = new DesktopSyncClient({ api });
        await client.start({ onProgress, onConflict });
        api.emit(SYNC_EVENTS.progress, {
            op_id: 1,
            file_id: '1:1',
            path: '/home/test/HCloud/a.txt',
            durable_bytes: 524288,
            total_bytes: 1048576,
            batch_id: 'batch-1',
        });
        api.emit(SYNC_EVENTS.conflict, {
            conflict_id: 7,
            file_id: '1:1',
            local_path: '/home/test/HCloud/a.txt',
            remote_path: null,
            base_rev: 5,
            remote_rev: 6,
        });
        expect(onProgress).toHaveBeenCalledTimes(1);
        expect(onProgress.mock.calls[0][0].durable_bytes).toBe(524288);
        expect(onConflict).toHaveBeenCalledTimes(1);
        expect(onConflict.mock.calls[0][0].conflict_id).toBe(7);
        await client.disconnect();
    });

    it('disconnect() unlistens everything', async () => {
        const api = new FakeTauriApi();
        const client = new DesktopSyncClient({ api });
        await client.start();
        expect(api.listeners.size).toBe(4);
        await client.disconnect();
        expect(api.listeners.size).toBe(0);
        expect(client.isStarted).toBe(false);
    });
});

describe('offline / failure handling', () => {
    it('a refused nextOp surfaces JsBridgeOfflineError, never a fake op', async () => {
        const api = new FakeTauriApi();
        api.failNext['sync_next_op'] = new Error(
            'JS bridge is offline: the desktop app has not announced itself',
        );
        const client = new DesktopSyncClient({ api });
        await expect(client.nextOp()).rejects.toThrow(JsBridgeOfflineError);
    });

    it('any other invoke failure keeps the command name in the error', async () => {
        const api = new FakeTauriApi();
        api.failNext['sync_now'] = new Error('boom');
        const client = new DesktopSyncClient({ api });
        await expect(client.syncNow()).rejects.toThrow('sync_now failed: boom');
    });
});

describe('watched folders', () => {
    it('registerWatchedFolder invokes sync_register_watched_folder with snake_case args', async () => {
        const api = new FakeTauriApi();
        const client = new DesktopSyncClient({ api });
        await client.registerWatchedFolder('D:\\Photos', 'folder-9');
        expect(api.calls).toContainEqual({
            cmd: 'sync_register_watched_folder',
            args: { path: 'D:\\Photos', remote_folder_id: 'folder-9' },
        });
    });

    it('unregisterWatchedFolder invokes sync_unregister_watched_folder', async () => {
        const api = new FakeTauriApi();
        const client = new DesktopSyncClient({ api });
        await client.unregisterWatchedFolder('D:\\Photos');
        expect(api.calls).toContainEqual({
            cmd: 'sync_unregister_watched_folder',
            args: { path: 'D:\\Photos' },
        });
    });

    it('listWatchedFolders returns the engine list; pickFolder returns the picked path or null', async () => {
        const api = new FakeTauriApi();
        api.status.watched_folders = [
            { path: 'D:\\Photos', remote_folder_id: 'folder-9', added_at_ms: 1 },
        ];
        const client = new DesktopSyncClient({ api });
        expect(await client.listWatchedFolders()).toEqual(api.status.watched_folders);
        expect(await client.pickFolder()).toBe(null);
    });
});

describe('enqueueBatch', () => {
    it('passes a multi-file enqueue through as one batch call', async () => {
        const api = new FakeTauriApi();
        const client = new DesktopSyncClient({ api });
        const receipt = await client.enqueueBatch([
            { path: '/home/test/HCloud/a.txt', size: 10 },
            { path: '/home/test/HCloud/b.txt', size: 20 },
        ]);
        expect(receipt.batch_id).toBe('batch-1');
        expect(receipt.op_ids).toEqual([1, 2]);
        const call = api.calls.find((c) => c.cmd === 'sync_enqueue_batch');
        expect(call?.args?.files).toHaveLength(2);
    });
});

describe('runDesktopSyncLoop', () => {
    it('pulls, executes with per-part progress, and completes', async () => {
        const api = new FakeTauriApi();
        api.nextOpQueue.push(op({ id: 1, total_bytes: 1024 }), null);
        const client = new DesktopSyncClient({ api });
        const reported: number[] = [];
        const executor: SyncTransferExecutor = {
            upload: async (o, report) => {
                await report(512);
                reported.push(512);
                expect(o.id).toBe(1);
                return { remoteRev: 9, contentHash: 'cafebabe' };
            },
            download: async () => ({ contentHash: 'x' }),
            delete: async () => ({ remoteRev: 1 }),
            rename: async () => ({ remoteRev: 1 }),
            trashMove: async () => ({ remoteRev: 1 }),
        };
        const result = await runDesktopSyncLoop(client, executor);
        expect(result).toEqual({ completed: 1, failed: 0, stopped: 'empty' });
        expect(reported).toEqual([512]);
        const complete = api.calls.find((c) => c.cmd === 'sync_complete_op');
        expect(complete?.args?.remoteRev).toBe(9);
        expect(complete?.args?.contentHash).toBe('cafebabe');
    });

    it('stops dead on a FLOOD_WAIT instead of retrying hot', async () => {
        const api = new FakeTauriApi();
        api.nextOpQueue.push(op({ id: 1 }), op({ id: 2 }), null);
        const client = new DesktopSyncClient({ api });
        const executor: SyncTransferExecutor = {
            upload: async () => {
                throw new Error('upload failed: FLOOD_WAIT_60');
            },
            download: async () => ({ contentHash: 'x' }),
            delete: async () => ({ remoteRev: 1 }),
            rename: async () => ({ remoteRev: 1 }),
            trashMove: async () => ({ remoteRev: 1 }),
        };
        const result = await runDesktopSyncLoop(client, executor);
        expect(result.stopped).toBe('offline');
        expect(result.failed).toBe(1);
        // The second op was never pulled: the loop stopped after the wait.
        expect(api.nextOpQueue).toHaveLength(2);
        const fail = api.calls.find((c) => c.cmd === 'sync_fail_op');
        expect(fail?.args?.error).toContain('FLOOD_WAIT_60');
    });

    it('reports the bridge going offline mid-loop as stopped, not as a crash', async () => {
        const api = new FakeTauriApi();
        api.failNext['sync_next_op'] = new Error('JS bridge is offline');
        const client = new DesktopSyncClient({ api });
        const executor: SyncTransferExecutor = {
            upload: async () => ({ remoteRev: 1, contentHash: 'x' }),
            download: async () => ({ contentHash: 'x' }),
            delete: async () => ({ remoteRev: 1 }),
            rename: async () => ({ remoteRev: 1 }),
            trashMove: async () => ({ remoteRev: 1 }),
        };
        const result = await runDesktopSyncLoop(client, executor);
        expect(result).toEqual({ completed: 0, failed: 0, stopped: 'offline' });
    });
});
