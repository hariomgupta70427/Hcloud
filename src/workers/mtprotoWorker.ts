/// <reference lib="webworker" />
import { BaseTelegramClient, IdbStorage, TelegramWorker } from '@mtcute/web';
import * as mtcute from '@mtcute/web';
import { SessionLockStorage } from '@/lib/encryptedStorage';
import {
    SESSION_LOCK_DB_NAME,
    deleteLockParams,
    readLockParams,
    writeLockParams,
} from '@/lib/sessionLockStore';
import { createLockParams, needsReEncrypt, verifyLockParams } from '@/lib/sessionLock';

/**
 * The ONE MTProto client for this browser.
 *
 * Runs inside a SharedWorker, so every tab talks to this single instance over a
 * MessagePort instead of opening its own connection. That is not an optimisation —
 * it is the correctness requirement from ARCHITECTURE-V3 §6 and R3. Two clients
 * sharing one `auth_key` race on `msg_id`/`seq` and can trigger
 * `AUTH_KEY_DUPLICATED`, which invalidates the session for every tab at once.
 *
 * ONE worker name, one client, for the lifetime of the browser session.
 *
 * Session reset and revocation are handled by the `resetSession` custom method
 * below, which rebuilds the client IN PLACE. The obvious alternative — versioning
 * the SharedWorker name so a fresh worker is created — is wrong: a SharedWorker is
 * keyed on (script URL, name), so a new name creates a SECOND worker while the old
 * one lives on as long as any tab holds a port to it. That would put two clients on
 * one auth key, i.e. manufacture the `AUTH_KEY_DUPLICATED` this design exists to
 * avoid.
 *
 * The session lives in IndexedDB (`IdbStorage`) and NEVER leaves the device.
 */

// api_id/api_hash are compile-time constants injected by vite.config.ts `define`.
// They ARE client-visible, by design — browser MTProto cannot work otherwise, and
// every third-party Telegram client ships its own. They are app identifiers and
// grant access to no account. See ARCHITECTURE-V3 §14; do not "fix" this.
const apiId = Number(import.meta.env.TELEGRAM_API_ID);
const apiHash = String(import.meta.env.TELEGRAM_API_HASH ?? '');

if (!Number.isFinite(apiId) || apiId <= 0 || !apiHash) {
    throw new Error(
        'mtproto worker: TELEGRAM_API_ID / TELEGRAM_API_HASH are missing from the build. ' +
        'Check the define block in vite.config.ts and the Vercel environment.'
    );
}

/** Must match MTPROTO_DB_NAME in src/lib/mtprotoPort.ts. */
const DB_NAME = 'hcloud-mtproto';

/**
 * S0 session lock — the encrypting wrapper around mtcute's storage.
 *
 * ONE wrapper for the lifetime of the client: the client reads its auth keys
 * through this object, so a key held here is what makes an otherwise sealed
 * session usable — and dropping it is what locks the session again. A fresh
 * wrapper is built only by `rebuild()` (sign-out / forget), where the session
 * is gone and the mode must be plain again. `lock()` deliberately keeps THIS
 * instance: the envelope still exists, so the mode must stay locked, not
 * silently reset to plain.
 *
 * The wrapper resolves envelope presence LAZILY via `ensureInit()` — nothing
 * here blocks module load on IndexedDB. The worker mounts synchronously at
 * module load (messages posted before mount are dropped), so no async init
 * may run before `worker.mount()` at the bottom of this file.
 */
let lockStorage = new SessionLockStorage(new IdbStorage(DB_NAME));

/* ── network tuning ──────────────────────────────────────────────────────────
 *
 * mtcute's defaults make DOWNLOAD structurally slower than UPLOAD, which the
 * 2.3a run measured as 1.52 MB/s read-back against 10.8 MB/s upload. Two
 * separate library-side caps, neither of them a Telegram limit:
 *
 *   • connection pool (network-manager.js:10 defaultConnectionCountDelegate)
 *       upload   → 8 connections (non-premium, dc != 2/4)
 *       download → 2 connections
 *     `downloadAsIterable` then runs poolSize × REQUESTS_PER_CONNECTION(3)
 *     workers, i.e. 6 in flight for download.
 *
 *   • mediaThrottle bytes-in-flight limiter (middlewares/media-throttle.js)
 *       upload   → 4 MiB
 *       download → 2 MiB non-premium, 16 MiB premium
 *
 * Both are raised here so that the READ PATH's concurrency is decided by our
 * own scheduler rather than silently by the library. This does NOT remove
 * Telegram's own limits — FLOOD_WAIT still applies, which is exactly what the
 * read-concurrency probe measures.
 *
 * The upload limiter is left alone: 4 MiB / 512 KiB = 8 parts in flight, which
 * is already above the 4 senders 2.3b uses, so raising it would change nothing
 * except make an upload measurement harder to attribute.
 */
