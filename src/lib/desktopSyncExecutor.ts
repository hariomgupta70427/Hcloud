/**
 * Desktop sync transfer executor — the piece Phase 3 shipped without
 * (`src/lib/desktopSync.ts`, `SyncTransferExecutor`).
 *
 * The Rust engine (`src-tauri/src/sync/`) decides WHAT moves: it watches
 * ~/HCloud, holds the durable op queue, and applies the conflict rules.
 * This module decides HOW the bytes move: uploads and downloads run
 * through the app's existing mtcute engine — the same `startUpload` /
 * `resumeUpload` / `TelegramFileReader` the web app uses — so a synced
 * file is byte-identical to a web-uploaded one, with the same 512 KiB
 * protocol parts and the same Merkle-root identity.
 *
 * Boundaries, all injectable through {@link DesktopSyncExecutorDeps} so
 * the executor is testable with no Tauri shell, no Rust, no Telegram:
 *
 *   * local file IO goes through the Rust `sync_local_*` commands
 *     (`src-tauri/src/sync/localio.rs`) — the page never touches the disk
 *     directly, and every path is validated under the sync root in Rust;
 *   * the index is the app's real `FileIndex` — the executor announces
 *     uploads and applies deletes/renames through the same ops the web
 *     app uses, so the channel stays authoritative;
 *   * progress is reported per acknowledged byte count, not per phase —
 *     the engine's `durable_bytes` is what a resume after a kill reads.
 *
 * Safety rules the executor never breaks:
 *
 *   * an upload reads the file through the `File`-shaped source whose
 *     `slice().arrayBuffer()` is the ONLY thing `runUpload` touches
 *     (size, lastModified, name, type, slice) — the file is never loaded
 *     whole into memory;
 *   * a download is written to a `.hcloud-download` temp file and moved
 *     into place ONLY after the Merkle root verifies — a hash mismatch
 *     deletes the temp and fails the op, never a partial file in place;
 *   * a delete is compare-and-set (see `SyncTransferExecutor` in
 *     `desktopSync.ts`): a remote that moved since `base_rev`, or a
 *     pending download for the same path, records a conflict and never
 *     deletes — edit wins, the delete becomes a Trash move on resolution;
 *   * a file that changed under a pending upload (size ≠ `op.total_bytes`)
 *     is refused, never uploaded as a different file;
 *   * a new version of a file is a fresh manifest + trash of the old
 *     entry — never a splice of two different files (the same rule
 *     `runUpload` enforces on `size`/`lastModified`).
 */

import type { TelegramClient } from '@mtcute/web';
import { resumeUpload, startUpload } from '@/services/accountStorage';
import { getStreamReader } from '@/lib/streamBridge';
import { HASH_BLOCK_SIZE, hashBlock, merkleRoot } from '@/lib/contentHash';
import { resolveMimeType } from '@/lib/fileTypes';
import { getMtprotoClient } from '@/lib/mtprotoPort';
import { resolveStorageChannel } from '@/lib/storageChannel';
import { getFileIndex } from '@/index/index';
import { putManifest } from '@/lib/manifestStore';
import { defaultTauriApi } from '@/lib/desktopSync';
import type { FileManifest } from '@/lib/fileManifest';
import type { FileIndex, IndexEntry } from '@/index/fileIndex';
import type {
    SyncConflictInput,
    SyncOp,
    SyncTransferExecutor,
    WatchedFolder,
} from '@/lib/desktopSync';

export type { EngineFileRow } from '@/lib/desktopSync';
export type { FileIndex as SyncIndex } from '@/index/fileIndex';

/** One local file, as the Rust `sync_local_stat` command reports it. */
export interface LocalStat {
    size: number;
    /** Nanoseconds since the Unix epoch. */
    mtime_ns: number;
    /** Stable identity (`volume:index` key) — null until the file exists. */
    file_id: string;
}

/**
 * The local-IO boundary, grouped for the driver. The executor takes the
 * same functions flat (see {@link DesktopSyncExecutorDeps}) so its tests
 * can stub one call at a time; the driver takes this object.
 */
