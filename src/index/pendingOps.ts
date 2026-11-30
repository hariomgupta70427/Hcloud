import type { IndexOp } from '@/index/oplog';
import { PENDING_STORE, openIndexDb } from '@/lib/manifestStore';

/**
 * Ops applied locally but not yet posted to the channel.
 *
 * 🔴 WHY THIS IS DURABLE AND NOT A FIELD ON THE WRITER. A mutation is applied to the local
 * entry store first so the UI responds immediately, then posted. Between those two the op
 * exists only in memory, and a tab closed in that window would leave the change visible on
 * this device and absent from Telegram forever — silently, because nothing would know a
 * write was owed. That is §27's failure shape reintroduced one layer down: the device
 * disagreeing with the channel, with no record of the disagreement.
 *
 * So an op is written here in the SAME database as the entry it describes (see
 * `PENDING_STORE`) before the post is attempted, and removed only once the channel has
 * acknowledged it. A flush that fails leaves the queue intact for the next attempt, and
 * `open()` flushes before reading anything.
 *
 * The queue is one array under one key, not a row per op, because order is part of its
 * meaning and a single record gives atomic replacement for free.
 */

const QUEUE_KEY = 'oplog';

/** One queued op with the local sequence that fixes its order. */
export interface PendingOp {
    /** Monotonic within this device. Not a channel message id. */
    seq: number;
    op: IndexOp;
    queuedAt: string;
    /** When a flusher claimed this op, if one has. See `claimOps`. */
    claimedAt?: number;
    /** Which flusher holds the claim. */
    claimId?: string;
}

interface PendingQueueRecord {
    v: 1;
    nextSeq: number;
    ops: PendingOp[];
}

const EMPTY: PendingQueueRecord = { v: 1, nextSeq: 1, ops: [] };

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

/**
 * The queue as stored.
 *
 * Deliberately NOT error-swallowing, unlike `kvGet`: a read failure here must surface, or
 * a flush would conclude there is nothing owed when there is.
 */
export async function readQueue(): Promise<PendingQueueRecord> {
    const rec = await run<PendingQueueRecord | undefined>('readonly', (s) =>
        s.get(QUEUE_KEY) as IDBRequest<PendingQueueRecord | undefined>
    );
    if (!rec || !Array.isArray(rec.ops)) return { ...EMPTY };
    return rec;
}

async function writeQueue(rec: PendingQueueRecord): Promise<void> {
    await run('readwrite', (s) => s.put(rec, QUEUE_KEY) as unknown as IDBRequest<IDBValidKey>);
}

/** Append ops to the queue. Returns the sequence numbers assigned. */
export async function enqueueOps(ops: IndexOp[]): Promise<number[]> {
    if (ops.length === 0) return [];
    const rec = await readQueue();
    const assigned: number[] = [];
    let seq = rec.nextSeq;
    const now = new Date().toISOString();
    for (const op of ops) {
        rec.ops.push({ seq, op, queuedAt: now });
        assigned.push(seq);
        seq++;
    }
    rec.nextSeq = seq;
    await writeQueue(rec);
    return assigned;
}

/** Every queued op, oldest first. */
export async function pendingOps(): Promise<PendingOp[]> {
    const rec = await readQueue();
    return [...rec.ops].sort((a, b) => a.seq - b.seq);
}

export async function pendingCount(): Promise<number> {
    return (await readQueue()).ops.length;
}

/**
 * Claim the next batch of ops for posting, atomically.
 *
 * 🔴 THIS REPLACES read-then-post-then-drop, WHICH POSTED THE SAME OP TWICE. On
 * 2026-09-15 one move produced two identical messages 1.5 s apart carrying the same inner
 * `ts` — one action, flushed twice:
 *
 *     09:51:17.991  {"op":"move","ts":"...:16.480Z","id":"reb-34d1c7d3",...}
 *     09:51:19.530  {"op":"move","ts":"...:16.480Z","id":"reb-34d1c7d3",...}
 *
 * The old `flushNow` read the queue, posted, then called `dropOps` — a read-modify-write
 * across TWO IndexedDB transactions with a network round trip in the middle. The
 * `this.flushing` guard serialises that only WITHIN one index instance, and there can be
 * more than one: `repairStorageChannel` nulls the cached instance while the previous one
 * still holds a scheduled flush timer, and a second tab has its own instance entirely. Two
 * flushers both read `[op]`, both post it, and both then drop seq 1.
 *
 * Claiming marks the ops inside a SINGLE readwrite transaction, so the second flusher sees
 * them already claimed and takes nothing. A claim also carries a deadline, because a
 * flusher that dies mid-post must not strand its ops forever.
 */
