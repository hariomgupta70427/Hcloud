/**
 * Desktop sync driver — the piece that turns the engine + executor into
 * folder sync.
 *
 * The Rust engine watches ~/HCloud and holds the durable op queue; the
 * executor (`desktopSyncExecutor.ts`) moves the bytes. This driver owns
 * the loop between them, and only it runs inside the Tauri shell:
 *
 *   1. `start()` — no-op in a plain browser; in the shell it starts the
 *      engine client (listeners first, then bridge hello, then
 *      `sync_start`), reads the sync root, builds the executor, and runs
 *      the first convergence + drain;
 *   2. `convergeRemote()` — diffs the channel index against the engine's
 *      state DB after every scan: a remote file with no local row, or
 *      whose content root moved, gets a download op; a local row with no
 *      remote entry gets a remote delete — but ONLY when the local file
 *      is byte-identical to its row (size + mtime), and never when a
 *      live op already owns the file. Both sides edited from the same
 *      base, or a changed local file facing a remote delete, is a
 *      conflict — never a download that overwrites, never a silent
 *      delete. Remote files under a watched folder's remote subtree
 *      are skipped entirely: the watched folder owns the upload
 *      direction, and downloading them into ~/HCloud would dual-home
 *      the file;
 *   3. `drainOnce()` — converge, then pull ops one at a time through
 *      `runDesktopSyncLoop` (maxOps=1 per pull, so a pause takes effect
 *      between ops instead of after a whole queue);
 *   4. a 60 s timer + transfer-request events keep it draining while
 *      the app is open; `pause()` stops the watcher (the queue is
 *      preserved), `resume()` restarts it, `syncNow()` rescans +
 *      converges + drains on demand.
 *
 * The driver never invents a "synced" state: an engine that failed to
 * open at startup is reported as `openError`, and a drain failure is
 * reported as `lastError` — the Account page shows the real reason.
 * Remotely-trashed files are treated as gone by the diff, but the
 * local copy is left on disk (a v1 gap — the driver never deletes a
 * local file it did not verify unchanged; see `convergeRemote`).
 */

import {
    DesktopSyncClient,
    isTauriShell,
    runDesktopSyncLoop,
    type SyncConflict,
    type SyncEngineClient,
    type SyncHandlers,
    type SyncStatus,
    type SyncTransferExecutor,
    type WatchedFolder,
} from '@/lib/desktopSync';
import {
    absoluteSyncPath,
    buildIndexPathMap,
    createDesktopSyncExecutorDeps,
    defaultDesktopLocalIo,
    DesktopSyncExecutor,
    placeholderFileIdKey,
    relativeSyncPath,
    remoteFolderPath,
    remoteRevStamp,
    type DesktopLocalIo,
    type SyncIndex,
} from '@/lib/desktopSyncExecutor';
import { getFileIndex } from '@/index/index';

export type { SyncEngineClient } from '@/lib/desktopSync';

export interface DesktopSyncState {
    /** False outside the Tauri shell — sync does not exist there. */
    available: boolean;
    /** The engine is open and the watcher is running. */
    running: boolean;
    paused: boolean;
    root: string;
    pendingOps: number;
    openConflicts: number;
    floodWaitRemainingSecs: number;
    bridgeOnline: boolean;
    lastConvergedAt: string | null;
    lastError: string | null;
    /** The engine failed to open at startup (the stored open error). */
    openError: string | null;
    /** User-chosen folders the engine watches, with their remote folder ids. */
    watchedFolders: WatchedFolder[];
}

export interface ConvergeSummary {
    downloadsEnqueued: number;
    deletesApplied: number;
    conflictsRecorded: number;
    skipped: number;
}

export type RunLoopResult = { completed: number; failed: number; stopped: 'empty' | 'offline' | 'max_ops' };

export interface DesktopSyncDriverDeps {
    createClient(): SyncEngineClient;
    createExecutor(client: SyncEngineClient, root: string): SyncTransferExecutor;
    getIndex(): Promise<SyncIndex>;
    localIo: DesktopLocalIo;
    runLoop?: (
        client: SyncEngineClient,
        executor: SyncTransferExecutor,
        opts?: { maxOps?: number },
    ) => Promise<RunLoopResult>;
    convergenceIntervalMs?: number;
    log(line: string): void;
}

export const DEFAULT_CONVERGENCE_INTERVAL_MS = 60_000;

function emptyState(): DesktopSyncState {
    return {
        available: false,
        running: false,
        paused: false,
        root: '',
        pendingOps: 0,
        openConflicts: 0,
        floodWaitRemainingSecs: 0,
        bridgeOnline: false,
        lastConvergedAt: null,
        lastError: null,
        openError: null,
        watchedFolders: [],
    };
}