export interface DesktopLocalIo {
    stat(relPath: string): Promise<LocalStat>;
    readRange(relPath: string, start: number, end: number): Promise<Uint8Array>;
    writeChunk(relPath: string, offset: number, data: Uint8Array, truncate: boolean): Promise<number>;
    move(fromRel: string, toRel: string): Promise<void>;
    delete(relPath: string): Promise<void>;
    applyRemoteDelete(relPath: string): Promise<boolean>;
}

/** The `File` members `runUpload` actually touches — nothing else. */
export interface LocalFileSource {
    name: string;
    size: number;
    lastModified: number;
    type: string;
    slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

export interface UploadLocalFileArgs {
    tg: TelegramClient;
    channelId: number;
    source: LocalFileSource;
    /** Non-null when an interrupted upload of the same file can resume. */
    resumeManifest: FileManifest | null;
    parentId: string | null;
    onProgress(bytesAcked: number): void;
    log(line: string): void;
    save(m: FileManifest): Promise<void>;
}

export interface OpenReader {
    readAll(start: number, end: number, signal: AbortSignal): Promise<Uint8Array>;
}

export interface DesktopSyncExecutorDeps {
    getTelegramClient(): Promise<{ tg: TelegramClient }>;
    getChannelId(): Promise<number>;
    getIndex(): Promise<FileIndex>;
    localStat(relPath: string): Promise<LocalStat>;
    readLocalRange(relPath: string, start: number, end: number): Promise<Uint8Array>;
    writeLocalChunk(relPath: string, offset: number, data: Uint8Array, truncate: boolean): Promise<number>;
    moveLocal(fromRel: string, toRel: string): Promise<void>;
    deleteLocal(relPath: string): Promise<void>;
    applyRemoteDelete(relPath: string): Promise<boolean>;
    listPendingOps(): Promise<SyncOp[]>;
    reportConflict(conflict: SyncConflictInput): Promise<number>;
    saveManifest(m: FileManifest): Promise<void>;
    uploadLocalFile(args: UploadLocalFileArgs): Promise<{ manifest: FileManifest }>;
    openReader(manifestId: string, log: (line: string) => void): Promise<OpenReader>;
    log(line: string): void;
}

/**
 * Sync-root-relative path for an absolute path. Both separators are
 * accepted (the engine hands out Windows paths on Windows, POSIX paths
 * on Linux); the result always uses `/`. A path that is not under the
 * root, or that escapes it through `..`, is rejected — a sync op must
 * never touch a file outside ~/HCloud.
 */
export function relativeSyncPath(root: string, absPath: string): string {
    const norm = (p: string): string => p.replace(/\\/g, '/');
    const rootParts = norm(root).split('/').filter((s) => s.length > 0);
    const pathParts = norm(absPath).split('/').filter((s) => s.length > 0);
    if (pathParts.length < rootParts.length) {
        throw new Error(`path ${absPath} is outside the sync root ${root}`);
    }
    for (let i = 0; i < rootParts.length; i++) {
        if (pathParts[i] !== rootParts[i]) {
            throw new Error(`path ${absPath} is outside the sync root ${root}`);
        }
    }
    const rel = pathParts.slice(rootParts.length);
    for (const segment of rel) {
        if (segment === '.' || segment === '..') {
            throw new Error(`path ${absPath} is outside the sync root ${root}`);
        }
    }
    if (rel.length === 0) throw new Error(`path ${absPath} is the sync root itself, not a file`);
    return rel.join('/');
}

/** Join a sync-root-relative path back onto the root, in the root's own separator style. */
export function absoluteSyncPath(root: string, rel: string): string {
    const trimmed = root.replace(/[\\/]+$/, '');
    if (trimmed.includes('\\')) return `${trimmed}\\${rel.replace(/\//g, '\\')}`;
    return `${trimmed}/${rel}`;
}

/** Split a root-relative path into segments. Rejects absolute paths, `.`/`..`, and empty segments. */
export function splitSyncPath(rel: string): string[] {
    if (rel.startsWith('/') || rel.startsWith('\\') || /^[A-Za-z]:/.test(rel)) {
        throw new Error(`sync path ${rel} must be relative to the sync root`);
    }
    const segments = rel.replace(/\\/g, '/').split('/');
    for (const segment of segments) {
        if (segment === '' || segment === '.' || segment === '..') {
            throw new Error(`sync path ${rel} contains an invalid segment`);
        }
    }
    return segments;
}

/**
 * Stable engine identity for a remote file that has no local row yet.
 * The engine keys rows by the OS file id (`volume:index`); a download
 * has no local file yet, so it gets a volume-0 placeholder derived from
 * the manifest id: the first 16 hex digits of the UUID as a u64, with
 * an FNV-1a fallback for ids that are not UUID-shaped. Deterministic —
 * the same manifest always maps to the same placeholder, so a second
 * convergence pass sees the live op instead of enqueueing a duplicate.
 */
export function placeholderFileIdKey(manifestId: string): string {
    const hex = manifestId.replace(/-/g, '');
    const prefix = hex.slice(0, 16);
    let value: bigint;
    if (/^[0-9a-fA-F]{16}$/.test(prefix)) {
        value = BigInt(`0x${prefix}`);
    } else {
        // FNV-1a 64-bit over the whole id.
        let hash = 0xcbf29ce484222325n;
        const prime = 0x100000001b3n;
        const mask = (1n << 64n) - 1n;
        for (let i = 0; i < manifestId.length; i++) {
            hash ^= BigInt(manifestId.charCodeAt(i));
            hash = (hash * prime) & mask;
        }
        value = hash;
    }
    return `0:${value.toString(10)}`;
}

/**
 * The channel revision stamp for an index entry: its `updatedAt` as
 * milliseconds. It is an opaque version stamp — compared for equality
 * only, never interpreted as a Telegram coordinate.
 */
export function remoteRevStamp(updatedAtIso: string): number {
    return Date.parse(updatedAtIso);
}

/** Temp file for a download, next to its target so the final move is atomic. */
export function downloadTempPath(rel: string): string {
    return `${rel}.hcloud-download`;
}

/**
 * Root-relative path for every index entry, through the parent chain.
 * Entries whose parent is missing from the list are skipped rather than
 * guessed — a broken chain is a data problem to surface, not to invent.
 */
export function buildIndexPathMap(entries: readonly IndexEntry[]): Map<string, IndexEntry> {
    const byId = new Map(entries.map((e) => [e.id, e]));
    const map = new Map<string, IndexEntry>();
    for (const entry of entries) {
        const segments: string[] = [entry.name];
        let parentId = entry.parentId;
        let broken = false;
        while (parentId !== null) {
            const parent = byId.get(parentId);
            if (!parent) {
                broken = true;
                break;
            }
            segments.unshift(parent.name);
            parentId = parent.parentId;
        }
        if (!broken) map.set(segments.join('/'), entry);
    }
    return map;
}

function base64ToBytes(base64: string): Uint8Array {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
}

async function invokeTauri<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
    return defaultTauriApi().invoke<T>(cmd, args);
}

