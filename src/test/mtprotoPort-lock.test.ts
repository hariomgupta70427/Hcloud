import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    SESSION_LOCK_CHANGED_EVENT,
    forgetLockedSession,
    getLockStatus,
    hasLockEnvelope,
    lockSession,
    changeSessionPin,
    removeSessionPin,
    resetLocalSession,
    setSessionPin,
    unlockSession,
} from '@/lib/mtprotoPort';

/**
 * S0 session lock — page-side API over the SharedWorker.
 *
 * The worker itself is faked: `@mtcute/web` is mocked so `TelegramWorkerPort`
 * is a stub whose `invokeCustom` is a spy, and `SharedWorker` is a stub class
 * (jsdom has neither). What is under test is the page side — which worker
 * method each call invokes, that the cached handle + readiness are dropped
 * afterwards, and that the lock-changed event is announced. The worker
 * methods themselves cannot run in jsdom (SharedWorker + live mtcute); they
 * are covered by typecheck + build, not by these tests.
 *
 * `hasLockEnvelope` is the exception: it reads IndexedDB directly, so it runs
 * against real `fake-indexeddb` with a lock DB seeded by hand in the shape
 * S0-REPORT §2.1 specifies (`hcloud-session-lock`, store `sessionLock`).
 */

const portMocks = vi.hoisted(() => {
    const invokeCustom = vi.fn(async (method: string, ..._args: unknown[]) => {
        switch (method) {
            case 'lockStatus':
                return { hasEnvelope: true, locked: true };
            case 'unlock':
                return { unlocked: true, reEncrypted: false };
            case 'lock':
                return { locked: true };
            case 'setPin':
                return { enabled: true };
            case 'changePin':
                return { changed: true };
            case 'removePin':
                return { removed: true };
            case 'forgetLockedSession':
                return { forgotten: true };
            case 'resetSession':
                return { rebuilt: true };
            default:
                throw new Error(`unexpected custom method ${method}`);
        }
    });
    const connect = vi.fn(async () => undefined);
    const fetchSelf = vi.fn(async () => null);
    const instances: unknown[] = [];
    return { invokeCustom, connect, fetchSelf, instances };
});

vi.mock('@mtcute/web', () => ({
    TelegramWorkerPort: class {
        invokeCustom = portMocks.invokeCustom;
        connect = portMocks.connect;
        storage = {
            self: { fetch: portMocks.fetchSelf, getCached: () => null },
        };
        constructor(_opts: unknown) {
            portMocks.instances.push(this);
        }
    },
    TelegramClient: class {
        constructor(_opts: unknown) {}
        getMe = vi.fn(async () => ({ id: 1 }));
    },
}));

const lockStoreMocks = vi.hoisted(() => ({
    deleteLockParams: vi.fn(async () => undefined),
}));

vi.mock('@/lib/sessionLockStore', () => ({
    SESSION_LOCK_DB_NAME: 'hcloud-session-lock',
    SESSION_LOCK_STORE: 'sessionLock',
    readLockParams: vi.fn(async () => null),
    writeLockParams: vi.fn(async () => undefined),
    deleteLockParams: lockStoreMocks.deleteLockParams,
    hasLockParams: vi.fn(async () => false),
}));

class FakeSharedWorker {
    constructor(_url: URL, _opts?: unknown) {}
}

function seedLockDb(): Promise<void> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open('hcloud-session-lock', 1);
        req.onupgradeneeded = () => {
            req.result.createObjectStore('sessionLock');
        };
        req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('sessionLock', 'readwrite');
            tx.objectStore('sessionLock').put({ v: 1 }, 'lock');
            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
    });
}

function deleteDb(name: string): Promise<void> {
    return new Promise((resolve) => {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
    });
}

describe('session-lock page API', () => {
    const events: Event[] = [];
    const onEvent = (e: Event) => events.push(e);

    beforeEach(() => {
        (globalThis as unknown as { SharedWorker: unknown }).SharedWorker = FakeSharedWorker;
        window.addEventListener(SESSION_LOCK_CHANGED_EVENT, onEvent);
        events.length = 0;
        portMocks.invokeCustom.mockClear();
        portMocks.connect.mockClear();
        lockStoreMocks.deleteLockParams.mockClear();
        lockStoreMocks.deleteLockParams.mockImplementation(async () => undefined);
    });

    afterEach(async () => {
        window.removeEventListener(SESSION_LOCK_CHANGED_EVENT, onEvent);
        await deleteDb('hcloud-session-lock');
        await deleteDb('hcloud-mtproto');
    });

    it('hasLockEnvelope is false with no lock database', async () => {
        await expect(hasLockEnvelope()).resolves.toBe(false);
    });

    it('hasLockEnvelope is true once the lock record exists', async () => {
        await seedLockDb();
        await expect(hasLockEnvelope()).resolves.toBe(true);
    });

    it('getLockStatus asks the worker without connecting (no becomeReady)', async () => {
        const status = await getLockStatus();
        expect(status).toEqual({ hasEnvelope: true, locked: true });
        expect(portMocks.invokeCustom).toHaveBeenCalledWith('lockStatus');
        expect(portMocks.connect).not.toHaveBeenCalled();
    });

    it('unlockSession invokes unlock with the PIN, drops the handle, and announces', async () => {
        await getLockStatus();
        const portsBefore = portMocks.instances.length;
        expect(portsBefore).toBeGreaterThan(0);

        await unlockSession('123456');

        expect(portMocks.invokeCustom).toHaveBeenCalledWith('unlock', '123456');
        expect(events.map((e) => e.type)).toEqual([SESSION_LOCK_CHANGED_EVENT]);
        expect(SESSION_LOCK_CHANGED_EVENT).toBe('hcloud-session-lock-changed');

        // The cached handle was dropped: the next status check builds a new port.
        await getLockStatus();
        expect(portMocks.instances.length).toBeGreaterThan(portsBefore);
    });

    it.each([
        ['lockSession', lockSession, 'lock', []],
        ['setSessionPin', setSessionPin, 'setPin', ['123456']],
        ['changeSessionPin', changeSessionPin, 'changePin', ['123456', '654321']],
        ['removeSessionPin', removeSessionPin, 'removePin', ['123456']],
        ['forgetLockedSession', forgetLockedSession, 'forgetLockedSession', []],
    ] as const)(
        '%s invokes the worker method and announces the change',
        async (_name, fn, method, args) => {
            await (fn as (...a: string[]) => Promise<void>)(...args);
            expect(portMocks.invokeCustom).toHaveBeenCalledWith(method, ...args);
            expect(events.map((e) => e.type)).toEqual([SESSION_LOCK_CHANGED_EVENT]);
        }
    );

    it('resetLocalSession deletes the lock record best-effort', async () => {
        await resetLocalSession({ reload: false });
        expect(lockStoreMocks.deleteLockParams).toHaveBeenCalledTimes(1);
    });

    it('resetLocalSession still completes when deleting the lock record fails', async () => {
        lockStoreMocks.deleteLockParams.mockImplementation(async () => {
            throw new Error('IDB gone');
        });
        await expect(resetLocalSession({ reload: false })).resolves.toBeUndefined();
    });
});
