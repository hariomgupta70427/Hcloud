import { TelegramClient, TelegramWorkerPort } from '@mtcute/web';
import { kvDestroy } from '@/lib/accountState';
import {
    SESSION_LOCK_DB_NAME,
    SESSION_LOCK_STORE,
    deleteLockParams,
} from '@/lib/sessionLockStore';
import { forgetClearedChannels } from '@/lib/storageChannel';
import { isTauriShell } from '@/lib/tauriShell';
import { pickWorkerMode, workerModeBlocker, type WorkerMode } from '@/lib/workerSupport';

/**
 * Custom methods exposed by src/workers/mtprotoWorker.ts.
 *
 * The index signature is required by mtcute's WorkerCustomMethods constraint, which
 * types the method table as a string-keyed record.
 */
export interface FloodWaitObservation {
    at: string;
    method: string;
    seconds: number;
}

/**
 * One RPC as the SharedWorker saw it. Mirrors `NetTraceEntry` in the worker.
 *
 * `queuedMs` is time inside mtcute's own middlewares — media throttle, flood-wait
 * sleep, retry loop. `rpcMs` is time inside `sendRpc`: waiting for a connection from
 * the pool, creating the DC if `dcExisted` is false, and the round trip. The page
 * cannot compute either; only the worker sits on both sides of them.
 */
export interface NetTraceEntry {
    seq: number;
    startedAt: number;
    method: string;
    kind: string;
    dcId: number | null;
    dcExisted: boolean | null;
    /**
     * Connection objects in the pool, and how many were actually connected.
     *
     * Not the same number. mtcute builds a non-main pool's connections unconnected and
     * `_pickConnection` prefers an already-ready one, so 8 objects can mean 1 live
     * socket carrying every concurrent read. `getPoolSize()` reports the first number.
     */
    poolObjects: number | null;
    poolReady: number | null;
    queuedMs: number;
    rpcMs: number;
    attempts: number;
    error: string | null;
    /** Set when the call ended because we cancelled it. Not a Telegram failure. */
    aborted: boolean;
}

interface MtprotoCustom {
    resetSession: () => Promise<{ rebuilt: true }>;
    takeFloodWaits: () => Promise<FloodWaitObservation[]>;
    netTrace: (sinceMs: number) => Promise<{ entries: NetTraceEntry[]; dropped: number }>;
    /** S0 session lock — implemented in src/workers/mtprotoWorker.ts. */
    lockStatus: () => Promise<{ hasEnvelope: boolean; locked: boolean }>;
    unlock: (pin: string) => Promise<{ unlocked: true; reEncrypted: boolean }>;
    lock: () => Promise<{ locked: true }>;
    setPin: (pin: string) => Promise<{ enabled: true }>;
    changePin: (oldPin: string, newPin: string) => Promise<{ changed: true }>;
    removePin: (pin: string) => Promise<{ removed: true }>;
    forgetLockedSession: () => Promise<{ forgotten: true }>;
    [name: string]: (...args: never[]) => Promise<unknown>;
}

/** S0 session lock — what `getLockStatus()` reports about the worker. */
export interface LockStatus {
    hasEnvelope: boolean;
    locked: boolean;
}

/** Announced on `window` after any session-lock mutation (unlock/lock/set/change/remove/forget). */
export const SESSION_LOCK_CHANGED_EVENT = 'hcloud-session-lock-changed';

/**
 * Page-side handle to the single MTProto client in the SharedWorker.
 *
 * One `TelegramWorkerPort` per tab, all pointing at the same SharedWorker, which
 * owns the only real connection (§6). `TelegramClient` is then layered on top of
 * the port purely to get the high-level methods (`signInQr`, `getMe`, …) — it does
 * not create a second client.
 */

/** Must match the dbName passed to IdbStorage in the worker. */
export const MTPROTO_DB_NAME = 'hcloud-mtproto';

/** mtcute's IdbStorage object store holding auth keys, one row per DC. */
const AUTH_KEYS_STORE = 'authKeys';

