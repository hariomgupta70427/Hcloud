/**
 * Desktop sync bridge — the typed TS client over the Rust sync engine
 * (Track C, Phase 3; `src-tauri/src/sync/`).
 *
 * The engine lives in Rust; Telegram lives in JS (mtcute-in-JS, RESEARCH
 * §2.7 option (a)). This bridge is the seam between them:
 *
 *   1. it calls the `sync_*` Tauri commands (`sync_start`, `sync_next_op`,
 *      `sync_report_progress`, `sync_complete_op`, …);
 *   2. it listens to the engine's events (`hcloud-sync-progress`,
 *      `hcloud-sync-conflict`, `hcloud-sync-status`,
 *      `hcloud-sync-transfer-request`);
 *   3. it drives transfers through a caller-supplied
 *      {@link SyncTransferExecutor} — the app's existing mtcute
 *      upload/download paths — and reports each acknowledged 512 KiB part
 *      back to Rust, so a killed app resumes from the last durable part.
 *
 * Transport: the bridge talks to `window.__TAURI_INTERNALS__` directly —
 * the same signal `src/lib/mtprotoPort.ts` uses to detect a native shell
 * (`__TAURI_INTERNALS__ !== undefined`; no new detector invented here).
 * `invoke` is the raw primitive (`__TAURI_INTERNALS__.invoke`, exactly as
 * `@tauri-apps/api@2.12.5`'s `core.js` implements it); event listening
 * replays that package's `event.js` `listen` over the same primitive
 * (`plugin:event|listen` + `transformCallback`). No new npm dependency is
 * added by this file: once Track A adds `@tauri-apps/api` to
 * `package.json`, the `defaultTauriApi` transport below can be swapped for
 * it in ~10 lines — the bridge only depends on the small
 * {@link DesktopTauriApi} interface, so the swap touches nothing else.
 *
 * Mapping to the app's existing file-index operations:
 *
 *   * A download that completes is inserted into the file index by the
 *     executor through the existing `TelegramFileIndex` / oplog path
 *     (`src/index/telegramFileIndex.ts`, `src/index/oplog.ts`) — the same
 *     `IndexOp` the web upload flow produces. The bridge never posts oplog
 *     ops itself and never mutates the index directly.
 *   * An upload that completes goes through the executor's normal upload
 *     flow (manifest + index op), exactly as the web app does it.
 *   * Renames / deletes / conflicts arrive as engine decisions; the
 *     executor applies them through the same oplog ops the web app uses.
 *   * SYNC IS REAL (Windows sync track, 29 Nov 2026): the
 *     `SyncTransferExecutor` implementation lives in
 *     `src/lib/desktopSyncExecutor.ts`, the driver in
 *     `src/lib/desktopSyncDriver.ts`, and the shell opens the engine at
 *     startup (`src-tauri/src/main.rs`). The viewer/player-only note
 *     applied to the Phase 3 delivery and no longer holds for the
 *     Windows build.
 *
 * DOCUMENTED GAP: there is no direct `TelegramFileIndex` call from this
 *     file. The executor owns the index update, because only the code that
 *     performed the Telegram write knows the revision and the manifest.
 *
 * S2–S3 lesson 8 (Tauri events are not queued): `start()` awaits every
 * `listen()` call BEFORE invoking any command that can emit. A bridge that
 * starts without listening loses the first events.
 *
 * Nothing in this file touches `src/index/`, the session/auth core, the
 * landing page, or the viewer. It is new files only
 * (`src/lib/desktopSync.ts` + `src/test/desktopSync.test.ts`).
 */

export type SyncOpKind = 'upload' | 'download' | 'delete' | 'rename' | 'trash_move';

export interface SyncOp {
    id: number;
    file_id: string;
    kind: SyncOpKind;
    path: string;
    new_path?: string | null;
    batch_id?: string | null;
    status: 'pending' | 'in_progress' | 'done' | 'failed' | 'flood_wait';
    durable_bytes: number;
    total_bytes: number;
    base_rev?: number | null;
    error?: string | null;
    flood_wait_until_ms?: number | null;
}

/** A user-chosen folder the engine watches, as the Rust `WatchedFolder`
 * serde shape (`src-tauri/src/sync/state.rs`). Field names must match
 * exactly, or the driver silently sees no watched folders. */
export interface WatchedFolder {
    path: string;
    remote_folder_id: string;
    added_at_ms: number;
}

