import type { FileManifest } from '@/lib/fileManifest';

/**
 * Persistent store for file manifests.
 *
 * This is what makes the 2.3a gate meaningful. The read-back digest must come from
 * bytes Telegram returned, never from the local `File` — and the way to guarantee
 * that is to reload the page between upload and verify. After a reload the File
 * handle is gone, so the only surviving reference to the content is this record.
 *
 * Separate from the small kv store because manifests are rows to be listed, not
 * single values to be read by key.
 */

const DB_NAME = 'hcloud-manifests';
const STORE = 'files';

/**
 * Index stores, added in v2.
 *
 * Same database as the manifests deliberately: two databases would mean two sources
 * of truth for "what files exist", and the index joins against the manifest on every
 * read. One version number, one upgrade path.
 */
export const ENTRY_STORE = 'entries';
export const SHARE_STORE = 'shares';
export const INDEX_DB_NAME = DB_NAME;

/**
 * Oplog entries written locally but not yet posted to the channel, added in v3.
 *
 * 🔴 IN THIS DATABASE ON PURPOSE, not in `hcloud-account-state`. The queue describes
 * mutations that have ALREADY been applied to the `entries` store, so the two must live
 * or die together: if the queue were in a different database, an eviction could take the
 * queue and leave the mutation, and the change would be permanently absent from Telegram
 * with nothing anywhere knowing it was missing. One database, one eviction boundary.
 *
 * Also not `kvSet`, which swallows write errors by design — correct for a cached channel
 * id, wrong for the only record that an unflushed mutation exists.
 */
export const PENDING_STORE = 'pendingOps';

const VERSION = 3;

/**
 * One connection, reused.
 *
 * From 2.3b the manifest is written DURING an upload — every 16 acknowledged
 * protocol parts — so a 2.5 GB file writes it a few hundred times. Opening the
 * database per write put that cost on the main thread next to the progress bar.
 */
let conn: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
    if (conn) return conn;
    conn = new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE)) {
                db.createObjectStore(STORE, { keyPath: 'id' });
            }
            // Out-of-line keys: the index supplies the key explicitly, so a record
            // shape change never has to match a keyPath.
            if (!db.objectStoreNames.contains(ENTRY_STORE)) db.createObjectStore(ENTRY_STORE);
            if (!db.objectStoreNames.contains(SHARE_STORE)) db.createObjectStore(SHARE_STORE);
            if (!db.objectStoreNames.contains(PENDING_STORE)) db.createObjectStore(PENDING_STORE);
        };
        req.onsuccess = () => {
            // A connection closed underneath us (tab eviction, another tab's upgrade)
            // must not be handed out again.
            req.result.onclose = () => { conn = null; };
            resolve(req.result);
        };
        req.onerror = () => {
            conn = null;
            reject(req.error);
        };
    });
    return conn;
}

/** Shared with the index, so both use the same connection and version. */
export const openIndexDb = open;

export async function putManifest(m: FileManifest): Promise<void> {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(m);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

export async function listManifests(): Promise<FileManifest[]> {
    const db = await open();
    const rows = await new Promise<FileManifest[]>((resolve, reject) => {
        const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
        req.onsuccess = () => resolve((req.result as FileManifest[]) ?? []);
        req.onerror = () => reject(req.error);
    });
    // Newest first — the file just uploaded is the one being looked at.
    return rows.sort((a, b) => Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt));
}

export async function getManifest(id: string): Promise<FileManifest | null> {
    const db = await open();
    return new Promise((resolve, reject) => {
        const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(id);
        req.onsuccess = () => resolve((req.result as FileManifest) ?? null);
        req.onerror = () => reject(req.error);
    });
}

export async function deleteManifest(id: string): Promise<void> {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}