export class SharedWorkerUnavailableError extends Error {
    constructor(message?: string) {
        super(
            message ??
                'This browser does not support SharedWorker, which HCloud needs to keep a single ' +
                    'connection across tabs. Safari and some mobile browsers are affected.'
        );
        this.name = 'SharedWorkerUnavailableError';
    }
}

export function isSharedWorkerSupported(): boolean {
    return typeof SharedWorker !== 'undefined';
}

/**
 * A native shell hosts exactly one WebView, so a dedicated Worker has the same
 * single-client meaning a SharedWorker has in a browser with tabs.
 *
 * Detected, not assumed: Capacitor sets `window.Capacitor`, Tauri v2 sets
 * `window.__TAURI_INTERNALS__` (see `isTauriShell` in `tauriShell.ts` — the
 * single source of truth for that check, shared with the streaming path).
 * Both checks are guarded so a plain browser never takes this path.
 */
function isSingleWindowShell(): boolean {
    const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) return true;
    return isTauriShell();
}

/**
 * How this context can host the one MTProto client, decided by
 * packages/core/src/workerSupport.ts (unit-tested). 'dedicated' is only reachable in
 * a native single-window shell; in a tabbed browser it would mean one writer per tab.
 */
export function currentWorkerMode(): WorkerMode {
    return pickWorkerMode({
        hasSharedWorker: isSharedWorkerSupported(),
        hasWorker: typeof Worker !== 'undefined',
        singleWindow: isSingleWindowShell(),
    });
}

/** Can account mode run at all here? Shared or (native-only) dedicated worker. */
export function supportsMtprotoWorker(): boolean {
    return currentWorkerMode() !== 'unsupported';
}

export interface MtprotoHandle {
    port: TelegramWorkerPort<MtprotoCustom>;
    tg: TelegramClient;
}

let cached: MtprotoHandle | null = null;
let readiness: Promise<void> | null = null;

/**
 * Ask Telegram whether the cached `self` row is still a signed-in user.
 *
 * 🔴 A CACHED SELF ROW IS A CLAIM, NOT PROOF. mtcute persists it in IndexedDB and
 * `storage.self.fetch()` reads it back without a round trip, so an auth key that was
 * revoked elsewhere still reports a user id. Every later call then fails with
 * `AUTH_KEY_UNREGISTERED`, which is exactly the local-only drive and dead upload
 * that a real session reviewed. `getMe()` is a live `users.getUsers` call and is the
 * assertion architecture §17.6 requires before treating a restored session as signed in.
 *
 * The caller skips this only when there is NO cached self row: that is the
 * pre-login client the sign-in page needs in order to ask for a QR code.
 */
export async function ensureAuthorized(tg: Pick<TelegramClient, 'getMe'>): Promise<void> {
    await tg.getMe();
}

/**
 * Bring a freshly-constructed port to a state where high-level methods work.
 *
 * 🔴 THIS IS NOT OPTIONAL, and skipping it produces a bug that only ever hits real
 * users. `uploadFile` reads the signed-in user to pick the part-count cap:
 *
 *     // @mtcute/core/highlevel/methods/files/upload-file.js:101
 *     const maxPartCount = client.storage.self.getCached()?.isPremium ? … : …
 *
 * `getCached()` with no argument THROWS `MtArgumentError: User info is not cached
 * yet` when the cache is empty — the `?.` is dead code, mtcute meant `getCached(true)`.
 * So an empty cache turns the first upload into a hard failure at the very last
 * moment before bytes move.
 *
 * WHERE THAT CACHE LIVES, which is the part that makes this a real defect rather
 * than a lab quirk: it is `CurrentUserServiceProxy._cached` inside THIS TAB's
 * `TelegramWorkerPort` (worker/storage.js), not in the worker. It is populated only by
 *   • `store` / `storeFrom` / `update` — i.e. the sign-in path, in this tab; or
 *   • `fetch()` — an explicit read-through to the worker's storage; or
 *   • a `self_sync` broadcast, which the worker sends ONLY when some connection
 *     calls one of those, or notifyLoggedIn/notifyLoggedOut/importSession
 *     (worker/worker.js:223).
 *
 * No API call of any kind fills it — not a raw `users.getFullUser`, and not a
 * high-level `getFullChat` either. Which means the failure is not limited to
 * returning users on a restored session: a SECOND TAB opened seconds after a
 * successful sign-in fails identically, because the cache is per-port and
 * `self_sync` fires on change, not on connect.
 *
 * `TelegramWorkerPort.connect()` already does `_connect()` then
 * `storage.self.fetch()`. The explicit `fetch()` is still done here, then a cached
 * user is proved with `getMe()`. When there is no cached user, this is the unauthenticated
 * client used by the sign-in page and no assertion is attempted: `users.getUsers`
 * with `inputUserSelf` would fail before any QR or phone code could be requested.
 */