export interface SyncStatus {
    running: boolean;
    root: string;
    pending_ops: number;
    open_conflicts: number;
    flood_wait_remaining_secs: number;
    js_bridge_online: boolean;
    device_name: string;
    watched_folders: WatchedFolder[];
}

export interface SyncConflict {
    id: number;
    file_id: string;
    local_path: string;
    remote_path?: string | null;
    base_rev?: number | null;
    remote_rev?: number | null;
    status: string;
}

/**
 * One row of the Rust state DB (`src-tauri/src/sync/state.rs`, `FileRow`),
 * as the `sync_list_files` command serialises it. The driver diffs the
 * channel index against these rows; the field names must match the Rust
 * serde shape exactly, or the diff silently sees nothing.
 */
export interface EngineFileRow {
    file_id: string;
    path: string;
    parent_id: string | null;
    size: number;
    mtime_ns: number;
    /** Flat SHA-256; null until a transfer (or hash pass) recorded one. */
    hash: string | null;
    remote_rev: number | null;
    state: string;
    updated_at_ms: number;
}

export interface SyncProgressEvent {
    op_id: number;
    file_id: string;
    path: string;
    durable_bytes: number;
    total_bytes: number;
    batch_id?: string | null;
}

export interface SyncConflictEvent {
    conflict_id: number;
    file_id: string;
    local_path: string;
    remote_path?: string | null;
    base_rev?: number | null;
    remote_rev?: number | null;
}

export interface SyncTransferRequestEvent {
    op_id: number;
    kind: string;
    path: string;
}

export interface ScanDiff {
    scanned: number;
    added: number;
    modified: number;
    deleted: number;
    unchanged: number;
    enqueued: number;
}

export interface BatchReceipt {
    batch_id: string;
    op_ids: number[];
    skipped: string[];
}

export interface SyncHandlers {
    onProgress?: (event: SyncProgressEvent) => void;
    onConflict?: (event: SyncConflictEvent) => void;
    onStatus?: (status: SyncStatus) => void;
    onTransferRequest?: (event: SyncTransferRequestEvent) => void;
}

/** One event name per engine event (must match `src-tauri/src/sync/commands.rs`). */
export const SYNC_EVENTS = {
    status: 'hcloud-sync-status',
    progress: 'hcloud-sync-progress',
    conflict: 'hcloud-sync-conflict',
    transferRequest: 'hcloud-sync-transfer-request',
} as const;

/** Thrown when the page is not running inside the Tauri shell. */
export class DesktopSyncUnavailableError extends Error {
    constructor(message?: string) {
        super(
            message ??
                'Desktop sync is only available inside the HCloud desktop app (Tauri shell). ' +
                    'This page is running in a plain browser.',
        );
        this.name = 'DesktopSyncUnavailableError';
    }
}

/** Thrown when the Rust engine refuses work because the bridge is offline. */
export class JsBridgeOfflineError extends Error {
    constructor(message?: string) {
        super(
            message ??
                'The desktop sync engine is unreachable: the JS bridge has not announced ' +
                    'itself. No transfer is attempted and nothing is reported synced.',
        );
        this.name = 'JsBridgeOfflineError';
    }
}

type TauriInternals = {
    invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
    transformCallback: (
        callback: (payload: unknown) => void,
        once?: boolean,
    ) => number;
};

type TauriEventPluginInternals = {
    unregisterListener: (event: string, eventId: number) => void;
};

function readInternals(): TauriInternals | null {
    const w = globalThis as unknown as { __TAURI_INTERNALS__?: TauriInternals };
    return w.__TAURI_INTERNALS__ ?? null;
}

function readEventPluginInternals(): TauriEventPluginInternals | null {
    const w = globalThis as unknown as {
        __TAURI_EVENT_PLUGIN_INTERNALS__?: TauriEventPluginInternals;
    };
    return w.__TAURI_EVENT_PLUGIN_INTERNALS__ ?? null;
}

/**
 * Is this page running inside the Tauri shell? Same signal as
 * `src/lib/mtprotoPort.ts` (`isSingleWindowShell`): Tauri v2 sets
 * `window.__TAURI_INTERNALS__`. Guarded so a plain browser never takes
 * this path — and so a Capacitor shell (which sets `window.Capacitor`,
 * not this) is not mistaken for Tauri.
 */
export function isTauriShell(): boolean {
    return readInternals() !== null;
}

/** Minimal transport the bridge needs. Inject a fake in tests. */
export interface DesktopTauriApi {
    invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
    listen<T>(
        event: string,
        handler: (event: { payload: T }) => void,
    ): Promise<() => void | Promise<void>>;
}