/** Which base owns an absolute op path, and the file's path within it. */
export interface UploadBase {
    /** Path of the file within its base (sync root or watched folder), `/`-joined. */
    rel: string;
    /** The watched folder's remote folder id, or null for the sync root. */
    remoteFolderId: string | null;
}

/**
 * Which base owns `absPath`: the sync root, or the longest matching
 * watched folder (mirrors the Rust `resolve_base` — component-wise, so
 * `D:\\Photos2` never matches `D:\\Photos`). Throws when the path is
 * under no known base.
 */
export function resolveUploadBase(
    root: string,
    watched: readonly WatchedFolder[],
    absPath: string,
): UploadBase {
    const candidates: Array<{ base: string; remoteFolderId: string | null }> = [
        { base: root, remoteFolderId: null },
        ...watched.map((w) => ({ base: w.path, remoteFolderId: w.remote_folder_id })),
    ];
    let best: UploadBase | null = null;
    let bestDepth = -1;
    for (const { base, remoteFolderId } of candidates) {
        let rel: string;
        try {
            rel = relativeSyncPath(base, absPath);
        } catch {
            continue;
        }
        const depth = base
            .replace(/\\/g, '/')
            .split('/')
            .filter((seg) => seg.length > 0).length;
        if (depth > bestDepth) {
            best = { rel, remoteFolderId };
            bestDepth = depth;
        }
    }
    if (!best) throw new Error(`path ${absPath} is outside the sync root ${root}`);
    return best;
}

