/**
 * Track A — S0 session encryption at rest (SHIPPED).
 *
 * `SessionLockStorage` wraps mtcute's `IdbStorage` and replaces ONLY
 * `authKeys` with an encrypting repository. The inner `driver`, `kv`,
 * `peers`, `refMessages` and `dbName` are preserved BY REFERENCE on the
 * provider handed to `BaseTelegramClient`, so the high-level layer's
 * peers/ref-messages repos keep working untouched — only the credential
 * rows are sealed.
 *
 * ── Modes ───────────────────────────────────────────────────────────────────
 *   plain    No lock record: every authKeys op delegates to the inner repo,
 *            plaintext, exactly as mtcute would on its own.
 *   locked   A lock record exists but no key is held: `get`/`getTemp`
 *            return null, `set`/`setTemp` throw `SessionLockedError`,
 *            `deleteByDc`/`deleteAll` delegate (sign-out must work while
 *            locked).
 *   unlocked Lock record + held key: `set`/`setTemp` seal with the held
 *            key, `get`/`getTemp` unseal. A PRESENT row that cannot be
 *            opened throws `WrongPinError` — it must NEVER return null,
 *            or mtcute would handshake a replacement key and destroy the
 *            locked session. `null` is returned only when the row is
 *            absent. Temp-key expiry is passed through untouched: the
 *            inner repo still decides expiry, this layer only seals the
 *            bytes.
 *
 * ── Serialisation ───────────────────────────────────────────────────────────
 * ALL authKeys operations run through one internal promise queue, so a
 * concurrent `set` during a migration cannot be lost or land plaintext:
 * ops execute strictly in call order, and a failing op does not break
 * the queue for later ops. `set`/`setTemp` are applied immediately,
 * without batching, as mtcute's `IAuthKeysRepository` contract requires
 * — the queue only orders them, it never buffers them.
 *
 * The derived key is held in memory only (`holdKey` / `dropKey`), never
 * persisted, never extractable (see `src/lib/sessionLock.ts`).
 */
import type { IAuthKeysRepository, IMtStorageProvider } from '@mtcute/core';
import type { IdbStorage } from '@mtcute/web';
import { openAuthKey, sealAuthKey } from '@/lib/sessionLock';
import { readLockParams } from '@/lib/sessionLockStore';
import type { LockParams } from '@/lib/sessionLock';

export class SessionLockedError extends Error {
    constructor() {
        super('Session is locked — unlock with the PIN before the session can be used.');
        this.name = 'SessionLockedError';
    }
}

export type SessionLockMode = 'plain' | 'locked' | 'unlocked';

/**
 * The provider shape `BaseTelegramClient` accepts, plus the extra
 * repositories `IdbStorage` carries beyond the core provider type.
 */
export type SessionLockProvider = IMtStorageProvider &
    Pick<IdbStorage, 'peers' | 'refMessages' | 'dbName'>;

export class SessionLockStorage {
    private readonly inner: IdbStorage;
    private readonly provider: SessionLockProvider;
    private readonly repo: IAuthKeysRepository;
    private params: LockParams | null = null;
    private key: CryptoKey | null = null;
    /** The lock record is read once, lazily — later writes are picked up via `holdKey`/`setPlain`, not by re-reading. */
    private initPromise: Promise<boolean> | null = null;
    /** One promise queue for ALL authKeys ops (see module header). */
    private queue: Promise<void> = Promise.resolve();

    constructor(inner: IdbStorage) {
        this.inner = inner;
        this.repo = {
            set: (dc, key) => this.enqueue(() => this.setAuthKey(dc, key)),
            get: (dc) => this.enqueue(() => this.getAuthKey(dc)),
            setTemp: (dc, idx, key, expires) =>
                this.enqueue(() => this.setTempAuthKey(dc, idx, key, expires)),
            getTemp: (dc, idx, now) => this.enqueue(() => this.getTempAuthKey(dc, idx, now)),
            deleteByDc: (dc) => this.enqueue(() => this.deleteAuthKeysByDc(dc)),
            deleteAll: () => this.enqueue(() => this.deleteAllAuthKeys()),
        };
        // Driver, kv, peers, refMessages and dbName by reference; only
        // authKeys is replaced.
        this.provider = {
            driver: inner.driver,
            kv: inner.kv,
            peers: inner.peers,
            refMessages: inner.refMessages,
            dbName: inner.dbName,
            authKeys: this.repo,
        };
    }