const DOWNLOAD_CONNECTIONS = 8;
const DOWNLOAD_BYTES_IN_FLIGHT = 64 * 1024 * 1024;

/**
 * FLOOD_WAIT observations, drained by the page through `takeFloodWaits`.
 *
 * This exists because a rate-limited download is otherwise INVISIBLE.
 * `upload.getFile` is in mtcute's SILENTLY_SLEEP_METHODS with a 5 s threshold,
 * and `downloadAsIterable` calls it with `floodSleepThreshold: Infinity` and
 * `maxRetryCount: Infinity` internally — so any flood wait is slept through,
 * without a log line. Our own call sites bound that wait now (read-back passes
 * `stallTimeout`, the streaming reader passes bounded `tg.call` options), but
 * the log still matters: it is what proves a slow read was a throttled one.
 */
const floodWaits: Array<{ at: string; method: string; seconds: number }> = [];
const FLOOD_LOG_MAX = 200;

/* ── RPC trace ───────────────────────────────────────────────────────────────
 *
 * 🔴 WHY THIS IS IN THE WORKER AND NOT THE PAGE. The page can time
 * `await tg.call(...)`, but that one number contains a MessagePort hop to this worker,
 * a wait behind the media throttle, a flood-wait sleep, a retry loop, a DC connection
 * that may not exist yet, and finally the wire. The 2c60f64 logs accounted for 652 of
 * 655 ms and 966 of 968 ms with everything unexplained inside that single bucket —
 * complete arithmetic, no information. Only this side can split it.
 *
 * Two middlewares, outermost and innermost, around mtcute's own three:
 *
 *   outer total − inner total  =  time in the throttle, the flood-wait sleep and the
 *                                retry loop, i.e. queued inside mtcute
 *   inner total                =  sendRpc: pool wait, DC creation if this is the first
 *                                call to that DC, and the round trip itself
 *
 * The inner one can run several times per outer one, because both `floodWaiter` and
 * `internalErrorsHandler` retry by calling `next(ctx)` again — so attempts are counted
 * rather than assumed to be one.
 *
 * Non-destructive reads: the page filters by `startedAt`, so two concurrent streams can
 * both attribute their own RPCs instead of one draining the other's. `startedAt` is
 * `Date.now()` deliberately — a worker's `performance.now()` has its own time origin
 * and is not comparable with the page's.
 */
interface NetTraceEntry {
    seq: number;
    /** Wall clock, so the page can align it with its own request timeline. */
    startedAt: number;
    method: string;
    kind: string;
    dcId: number | null;
    /**
     * Did a connection to that DC already exist when the call was made?
     *
     * `false` means this call paid for `_getOtherDc` — finding the DC options, loading
     * or negotiating its auth key and connecting — before any byte moved. Read from a
     * private field of mtcute 0.32.1's NetworkManager; absent is reported as `null`
     * rather than guessed.
     */
    dcExisted: boolean | null;
    /**
     * Connection OBJECTS in the pool for this (dc, kind), and how many are actually
     * connected when the call is made.
     *
     * 🔴 THESE ARE NOT THE SAME NUMBER, and §21.9 read the first as if it were the
     * second. `MultiSessionConnection.getPoolSize()` returns `_connections.length` —
     * objects — and `setCount(count, connect = this.params.isMainConnection)` leaves a
     * non-main pool's connections UNCONNECTED at construction. Worse,
     * `_pickConnection(loads, ready)` skips every unready connection as soon as one
     * ready connection exists, so a download pool of 8 objects can serve four
     * concurrent `upload.getFile` calls over ONE socket indefinitely. That would make
     * "download pool 8, scheduler peak 4" true and the effective parallelism 1.
     *
     * Reported so the next run measures it instead of arguing about it. Private fields
     * of mtcute 0.32.1; absent is `null`, never a guess.
     */
    poolObjects: number | null;
    poolReady: number | null;
    /** Time inside mtcute's throttle, flood-wait sleep and retry loop. */
    queuedMs: number;
    /** Time inside sendRpc, summed across attempts. */
    rpcMs: number;
    attempts: number;
    error: string | null;
    /**
     * True when the call ended because WE cancelled it, not because Telegram failed.
     *
     * 🔴 THE d3a32ea LOG SAID "4 returned an error" WITH NO NAME, on calls that took
     * 12-15 ms. Those were the seek aborts doing exactly what they are for. Filing a
     * deliberate cancellation under "error" invites the next reader to hunt a server
     * fault that never happened — the same mislabelling as calling a broken bridge a
     * codec fault, aimed at whoever reads the log next.
     */
    aborted: boolean;
}