async function becomeReady(handle: MtprotoHandle): Promise<void> {
    await handle.port.connect();
    const self = await handle.port.storage.self.fetch();
    if (self) await ensureAuthorized(handle.tg);
}

/**
 * The one MTProto handle for this tab, ready to use.
 *
 * Async on purpose. Readiness is part of GETTING a client, so no caller can hold an
 * unready one and no caller has to remember a follow-up call — the alternative was a
 * synchronous getter plus an `ensureReady()` that every call site must not forget,
 * which is the same defect with extra steps.
 *
 * Idempotent per tab: repeated calls return the same port and await the same
 * readiness promise, because each new port counts as another connection on the
 * worker side. A failed readiness is not cached, so the next call retries.
 */
/**
 * Construct the tab's port to the SharedWorker if there is not one yet.
 *
 * This does NOT connect and does NOT run `becomeReady`: `getLockStatus()`
 * needs to ask the worker whether the session is locked BEFORE any
 * connection is attempted — `invokeCustom` works before `connect()` (the
 * port's invoker answers directly), so the lock question must not wait on
 * readiness. `getMtprotoClient()` layers readiness on top of this.
 */
function ensureCachedHandle(): MtprotoHandle {
    const mode = currentWorkerMode();
    if (mode === 'unsupported') {
        throw new SharedWorkerUnavailableError(workerModeBlocker(mode) ?? undefined);
    }

    if (!cached) {
        /*
         * 🔴 THE `new URL(..., import.meta.url)` MUST STAY INLINE INSIDE THE
         * CONSTRUCTOR CALL. Vite finds worker entries by matching the literal
         * `new Worker(new URL(...))` / `new SharedWorker(new URL(...))` pattern at
         * build time. Hoisting the URL into a variable makes Vite treat the .ts
         * file as a plain asset: it copies the file verbatim into dist as a `.ts`
         * with bare `@mtcute/web` imports, which the browser cannot execute. That
         * happened here once and only `dist/` inspection caught it, because dev
         * mode serves TypeScript and hides the bug completely.
         *
         * SharedWorker shares one client across tabs. A dedicated Worker is only
         * used in a native single-window shell, where there is exactly one page -
         * the worker mode module is what decides, never this call site.
         */
        const worker: SharedWorker | Worker =
            mode === 'shared'
                ? new SharedWorker(new URL('../workers/mtprotoWorker.ts', import.meta.url), {
                      type: 'module',
                      name: 'hcloud-mtproto',
                  })
                : new Worker(new URL('../workers/mtprotoWorker.ts', import.meta.url), {
                      type: 'module',
                      name: 'hcloud-mtproto',
                  });

        const port = new TelegramWorkerPort<MtprotoCustom>({ worker });
        // Wrapping the port rather than constructing a client with credentials: the
        // credentials and the connection live in the worker, not here.
        const tg = new TelegramClient({ client: port });

        cached = { port, tg };
    }

    return cached;
}

export async function getMtprotoClient(): Promise<MtprotoHandle> {
    const handle = ensureCachedHandle();

    if (!readiness) {
        readiness = becomeReady(handle).catch(async (err: unknown) => {
            readiness = null;
            // A revoked key must not leave this tab's guard claiming to be signed in.
            // The event refreshes every mounted guard; the reset clears the worker and
            // both IndexedDB stores so a retry starts from a genuinely signed-out state.
            await handleSessionRevocation(err);
            throw err;
        });
    }
    await readiness;
    return handle;
}