/**
 * Default transport over the raw `__TAURI_INTERNALS__` primitive.
 * `listen` replays `@tauri-apps/api@2.12.5` `event.js` exactly:
 * `invoke('plugin:event|listen', { event, target: { kind: 'Any' },
 * handler: transformCallback(handler) })`, and unlisten goes through
 * `__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener` +
 * `invoke('plugin:event|unlisten', …)`.
 */
export function defaultTauriApi(): DesktopTauriApi {
    const internals = readInternals();
    if (!internals) throw new DesktopSyncUnavailableError();
    return {
        async invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
            return (await internals.invoke(cmd, args ?? {})) as T;
        },
        async listen<T>(
            event: string,
            handler: (event: { payload: T }) => void,
        ): Promise<() => void | Promise<void>> {
            const eventId = (await internals.invoke('plugin:event|listen', {
                event,
                target: { kind: 'Any' },
                handler: internals.transformCallback((payload: unknown) => {
                    handler({ payload: payload as T });
                }),
            })) as number;
            return async () => {
                readEventPluginInternals()?.unregisterListener(event, eventId);
                await internals.invoke('plugin:event|unlisten', { event, eventId });
            };
        },
    };
}

export interface DesktopSyncClientOptions {
    /** Override the transport (tests inject a fake; production uses the default). */
    api?: DesktopTauriApi;
    handlers?: SyncHandlers;
}

/**
 * The engine surface the driver and the sync loop need. `DesktopSyncClient`
 * is the real implementation; tests inject a fake with the same shape, so
 * the driver never depends on the Tauri transport directly.
 */
/**
 * A conflict to record, in the client's camelCase shape. The client maps
 * it to the Rust command's snake_case args on invoke (Tauri maps
 * camelCase JS args to snake_case Rust params — the proven Range seam
 * invokes `hcloud_range_chunk` with `requestId` against `request_id`).
 * The executor's deps use this type too, so the two never drift apart
 * again (the executor once typed it as `Omit<SyncConflict, 'id' |
 * 'status'>` — snake_case — while calling it with camelCase).
 */
export interface SyncConflictInput {
    fileId: string;
    localPath: string;
    remotePath?: string | null;
    baseRev?: number | null;
    remoteRev?: number | null;
}

export interface SyncEngineClient {
    start(handlers?: SyncHandlers): Promise<ScanDiff>;
    stop(): Promise<SyncStatus>;
    /** Restart watcher + scan after a pause, without re-listening. */
    restart(): Promise<ScanDiff>;
    status(): Promise<SyncStatus>;
    syncNow(): Promise<ScanDiff>;
    listFiles(): Promise<EngineFileRow[]>;
    listPendingOps(): Promise<SyncOp[]>;
    nextOp(): Promise<SyncOp | null>;
    reportProgress(opId: number, durableBytes: number): Promise<SyncOp>;
    completeOp(
        opId: number,
        opts?: { remoteRev?: number; contentHash?: string; downloadedFileId?: string },
    ): Promise<SyncOp>;
    failOp(opId: number, error: string): Promise<SyncOp>;
    enqueueRemoteOp(op: {
        fileId: string;
        kind: SyncOpKind;
        path: string;
        newPath?: string | null;
        totalBytes: number;
        baseRev?: number | null;
    }): Promise<number>;
    reportConflict(conflict: SyncConflictInput): Promise<number>;
    listConflicts(): Promise<SyncConflict[]>;
    resolveConflict(
        conflictId: number,
        resolution: 'keep_both' | 'keep_local' | 'keep_remote',
    ): Promise<number[]>;
    /** Register a user-chosen folder as watched (uploads into `remoteFolderId`). */
    registerWatchedFolder(path: string, remoteFolderId: string): Promise<SyncStatus>;
    /** Stop watching a folder. Its remote files stay in HCloud. */
    unregisterWatchedFolder(path: string): Promise<SyncStatus>;
    /** Native folder picker; null when the user cancels. Desktop only. */
    pickFolder(): Promise<string | null>;
}

/**
 * Typed client over the Rust sync engine.
 *
 * Lifecycle: `new DesktopSyncClient()` → `await client.start(handlers)` →
 * drive with `nextOp()` / `reportProgress()` / `completeOp()` / `failOp()`,
 * or hand the client to {@link runDesktopSyncLoop} with an executor.
 * `disconnect()` unlistens everything.
 *
 * `start()` awaits all four `listen()` calls before the first `invoke`
 * that can emit — Tauri events are not queued (S2–S3 §4 lesson 8).
 */