/** Is this failure our own cancellation? */
function looksAborted(err: unknown, message: string): boolean {
    const name = (err as { name?: unknown })?.name;
    if (name === 'AbortError') return true;
    return /abort|cancell?ed|supersed/i.test(message);
}

const NET_TRACE_MAX = 400;
const netTrace: NetTraceEntry[] = [];
let netTraceSeq = 0;
let netTraceDropped = 0;

interface TraceCtx {
    request: { _: string };
    params?: { kind?: string; dcId?: number };
    manager?: {
        _dcConnections?: Map<number, Record<string, { _connections?: Array<{ isConnected?: boolean }> }>>;
        getPrimaryDcId?: () => number;
    };
}

/** Keyed on ctx: every mtcute middleware forwards the same object to `next`. */
const traceSlots = new WeakMap<object, NetTraceEntry>();

function traceOuter() {
    return async (ctx: TraceCtx, next: (c: TraceCtx) => Promise<unknown>) => {
        let entry: NetTraceEntry | null = null;
        const startedAt = performance.now();
        try {
            const kind = ctx.params?.kind ?? 'main';
            let dcId: number | null = null;
            let dcExisted: boolean | null = null;
            let poolObjects: number | null = null;
            let poolReady: number | null = null;
            try {
                dcId = ctx.params?.dcId ?? ctx.manager?.getPrimaryDcId?.() ?? null;
                const conns = ctx.manager?._dcConnections;
                if (conns && typeof conns.get === 'function' && dcId !== null) {
                    const dc = conns.get(dcId);
                    dcExisted = dc !== undefined;
                    const list = dc?.[kind]?._connections;
                    if (Array.isArray(list)) {
                        poolObjects = list.length;
                        poolReady = list.filter((c) => c?.isConnected === true).length;
                    }
                }
            } catch {
                // Instrumentation must never be able to fail an RPC.
            }
            entry = {
                seq: ++netTraceSeq,
                startedAt: Date.now(),
                method: ctx.request._,
                kind,
                dcId,
                dcExisted,
                poolObjects,
                poolReady,
                queuedMs: 0,
                rpcMs: 0,
                attempts: 0,
                error: null,
                aborted: false,
            };
            traceSlots.set(ctx as object, entry);
        } catch {
            entry = null;
        }

        try {
            const res = await next(ctx);
            if (entry) {
                const err = (res as { _?: string; errorMessage?: string } | undefined);
                if (err && err._ === 'mt_rpc_error') {
                    entry.error = err.errorMessage ?? 'rpc_error';
                    entry.aborted = looksAborted(undefined, entry.error);
                }
            }
            return res;
        } catch (err) {
            if (entry) {
                entry.error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
                entry.aborted = looksAborted(err, entry.error);
            }
            throw err;
        } finally {
            if (entry) {
                const total = performance.now() - startedAt;
                entry.queuedMs = Math.round(Math.max(0, total - entry.rpcMs) * 100) / 100;
                entry.rpcMs = Math.round(entry.rpcMs * 100) / 100;
                if (netTrace.length >= NET_TRACE_MAX) {
                    netTrace.shift();
                    netTraceDropped++;
                }
                netTrace.push(entry);
            }
        }
    };
}

function traceInner() {
    return async (ctx: TraceCtx, next: (c: TraceCtx) => Promise<unknown>) => {
        const entry = traceSlots.get(ctx as object);
        if (!entry) return next(ctx);
        const startedAt = performance.now();
        entry.attempts++;
        try {
            return await next(ctx);
        } finally {
            entry.rpcMs += performance.now() - startedAt;
        }
    };
}

/**
 * mtcute exports its middleware bundle as `networkMiddlewares` from index.js,
 * but the value is absent from index.d.ts (verified against 0.32.1). Typed here
 * rather than deep-imported, because `@mtcute/core/network/middlewares/*` is not
 * in the package's `exports` map and would fail to resolve.
 *
 * Asserted at module load: if a future version drops or renames the export, the
 * worker fails loudly instead of silently reverting to the default caps and
 * quietly halving read throughput again.
 */
interface NetworkMiddlewareBundle {
    mediaThrottle: (p?: {
        getResourceLimit?: (kind: string, isPremium: boolean) => number;
    }) => unknown;
    floodWaiter: (o: {
        onBeforeWait?: (ctx: { request: { _: string } }, seconds: number) => void;
    }) => unknown;
    internalErrorsHandler: (o: Record<string, never>) => unknown;
}

const middlewareBundle = (mtcute as unknown as { networkMiddlewares?: NetworkMiddlewareBundle })
    .networkMiddlewares;

