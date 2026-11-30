/**
 * Track A — S0 session encryption (shipped design).
 *
 * Tests FIRST (house rule) for `src/lib/sessionLockStore.ts`: the
 * hand-rolled IndexedDB home of the lock record — database
 * `hcloud-session-lock`, store `sessionLock`, one record under key
 * `'lock'`. The record holds ONLY {v, kdf, iterations, salt, verifier};
 * the auth keys themselves live packed inside mtcute's own stores
 * (see src/test/sessionLock.test.ts header for the design deviation).
 *
 * `fake-indexeddb/auto` supplies the global `indexedDB` (established
 * pattern in this repo: batch4i-counts.test.ts, purgeForever.test.ts).
 * No real browser IndexedDB is needed and no new dependency is added.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
    SESSION_LOCK_DB_NAME,
    SESSION_LOCK_STORE,
    deleteLockParams,
    hasLockParams,
    readLockParams,
    writeLockParams,
} from '@/lib/sessionLockStore';
import { createLockParams } from '@/lib/sessionLock';
import type { LockParams } from '@/lib/sessionLock';

const PIN = '482917';
const LOW = { iterations: 1000 };

async function makeParams(pin = PIN): Promise<LockParams> {
    const { params } = await createLockParams(pin, LOW);
    return params;
}

/** Write a raw value straight into the store, bypassing the module. */
async function putRaw(value: unknown): Promise<void> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(SESSION_LOCK_DB_NAME, 1);
        req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(SESSION_LOCK_STORE)) {
                req.result.createObjectStore(SESSION_LOCK_STORE);
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SESSION_LOCK_STORE, 'readwrite');
        tx.objectStore(SESSION_LOCK_STORE).put(value, 'lock');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
    db.close();
}

beforeEach(async () => {
    await deleteLockParams();
});

describe('sessionLockStore — the lock record in IndexedDB', () => {
    it('reads null and reports no lock on a fresh database', async () => {
        expect(await readLockParams()).toBeNull();
        expect(await hasLockParams()).toBe(false);
    });

    it('round-trips a lock record through write + read', async () => {
        const params = await makeParams();
        await writeLockParams(params);
        expect(await readLockParams()).toEqual(params);
        expect(await hasLockParams()).toBe(true);
    });

    it('delete removes the record', async () => {
        await writeLockParams(await makeParams());
        expect(await hasLockParams()).toBe(true);
        await deleteLockParams();
        expect(await readLockParams()).toBeNull();
        expect(await hasLockParams()).toBe(false);
    });

    it('delete on an empty store is a no-op, not an error', async () => {
        await expect(deleteLockParams()).resolves.toBeUndefined();
    });

    it('a later write overwrites the previous record', async () => {
        await writeLockParams(await makeParams());
        const second = await makeParams('903481');
        await writeLockParams(second);
        expect(await readLockParams()).toEqual(second);
    });

    it('refuses to write a malformed record — and leaves the good one in place', async () => {
        const good = await makeParams();
        await writeLockParams(good);
        const bad = { ...good, v: 2 } as unknown as LockParams;
        await expect(writeLockParams(bad)).rejects.toThrow(/version/i);
        expect(await readLockParams()).toEqual(good);
    });

    it('reading malformed stored data throws instead of returning a guess', async () => {
        await putRaw('not json at all');
        await expect(readLockParams()).rejects.toThrow();
        await expect(hasLockParams()).resolves.toBe(true);
    });

    it('reading a record with a short salt throws', async () => {
        const params = await makeParams();
        const obj = JSON.parse(JSON.stringify(params)) as Record<string, unknown>;
        obj.salt = 'AQID';
        await putRaw(JSON.stringify(obj));
        await expect(readLockParams()).rejects.toThrow();
    });
});