export class DesktopSyncClient implements SyncEngineClient {
    private readonly api: DesktopTauriApi;
    private unlistens: Array<() => void | Promise<void>> = [];
    private handlers: SyncHandlers = {};
    private started = false;

    constructor(options: DesktopSyncClientOptions = {}) {
        this.api = options.api ?? defaultTauriApi();
        this.handlers = options.handlers ?? {};
    }

    /** Are engine events available on this transport? */
    get eventsAvailable(): boolean {
        return readEventPluginInternals() !== null;
    }

    async start(handlers: SyncHandlers = {}): Promise<ScanDiff> {
        this.handlers = { ...this.handlers, ...handlers };
        // Listeners FIRST — anything emitted before these resolve is lost.
        this.unlistens.push(
            await this.api.listen<SyncStatus>(SYNC_EVENTS.status, ({ payload }) =>
                this.handlers.onStatus?.(payload),
            ),
            await this.api.listen<SyncProgressEvent>(SYNC_EVENTS.progress, ({ payload }) =>
                this.handlers.onProgress?.(payload),
            ),
            await this.api.listen<SyncConflictEvent>(SYNC_EVENTS.conflict, ({ payload }) =>
                this.handlers.onConflict?.(payload),
            ),
            await this.api.listen<SyncTransferRequestEvent>(
                SYNC_EVENTS.transferRequest,
                ({ payload }) => this.handlers.onTransferRequest?.(payload),
            ),
        );
        this.started = true;
        // Announce the bridge so the engine hands out work, then start the
        // watcher + startup scan.
        await this.api.invoke('sync_bridge_hello', {});
        return this.api.invoke<ScanDiff>('sync_start', {});
    }

    async disconnect(): Promise<void> {
        for (const unlisten of this.unlistens.splice(0)) {
            await unlisten();
        }
        this.started = false;
    }

    get isStarted(): boolean {
        return this.started;
    }

    async status(): Promise<SyncStatus> {
        return this.invokeGuarded<SyncStatus>('sync_status', {});
    }

    async stop(): Promise<SyncStatus> {
        return this.invokeGuarded<SyncStatus>('sync_stop', {});
    }

    /**
     * Restart the watcher + startup scan after a pause, without
     * re-listening (the listeners from `start()` are still attached) and
     * without re-announcing the bridge (the engine keeps
     * `js_bridge_online` across a stop). `sync_start` is idempotent in
     * the engine: it re-runs the full scan and restarts the watcher.
     */
    async restart(): Promise<ScanDiff> {
        return this.invokeGuarded<ScanDiff>('sync_start', {});
    }

    async syncNow(): Promise<ScanDiff> {
        return this.invokeGuarded<ScanDiff>('sync_now', {});
    }

    /** Every row of the state DB, for the driver's channel-vs-local diff. */
    async listFiles(): Promise<EngineFileRow[]> {
        return this.invokeGuarded<EngineFileRow[]>('sync_list_files', {});
    }

    /** Ops the engine currently holds, for live-op guards in the driver. */
    async listPendingOps(): Promise<SyncOp[]> {
        return this.invokeGuarded<SyncOp[]>('sync_list_pending_ops', {});
    }

    async setRoot(root: string): Promise<SyncStatus> {
        return this.invokeGuarded<SyncStatus>('sync_set_root', { root });
    }

    /** Register a user-chosen folder as watched: new/changed files under
     * it upload automatically into `remoteFolderId` (the folder it was
     * uploaded into). The engine restarts its watcher over the new set
     * of roots; files already uploaded are not re-uploaded. */
    async registerWatchedFolder(path: string, remoteFolderId: string): Promise<SyncStatus> {
        return this.invokeGuarded<SyncStatus>('sync_register_watched_folder', {
            path,
            remote_folder_id: remoteFolderId,
        });
    }

    /** Stop watching a folder. Its remote files stay in HCloud. */
    async unregisterWatchedFolder(path: string): Promise<SyncStatus> {
        return this.invokeGuarded<SyncStatus>('sync_unregister_watched_folder', { path });
    }

    /** The watched folders (path + remote folder id). */
    async listWatchedFolders(): Promise<WatchedFolder[]> {
        return this.invokeGuarded<WatchedFolder[]>('sync_list_watched_folders', {});
    }

    /** Open the native folder picker and return the chosen absolute path,
     * or null when the user cancels. Desktop only. */
    async pickFolder(): Promise<string | null> {
        return this.invokeGuarded<string | null>('sync_pick_folder', {});
    }