/**
 * The channel-root-relative path of a remote folder, by walking its
 * parent chain through the index. Null when the folder (or any parent)
 * is not in the index — the folder was deleted remotely, or the index
 * has not caught up.
 */
export function remoteFolderPath(
    entries: readonly IndexEntry[],
    folderId: string,
): string | null {
    const byId = new Map(entries.map((e) => [e.id, e]));
    const segments: string[] = [];
    let current = byId.get(folderId);
    while (current) {
        segments.unshift(current.name);
        if (current.parentId === null) return segments.join('/');
        current = byId.get(current.parentId);
    }
    return null;
}

/** The production local-IO boundary: every call goes to a Rust `sync_local_*` command. */
export function defaultDesktopLocalIo(): DesktopLocalIo {
    return {
        async stat(relPath: string): Promise<LocalStat> {
            return invokeTauri<LocalStat>('sync_local_stat', { path: relPath });
        },
        async readRange(relPath: string, start: number, end: number): Promise<Uint8Array> {
            const { data } = await invokeTauri<{ data: string }>('sync_read_local_range', {
                path: relPath,
                start,
                end,
            });
            return base64ToBytes(data);
        },
        async writeChunk(relPath: string, offset: number, data: Uint8Array, truncate: boolean): Promise<number> {
            const { written } = await invokeTauri<{ written: number }>('sync_write_local_chunk', {
                path: relPath,
                offset,
                data: bytesToBase64(data),
                truncate,
            });
            return written;
        },
        async move(fromRel: string, toRel: string): Promise<void> {
            await invokeTauri<void>('sync_move_local', { from: fromRel, to: toRel });
        },
        async delete(relPath: string): Promise<void> {
            await invokeTauri<void>('sync_delete_local', { path: relPath });
        },
        async applyRemoteDelete(relPath: string): Promise<boolean> {
            const { deletedRow } = await invokeTauri<{ deletedRow: boolean }>('sync_apply_remote_delete', {
                path: relPath,
            });
            return deletedRow;
        },
    };
}

/** The production upload adapter: the real `startUpload` / `resumeUpload`, over the local file. */
async function defaultUploadLocalFile(args: UploadLocalFileArgs): Promise<{ manifest: FileManifest }> {
    const file = args.source as unknown as File;
    const onProgress = (p: { phase: string; bytes: number }): void => {
        // Only the uploading phase's byte count is acknowledged bytes —
        // hashing and posting report their own phases and must not move
        // the engine's durable frontier.
        if (p.phase === 'uploading') args.onProgress(p.bytes);
    };
    if (args.resumeManifest) {
        const result = await resumeUpload(args.tg, file, args.resumeManifest, onProgress, args.log, args.save);
        return { manifest: result.manifest };
    }
    const result = await startUpload(args.tg, args.channelId, file, onProgress, args.log, undefined, args.save);
    return { manifest: result.manifest };
}

/** Build the production deps for one engine client (used by the driver factory). */
export function createDesktopSyncExecutorDeps(
    client: { listPendingOps(): Promise<SyncOp[]>; reportConflict(c: SyncConflictInput): Promise<number> },
    localIo: DesktopLocalIo = defaultDesktopLocalIo(),
): DesktopSyncExecutorDeps {
    return {
        getTelegramClient: async () => {
            const { tg } = await getMtprotoClient();
            return { tg };
        },
        getChannelId: async () => {
            const { tg } = await getMtprotoClient();
            const channel = await resolveStorageChannel(tg);
            return channel.id;
        },
        getIndex: () => getFileIndex(),
        localStat: (relPath) => localIo.stat(relPath),
        readLocalRange: (relPath, start, end) => localIo.readRange(relPath, start, end),
        writeLocalChunk: (relPath, offset, data, truncate) => localIo.writeChunk(relPath, offset, data, truncate),
        moveLocal: (fromRel, toRel) => localIo.move(fromRel, toRel),
        deleteLocal: (relPath) => localIo.delete(relPath),
        applyRemoteDelete: (relPath) => localIo.applyRemoteDelete(relPath),
        listPendingOps: () => client.listPendingOps(),
        reportConflict: (conflict) => client.reportConflict(conflict),
        saveManifest: (m) => putManifest(m),
        uploadLocalFile: defaultUploadLocalFile,
        openReader: (manifestId, log) => getStreamReader(manifestId, log),
        log: (line) => console.debug('[hcloud-sync]', line),
    };
}

