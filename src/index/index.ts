import { LocalFileIndex, type RecordStore } from '@/index/localFileIndex';
import { TelegramFileIndex, type IndexTransport, type TelegramIndexStatus, type HydrateReport, type SeedOutcome } from '@/index/telegramFileIndex';
import type { FileIndex } from '@/index/fileIndex';
import {
    INDEX_DB_NAME,
    ENTRY_STORE,
    SHARE_STORE,
    openIndexDb,
    listManifests,
    getManifest,
    deleteManifest,
    putManifest,
} from '@/lib/manifestStore';

/**
 * The composition root for the index.
 *
 * 🔴 THIS IS THE ONLY MODULE THE UI IMPORTS. A page or component that reaches for
 * `LocalFileIndex` directly defeats the point: Task 2.4's Telegram-backed oplog
 * replaces the implementation here and nowhere else.
 */

/** IndexedDB adapter for one object store. Untested by unit tests — see below. */
class IdbStore<T> implements RecordStore<T> {
    constructor(private readonly store: string) {}

    private async run<R>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<R>): Promise<R> {
        const db = await openIndexDb();
        return new Promise<R>((resolve, reject) => {
            const tx = db.transaction(this.store, mode);
            const req = fn(tx.objectStore(this.store));
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
            tx.onabort = () => reject(tx.error);
        });
    }

    async get(key: string): Promise<T | undefined> {
        return (await this.run<T | undefined>('readonly', (s) => s.get(key) as IDBRequest<T | undefined>)) ?? undefined;
    }

    async put(key: string, value: T): Promise<void> {
        await this.run('readwrite', (s) => s.put(value, key) as unknown as IDBRequest<IDBValidKey>);
    }

    async delete(key: string): Promise<void> {
        await this.run('readwrite', (s) => s.delete(key) as unknown as IDBRequest<undefined>);
    }

    async all(): Promise<T[]> {
        return (await this.run<T[]>('readonly', (s) => s.getAll() as IDBRequest<T[]>)) ?? [];
    }
}

let cached: Promise<FileIndex> | null = null;
let live: TelegramFileIndex | null = null;

/**
 * Resolve the client and the storage channel, lazily.
 *
 * 🔴 A DYNAMIC IMPORT ON PURPOSE. `mtprotoPort` and `storageChannel` pull mtcute into
 * whatever imports them, and this module is imported by `/files`. A static import would put
 * the whole MTProto client in the critical path of a page that renders a file list, and
 * would make the index untestable without a SharedWorker. Kept here so the cost is paid
 * when the channel is actually needed.
 *
 * The channel is identified by persisted id validated against its pinned marker, and never
 * by title (§17.6d). `resolveStorageChannel` owns that, including the rule that an
 * incomplete scan is a hard stop rather than a reason to create a second channel.
 */
async function connectTransport(): Promise<IndexTransport> {
    const [mt, { resolveStorageChannel }] = await Promise.all([
        import('@/lib/mtprotoPort'),
        import('@/lib/storageChannel'),
    ]);
    try {
        const { tg } = await mt.getMtprotoClient();
        const channel = await resolveStorageChannel(tg);
        return { tg, channelId: channel.id };
    } catch (err) {
        // Discovery is a second place a revoked key surfaces after readiness has
        // already succeeded. Report it through the same reset path so the drive does
        // not sit in local-only mode with a guard that still says "signed in".
        await mt.handleSessionRevocation(err);
        throw err;
    }
}

/**
 * The index.
 *
 * `open()` is awaited here rather than left to the caller, for the same reason
 * `getMtprotoClient()` awaits readiness: an index that has not adopted the manifests
 * already on disk — or, now, has not read the channel — would report an empty file list,
 * and no call site should have to remember to prevent that.
 *
 * 🔴 THE TASK 2.4 SWAP. `LocalFileIndex` is no longer the index; it is the local mirror
 * INSIDE `TelegramFileIndex`, which writes every mutation to the oplog in the storage
 * channel. The UI is unchanged — it depends on `FileIndex` and nothing else (§25.1), which
 * is the whole reason that constraint was written down before any of this existed.
 *
 * A channel that cannot be reached is not an error: `open()` falls back to local-only,
 * queues mutations durably, and posts them on the next open that reaches Telegram.
 *
 * NOT COVERED BY UNIT TESTS: the `IdbStore` adapter below, and every method of
 * `TelegramFileIndex` that talks to a channel. jsdom has no IndexedDB and no MTProto. The
 * format (`oplog.ts`) and the reconciliation rule (`reconcile.ts`) are unit-tested; the
 * transport is exercised only by running the app. Stated rather than hidden.
 */
export function getFileIndex(): Promise<FileIndex> {
    if (cached) return cached;
    cached = (async () => {
        const mirror = new LocalFileIndex({
            entries: new IdbStore(ENTRY_STORE),
            shares: new IdbStore(SHARE_STORE),
            manifests: {
                all: listManifests,
                get: getManifest,
                delete: deleteManifest,
                put: putManifest,
            },
        });
        const index = new TelegramFileIndex(mirror, connectTransport, (line) => {
            // Visible in the console rather than swallowed: the index's route, its seeding
            // and its unverifiable count are the facts a gate transcript needs.
            console.info(`[index] ${line}`);
        });
        await index.open();
        live = index;
        return index;
    })().catch((err) => {
        // A failed open must not be cached as a working index.
        cached = null;
        live = null;
        throw err;
    });
    return cached;
}

/**
 * The index's own view of whether it reached Telegram.
 *
 * Exposed so a page can say "local-only, 3 ops queued" instead of silently looking
 * identical to a working index — the §21.6 mislabelling shape, which is the one class of
 * defect this project keeps rediscovering.
 */
export function indexStatus(): TelegramIndexStatus | null {
    return live?.getStatus() ?? null;
}

/** Explicitly re-read the channel over the local mirror. */
export async function resyncIndexFromChannel(opts: { allowEmpty?: boolean } = {}): Promise<HydrateReport> {
    if (!live) throw new Error('the index is not open');
    return live.resyncFromChannel(opts);
}

/**
 * Point this device at a specific channel and repair its marker.
 *
 * 🔴 THE RECOVERY PATH FOR §29. Takes the channel id from the USER, because the failure was
 * this app choosing one by itself. It re-pins an existing marker rather than posting a
 * second, never creates a channel, and never deletes anything.
 *
 * The cached index is dropped afterwards so the next `getFileIndex()` reconnects against
 * the repaired channel instead of the one this session resolved.
 */
export async function repairStorageChannel(
    channelId: number,
    log: (line: string) => void = () => {}
): Promise<import('@/lib/storageChannel').RepairResult> {
    const [{ getMtprotoClient }, { repairStorageChannelMarker }] = await Promise.all([
        import('@/lib/mtprotoPort'),
        import('@/lib/storageChannel'),
    ]);
    const { tg } = await getMtprotoClient();
    const result = await repairStorageChannelMarker(tg, channelId, log);
    cached = null;
    live = null;
    return result;
}

/** Post every queued op now. */
export async function flushIndexOps(): Promise<void> {
    if (!live) throw new Error('the index is not open');
    await live.flushNow();
}

/** Write the first snapshot from this device's entries, if the channel has no index. */
export async function seedIndexToChannel(): Promise<SeedOutcome> {
    if (!live) throw new Error('the index is not open');
    return live.seedIfChannelHasNoIndex();
}

export { INDEX_DB_NAME };
export type { FileIndex };
export type { TelegramIndexStatus, HydrateReport, SeedOutcome };
export type { IndexEntry, IndexTotals, ShareRecord } from '@/index/fileIndex';
