/**
 * Track A — S0 session encryption (shipped design).
 *
 * Tests FIRST (house rule) for `src/lib/encryptedStorage.ts`:
 * `SessionLockStorage` wraps mtcute's `IdbStorage` and replaces ONLY
 * `authKeys` with an encrypting repository. The inner `driver`, `kv`,
 * `peers`, `refMessages` and `dbName` are preserved BY REFERENCE.
 *
 * Modes:
 *   plain    — no lock record: every authKeys op delegates to the inner repo.
 *   locked   — lock record exists, no key held: get/getTemp return null,
 *              set/setTemp throw SessionLockedError, deletes delegate.
 *   unlocked — lock record + held key: set/setTemp seal, get/getTemp
 *              unseal. A PRESENT row that cannot be opened throws
 *              WrongPinError — it must NEVER return null, or mtcute would
 *              handshake a replacement key and destroy the locked session.
 *
 * The inner storage here is a fake implementing mtcute's
 * `IAuthKeysRepository` (same shape, same expiry semantics as the real
 * `IdbAuthKeysRepository`); no live Telegram session is involved.
 * `fake-indexeddb/auto` supplies the IndexedDB behind `ensureInit()`.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { IAuthKeysRepository } from '@mtcute/core';
import type { IdbStorage } from '@mtcute/web';
import { SessionLockStorage, SessionLockedError } from '@/lib/encryptedStorage';
import {
    WrongPinError,
    createLockParams,
    sealAuthKey,
    verifyLockParams,
} from '@/lib/sessionLock';
import {
    deleteLockParams,
    writeLockParams,
} from '@/lib/sessionLockStore';

const PIN = '482917';
const LOW = { iterations: 1000 };

/** A realistic mtcute auth key: 256 bytes, as stored per DC in `authKeys`. */
function fakeAuthKey(seed: number): Uint8Array {
    const out = new Uint8Array(256);
    let x = seed >>> 0 || 1;
    for (let i = 0; i < out.length; i++) {
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        out[i] = x & 0xff;
    }
    return out;
}

/** In-memory stand-in for mtcute's IdbAuthKeysRepository. */
class FakeAuthKeys implements IAuthKeysRepository {
    keys = new Map<number, Uint8Array>();
    temps = new Map<string, { key: Uint8Array; expires: number }>();
    /** Order in which set() calls reached this repo (serialisation probe). */
    setOrder: number[] = [];
    /** When set, set(dc) awaits this long first (ordering probe). */
    delayDc: number | null = null;

    async set(dc: number, key: Uint8Array | null): Promise<void> {
        if (this.delayDc === dc) await new Promise((r) => setTimeout(r, 25));
        this.setOrder.push(dc);
        if (key === null) this.keys.delete(dc);
        else this.keys.set(dc, key);
    }

    async get(dc: number): Promise<Uint8Array | null> {
        return this.keys.get(dc) ?? null;
    }

    async setTemp(dc: number, idx: number, key: Uint8Array | null, expires: number): Promise<void> {
        const k = `${dc}:${idx}`;
        if (key === null) this.temps.delete(k);
        else this.temps.set(k, { key, expires });
    }

    async getTemp(dc: number, idx: number, now: number): Promise<Uint8Array | null> {
        const row = this.temps.get(`${dc}:${idx}`);
        if (!row || now >= row.expires) return null;
        return row.key;
    }

    async deleteByDc(dc: number): Promise<void> {
        this.keys.delete(dc);
        for (const k of [...this.temps.keys()]) {
            if (k.startsWith(`${dc}:`)) this.temps.delete(k);
        }
    }

    async deleteAll(): Promise<void> {
        this.keys.clear();
        this.temps.clear();
    }
}

interface FakeInner {
    fake: FakeAuthKeys;
    inner: IdbStorage;
}

function makeInner(): FakeInner {
    const fake = new FakeAuthKeys();
    const inner = {
        dbName: 'hcloud-mtproto',
        driver: { tag: 'driver' },
        kv: { tag: 'kv' },
        peers: { tag: 'peers' },
        refMessages: { tag: 'refMessages' },
        authKeys: fake,
    } as unknown as IdbStorage;
    return { fake, inner };
}

/** A storage whose lock record exists; call `holdKey` on it to unlock. */
async function makeLocked(): Promise<{ storage: SessionLockStorage; fake: FakeAuthKeys }> {
    const { params } = await createLockParams(PIN, LOW);
    await writeLockParams(params);
    const { fake, inner } = makeInner();
    const storage = new SessionLockStorage(inner);
    expect(await storage.ensureInit()).toBe(true);
    return { storage, fake };
}

async function makeUnlocked(): Promise<{ storage: SessionLockStorage; fake: FakeAuthKeys }> {
    const { params } = await createLockParams(PIN, LOW);
    await writeLockParams(params);
    const { fake, inner } = makeInner();
    const storage = new SessionLockStorage(inner);
    await storage.ensureInit();
    storage.holdKey(await verifyLockParams(PIN, params));
    return { storage, fake };
}