    /** The provider to hand to `BaseTelegramClient`. Stable identity. */
    get storage(): SessionLockProvider {
        return this.provider;
    }

    /** The encrypting auth-keys repository (same object as `storage.authKeys`). */
    get authKeys(): IAuthKeysRepository {
        return this.repo;
    }

    /**
     * Read the lock record once, lazily. Returns true when a lock exists.
     * Subsequent calls return the cached result.
     */
    ensureInit(): Promise<boolean> {
        if (!this.initPromise) {
            this.initPromise = readLockParams().then((params) => {
                this.params = params;
                return params !== null;
            });
        }
        return this.initPromise;
    }

    getMode(): SessionLockMode {
        if (this.key) return 'unlocked';
        if (this.params) return 'locked';
        return 'plain';
    }

    hasKey(): boolean {
        return this.key !== null;
    }

    /** Hold the derived key in memory (after a successful `verifyLockParams`). */
    holdKey(key: CryptoKey): void {
        this.key = key;
    }

    /** Drop the held key: unlocked → locked (or plain, when no lock exists). */
    dropKey(): void {
        this.key = null;
    }

    /** Forget any lock state: plain mode (used after the lock is removed). */
    setPlain(): void {
        this.key = null;
        this.params = null;
    }

    /** Chain `fn` behind every earlier authKeys op; failures never stall the queue. */
    private enqueue<T>(fn: () => Promise<T>): Promise<T> {
        const run = this.queue.then(fn);
        this.queue = run.then(
            () => undefined,
            () => undefined,
        );
        return run;
    }

    private async setAuthKey(dc: number, key: Uint8Array | null): Promise<void> {
        const mode = this.getMode();
        if (mode === 'locked') throw new SessionLockedError();
        if (key === null) {
            await this.inner.authKeys.set(dc, null);
            return;
        }
        if (mode === 'plain') {
            await this.inner.authKeys.set(dc, key);
            return;
        }
        const packed = await sealAuthKey(this.key as CryptoKey, key);
        await this.inner.authKeys.set(dc, packed);
    }

    private async getAuthKey(dc: number): Promise<Uint8Array | null> {
        const mode = this.getMode();
        if (mode === 'locked') return null;
        const stored = await this.inner.authKeys.get(dc);
        if (stored === null) return null;
        if (mode === 'plain') return stored;
        // Unlocked: a PRESENT row that cannot be opened throws
        // WrongPinError — never null (see module header).
        return openAuthKey(this.key as CryptoKey, stored);
    }

    private async setTempAuthKey(
        dc: number,
        idx: number,
        key: Uint8Array | null,
        expires: number,
    ): Promise<void> {
        const mode = this.getMode();
        if (mode === 'locked') throw new SessionLockedError();
        if (key === null) {
            await this.inner.authKeys.setTemp(dc, idx, null, expires);
            return;
        }
        if (mode === 'plain') {
            await this.inner.authKeys.setTemp(dc, idx, key, expires);
            return;
        }
        const packed = await sealAuthKey(this.key as CryptoKey, key);
        await this.inner.authKeys.setTemp(dc, idx, packed, expires);
    }

    private async getTempAuthKey(
        dc: number,
        idx: number,
        now: number,
    ): Promise<Uint8Array | null> {
        const mode = this.getMode();
        if (mode === 'locked') return null;
        const stored = await this.inner.authKeys.getTemp(dc, idx, now);
        if (stored === null) return null;
        if (mode === 'plain') return stored;
        return openAuthKey(this.key as CryptoKey, stored);
    }

    private async deleteAuthKeysByDc(dc: number): Promise<void> {
        await this.inner.authKeys.deleteByDc(dc);
    }

    private async deleteAllAuthKeys(): Promise<void> {
        await this.inner.authKeys.deleteAll();
    }
}