/**
 * Drain the worker's FLOOD_WAIT log.
 *
 * Needed because mtcute sleeps through download flood waits silently
 * (`upload.getFile` is in its SILENTLY_SLEEP_METHODS, and `downloadAsIterable`
 * passes `floodSleepThreshold: Infinity` internally). Our call sites bound the
 * wait (read-back `stallTimeout`, streaming-reader bounded `tg.call` options),
 * but without this log a throttled read would still be indistinguishable from
 * a slow one while the bound is running.
 */
export async function takeFloodWaits(): Promise<FloodWaitObservation[]> {
    if (!cached) return [];
    try {
        return await cached.port.invokeCustom('takeFloodWaits');
    } catch {
        return [];
    }
}

/**
 * The RPCs the worker made since `sinceMs`, with the queue/wire split.
 *
 * Read-only and non-destructive, so a second concurrent stream's breakdown still sees
 * its own calls. Returns nothing rather than throwing when the worker is not up: this
 * is diagnostics, and a diagnostic that can break a stream is worse than no diagnostic.
 */
export async function takeNetTrace(
    sinceMs: number
): Promise<{ entries: NetTraceEntry[]; dropped: number }> {
    if (!cached) return { entries: [], dropped: 0 };
    try {
        return await cached.port.invokeCustom('netTrace', sinceMs as never);
    } catch {
        return { entries: [], dropped: 0 };
    }
}

/**
 * The signed-in user's id as this tab currently knows it, or null when signed out.
 *
 * Reads the cache with `safe = true` so it reports emptiness instead of throwing —
 * this exists to make "is self populated?" observable in a transcript, and a probe
 * that throws would be useless for that.
 */
export function cachedSelfId(): number | null {
    const info = cached?.port.storage.self.getCached(true);
    return info ? Number(info.userId) : null;
}

/**
 * Is a persisted auth key already on this device?
 *
 * This exists because a gate that cannot fail is not a gate. The first version of
 * the Task 2.0 page reported "handshake completed in 88 ms" on a run that performed
 * NO handshake — it had simply reused a key persisted by an earlier login. Timing
 * cannot distinguish the two; the presence of a stored key can.
 *
 * Read directly rather than through the worker: this must be answerable BEFORE the
 * client connects, without causing a connection.
 */
export function hasPersistedAuthKey(): Promise<boolean> {
    return new Promise((resolve) => {
        let settled = false;
        const done = (v: boolean) => {
            if (!settled) {
                settled = true;
                resolve(v);
            }
        };

        // Open without a version so this never triggers an upgrade or creates the
        // database — if mtcute has not created it yet, there is no key.
        const req = indexedDB.open(MTPROTO_DB_NAME);
        req.onerror = () => done(false);
        req.onsuccess = () => {
            const db = req.result;
            try {
                if (!db.objectStoreNames.contains(AUTH_KEYS_STORE)) return done(false);
                const countReq = db.transaction(AUTH_KEYS_STORE, 'readonly')
                    .objectStore(AUTH_KEYS_STORE)
                    .count();
                countReq.onsuccess = () => done(countReq.result > 0);
                countReq.onerror = () => done(false);
            } catch {
                done(false);
            } finally {
                // Closing immediately would abort the transaction above; defer.
                setTimeout(() => db.close(), 0);
            }
        };
    });
}

/* ── S0 session lock ─────────────────────────────────────────────────────────
 *
 * The worker owns the derived key (in its memory) and the sealed auth rows.
 * This side only asks it questions and passes PINs through as method args —
 * a PIN is never stored here, and never leaves the tab except as an argument
 * to the worker's own method.
 *
 * After every MUTATING call the cached handle is dropped (same as
 * `resetLocalSession`): the worker just rebuilt or re-keyed its client, so a
 * port whose `TelegramClient` proxy was built against the old one must not
 * be reused. `SESSION_LOCK_CHANGED_EVENT` then tells every mounted session
 * guard to re-resolve.
 */

/**
 * Is a session-lock record stored on this device?
 *
 * Read directly, mirroring `hasPersistedAuthKey`: answerable BEFORE the
 * client connects, without causing a connection — and without the worker,
 * so the boot check can run before any port exists.
 */
