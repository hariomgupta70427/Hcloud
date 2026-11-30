import { PENDING_STORE, openIndexDb } from '@/lib/manifestStore';

/**
 * Purges the user confirmed but whose undo window has not yet elapsed.
 *
 * 🔴 WHY THIS IS DURABLE AND NOT A FIELD ON THE FUNNEL. A purge is confirmed in the UI,
 * then its irreversible step runs 10 s later inside `createDestructiveFunnel` — which is
 * in-memory only. A tab closed, reloaded or navigated away inside that window killed the
 * timer with it, and nothing anywhere recorded that a delete had been confirmed: the file
 * stayed in Trash, the toast had already said "deleted forever", and no retry ever came.
 * That is the Batch 4E bug: "permanent delete is not happening".
 *
 * So the confirm writes the intent HERE, in the same IndexedDB database as the op queue
 * (see `PENDING_STORE`), before the funnel is even asked. The intent is removed only when
 * the purge has actually run (documents deleted from the channel, record gone, purge op
 * posted) or when the user undoes inside the window. `open()` resumes intents whose
 * window has elapsed and re-arms a timer for the rest, so a reload cannot lose a
 * confirmed delete — and a failed purge keeps its intent for a later open instead of
 * silently dropping it.
 *
 * The record is one array under one key, like the op queue: a single record gives atomic
 * replacement for free, and intents are few (one per confirmed delete).
 */

const PURGES_KEY = 'pending-purges';

/** One confirmed delete waiting out its undo window. */
export interface PendingPurge {
    /** The entries the user confirmed deleting forever. */
    ids: string[];
    /** Wall-clock ms after which the purge may run. */
    deadlineMs: number;
    /** Wall-clock ms the user confirmed, for diagnostics. */
    requestedAtMs: number;
}

interface PendingPurgeRecord {
    v: 1;
    purges: PendingPurge[];
}

const EMPTY: PendingPurgeRecord = { v: 1, purges: [] };

async function run<R>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<R>): Promise<R> {
    const db = await openIndexDb();
    return new Promise<R>((resolve, reject) => {
        const tx = db.transaction(PENDING_STORE, mode);
        const req = fn(tx.objectStore(PENDING_STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        tx.onabort = () => reject(tx.error);
    });
}

async function readRecord(): Promise<PendingPurgeRecord> {
    const rec = await run<PendingPurgeRecord | undefined>('readonly', (s) =>
        s.get(PURGES_KEY) as IDBRequest<PendingPurgeRecord | undefined>
    );
    if (!rec || !Array.isArray(rec.purges)) return { ...EMPTY };
    return rec;
}

async function writeRecord(rec: PendingPurgeRecord): Promise<void> {
    await run('readwrite', (s) => s.put(rec, PURGES_KEY) as unknown as IDBRequest<IDBValidKey>);
}

/** Every confirmed-but-not-yet-run purge, oldest first. */
export async function listPendingPurges(): Promise<PendingPurge[]> {
    const rec = await readRecord();
    return rec.purges.map((p) => ({ ...p, ids: [...p.ids] }));
}

/**
 * Persist a confirmed purge.
 *
 * One intent per id set: a second confirm for the same ids refreshes the deadline
 * rather than queueing a duplicate delete.
 */
export async function storePendingPurge(purge: PendingPurge): Promise<void> {
    const same = (a: readonly string[], b: readonly string[]) =>
        a.length === b.length && a.every((id) => b.includes(id));
    const rec = await readRecord();
    rec.purges = rec.purges.filter((p) => !same(p.ids, purge.ids));
    rec.purges.push({ ...purge, ids: [...purge.ids] });
    await writeRecord(rec);
}

/**
 * Drop the given ids from every intent, dropping intents left empty.
 *
 * Called when a purge has run, and when the user undoes inside the window.
 */
export async function removePendingPurge(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const gone = new Set(ids);
    const rec = await readRecord();
    rec.purges = rec.purges
        .map((p) => ({ ...p, ids: p.ids.filter((id) => !gone.has(id)) }))
        .filter((p) => p.ids.length > 0);
    await writeRecord(rec);
}

/**
 * Clear every pending intent. Test isolation only (Batch 4I item 1): the
 * suite that drives the purge funnel swaps the fake IndexedDB between
 * tests, but the module-level connection is cached, so intents written by
 * one test are still visible to the next — and a live intent now hides its
 * entry from `listTrash()` and the counts. Production never clears the
 * queue this way: an intent is removed only by execution or by undo.
 */
export async function clearPendingPurges(): Promise<void> {
    await writeRecord({ ...EMPTY });
}