    async nextOp(): Promise<SyncOp | null> {
        return this.invokeGuarded<SyncOp | null>('sync_next_op', {});
    }

    async reportProgress(opId: number, durableBytes: number): Promise<SyncOp> {
        return this.invokeGuarded<SyncOp>('sync_report_progress', {
            opId,
            durableBytes,
        });
    }

    async completeOp(
        opId: number,
        opts: { remoteRev?: number; contentHash?: string; downloadedFileId?: string } = {},
    ): Promise<SyncOp> {
        return this.invokeGuarded<SyncOp>('sync_complete_op', {
            opId,
            remoteRev: opts.remoteRev ?? null,
            contentHash: opts.contentHash ?? null,
            downloadedFileId: opts.downloadedFileId ?? null,
        });
    }

    async failOp(opId: number, error: string): Promise<SyncOp> {
        return this.invokeGuarded<SyncOp>('sync_fail_op', { opId, error });
    }

    /** Bulk enqueue: a folder drop / multi-select as one durable batch. */
    async enqueueBatch(files: Array<{ path: string; size: number }>): Promise<BatchReceipt> {
        return this.invokeGuarded<BatchReceipt>('sync_enqueue_batch', { files });
    }

    /** Enqueue a remote change, in channel-message (oplog) order. */
    async enqueueRemoteOp(op: {
        fileId: string;
        kind: SyncOpKind;
        path: string;
        newPath?: string | null;
        totalBytes: number;
        baseRev?: number | null;
    }): Promise<number> {
        return this.invokeGuarded<number>('sync_enqueue_remote_op', {
            fileId: op.fileId,
            kind: op.kind,
            path: op.path,
            newPath: op.newPath ?? null,
            totalBytes: op.totalBytes,
            baseRev: op.baseRev ?? null,
        });
    }

    async reportConflict(conflict: SyncConflictInput): Promise<number> {
        return this.invokeGuarded<number>('sync_report_conflict', {
            fileId: conflict.fileId,
            localPath: conflict.localPath,
            remotePath: conflict.remotePath ?? null,
            baseRev: conflict.baseRev ?? null,
            remoteRev: conflict.remoteRev ?? null,
        });
    }

    async listConflicts(): Promise<SyncConflict[]> {
        return this.invokeGuarded<SyncConflict[]>('sync_list_conflicts', {});
    }

    async resolveConflict(
        conflictId: number,
        resolution: 'keep_both' | 'keep_local' | 'keep_remote',
    ): Promise<number[]> {
        return this.invokeGuarded<number[]>('sync_resolve_conflict', {
            conflictId,
            resolution,
        });
    }

    async setFolderEnabled(path: string, enabled: boolean): Promise<void> {
        await this.invokeGuarded<void>('sync_set_folder_enabled', { path, enabled });
    }

    async listSelectiveSync(): Promise<Array<[string, boolean]>> {
        return this.invokeGuarded<Array<[string, boolean]>>('sync_list_selective_sync', {});
    }

    /**
     * Token-bucket check for one protocol part. The executor calls this
     * before sending a part; when `allowed` is false it waits `waitMs`.
     */
    async takeBandwidth(bytesPerSec: number, bytes: number): Promise<[boolean, number]> {
        return this.invokeGuarded<[boolean, number]>('sync_take_bandwidth', {
            bytesPerSec,
            bytes,
        });
    }

    /**
     * Every invoke goes through here so a refused / failed call is never
     * mistaken for success: a bridge that cannot reach the engine reports
     * the failure honestly (`JsBridgeOfflineError`) instead of letting the
     * caller believe a file synced.
     */
    private async invokeGuarded<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
        try {
            return await this.api.invoke<T>(cmd, args);
        } catch (err) {
            throw toBridgeError(cmd, err);
        }
    }
}

function toBridgeError(cmd: string, err: unknown): Error {
    const message = err instanceof Error ? err.message : String(err);
    if (/JsBridgeOffline|bridge is offline/i.test(message)) {
        return new JsBridgeOfflineError(`${cmd} refused: ${message}`);
    }
    return new Error(`${cmd} failed: ${message}`);
}