export function hasLockEnvelope(): Promise<boolean> {
    return new Promise((resolve) => {
        let settled = false;
        const done = (v: boolean) => {
            if (!settled) {
                settled = true;
                resolve(v);
            }
        };

        // Open without a version so this never triggers an upgrade or creates the
        // database — if the lock was never set, there is no record.
        const req = indexedDB.open(SESSION_LOCK_DB_NAME);
        req.onerror = () => done(false);
        req.onsuccess = () => {
            const db = req.result;
            try {
                if (!db.objectStoreNames.contains(SESSION_LOCK_STORE)) return done(false);
                const countReq = db
                    .transaction(SESSION_LOCK_STORE, 'readonly')
                    .objectStore(SESSION_LOCK_STORE)
                    .count();
                countReq.onsuccess = () => done(countReq.result > 0);
                countReq.onerror = () => done(false);
            } catch {
                done(false);
            } finally {
                // Closing immediately would abort the transaction above; defer.
                setTimeout(() => db.close(), 0);
            }
        };
    });
}

/**
 * Ask the worker whether a lock exists and whether it currently holds the key.
 *
 * Constructs the port if needed but does NOT run `becomeReady`: the question
 * is answerable before any connection, and a locked session must never be
 * forced through a connect attempt just to learn it is locked.
 */
export async function getLockStatus(): Promise<LockStatus> {
    const handle = ensureCachedHandle();
    return handle.port.invokeCustom('lockStatus');
}

/**
 * Drop the cached handle + readiness, then announce the lock change.
 *
 * Called ONLY after a lock mutation succeeded: the worker rebuilt or
 * re-keyed its client, so the next `getMtprotoClient()` / `getLockStatus()`
 * must construct a fresh port against the new client.
 */
function dropHandleAndAnnounce(): void {
    cached = null;
    readiness = null;
    window.dispatchEvent(new Event(SESSION_LOCK_CHANGED_EVENT));
}

/** Unlock the session with the PIN. The worker holds the derived key after this. */
export async function unlockSession(pin: string): Promise<void> {
    const handle = ensureCachedHandle();
    await handle.port.invokeCustom('unlock', pin);
    dropHandleAndAnnounce();
}

/** Drop the derived key and kill live connections. The session stays sealed. */
export async function lockSession(): Promise<void> {
    const handle = ensureCachedHandle();
    await handle.port.invokeCustom('lock');
    dropHandleAndAnnounce();
}

/** Seal the signed-in session under a new PIN (signed-in, unlocked sessions only). */
export async function setSessionPin(pin: string): Promise<void> {
    const handle = ensureCachedHandle();
    await handle.port.invokeCustom('setPin', pin);
    dropHandleAndAnnounce();
}

/** Re-seal the session under a new PIN. The lock stays on throughout. */
export async function changeSessionPin(oldPin: string, newPin: string): Promise<void> {
    const handle = ensureCachedHandle();
    await handle.port.invokeCustom('changePin', oldPin, newPin);
    dropHandleAndAnnounce();
}

/** Unseal the session back to plaintext and delete the lock record. */
export async function removeSessionPin(pin: string): Promise<void> {
    const handle = ensureCachedHandle();
    await handle.port.invokeCustom('removePin', pin);
    dropHandleAndAnnounce();
}

/**
 * Forget a locked session whose PIN is lost: the sealed keys are wiped and
 * the device is signed out. The Telegram account itself is unaffected —
 * sign in again with a QR code.
 */
export async function forgetLockedSession(): Promise<void> {
    const handle = ensureCachedHandle();
    await handle.port.invokeCustom('forgetLockedSession');
    dropHandleAndAnnounce();
}

/**
 * Telegram errors that mean "this session is gone". Every one of these is
 * terminal: no amount of retrying will fix it, and continuing to show a signed-in
 * UI is a lie.
 *
 * AUTH_KEY_DUPLICATED is included because it is the exact hazard the
 * one-client-per-browser rule exists to prevent (R3) — if it ever fires, the
 * session must be discarded rather than fought over.
 */