beforeEach(async () => {
    await deleteLockParams();
});

describe('SessionLockStorage — the provider handed to BaseTelegramClient', () => {
    it('preserves driver, kv, peers, refMessages and dbName BY REFERENCE', () => {
        const { inner } = makeInner();
        const storage = new SessionLockStorage(inner);
        expect(storage.storage.driver).toBe(inner.driver);
        expect(storage.storage.kv).toBe(inner.kv);
        expect(storage.storage.peers).toBe(inner.peers);
        expect(storage.storage.refMessages).toBe(inner.refMessages);
        expect(storage.storage.dbName).toBe(inner.dbName);
    });

    it('replaces ONLY authKeys — the repo is the wrapper, stable across reads', () => {
        const { fake, inner } = makeInner();
        const storage = new SessionLockStorage(inner);
        expect(storage.storage.authKeys).not.toBe(fake as unknown as IAuthKeysRepository);
        expect(storage.storage.authKeys).toBe(storage.storage.authKeys);
        expect(storage.authKeys).toBe(storage.storage.authKeys);
    });
});

describe('plain mode — no lock record', () => {
    it('ensureInit reports no envelope and the mode is plain', async () => {
        const { inner } = makeInner();
        const storage = new SessionLockStorage(inner);
        expect(await storage.ensureInit()).toBe(false);
        expect(storage.getMode()).toBe('plain');
        expect(storage.hasKey()).toBe(false);
    });

    it('set/get round-trips plaintext through the inner repo', async () => {
        const { fake, inner } = makeInner();
        const storage = new SessionLockStorage(inner);
        await storage.ensureInit();
        const plain = fakeAuthKey(2);
        await storage.authKeys.set(2, plain);
        expect(fake.keys.get(2)).toEqual(plain); // stored as-is, no seal
        expect(await storage.authKeys.get(2)).toEqual(plain);
        expect(await storage.authKeys.get(4)).toBeNull();
    });

    it('set with null deletes, and deleteByDc/deleteAll delegate', async () => {
        const { fake, inner } = makeInner();
        const storage = new SessionLockStorage(inner);
        await storage.authKeys.set(2, fakeAuthKey(2));
        await storage.authKeys.set(4, fakeAuthKey(4));
        await storage.authKeys.set(2, null);
        expect(await storage.authKeys.get(2)).toBeNull();
        await storage.authKeys.deleteByDc(4);
        expect(fake.keys.size).toBe(0);
        await storage.authKeys.set(2, fakeAuthKey(2));
        await storage.authKeys.deleteAll();
        expect(fake.keys.size).toBe(0);
    });

    it('setTemp/getTemp pass the expiry through untouched', async () => {
        const { inner } = makeInner();
        const storage = new SessionLockStorage(inner);
        const temp = fakeAuthKey(7);
        await storage.authKeys.setTemp(2, 1, temp, 1000);
        expect(await storage.authKeys.getTemp(2, 1, 999)).toEqual(temp);
        expect(await storage.authKeys.getTemp(2, 1, 1000)).toBeNull(); // expired
        expect(await storage.authKeys.getTemp(2, 1, 2000)).toBeNull();
        expect(await storage.authKeys.getTemp(2, 9, 0)).toBeNull(); // unknown idx
    });
});

describe('locked mode — envelope present, no key held', () => {
    it('ensureInit reports an envelope and the mode is locked', async () => {
        const { storage } = await makeLocked();
        expect(storage.getMode()).toBe('locked');
        expect(storage.hasKey()).toBe(false);
    });

    it('get/getTemp return null even when ciphertext rows exist', async () => {
        const { storage, fake } = await makeLocked();
        // Ciphertext-shaped rows already in the inner store.
        fake.keys.set(2, crypto.getRandomValues(new Uint8Array(284)));
        fake.temps.set('2:1', { key: crypto.getRandomValues(new Uint8Array(284)), expires: 99999 });
        expect(await storage.authKeys.get(2)).toBeNull();
        expect(await storage.authKeys.getTemp(2, 1, 0)).toBeNull();
    });

    it('set/setTemp throw SessionLockedError', async () => {
        const { storage } = await makeLocked();
        await expect(storage.authKeys.set(2, fakeAuthKey(2))).rejects.toThrow(SessionLockedError);
        await expect(storage.authKeys.setTemp(2, 1, fakeAuthKey(2), 1000)).rejects.toThrow(
            SessionLockedError,
        );
    });

    it('deleteByDc/deleteAll still delegate (sign-out must work while locked)', async () => {
        const { storage, fake } = await makeLocked();
        fake.keys.set(2, fakeAuthKey(2));
        fake.keys.set(4, fakeAuthKey(4));
        await storage.authKeys.deleteByDc(2);
        expect(fake.keys.has(2)).toBe(false);
        expect(fake.keys.has(4)).toBe(true);
        await storage.authKeys.deleteAll();
        expect(fake.keys.size).toBe(0);
    });
});