export class DesktopSyncExecutor implements SyncTransferExecutor {
    private watchedFolders: WatchedFolder[] = [];

    constructor(
        private readonly root: string,
        private readonly deps: DesktopSyncExecutorDeps,
        watchedFolders: WatchedFolder[] = [],
    ) {
        this.watchedFolders = watchedFolders;
    }

    /** Refresh the watched folders (the driver calls this on every status). */
    setWatchedFolders(watched: readonly WatchedFolder[]): void {
        this.watchedFolders = [...watched];
    }

    /**
     * The base + remote path for an op path. `remoteRel` is the
     * channel-root path the index keys on; `localPath` is what local IO
     * gets — the absolute path for watched files (the within-base rel is
     * ambiguous across bases), the root-relative rel for root files
     * (unchanged).
     */
    private resolveOpPaths(
        entries: readonly IndexEntry[],
        absPath: string,
    ): { rel: string; remoteRel: string; remoteFolderId: string | null; localPath: string } {
        const { rel, remoteFolderId } = resolveUploadBase(this.root, this.watchedFolders, absPath);
        let remoteRel = rel;
        if (remoteFolderId !== null) {
            const prefix = remoteFolderPath(entries, remoteFolderId);
            if (prefix === null) {
                throw new Error(
                    `watched folder ${remoteFolderId} no longer exists in HCloud — ` +
                        `remove it from Folder sync and register it again to re-sync.`,
                );
            }
            remoteRel = `${prefix}/${rel}`;
        }
        return { rel, remoteRel, remoteFolderId, localPath: remoteFolderId !== null ? absPath : rel };
    }

    async upload(op: SyncOp, reportProgress: (durableBytes: number) => Promise<void>): Promise<{ remoteRev: number; contentHash: string }> {
        const index = await this.deps.getIndex();
        const entries = await index.listAll();
        const { rel, remoteRel, remoteFolderId, localPath } = this.resolveOpPaths(entries, op.path);
        const stat = await this.deps.localStat(localPath);
        if (stat.size !== op.total_bytes) {
            throw new Error(
                `local file ${rel} changed under the pending upload: ` +
                    `the op expects ${op.total_bytes} bytes but the file is now ${stat.size} bytes. ` +
                    `The engine will re-scan and queue a fresh upload; this op is not attempted.`,
            );
        }
        const localMtimeMs = Math.floor(stat.mtime_ns / 1_000_000);
        const byPath = buildIndexPathMap(entries);
        const existing = byPath.get(remoteRel);
        const name = splitSyncPath(rel)[splitSyncPath(rel).length - 1];

        // Already complete and unchanged: the engine queued a stale op (a
        // row was lost, or the scan raced the upload). Re-uploading would
        // create a duplicate entry for identical bytes.
        if (
            existing &&
            existing.kind === 'file' &&
            existing.status === 'complete' &&
            existing.manifest &&
            existing.manifest.size === stat.size &&
            existing.manifest.sourceLastModified === localMtimeMs
        ) {
            return {
                remoteRev: remoteRevStamp(existing.updatedAt),
                contentHash: existing.manifest.contentRoot,
            };
        }

        const parentId = await this.resolveParentChain(index, rel, remoteFolderId);
        const { tg } = await this.deps.getTelegramClient();
        const channelId = await this.deps.getChannelId();
        const source: LocalFileSource = {
            name,
            size: stat.size,
            lastModified: localMtimeMs,
            type: resolveMimeType(rel),
            slice: (start: number, end: number) => ({
                arrayBuffer: async (): Promise<ArrayBuffer> => {
                    const bytes = await this.deps.readLocalRange(localPath, start, end);
                    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
                },
            }),
        };
        const resumeManifest =
            existing?.manifest &&
            existing.status === 'uploading' &&
            existing.manifest.size === stat.size &&
            existing.manifest.sourceLastModified === localMtimeMs
                ? existing.manifest
                : null;
        let announced = false;
        const save = async (m: FileManifest): Promise<void> => {
            if (!announced) {
                announced = true;
                await index.putFile(m, parentId);
            } else {
                await this.deps.saveManifest(m);
            }
        };
        const { manifest: result } = await this.deps.uploadLocalFile({
            tg,
            channelId,
            source,
            resumeManifest,
            parentId,
            onProgress: (bytesAcked: number) => {
                // Fire-and-forget by design: the engine's durable frontier
                // is a resume hint, not a commit — a lost final report only
                // re-sends the last part(s), which are idempotent.
                void reportProgress(bytesAcked);
            },
            log: this.deps.log,
            save,
        });
        const entry = await index.putFile(result, parentId);
        if (existing?.manifest && existing.manifest.id !== result.id) {
            // New version: the old entry is trashed AFTER the new one is
            // recorded, so a failure here leaves a duplicate, never a loss.
            await index.trash(existing.id);
        }
        // Best-effort: a failed flush leaves the oplog op queued durably
        // for the next open; the upload itself already landed.
        await index.flushNow().catch(() => {});
        return { remoteRev: remoteRevStamp(entry.updatedAt), contentHash: result.contentRoot };
    }