/** What the app supplies so the loop can move bytes through mtcute. */
export interface SyncTransferExecutor {
    /**
     * Refresh the watched folders the executor resolves op paths against
     * (the driver calls this on every status). Ops under a watched folder
     * resolve within that base instead of the sync root.
     */
    setWatchedFolders?(watched: readonly WatchedFolder[]): void;
    /**
     * Upload `op` to the channel. Report each acknowledged 512 KiB part via
     * `reportProgress`; return the channel revision + content hash the
     * upload landed at. The executor owns the file-index update (manifest
     * + oplog op) — see the module doc.
     */
    upload(
        op: SyncOp,
        reportProgress: (durableBytes: number) => Promise<void>,
    ): Promise<{ remoteRev: number; contentHash: string }>;
    /**
     * Download `op` from the channel to `op.path`. Return the content hash
     * of the bytes written. `downloadedFileId` is the stable identity the
     * executor observed for the written file (`volume:index` key) — pass it
     * when the download replaced a conflicted copy's path.
     */
    download(
        op: SyncOp,
        reportProgress: (durableBytes: number) => Promise<void>,
    ): Promise<{ contentHash: string; downloadedFileId?: string }>;
    /**
     * Delete the remote file for `op`. Returns the new channel revision.
     *
     * COMPARE-AND-SET (mandatory): re-read the remote revision first and
     * compare it with `op.base_rev`. If the remote moved since the base
     * (a download op is pending for the same file, or the rev differs),
     * do NOT delete — throw (or report via `reportConflict`) so the
     * engine records a delete-vs-edit conflict instead. Edit wins; the
     * delete becomes a Trash move on resolution.
     */
    delete(op: SyncOp): Promise<{ remoteRev: number }>;
    /** Rename the remote file for `op` (`path` → `newPath`). */
    rename(op: SyncOp): Promise<{ remoteRev: number }>;
    /** Move the remote file to Trash (a delete that lost to an edit). */
    trashMove(op: SyncOp): Promise<{ remoteRev: number }>;
}

/**
 * Reference driver: pull → execute → report, until the queue is empty or
 * the bridge goes offline. The caller owns the loop's lifetime (call it
 * from the tray's "Sync now", or run it while the app is open).
 *
 * A `FLOOD_WAIT` inside an executor error is passed to the engine verbatim
 * (`failOp` parses the seconds and parks the op); the loop then stops,
 * because the engine's gate is shut and `nextOp()` returns `null` until
 * the wait elapses. Nothing retries hot.
 */
export async function runDesktopSyncLoop(
    client: SyncEngineClient,
    executor: SyncTransferExecutor,
    opts: { maxOps?: number } = {},
): Promise<{ completed: number; failed: number; stopped: 'empty' | 'offline' | 'max_ops' }> {
    const maxOps = opts.maxOps ?? Number.POSITIVE_INFINITY;
    let completed = 0;
    let failed = 0;
    for (let n = 0; n < maxOps; n++) {
        let op: SyncOp | null;
        try {
            op = await client.nextOp();
        } catch (err) {
            if (err instanceof JsBridgeOfflineError) return { completed, failed, stopped: 'offline' };
            throw err;
        }
        if (!op) return { completed, failed, stopped: 'empty' };
        const report = async (durableBytes: number): Promise<void> => {
            await client.reportProgress(op.id, durableBytes);
        };
        try {
            switch (op.kind) {
                case 'upload': {
                    const { remoteRev, contentHash } = await executor.upload(op, report);
                    await client.completeOp(op.id, { remoteRev, contentHash });
                    break;
                }
                case 'download': {
                    const { contentHash, downloadedFileId } = await executor.download(op, report);
                    // The remote revision for a download is the op's base:
                    // the file now matches what the channel had.
                    await client.completeOp(op.id, {
                        remoteRev: op.base_rev ?? undefined,
                        contentHash,
                        downloadedFileId,
                    });
                    break;
                }
                case 'delete': {
                    const { remoteRev } = await executor.delete(op);
                    await client.completeOp(op.id, { remoteRev });
                    break;
                }
                case 'rename': {
                    const { remoteRev } = await executor.rename(op);
                    await client.completeOp(op.id, { remoteRev });
                    break;
                }
                case 'trash_move': {
                    const { remoteRev } = await executor.trashMove(op);
                    await client.completeOp(op.id, { remoteRev });
                    break;
                }
            }
            completed++;
        } catch (err) {
            failed++;
            await client.failOp(op.id, err instanceof Error ? err.message : String(err));
            // A flood wait shuts the gate: stop pulling until it elapses.
            if (/FLOOD_WAIT/i.test(err instanceof Error ? err.message : String(err))) {
                return { completed, failed, stopped: 'offline' };
            }
        }
    }
    return { completed, failed, stopped: 'max_ops' };
}