describe('unlocked mode — envelope + held key', () => {
    it('set seals: the inner row is iv || ciphertext, never the plaintext', async () => {
        const { storage, fake } = await makeUnlocked();
        const plain = fakeAuthKey(2);
        await storage.authKeys.set(2, plain);
        const stored = fake.keys.get(2);
        expect(stored).toBeDefined();
        expect(stored!.length).toBe(12 + 256 + 16);
        expect(stored).not.toEqual(plain);
        expect(await storage.authKeys.get(2)).toEqual(plain);
    });

    it('get returns null only when the row is absent', async () => {
        const { storage } = await makeUnlocked();
        expect(await storage.authKeys.get(99)).toBeNull();
    });

    it('a present row that cannot be opened throws WrongPinError — never null', async () => {
        const { storage, fake } = await makeUnlocked();
        // A row sealed under a DIFFERENT key (e.g. stale row from an old PIN).
        const other = await createLockParams('903481', LOW);
        const otherKey = await verifyLockParams('903481', other.params);
        fake.keys.set(2, await sealAuthKey(otherKey, fakeAuthKey(2)));
        await expect(storage.authKeys.get(2)).rejects.toThrow(WrongPinError);
        // Random garbage of plausible length: same — WrongPinError, never null.
        fake.keys.set(4, crypto.getRandomValues(new Uint8Array(284)));
        await expect(storage.authKeys.get(4)).rejects.toThrow(WrongPinError);
    });

    it('setTemp/getTemp seal and open, with the expiry passed through', async () => {
        const { storage, fake } = await makeUnlocked();
        const temp = fakeAuthKey(9);
        await storage.authKeys.setTemp(2, 3, temp, 1000);
        const stored = fake.temps.get('2:3');
        expect(stored).toBeDefined();
        expect(stored!.key).not.toEqual(temp);
        expect(stored!.expires).toBe(1000);
        expect(await storage.authKeys.getTemp(2, 3, 999)).toEqual(temp);
        expect(await storage.authKeys.getTemp(2, 3, 1000)).toBeNull();
    });

    it('set with null deletes in unlocked mode too', async () => {
        const { storage, fake } = await makeUnlocked();
        await storage.authKeys.set(2, fakeAuthKey(2));
        await storage.authKeys.set(2, null);
        expect(fake.keys.has(2)).toBe(false);
    });

    it('dropKey returns to locked mode; setPlain returns to plain mode', async () => {
        const { storage, fake } = await makeUnlocked();
        expect(storage.getMode()).toBe('unlocked');
        expect(storage.hasKey()).toBe(true);
        storage.dropKey();
        expect(storage.getMode()).toBe('locked');
        expect(storage.hasKey()).toBe(false);
        expect(await storage.authKeys.get(2)).toBeNull();
        storage.setPlain();
        expect(storage.getMode()).toBe('plain');
        const plain = fakeAuthKey(2);
        await storage.authKeys.set(2, plain);
        expect(fake.keys.get(2)).toEqual(plain); // plaintext again after removal
    });
});

describe('op serialisation — one promise queue for all authKeys ops', () => {
    it('concurrent sets all land, sealed, and readable', async () => {
        const { storage } = await makeUnlocked();
        await Promise.all([
            storage.authKeys.set(2, fakeAuthKey(2)),
            storage.authKeys.set(3, fakeAuthKey(3)),
            storage.authKeys.set(4, fakeAuthKey(4)),
        ]);
        expect(await storage.authKeys.get(2)).toEqual(fakeAuthKey(2));
        expect(await storage.authKeys.get(3)).toEqual(fakeAuthKey(3));
        expect(await storage.authKeys.get(4)).toEqual(fakeAuthKey(4));
    });

    it('ops run in call order, not completion order (migration safety)', async () => {
        const { storage, fake } = await makeUnlocked();
        fake.delayDc = 2; // set(2) is slow; set(3) must still wait behind it
        await Promise.all([
            storage.authKeys.set(2, fakeAuthKey(2)),
            storage.authKeys.set(3, fakeAuthKey(3)),
        ]);
        expect(fake.setOrder).toEqual([2, 3]);
    });

    it('a failing op does not break the queue for later ops', async () => {
        const { storage, fake } = await makeUnlocked();
        fake.keys.set(2, crypto.getRandomValues(new Uint8Array(284))); // undecryptable
        await expect(storage.authKeys.get(2)).rejects.toThrow(WrongPinError);
        await storage.authKeys.set(3, fakeAuthKey(3));
        expect(await storage.authKeys.get(3)).toEqual(fakeAuthKey(3));
    });

    it('ensureInit reads the lock record once: a later record does not flip the mode', async () => {
        const { inner } = makeInner();
        const storage = new SessionLockStorage(inner);
        expect(await storage.ensureInit()).toBe(false);
        expect(storage.getMode()).toBe('plain');
        const { params } = await createLockParams(PIN, LOW);
        await writeLockParams(params);
        expect(await storage.ensureInit()).toBe(false); // cached: still plain
        expect(storage.getMode()).toBe('plain');
    });
});