if (
    !middlewareBundle ||
    typeof middlewareBundle.mediaThrottle !== 'function' ||
    typeof middlewareBundle.floodWaiter !== 'function' ||
    typeof middlewareBundle.internalErrorsHandler !== 'function'
) {
    throw new Error(
        'mtproto worker: @mtcute/web no longer exports networkMiddlewares with ' +
        'mediaThrottle/floodWaiter/internalErrorsHandler. The read-path tuning in this ' +
        'file depends on rebuilding that bundle; fix it rather than falling back to ' +
        'defaults, which cap downloads at 2 MiB in flight.'
    );
}

/* ── S0 session lock: direct IndexedDB access to mtcute's auth stores ───────
 *
 * The wrapper can seal/unseal rows but cannot LIST them — migrations need the
 * row inventory (which DCs, which temp idxs). These helpers read/write
 * mtcute's own stores directly, in exactly the row shapes its IdbStorage
 * writes (`authKeys`: {dc, key}, keyPath 'dc'; `tempAuthKeys`:
 * {dc, idx, key, expiresAt}, keyPath ['dc', 'idx'] — verified against
 * @mtcute/web 0.32.1 `idb/repository/auth-keys.js`). They never touch the
 * lock DB; that one belongs to sessionLockStore.
 *
 * Reads open the database WITHOUT a version, like the page-side
 * `hasPersistedAuthKey`: no upgrade, no schema change. A missing store
 * means "no rows", never an error — a fresh profile has no authKeys store
 * until the first handshake.
 */

interface AuthKeyRow {
    dc: number;
    key: Uint8Array;
}

interface TempAuthKeyRow {
    dc: number;
    idx: number;
    key: Uint8Array;
    expiresAt: number;
}

/** Cross-tab lock notice. One channel for the worker's lifetime; posting is best-effort. */
let lockChannel: BroadcastChannel | null = null;

function announceLockChange(type: 'unlocked' | 'locked' | 'removed'): void {
    try {
        lockChannel ??= new BroadcastChannel('hcloud-session-lock');
        lockChannel.postMessage({ type });
    } catch {
        // Cross-tab notice is best-effort: the calling tab still drops its
        // handle and announces on window, so it re-resolves regardless.
    }
}

function openMtprotoDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('Could not open the session database.'));
    });
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
    });
}

function idbTransactionDone(tx: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
    });
}

async function readAuthRows(): Promise<AuthKeyRow[]> {
    const db = await openMtprotoDb();
    try {
        if (!db.objectStoreNames.contains('authKeys')) return [];
        return await idbRequest(
            db.transaction('authKeys', 'readonly').objectStore('authKeys').getAll(),
        );
    } finally {
        // Closing immediately would abort the transaction above; defer.
        setTimeout(() => db.close(), 0);
    }
}

async function readTempRows(): Promise<TempAuthKeyRow[]> {
    const db = await openMtprotoDb();
    try {
        if (!db.objectStoreNames.contains('tempAuthKeys')) return [];
        return await idbRequest(
            db.transaction('tempAuthKeys', 'readonly').objectStore('tempAuthKeys').getAll(),
        );
    } finally {
        setTimeout(() => db.close(), 0);
    }
}

/** Single-row reads, for the "did it vanish or is it corrupt?" check below. */
async function readAuthRow(dc: number): Promise<AuthKeyRow | undefined> {
    const db = await openMtprotoDb();
    try {
        if (!db.objectStoreNames.contains('authKeys')) return undefined;
        return await idbRequest(
            db.transaction('authKeys', 'readonly').objectStore('authKeys').get(dc),
        );
    } finally {
        setTimeout(() => db.close(), 0);
    }
}

async function readTempRow(dc: number, idx: number): Promise<TempAuthKeyRow | undefined> {
    const db = await openMtprotoDb();
    try {
        if (!db.objectStoreNames.contains('tempAuthKeys')) return undefined;
        return await idbRequest(
            db.transaction('tempAuthKeys', 'readonly').objectStore('tempAuthKeys').get([dc, idx]),
        );
    } finally {
        setTimeout(() => db.close(), 0);
    }
}

async function writeAuthRows(rows: AuthKeyRow[]): Promise<void> {
    if (rows.length === 0) return;
    const db = await openMtprotoDb();
    try {
        const tx = db.transaction('authKeys', 'readwrite');
        const os = tx.objectStore('authKeys');
        for (const row of rows) os.put(row);
        await idbTransactionDone(tx);
    } finally {
        setTimeout(() => db.close(), 0);
    }
}