    async download(
        op: SyncOp,
        reportProgress: (durableBytes: number) => Promise<void>,
    ): Promise<{ contentHash: string; downloadedFileId?: string }> {
        const rel = relativeSyncPath(this.root, op.path);
        const index = await this.deps.getIndex();
        const byPath = buildIndexPathMap(await index.listAll());
        const existing = byPath.get(rel);
        if (!existing || existing.kind !== 'file' || !existing.manifest || existing.status !== 'complete' || !existing.manifest.contentRoot) {
            throw new Error(`no index entry for the remote file ${rel} — refusing to invent a manifest for the download`);
        }
        const manifest = existing.manifest;
        const reader = await this.deps.openReader(manifest.id, this.deps.log);
        const tempRel = downloadTempPath(rel);
        const signal = new AbortController().signal;
        const digests: Uint8Array[] = [];
        let written = 0;
        while (written < manifest.size) {
            const end = Math.min(written + HASH_BLOCK_SIZE, manifest.size);
            const chunk = await reader.readAll(written, end, signal);
            if (chunk.length !== end - written) {
                throw new Error(`short read downloading ${rel}: expected ${end - written} bytes, got ${chunk.length}`);
            }
            digests.push(await hashBlock(chunk));
            await this.deps.writeLocalChunk(tempRel, written, chunk, written === 0);
            written = end;
            await reportProgress(written);
        }
        const root = await merkleRoot(digests);
        if (root !== manifest.contentRoot) {
            await this.deps.deleteLocal(tempRel).catch(() => {});
            throw new Error(
                `download of ${rel} failed its integrity check: ` +
                    `the bytes off the wire hash to ${root}, the manifest says ${manifest.contentRoot}. ` +
                    `The temp file was deleted; no partial file was put in place.`,
            );
        }
        await this.deps.moveLocal(tempRel, rel);
        const stat = await this.deps.localStat(rel);
        return { contentHash: root, downloadedFileId: stat.file_id };
    }