export interface ClaimedBatch {
    ops: PendingOp[];
    claimId: string;
}

/** How long a claim is honoured before another flusher may take the ops. */
const CLAIM_TTL_MS = 60_000;

export async function claimOps(limit: number): Promise<ClaimedBatch> {
    const claimId = crypto.randomUUID();
    const now = Date.now();
    const db = await openIndexDb();
    return new Promise<ClaimedBatch>((resolve, reject) => {
        const tx = db.transaction(PENDING_STORE, 'readwrite');
        const store = tx.objectStore(PENDING_STORE);
        const req = store.get(QUEUE_KEY) as IDBRequest<PendingQueueRecord | undefined>;
        let claimed: PendingOp[] = [];
        req.onsuccess = () => {
            const rec = req.result && Array.isArray(req.result.ops) ? req.result : { ...EMPTY };
            const ordered = [...rec.ops].sort((a, b) => a.seq - b.seq);
            claimed = ordered
                .filter((p) => !p.claimedAt || now - p.claimedAt > CLAIM_TTL_MS)
                .slice(0, limit);
            if (claimed.length === 0) return;
            const ids = new Set(claimed.map((p) => p.seq));
            rec.ops = rec.ops.map((p) => (ids.has(p.seq) ? { ...p, claimedAt: now, claimId } : p));
            claimed = claimed.map((p) => ({ ...p, claimedAt: now, claimId }));
            store.put(rec, QUEUE_KEY);
        };
        req.onerror = () => reject(req.error);
        tx.oncomplete = () => resolve({ ops: claimed, claimId });
        tx.onabort = () => reject(tx.error);
    });
}

/**
 * Drop ops this flusher claimed and successfully posted.
 *
 * Matched on the claim id as well as the sequence, so a stale flusher whose claim expired
 * cannot delete ops a newer flusher has since taken and may still be posting.
 */
export async function dropClaimed(seqs: readonly number[], claimId: string): Promise<void> {
    if (seqs.length === 0) return;
    const drop = new Set(seqs);
    const db = await openIndexDb();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(PENDING_STORE, 'readwrite');
        const store = tx.objectStore(PENDING_STORE);
        const req = store.get(QUEUE_KEY) as IDBRequest<PendingQueueRecord | undefined>;
        req.onsuccess = () => {
            const rec = req.result && Array.isArray(req.result.ops) ? req.result : { ...EMPTY };
            rec.ops = rec.ops.filter((p) => !(drop.has(p.seq) && p.claimId === claimId));
            store.put(rec, QUEUE_KEY);
        };
        req.onerror = () => reject(req.error);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
    });
}

/** Release a claim without dropping, so a failed post is retried promptly. */
export async function releaseClaim(claimId: string): Promise<void> {
    const db = await openIndexDb();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(PENDING_STORE, 'readwrite');
        const store = tx.objectStore(PENDING_STORE);
        const req = store.get(QUEUE_KEY) as IDBRequest<PendingQueueRecord | undefined>;
        req.onsuccess = () => {
            const rec = req.result && Array.isArray(req.result.ops) ? req.result : { ...EMPTY };
            rec.ops = rec.ops.map((p) =>
                p.claimId === claimId ? { ...p, claimedAt: undefined, claimId: undefined } : p
            );
            store.put(rec, QUEUE_KEY);
        };
        req.onerror = () => reject(req.error);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
    });
}

/**
 * Drop the ops with these sequence numbers.
 *
 * By sequence rather than by count, because a mutation can be queued WHILE a flush is in
 * flight; removing "the first N" would then discard an op that was never posted.
 */
export async function dropOps(seqs: readonly number[]): Promise<void> {
    if (seqs.length === 0) return;
    const drop = new Set(seqs);
    const rec = await readQueue();
    rec.ops = rec.ops.filter((p) => !drop.has(p.seq));
    await writeQueue(rec);
}

/** Clear the queue. Used by seeding, which folds every pending op into the snapshot. */
export async function clearQueue(): Promise<void> {
    const rec = await readQueue();
    await writeQueue({ v: 1, nextSeq: rec.nextSeq, ops: [] });
}