async function writeTempRows(rows: TempAuthKeyRow[]): Promise<void> {
    if (rows.length === 0) return;
    const db = await openMtprotoDb();
    try {
        const tx = db.transaction('tempAuthKeys', 'readwrite');
        const os = tx.objectStore('tempAuthKeys');
        for (const row of rows) os.put(row);
        await idbTransactionDone(tx);
    } finally {
        setTimeout(() => db.close(), 0);
    }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

/**
 * One decrypted copy of every auth row, plus the exact stored bytes for
 * rollback. Enumerated from the stores directly (so no row is missed) and
 * opened through the wrapper (so a sealed row is decrypted with the held
 * key). `now = 0` for temp rows: the inner repo treats a row as expired
 * only when `expiresAt < now`, and a migration must see even an expired
 * temp key — dropping one silently would change the session.
 */
interface AuthSnapshot {
    auth: Array<{ dc: number; plain: Uint8Array; stored: Uint8Array }>;
    temp: Array<{
        dc: number;
        idx: number;
        plain: Uint8Array;
        stored: Uint8Array;
        expiresAt: number;
    }>;
}

async function snapshotDecryptedRows(): Promise<AuthSnapshot> {
    const authRows = await readAuthRows();
    const tempRows = await readTempRows();
    const auth: AuthSnapshot['auth'] = [];
    for (const row of authRows) {
        const plain = await lockStorage.authKeys.get(row.dc);
        if (plain === null) {
            // A row deleted between enumerate and read (temp-key rotation on
            // a live client) is gone, not corrupt — skip it. A row that is
            // still there but cannot be opened is a real failure: abort
            // before anything is re-sealed.
            if (await readAuthRow(row.dc)) {
                throw new Error(`Auth key for DC ${row.dc} could not be opened.`);
            }
            continue;
        }
        auth.push({ dc: row.dc, plain, stored: row.key });
    }
    const temp: AuthSnapshot['temp'] = [];
    for (const row of tempRows) {
        const plain = await lockStorage.authKeys.getTemp(row.dc, row.idx, 0);
        if (plain === null) {
            if (await readTempRow(row.dc, row.idx)) {
                throw new Error(`Temp auth key for DC ${row.dc} could not be opened.`);
            }
            continue;
        }
        temp.push({ dc: row.dc, idx: row.idx, plain, stored: row.key, expiresAt: row.expiresAt });
    }
    return { auth, temp };
}

/** Write the snapshot's plaintext back through the wrapper (seals when a key is held). */
async function rewriteRows(snapshot: AuthSnapshot): Promise<void> {
    for (const row of snapshot.auth) {
        await lockStorage.authKeys.set(row.dc, row.plain);
    }
    for (const row of snapshot.temp) {
        await lockStorage.authKeys.setTemp(row.dc, row.idx, row.plain, row.expiresAt);
    }
}

/** Read every rewritten row back through the wrapper and compare bytes. */
async function verifyRows(snapshot: AuthSnapshot): Promise<void> {
    for (const row of snapshot.auth) {
        const back = await lockStorage.authKeys.get(row.dc);
        if (back === null) {
            // Same vanish-vs-corrupt distinction as the snapshot: a row the
            // live client deleted after the rewrite has nothing to verify.
            if (await readAuthRow(row.dc)) {
                throw new Error(`Auth key for DC ${row.dc} did not verify after re-sealing.`);
            }
            continue;
        }
        if (!bytesEqual(back, row.plain)) {
            throw new Error(`Auth key for DC ${row.dc} did not verify after re-sealing.`);
        }
    }
    for (const row of snapshot.temp) {
        const back = await lockStorage.authKeys.getTemp(row.dc, row.idx, 0);
        if (back === null) {
            if (await readTempRow(row.dc, row.idx)) {
                throw new Error(`Temp auth key for DC ${row.dc} did not verify after re-sealing.`);
            }
            continue;
        }
        if (!bytesEqual(back, row.plain)) {
            throw new Error(`Temp auth key for DC ${row.dc} did not verify after re-sealing.`);
        }
    }
}

/** Restore the EXACT stored bytes (packed ciphertext included) via direct puts. */
async function restoreStoredRows(snapshot: AuthSnapshot): Promise<void> {
    await writeAuthRows(snapshot.auth.map(({ dc, stored }) => ({ dc, key: stored })));
    await writeTempRows(
        snapshot.temp.map(({ dc, idx, stored, expiresAt }) => ({
            dc,
            idx,
            key: stored,
            expiresAt,
        })),
    );
}

/** Verify plaintext rows landed as plaintext (removePin), by direct read. */
async function verifyPlainRows(snapshot: AuthSnapshot): Promise<void> {
    const authRows = await readAuthRows();
    for (const row of snapshot.auth) {
        const back = authRows.find((r) => r.dc === row.dc);
        if (!back || !bytesEqual(back.key, row.plain)) {
            throw new Error(`Auth key for DC ${row.dc} did not verify after unsealing.`);
        }
    }
    const tempRows = await readTempRows();
    for (const row of snapshot.temp) {
        const back = tempRows.find((r) => r.dc === row.dc && r.idx === row.idx);
        if (!back || !bytesEqual(back.key, row.plain)) {
            throw new Error(`Temp auth key for DC ${row.dc} did not verify after unsealing.`);
        }
    }
}

function createClient(): BaseTelegramClient {
    return new BaseTelegramClient({
        apiId,
        apiHash,
        storage: lockStorage.storage,
        // mtcute's web entry defaults to its WebSocket transport, which is what makes
        // this work from a browser at all: raw TCP MTProto is impossible here, and the
        // wss://*.web.telegram.org endpoints are reachable from any origin (R1).
        network: {
            connectionCount: (kind, dcId, isPremium) => {
                if (kind === 'download') return DOWNLOAD_CONNECTIONS;
                // Everything else keeps TDLib's numbers, reproduced rather than
                // delegated because the default function is not exported.
                if (kind === 'main') return 0;
                if (kind === 'upload') return isPremium || (dcId !== 2 && dcId !== 4) ? 8 : 4;
                return 2; // downloadSmall
            },
            // Replaces the default bundle, so all three middlewares are restated.
            // Dropping floodWaiter or internalErrorsHandler here would remove retry
            // and error recovery from every call in the app.
            //
            // The two trace middlewares are the OUTERMOST and INNERMOST links, and the
            // gap between them is what attributes a slow read. They only measure: both
            // swallow their own faults so instrumentation can never fail an RPC.
            middlewares: [
                traceOuter(),
                middlewareBundle.mediaThrottle({
                    getResourceLimit: (kind, isPremium) => {
                        if (kind === 'upload') return 4 * 1024 * 1024;
                        if (kind === 'download') return DOWNLOAD_BYTES_IN_FLIGHT;
                        return isPremium ? 16 * 1024 * 1024 : 2 * 1024 * 1024;
                    },
                }),
                middlewareBundle.floodWaiter({
                    onBeforeWait: (ctx, seconds) => {
                        if (floodWaits.length >= FLOOD_LOG_MAX) floodWaits.shift();
                        floodWaits.push({
                            at: new Date().toISOString(),
                            method: ctx.request._,
                            seconds,
                        });
                    },
                }),
                middlewareBundle.internalErrorsHandler({}),
                traceInner(),
            ],
        } as ConstructorParameters<typeof BaseTelegramClient>[0]['network'],
    });
}

function deleteDb(name: string): Promise<void> {
    return new Promise((resolve) => {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        // Deletion blocks while a connection is open. The client is closed before we
        // get here, so this should not fire; resolve anyway rather than hang.
        req.onblocked = () => resolve();
    });
}

let client: BaseTelegramClient | null = null;
let worker: TelegramWorker<CustomMethods> | null = null;

/**
 * Tear the client down and build a fresh one, in this same worker.
 *
 * Storage deletion happens HERE rather than in the page, because the worker owns
 * the IndexedDB connection: deleting from the page while the client still holds it
 * open blocks. Doing both on this side removes the cross-context ordering problem
 * entirely.
 *
 * `TelegramWorker.destroy()` only unregisters the message handler and clears the
 * heartbeat — it does not terminate the SharedWorker, and `@mtcute/web`'s
 * `setupSharedWorker()` is idempotent with handlers kept in a swappable Set. So a
 * fresh `TelegramWorker` can mount into the same scope. Verified against
 * @mtcute/core 0.32.1.
 */
/**
 * Tear the client down and build a fresh one, in this same worker.
 *
 * `wipeMtprotoDb` + `freshStorage` is the sign-out path (`rebuild()`):
 * the session is gone, so the storage is wiped and the wrapper is rebuilt
 * in plain mode. `lock()` passes false/false: the envelope still exists,
 * so the SAME wrapper must survive — only the client (and the live
 * connections holding the key in memory) dies. Destroying the client
 * without wiping is what makes "lock" actually lock: a live connection
 * keeps working off the key in memory until it is killed.
 */
async function rebuildClient(opts: {
    wipeMtprotoDb: boolean;
    freshStorage: boolean;
}): Promise<void> {
    const oldWorker = worker;
    const oldClient = client;
    worker = null;
    client = null;

    // Unregister first so no request lands on a client that is about to close.
    oldWorker?.destroy();
    if (oldClient) {
        try {
            await oldClient.destroy();
        } catch {
            // Already dead, or the connection was revoked server-side. Either way the
            // point is that it stops being used.
        }
    }

    if (opts.wipeMtprotoDb) await deleteDb(DB_NAME);
    if (opts.freshStorage) lockStorage = new SessionLockStorage(new IdbStorage(DB_NAME));

    client = createClient();
    worker = new TelegramWorker({ client, customMethods, onLastDisconnected: 'nothing' });
    worker.mount();
}

async function rebuild(): Promise<void> {
    await rebuildClient({ wipeMtprotoDb: true, freshStorage: true });
}

const customMethods = {
    /**
     * Dispose the client, wipe its storage, and construct a fresh one.
     *
     * The response is sent from the handler that is being torn down. `respond` is a
     * captured postMessage bound to the port, not to the handler registry, so it
     * still delivers — but callers are written not to depend on it, because the
     * useful signal is that the NEXT connection lands on a fresh client.
     *
     * Sign-out also deletes the lock record (and the lock database): without
     * its auth rows the envelope is useless, and a later boot would show a
     * lock screen for a session that no longer exists.
     */
    async resetSession(): Promise<{ rebuilt: true }> {
        try {
            await deleteLockParams();
        } catch {
            // The database delete below is the backstop for a stranded record.
        }
        await deleteDb(SESSION_LOCK_DB_NAME);
        await rebuild();
        return { rebuilt: true };
    },

    /* ── S0 session lock ─────────────────────────────────────────────────────
     *
     * PINs cross as method arguments and the reference is dropped after
     * deriving — a PIN is never stored anywhere, not even hashed. The
     * derived key lives in this worker's memory only, non-extractable.
     *
     * NO client rebuild is needed on unlock: mtcute's NetworkManager reads
     * the auth key from the provider ON DEMAND per connection, and the
     * wrapper serves the decrypted key once it is held — so a client built
     * while locked reads decrypted keys on its first connection AFTER
     * unlock. `lock()` DOES rebuild, because live connections hold the
     * key in memory and must die.
     */

    /**
     * Is a lock set, and does this worker hold the key? The page asks this
     * BEFORE connecting, so it can show the PIN screen instead of a
     * connect attempt that cannot succeed.
     */
    async lockStatus(): Promise<{ hasEnvelope: boolean; locked: boolean }> {
        const hasEnvelope = await lockStorage.ensureInit();
        return { hasEnvelope, locked: hasEnvelope && !lockStorage.hasKey() };
    },

    /**
     * Derive the key from the PIN and hold it. On a stale lock (older
     * iteration count) the rows are re-sealed under a fresh lock at
     * current parameters — the user already typed the PIN, so the upgrade
     * costs them nothing. Rollback on any failure: old key, old rows,
     * old record — a failed re-seal must never brick the session.
     */
    async unlock(pin: string): Promise<{ unlocked: true; reEncrypted: boolean }> {
        await lockStorage.ensureInit();
        const params = await readLockParams();
        if (!params) throw new Error('No session lock is set on this device.');
        const key = await verifyLockParams(pin, params);
        lockStorage.holdKey(key);
        let reEncrypted = false;
        if (needsReEncrypt(params)) {
            const snapshot = await snapshotDecryptedRows();
            const { params: newParams, key: newKey } = await createLockParams(pin);
            try {
                lockStorage.holdKey(newKey);
                await rewriteRows(snapshot);
                await writeLockParams(newParams);
                await verifyRows(snapshot);
                reEncrypted = true;
            } catch (err) {
                lockStorage.holdKey(key);
                try {
                    await restoreStoredRows(snapshot);
                } catch {
                    // Best-effort: the throw below still reports the failure.
                }
                try {
                    await writeLockParams(params);
                } catch {
                    // Best-effort: see above.
                }
                throw err;
            }
        }
        announceLockChange('unlocked');
        return { unlocked: true, reEncrypted };
    },

    /**
     * Drop the key and kill the live client, on the SAME wrapper (the
     * envelope still exists, so the mode must stay locked). The next
     * client built on this wrapper cannot connect until an unlock.
     */
    async lock(): Promise<{ locked: true }> {
        await lockStorage.ensureInit();
        if (lockStorage.getMode() === 'plain') {
            throw new Error('No session lock is set on this device.');
        }
        lockStorage.dropKey();
        await rebuildClient({ wipeMtprotoDb: false, freshStorage: false });
        announceLockChange('locked');
        return { locked: true };
    },

    /**
     * Seal the signed-in session under a PIN. Signed-in only: the mode
     * must be plain and at least one plaintext auth row must exist.
     * Any failure restores the exact original rows, deletes the lock
     * record, and drops the key — the session stays plaintext.
     */
    async setPin(pin: string): Promise<{ enabled: true }> {
        await lockStorage.ensureInit();
        if (lockStorage.getMode() !== 'plain') {
            throw new Error('Session is already locked — change or remove the PIN instead.');
        }
        const storedAuth = await readAuthRows();
        if (storedAuth.length === 0) {
            throw new Error('Nothing to lock yet — sign in first.');
        }
        const snapshot = await snapshotDecryptedRows();
        const { params, key } = await createLockParams(pin);
        await writeLockParams(params);
        lockStorage.holdKey(key);
        try {
            await rewriteRows(snapshot);
            await verifyRows(snapshot);
        } catch (err) {
            try {
                await restoreStoredRows(snapshot);
            } catch {
                // Best-effort: the throw below still reports the failure.
            }
            try {
                await deleteLockParams();
            } catch {
                // Best-effort: see above.
            }
            lockStorage.dropKey();
            throw err;
        }
        announceLockChange('unlocked');
        return { enabled: true };
    },

    /**
     * Re-seal the session under a new PIN. Rollback on failure: old key,
     * old rows, old record. No broadcast — the mode never changes.
     */
    async changePin(oldPin: string, newPin: string): Promise<{ changed: true }> {
        await lockStorage.ensureInit();
        const oldParams = await readLockParams();
        if (!oldParams) throw new Error('No session lock is set on this device.');
        const oldKey = await verifyLockParams(oldPin, oldParams);
        lockStorage.holdKey(oldKey);
        const snapshot = await snapshotDecryptedRows();
        const { params: newParams, key: newKey } = await createLockParams(newPin);
        try {
            lockStorage.holdKey(newKey);
            await rewriteRows(snapshot);
            await writeLockParams(newParams);
            await verifyRows(snapshot);
        } catch (err) {
            lockStorage.holdKey(oldKey);
            try {
                await restoreStoredRows(snapshot);
            } catch {
                // Best-effort: the throw below still reports the failure.
            }
            try {
                await writeLockParams(oldParams);
            } catch {
                // Best-effort: see above.
            }
            throw err;
        }
        return { changed: true };
    },

    /**
     * Unseal the session back to plaintext and delete the lock record.
     * Rollback on failure restores the exact sealed rows (the record and
     * the held key are untouched, so the session stays unlocked).
     */
    async removePin(pin: string): Promise<{ removed: true }> {
        await lockStorage.ensureInit();
        const params = await readLockParams();
        if (!params) throw new Error('No session lock is set on this device.');
        const key = await verifyLockParams(pin, params);
        lockStorage.holdKey(key);
        const snapshot = await snapshotDecryptedRows();
        try {
            await writeAuthRows(snapshot.auth.map(({ dc, plain }) => ({ dc, key: plain })));
            await writeTempRows(
                snapshot.temp.map(({ dc, idx, plain, expiresAt }) => ({
                    dc,
                    idx,
                    key: plain,
                    expiresAt,
                })),
            );
            await verifyPlainRows(snapshot);
        } catch (err) {
            try {
                await restoreStoredRows(snapshot);
            } catch {
                // Best-effort: the throw below still reports the failure.
            }
            throw err;
        }
        await deleteLockParams();
        lockStorage.setPlain();
        announceLockChange('removed');
        return { removed: true };
    },

    /**
     * Forget a locked session whose PIN is lost: the sealed keys are wiped
     * and the device is signed out. The Telegram account itself is
     * unaffected — sign in again with a QR code. The lock-record delete is
     * best-effort; the wipe below is what must not fail.
     */
    async forgetLockedSession(): Promise<{ forgotten: true }> {
        try {
            await deleteLockParams();
        } catch {
            // Best-effort: the session wipe below still runs.
        }
        await rebuild();
        announceLockChange('removed');
        return { forgotten: true };
    },

    /**
     * Drain the FLOOD_WAIT observations recorded since the last call.
     *
     * Draining rather than reading: each observation belongs to exactly one run, so
     * a probe sweep can attribute waits to the concurrency level that caused them.
     */
    async takeFloodWaits(): Promise<Array<{ at: string; method: string; seconds: number }>> {
        return floodWaits.splice(0, floodWaits.length);
    },

    /**
     * Every RPC this worker made at or after `sinceMs`, with its time split.
     *
     * NOT a drain. Two streams can be in flight for the same file, and a destructive
     * read would let the first breakdown swallow the second's evidence — the same class
     * of mistake as reporting a cancellation as a shortfall. The ring is bounded and
     * reports how many entries it had to drop.
     */
    async netTrace(sinceMs: number): Promise<{ entries: NetTraceEntry[]; dropped: number }> {
        const from = Number.isFinite(sinceMs) ? sinceMs : 0;
        return { entries: netTrace.filter((e) => e.startedAt >= from), dropped: netTraceDropped };
    },
};

type CustomMethods = typeof customMethods;
export type MtprotoCustomMethods = CustomMethods;

client = createClient();
worker = new TelegramWorker({ client, customMethods, onLastDisconnected: 'nothing' });
worker.mount();