    async delete(op: SyncOp): Promise<{ remoteRev: number }> {
        const index = await this.deps.getIndex();
        const entries = await index.listAll();
        const { remoteRel } = this.resolveOpPaths(entries, op.path);
        const byPath = buildIndexPathMap(entries);
        const existing = byPath.get(remoteRel);
        if (!existing || existing.kind !== 'file') {
            // Already gone remotely — the op is a no-op, not a failure.
            return { remoteRev: op.base_rev ?? 0 };
        }
        const current = remoteRevStamp(existing.updatedAt);
        const pending = await this.deps.listPendingOps();
        const pendingDownload = pending.some((o) => o.kind === 'download' && o.path === op.path);
        if (pendingDownload || (op.base_rev !== null && op.base_rev !== undefined && current !== op.base_rev)) {
            await this.deps.reportConflict({
                fileId: existing.manifest?.id ?? op.file_id,
                localPath: op.path,
                remotePath: remoteRel,
                baseRev: op.base_rev ?? null,
                remoteRev: current,
            });
            throw new Error(
                `remote file ${remoteRel} moved since the delete was queued ` +
                    `(base_rev ${op.base_rev ?? 'none'}, now ${current})` +
                    `${pendingDownload ? ' — a download is pending for the same file' : ''}. ` +
                    `Recorded as a conflict instead of deleting; edit wins.`,
            );
        }
        await index.trash(existing.id);
        await index.flushNow().catch(() => {});
        const after = await index.get(existing.id);
        return { remoteRev: after ? remoteRevStamp(after.updatedAt) : (op.base_rev ?? 0) };
    }

    async rename(op: SyncOp): Promise<{ remoteRev: number }> {
        if (!op.new_path) throw new Error(`rename op ${op.id} carries no new_path`);
        const index = await this.deps.getIndex();
        const entries = await index.listAll();
        const { rel, remoteRel } = this.resolveOpPaths(entries, op.path);
        const { rel: newRel, remoteFolderId: newBaseId } = resolveUploadBase(
            this.root,
            this.watchedFolders,
            op.new_path,
        );
        const byPath = buildIndexPathMap(entries);
        const existing = byPath.get(remoteRel);
        if (!existing || existing.kind !== 'file') {
            throw new Error(`rename target ${remoteRel} has no index entry — refusing to rename a file your storage never saw`);
        }
        const current = remoteRevStamp(existing.updatedAt);
        if (op.base_rev !== null && op.base_rev !== undefined && current !== op.base_rev) {
            await this.deps.reportConflict({
                fileId: existing.manifest?.id ?? op.file_id,
                localPath: op.path,
                remotePath: remoteRel,
                baseRev: op.base_rev ?? null,
                remoteRev: current,
            });
            throw new Error(
                `remote file ${remoteRel} moved since the rename was queued ` +
                    `(base_rev ${op.base_rev}, now ${current}). Recorded as a conflict instead of renaming.`,
            );
        }
        const segments = splitSyncPath(newRel);
        const newName = segments[segments.length - 1];
        const newParentId = await this.resolveParentChain(index, newRel, newBaseId);
        if (newName !== existing.name) await index.rename(existing.id, newName);
        const afterRename = await index.get(existing.id);
        if ((afterRename?.parentId ?? existing.parentId) !== newParentId) {
            await index.move(existing.id, newParentId);
        }
        await index.flushNow().catch(() => {});
        const after = await index.get(existing.id);
        return { remoteRev: after ? remoteRevStamp(after.updatedAt) : (op.base_rev ?? 0) };
    }

    async trashMove(op: SyncOp): Promise<{ remoteRev: number }> {
        // A delete that lost to an edit: same path as delete — trash the
        // remote entry (reversible), never a hard purge.
        return this.delete(op);
    }

    /**
     * Resolve (creating as needed) the folder chain for a relative path,
     * reusing existing folders by name. Returns the parent folder's id,
     * or null for the sync root. `startParentId` is the base the chain
     * starts under — null for the sync root, the watched folder's remote
     * id for a watched file.
     */
    private async resolveParentChain(
        index: FileIndex,
        rel: string,
        startParentId: string | null = null,
    ): Promise<string | null> {
        const segments = splitSyncPath(rel);
        let parentId: string | null = startParentId;
        for (const folderName of segments.slice(0, -1)) {
            const children = await index.listAll();
            const found = children.find(
                (e) => e.kind === 'folder' && e.parentId === parentId && e.name === folderName,
            );
            if (found) {
                parentId = found.id;
                continue;
            }
            parentId = (await index.createFolder(folderName, parentId)).id;
        }
        return parentId;
    }
}