function emptySummary(): ConvergeSummary {
    return { downloadsEnqueued: 0, deletesApplied: 0, conflictsRecorded: 0, skipped: 0 };
}

/**
 * A status count that must always render: a bridge returning
 * undefined/null/NaN for a count becomes 0, never undefined — 29 Nov 2026
 * the Account card showed a bare "operations" with no number while the
 * engine was down, and React renders `{undefined}` as nothing.
 */
function finiteCount(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export class DesktopSyncDriver {
    private readonly deps: DesktopSyncDriverDeps;
    private readonly intervalMs: number;
    private client: SyncEngineClient | null = null;
    private executor: SyncTransferExecutor | null = null;
    private state: DesktopSyncState = emptyState();
    private listeners: Array<(state: DesktopSyncState) => void> = [];
    private timer: ReturnType<typeof setInterval> | null = null;
    private started = false;
    private draining = false;

    constructor(deps: DesktopSyncDriverDeps) {
        this.deps = deps;
        this.intervalMs = deps.convergenceIntervalMs ?? DEFAULT_CONVERGENCE_INTERVAL_MS;
    }

    getState(): DesktopSyncState {
        return { ...this.state };
    }

    subscribe(listener: (state: DesktopSyncState) => void): () => void {
        this.listeners.push(listener);
        return () => {
            this.listeners = this.listeners.filter((l) => l !== listener);
        };
    }

    private notify(): void {
        const snapshot = this.getState();
        for (const listener of this.listeners) listener(snapshot);
    }

    private setState(patch: Partial<DesktopSyncState>): void {
        this.state = { ...this.state, ...patch };
        this.notify();
    }

    async start(): Promise<void> {
        if (this.started) return;
        if (!isTauriShell()) {
            this.setState({ available: false, running: false });
            return;
        }
        this.setState({ available: true });
        try {
            const client = this.deps.createClient();
            this.client = client;
            const handlers: SyncHandlers = {
                onStatus: (status: SyncStatus) => {
                    this.setState({
                        running: status.running,
                        root: status.root,
                        pendingOps: finiteCount(status.pending_ops),
                        openConflicts: finiteCount(status.open_conflicts),
                        floodWaitRemainingSecs: finiteCount(status.flood_wait_remaining_secs),
                        bridgeOnline: status.js_bridge_online,
                        watchedFolders: status.watched_folders ?? [],
                    });
                    this.executor?.setWatchedFolders?.(status.watched_folders ?? []);
                },
                onTransferRequest: () => {
                    void this.drainOnce();
                },
            };
            await client.start(handlers);
            const status = await client.status();
            this.executor = this.deps.createExecutor(client, status.root);
            this.executor.setWatchedFolders?.(status.watched_folders ?? []);
            this.started = true;
            this.setState({
                running: true,
                root: status.root,
                pendingOps: finiteCount(status.pending_ops),
                openConflicts: finiteCount(status.open_conflicts),
                floodWaitRemainingSecs: finiteCount(status.flood_wait_remaining_secs),
                bridgeOnline: status.js_bridge_online,
                watchedFolders: status.watched_folders ?? [],
                // A good open clears a stale reason from an earlier failed
                // one — the card shows openError whenever it is set.
                openError: null,
            });
            await this.drainOnce();
            this.timer = setInterval(() => {
                void this.drainOnce();
            }, this.intervalMs);
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            this.deps.log(`desktop sync failed to start: ${message}`);
            this.setState({ running: false, openError: message });
        }
    }

    async stop(): Promise<void> {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
        if (this.client && this.started) {
            try {
                await this.client.stop();
            } catch {
                // Stopping is best-effort; the shell is going away anyway.
            }
        }
        this.started = false;
        this.client = null;
        this.executor = null;
        this.setState({ running: false });
    }

    async pause(): Promise<void> {
        if (!this.started || !this.client) return;
        this.setState({ paused: true });
        await this.client.stop();
        this.setState({ running: false });
    }

    async resume(): Promise<void> {
        if (!this.started || !this.client) return;
        try {
            await this.client.restart();
        } catch (err) {
            // The Account page calls this as `void onResume()`, so a throw
            // here is an unhandled rejection — and the switch would already
            // have flipped to "Syncing". Record the reason in state and
            // stay paused instead; the card shows openError.
            const message = err instanceof Error ? err.message : String(err);
            this.deps.log(`desktop sync failed to restart: ${message}`);
            this.setState({ openError: message });
            return;
        }
        this.setState({ paused: false, running: true, openError: null });
        await this.drainOnce();
    }

    /** Rescan the folder, converge the channel, and drain the queue — the "Sync now" action. */
    async syncNow(): Promise<ConvergeSummary> {
        if (!this.started || !this.client) return emptySummary();
        await this.client.syncNow();
        const summary = await this.convergeRemote();
        await this.drainOnce();
        return summary;
    }

    async listConflicts(): Promise<SyncConflict[]> {
        if (!this.client) return [];
        return this.client.listConflicts();
    }

    async resolveConflict(
        conflictId: number,
        resolution: 'keep_both' | 'keep_local' | 'keep_remote',
    ): Promise<number[]> {
        if (!this.client) return [];
        return this.client.resolveConflict(conflictId, resolution);
    }

    /** Register a watched folder through the engine client, then refresh
     * state (watched list + the executor's copy). */
    async registerWatchedFolder(path: string, remoteFolderId: string): Promise<void> {
        if (!this.client) throw new Error('desktop sync is not started');
        await this.client.registerWatchedFolder(path, remoteFolderId);
        await this.refreshStatus();
    }

    /** Stop watching a folder, then refresh state. */
    async unregisterWatchedFolder(path: string): Promise<void> {
        if (!this.client) throw new Error('desktop sync is not started');
        await this.client.unregisterWatchedFolder(path);
        await this.refreshStatus();
    }

    /** Native folder picker; null when the user cancels. */
    async pickFolder(): Promise<string | null> {
        if (!this.client) throw new Error('desktop sync is not started');
        return this.client.pickFolder();
    }

    async drainOnce(): Promise<void> {
        if (this.draining || !this.started || !this.client || !this.executor || this.state.paused) return;
        this.draining = true;
        try {
            await this.convergeRemote();
            const runLoop = this.deps.runLoop ?? runDesktopSyncLoop;
            while (!this.state.paused) {
                const result = await runLoop(this.client, this.executor, { maxOps: 1 });
                if (result.stopped !== 'max_ops') break;
            }
            await this.refreshStatus();
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            this.deps.log(`desktop sync drain failed: ${message}`);
            this.setState({ lastError: message });
        } finally {
            this.draining = false;
        }
    }

    /**
     * Diff the channel index against the engine's state DB and enqueue
     * the remote side of the convergence. The engine's own scan +
     * watcher already enqueue the local side (new/edited/deleted local
     * files); this method is the mirror half.
     *
     * Rules (each pinned by a test in `desktopSyncDriver.test.ts`):
     *
     *   * a remote file with no local row, or whose content root moved,
     *     gets a download op — unless a live op already owns the path;
     *   * both sides edited from the same base (a live upload op for a
     *     path whose remote root moved) is a conflict, never a download;
     *   * a local row with no remote entry gets a remote delete ONLY
     *     when the file on disk is unchanged since its row (size +
     *     mtime) — a changed file is a conflict, never a silent delete;
     *   * an entry still uploading is not a remote fact yet — skipped;
     *   * a remotely-trashed file is treated as gone, but the local copy
     *     is left on disk (v1 gap, documented in the module header).
     */
    async convergeRemote(): Promise<ConvergeSummary> {
        const summary = emptySummary();
        if (!this.client || !this.executor || !this.state.root) return summary;
        const index = await this.deps.getIndex();
        const [entries, rows, pending] = await Promise.all([
            index.listAll(),
            this.client.listFiles(),
            this.client.listPendingOps(),
        ]);
        const rowsByPath = new Map(rows.map((r) => [r.path, r]));
        const livePaths = new Set(pending.map((o) => o.path));
        const liveUploadPaths = new Set(pending.filter((o) => o.kind === 'upload').map((o) => o.path));
        const byPath = buildIndexPathMap(entries);
        // Remote subtrees owned by watched folders: the watched folder
        // uploads into them, so convergence must never download them into
        // ~/HCloud as well (dual-homing). A watched folder deleted
        // remotely resolves to no prefix and simply stops skipping.
        const watchedPrefixes = (this.state.watchedFolders ?? [])
            .map((w) => remoteFolderPath(entries, w.remote_folder_id))
            .filter((prefix): prefix is string => prefix !== null);

        for (const [rel, entry] of byPath) {
            if (entry.kind !== 'file' || entry.status !== 'complete' || !entry.manifest || !entry.manifest.contentRoot) {
                summary.skipped++;
                continue;
            }
            if (watchedPrefixes.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`))) {
                summary.skipped++;
                continue;
            }
            const absPath = absoluteSyncPath(this.state.root, rel);
            const row = rowsByPath.get(absPath);
            if (!row) {
                if (livePaths.has(absPath)) {
                    summary.skipped++;
                    continue;
                }
                await this.client.enqueueRemoteOp({
                    fileId: placeholderFileIdKey(entry.manifest.id),
                    kind: 'download',
                    path: absPath,
                    totalBytes: entry.manifest.size,
                    baseRev: null,
                });
                summary.downloadsEnqueued++;
                continue;
            }
            if (row.hash !== entry.manifest.contentRoot) {
                if (liveUploadPaths.has(absPath)) {
                    await this.client.reportConflict({
                        fileId: row.file_id,
                        localPath: absPath,
                        remotePath: rel,
                        baseRev: row.remote_rev ?? null,
                        remoteRev: remoteRevStamp(entry.updatedAt),
                    });
                    summary.conflictsRecorded++;
                } else if (livePaths.has(absPath)) {
                    summary.skipped++;
                } else {
                    await this.client.enqueueRemoteOp({
                        fileId: placeholderFileIdKey(entry.manifest.id),
                        kind: 'download',
                        path: absPath,
                        totalBytes: entry.manifest.size,
                        baseRev: row.remote_rev ?? null,
                    });
                    summary.downloadsEnqueued++;
                }
            }
        }

        const remotePaths = new Set(byPath.keys());
        for (const row of rows) {
            let rel: string;
            try {
                rel = relativeSyncPath(this.state.root, row.path);
            } catch {
                summary.skipped++;
                continue;
            }
            if (remotePaths.has(rel)) continue;
            if (livePaths.has(row.path)) {
                summary.skipped++;
                continue;
            }
            let stat: { size: number; mtime_ns: number } | null = null;
            try {
                stat = await this.deps.localIo.stat(rel);
            } catch {
                stat = null;
            }
            if (stat && (stat.size !== row.size || stat.mtime_ns !== row.mtime_ns)) {
                await this.client.reportConflict({
                    fileId: row.file_id,
                    localPath: row.path,
                    remotePath: null,
                    baseRev: row.remote_rev ?? null,
                    remoteRev: null,
                });
                summary.conflictsRecorded++;
                continue;
            }
            await this.deps.localIo.applyRemoteDelete(rel);
            summary.deletesApplied++;
        }

        this.setState({ lastConvergedAt: new Date().toISOString() });
        return summary;
    }

    private async refreshStatus(): Promise<void> {
        if (!this.client) return;
        try {
            const status = await this.client.status();
            this.setState({
                running: status.running,
                root: status.root,
                pendingOps: finiteCount(status.pending_ops),
                openConflicts: finiteCount(status.open_conflicts),
                floodWaitRemainingSecs: finiteCount(status.flood_wait_remaining_secs),
                bridgeOnline: status.js_bridge_online,
                watchedFolders: status.watched_folders ?? [],
            });
            this.executor?.setWatchedFolders?.(status.watched_folders ?? []);
        } catch {
            // A status read failing mid-drain is not a sync failure — the
            // next timer tick retries it.
        }
    }
}

function defaultDriverDeps(): DesktopSyncDriverDeps {
    return {
        createClient: () => new DesktopSyncClient(),
        createExecutor: (client, root) => new DesktopSyncExecutor(root, createDesktopSyncExecutorDeps(client)),
        getIndex: () => getFileIndex(),
        localIo: defaultDesktopLocalIo(),
        convergenceIntervalMs: DEFAULT_CONVERGENCE_INTERVAL_MS,
        log: (line) => console.debug('[hcloud-sync]', line),
    };
}

let singleton: DesktopSyncDriver | null = null;

/** The app-wide driver. Constructed with production deps; `start()` is a no-op off-shell. */
export function getDesktopSyncDriver(): DesktopSyncDriver {
    if (!singleton) singleton = new DesktopSyncDriver(defaultDriverDeps());
    return singleton;
}

/** Test seam: drop the singleton so the next `getDesktopSyncDriver()` builds a fresh driver. */
export function resetDesktopSyncDriverForTests(): void {
    singleton = null;
}

/** Start the app-wide driver (Tauri shell only). Safe to call from a page effect. */
export async function startDesktopSyncDriver(log: (line: string) => void = console.debug): Promise<DesktopSyncDriver> {
    const driver = getDesktopSyncDriver();
    try {
        await driver.start();
    } catch (err) {
        log(`desktop sync driver failed to start: ${err instanceof Error ? err.message : String(err)}`);
    }
    return driver;
}
