/**
 * Track A — S0 session encryption at rest (SHIPPED).
 *
 * The IndexedDB home of the lock record: database `hcloud-session-lock`,
 * store `sessionLock`, one record under key `'lock'`. The record holds
 * ONLY {v, kdf, iterations, salt, verifier} — the auth keys themselves
 * live packed inside mtcute's own stores (see `src/lib/sessionLock.ts`
 * header for the frozen design deviation from the spike).
 *
 * Deliberately NOT inside mtcute's `hcloud-mtproto` DB: that DB's schema
 * is owned by mtcute's `IdbStorage` driver (version/migrations), and
 * touching it risks breaking the library's own upgrades.
 *
 * Hand-rolled promise-based IndexedDB, no new dependency. Uses the
 * global `indexedDB`, so it works in the page AND in a SharedWorker.
 * The stored value is the serialised lock record (a string); a stored
 * object is also accepted on read, for forward compatibility.
 */
import {
    parseLockParams,
    serializeLockParams,
} from '@/lib/sessionLock';
import type { LockParams } from '@/lib/sessionLock';

export const SESSION_LOCK_DB_NAME = 'hcloud-session-lock';
export const SESSION_LOCK_STORE = 'sessionLock';

const DB_VERSION = 1;
const RECORD_KEY = 'lock';

/** One connection, reused. A connection closed underneath us (tab eviction, another tab's upgrade) must not be handed out again. */
let conn: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
    if (conn) return conn;
    conn = new Promise<IDBDatabase>((resolve, reject) => {
        const req = globalThis.indexedDB.open(SESSION_LOCK_DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(SESSION_LOCK_STORE)) {
                db.createObjectStore(SESSION_LOCK_STORE);
            }
        };
        req.onsuccess = () => {
            req.result.onclose = () => {
                conn = null;
            };
            resolve(req.result);
        };
        req.onerror = () => {
            conn = null;
            reject(req.error);
        };
        req.onblocked = () => {
            // Another tab holds the old version open. The open still
            // resolves once it closes; do not fail the caller for it.
        };
    });
    return conn;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
    });
}

/**
 * Read the lock record, or `null` when no lock exists. Throws
 * `EnvelopeError` when a record exists but is malformed — stored data is
 * attacker-controlled data and must never be guessed at.
 */
export async function readLockParams(): Promise<LockParams | null> {
    const db = await open();
    const value = await request(
        db.transaction(SESSION_LOCK_STORE, 'readonly').objectStore(SESSION_LOCK_STORE).get(RECORD_KEY),
    );
    if (value === undefined || value === null) return null;
    if (typeof value === 'string') return parseLockParams(value);
    return parseLockParams(JSON.stringify(value));
}

/**
 * Persist the lock record. The record is strictly validated BEFORE
 * anything is written, so a bad write can never clobber a good record.
 */
export async function writeLockParams(params: LockParams): Promise<void> {
    // Throws EnvelopeError on any malformed field — before touching the DB.
    const serialised = serializeLockParams(parseLockParams(serializeLockParams(params)));
    const db = await open();
    const tx = db.transaction(SESSION_LOCK_STORE, 'readwrite');
    tx.objectStore(SESSION_LOCK_STORE).put(serialised, RECORD_KEY);
    await transactionDone(tx);
}

/** Delete the lock record. A no-op when no lock exists. */
export async function deleteLockParams(): Promise<void> {
    const db = await open();
    const tx = db.transaction(SESSION_LOCK_STORE, 'readwrite');
    tx.objectStore(SESSION_LOCK_STORE).delete(RECORD_KEY);
    await transactionDone(tx);
}

/**
 * True when a lock record exists — checked WITHOUT parsing it, so a
 * malformed record still counts as "a lock exists" (boot must show the
 * locked state and surface the corruption, not pretend there is no lock).
 */
export async function hasLockParams(): Promise<boolean> {
    const db = await open();
    const value = await request(
        db.transaction(SESSION_LOCK_STORE, 'readonly').objectStore(SESSION_LOCK_STORE).get(RECORD_KEY),
    );
    return value !== undefined && value !== null;
}