const REVOKED_ERRORS = new Set([
    'AUTH_KEY_UNREGISTERED',
    'AUTH_KEY_INVALID',
    'AUTH_KEY_DUPLICATED',
    'SESSION_REVOKED',
    'SESSION_EXPIRED',
    'USER_DEACTIVATED',
    'USER_DEACTIVATED_BAN',
]);

export function isSessionRevoked(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false;
    const text = (err as { text?: unknown }).text;
    return typeof text === 'string' && REVOKED_ERRORS.has(text);
}

/**
 * Tear the local session down completely and drop it from memory.
 *
 * Deleting IndexedDB alone is not enough: the SharedWorker holds the auth key in
 * memory and would keep using it, so the app would look healthy after a revocation
 * until the next cold start. The worker's client must be destroyed first.
 *
 * `reload` defaults to true because a SharedWorker cannot be reliably replaced
 * within a page's lifetime — a reload is the honest way to get a clean one.
 */
export async function resetLocalSession(opts: { reload?: boolean } = {}): Promise<void> {
    const reload = opts.reload ?? false;
    const existing = cached;

    // Drop the local handle FIRST, so nothing reuses a port whose client is about to
    // be replaced. `readiness` goes with it: the next getMtprotoClient() must connect
    // and re-fetch `self` against the REBUILT client. Keeping the old promise would
    // leave this tab's proxy cache holding the previous user — signed out, but still
    // reporting an id.
    cached = null;
    readiness = null;

    if (existing) {
        try {
            // The worker disposes its client, deletes its own IndexedDB, and mounts a
            // fresh client — all in the same worker, under the same name.
            //
            // Storage deletion is the worker's job because it owns the IDB connection;
            // deleting from here while the client holds it open blocks.
            //
            // The response is sent by the handler being torn down, so it may not
            // arrive. That is not an error: the signal that matters is that the next
            // connection lands on a fresh client.
            await existing.port.invokeCustom('resetSession');
        } catch {
            /* see above — teardown is best-effort by design */
        }
    }

    // Non-session local state: the channel id cache and the discovery resume cache.
    await kvDestroy();
    forgetClearedChannels();

    // Sign-out must never strand a lock envelope: without its auth rows the
    // record is useless, and a later boot would show a lock screen for a
    // session that no longer exists. Best-effort — the worker's resetSession
    // already deletes the record and the lock database, so a failure here is
    // covered on that side.
    try {
        await deleteLockParams();
    } catch {
        /* best-effort — see above */
    }

    if (reload) window.location.reload();
}

/** Announced after a revoked session has actually been torn down, never before. */
export const SESSION_REVOKED_EVENT = 'hcloud-session-revoked';

interface RevocationDeps {
    reset: (opts: { reload?: boolean }) => Promise<void>;
    dispatch: (event: Event) => void;
}

const defaultRevocationDeps: RevocationDeps = {
    reset: (opts) => resetLocalSession(opts),
    dispatch: (event) => window.dispatchEvent(event),
};

let revocationInFlight: Promise<boolean> | null = null;

async function resetAndAnnounce(deps: RevocationDeps): Promise<boolean> {
    await deps.reset({ reload: false });
    deps.dispatch(new Event(SESSION_REVOKED_EVENT));
    return true;
}

/**
 * Handle a terminal "Telegram no longer accepts this key" error from ANY path —
 * readiness, channel discovery, upload, stream — not just the session guard.
 *
 * The guard used to be the only caller of `resetLocalSession`. A revoked key seen
 * by channel discovery therefore left the drive rendered and local-only: every
 * later operation failed the same way. One idempotent reset plus an event fixes
 * the shared state once; the mounted guards refresh and send the user to sign-in.
 */
export async function handleSessionRevocation(
    err: unknown,
    deps: RevocationDeps = defaultRevocationDeps
): Promise<boolean> {
    if (!isSessionRevoked(err)) return false;
    if (deps !== defaultRevocationDeps) return resetAndAnnounce(deps);
    if (!revocationInFlight) {
        revocationInFlight = resetAndAnnounce(deps).finally(() => {
            revocationInFlight = null;
        });
    }
    return revocationInFlight;
}
