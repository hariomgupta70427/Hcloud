import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getStreamReader } from '@/lib/streamBridge';
import { mintStreamToken, validateStreamToken } from '@/lib/streamToken';
import { isTauriShell } from '@/lib/tauriShell';

/**
 * JS half of the desktop Range seam (PLAN D4, Phase 3 Track B).
 *
 * The Rust side (`src-tauri/src/range_seam.rs`) serves `hcloud-range://`
 * requests from the media element. It cannot read Telegram itself, so for
 * any file that is not already a local disk file it asks this module for
 * the exact bytes it needs:
 *
 *   Rust emits `hcloud-range-need-chunk` { requestId, manifestId, token,
 *   start, end }  →  this listener reads that 1 MiB piece through the
 *   existing `TelegramFileReader` (the same reader + chunk cache the
 *   Service Worker path uses)  →  answers with
 *   `invoke('hcloud_range_chunk', { requestId, data })` with data base64.
 *
 * Rust enforces the wait (30 s per piece, then 504) and assembles the
 * pieces; JS never holds more than one piece in flight per request. A
 * whole multi-GB file is never buffered on either side.
 *
 * Token discipline is the same as the SW path: the URL mints a token from
 * `streamToken.ts`, and this module validates it BEFORE any manifest or
 * Telegram work — an expired, revoked or wrong-manifest token is refused
 * here, not after bytes have been spent.
 *
 * LOCAL-DISK SOURCE (a) IS NOT WIRED (Phase 3 recheck, 29 Nov 2026,
 * finding 8): `setRangeCacheRoot` / `registerLocalFile` below are never
 * called by app code — there is no download cache and no sync root, so
 * no cache root is ever set and every range request takes the JS
 * chunk-bridge path (source (b)) even for files already on disk. The
 * functions stay as the tested API for the day a cache/sync root exists;
 * until then nothing may present source (a) as a shipped capability.
 * A structural test (`src/test/desktopFixes.test.ts`) pins the "never
 * called" fact.
 */

/** Event Rust emits when it needs one piece of a Telegram file. */
export const RANGE_CHUNK_EVENT = 'hcloud-range-need-chunk';

/** One piece per request: 1 MiB, matching the reader's chunk cache unit. */
export const RANGE_CHUNK_MAX_BYTES = 1024 * 1024;

export interface ChunkRequest {
    requestId: number;
    manifestId: string;
    token: string;
    start: number;
    end: number;
}

export interface ChunkAnswer {
    requestId: number;
    /** Base64 of the piece. Absent when `error` is set. */
    data?: string;
    /** 'unauthorized' | 'range-too-large' | 'flood_wait' | 'read-failed'. */
    error?: string;
    /** Present only for 'flood_wait': seconds Telegram asked us to wait. */
    retryAfterSeconds?: number;
}

export interface ChunkProviderDeps {
    tokenValid: (token: string | null, manifestId: string) => boolean;
    readRange: (
        manifestId: string,
        start: number,
        end: number,
        signal: AbortSignal
    ) => Promise<Uint8Array>;
}

function defaultDeps(log: (line: string) => void): ChunkProviderDeps {
    return {
        tokenValid: (token, manifestId) => validateStreamToken(token, manifestId),
        readRange: async (manifestId, start, end, signal) => {
            const reader = await getStreamReader(manifestId, log);
            return reader.readAll(start, end, signal);
        },
    };
}

/** FLOOD_WAIT seconds, or null. Telegram reports it as `FLOOD_WAIT_42` (an
 *  mtcute error object with `text`/`seconds`) or as `FLOOD_WAIT 30` in a
 *  message string; both shapes are handled, because the distinction between
 *  "throttled, retry later" and "broken" is exactly what the player needs. */
export function floodWaitSeconds(err: unknown): number | null {
    const e = err as { text?: unknown; seconds?: unknown; message?: unknown };
    const text =
        typeof e?.text === 'string'
            ? e.text
            : typeof e?.message === 'string'
              ? e.message
              : '';
    const m = /FLOOD_WAIT[_\s](\d+)/.exec(text);
    if (!m) return null;
    if (typeof e?.seconds === 'number') return e.seconds;
    return Number(m[1]);
}

/** Base64 without a dependency: `btoa` takes a binary string, built in
 * 32 KiB slices so a 1 MiB piece does not blow the argument limit. */
export function bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    const STEP = 0x8000;
    for (let i = 0; i < bytes.length; i += STEP) {
        binary += String.fromCharCode(...bytes.subarray(i, i + STEP));
    }
    return btoa(binary);
}

/** Decode what `bytesToBase64` (or Rust's `base64_encode`) produced.
 * `atob` throws on malformed input — a corrupt answer is a failure, not bytes. */
export function base64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

/* ── invoke bridge fallback (`hcloud_range_stream`) ────────────────────────
 *
 * The seam is dead on real WebView2 when the page requests the raw
 * `hcloud-range://` scheme (wry only intercepts the
 * `https://hcloud-range.localhost` workaround URI — see streamUrl.ts), and
 * it stays unproven until the user tests the fix. So the player must not
 * depend on the seam alone: this is the second transport. One invoke call
 * serves one explicit byte range — Rust answers from the same
 * `ByteSource` the seam uses (local disk file, or the JS chunk provider
 * for Telegram files), base64-encoded — and JS assembles the ranges into
 * a blob URL. No whole file is ever held on the Rust side; the JS side
 * holds at most the growth cap (`BRIDGE_BLOB_GROWTH_CAP_BYTES` in
 * desktopDownload.ts) for progressive playback.
 */

/** The Rust command that serves one byte range (range_seam.rs). */
export const BRIDGE_COMMAND = 'hcloud_range_stream';

/** One invoke call serves at most this many bytes (4 MiB of base64 is ~5.3 MB on the wire). */
export const BRIDGE_CHUNK_BYTES = 4 * 1024 * 1024;

export interface BridgeRangeRef {
    id: string;
    name: string;
    size: number;
    mimeType?: string;
}

export interface BridgeRangeDeps {
    /** Injectable invoke (tests). Defaults to the Tauri invoke. */
    invokeFn?: typeof invoke;
}

/**
 * Fetch one explicit byte range through the invoke bridge, byte-exact.
 * The token is minted here, so the Rust event path validates it with the
 * same `validateStreamToken` the seam uses — one capability scheme, two
 * transports. A short answer is a loud failure, never a silent prefix.
 */
export async function fetchRangeViaBridge(
    ref: BridgeRangeRef,
    start: number,
    end: number,
    deps: BridgeRangeDeps = {}
): Promise<Uint8Array> {
    if (!isTauriShell()) {
        throw new Error(
            'fetchRangeViaBridge: the invoke bridge only exists in the desktop shell'
        );
    }
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) {
        throw new Error(
            `fetchRangeViaBridge: range ${start}-${end} is out of bounds for a ${ref.size}-byte file`
        );
    }
    // The cap is checked before the bounds: a range that is both too large
    // and out of bounds is a caller bug about size, not about the file.
    if (end - start + 1 > BRIDGE_CHUNK_BYTES) {
        throw new Error(
            `fetchRangeViaBridge: range ${start}-${end} is too large for one bridge call (max ${BRIDGE_CHUNK_BYTES} bytes) — split it`
        );
    }
    if (end >= ref.size) {
        throw new Error(
            `fetchRangeViaBridge: range ${start}-${end} is out of bounds for a ${ref.size}-byte file`
        );
    }
    const invokeFn = deps.invokeFn ?? invoke;
    const token = mintStreamToken(ref.id);
    const data = (await invokeFn(BRIDGE_COMMAND, {
        manifestId: ref.id,
        token,
        size: ref.size,
        mime: ref.mimeType ?? 'application/octet-stream',
        start,
        end,
    })) as string;
    const bytes = base64ToBytes(data);
    if (bytes.byteLength !== end - start + 1) {
        throw new Error(
            `fetchRangeViaBridge: short read — asked for ${end - start + 1} bytes ` +
                `(${start}-${end}) but the bridge answered ${bytes.byteLength}`
        );
    }
    return bytes;
}

/**
 * Answer one chunk request. Pure apart from `deps`, so the token gate,
 * the window cap and the FLOOD_WAIT surfacing are all unit-testable
 * without Tauri, mtcute or a network.
 */
export async function answerChunkRequest(
    req: ChunkRequest,
    deps: ChunkProviderDeps
): Promise<ChunkAnswer> {
    if (!deps.tokenValid(req.token, req.manifestId)) {
        return { requestId: req.requestId, error: 'unauthorized' };
    }
    if (req.end < req.start || req.end - req.start + 1 > RANGE_CHUNK_MAX_BYTES) {
        return { requestId: req.requestId, error: 'range-too-large' };
    }
    try {
        const bytes = await deps.readRange(
            req.manifestId,
            req.start,
            req.end,
            new AbortController().signal
        );
        return { requestId: req.requestId, data: bytesToBase64(bytes) };
    } catch (err) {
        const wait = floodWaitSeconds(err);
        if (wait !== null) {
            return { requestId: req.requestId, error: 'flood_wait', retryAfterSeconds: wait };
        }
        return { requestId: req.requestId, error: 'read-failed' };
    }
}

let installedUnlisten: UnlistenFn | null = null;

/** Test hook: forget an installed listener so a fresh install can be observed. */
export function resetDesktopRangeProviderForTests(): void {
    installedUnlisten = null;
}

/**
 * Install the chunk provider. Idempotent: a second call returns the
 * existing disposer without adding a second listener (two listeners would
 * answer every Rust request twice).
 *
 * No-op on the web — there is no Rust side to answer, and `listen()` would
 * reject without the Tauri bridge. The caller is `FilesPage` at mount, next
 * to `attachRangeHandler`, so the provider is live before any click can
 * build a seam URL.
 *
 * A failed answer is logged, never thrown: the listener must survive one
 * bad request, and Rust's own timeout is what turns a missing answer into
 * a 504 for the player.
 */
export function installDesktopRangeProvider(
    log: (line: string) => void,
    deps?: ChunkProviderDeps
): () => void {
    if (!isTauriShell()) return () => {};
    if (installedUnlisten) return () => {};
    const effectiveDeps = deps ?? defaultDeps(log);
    const unlistenPromise = listen<ChunkRequest>(RANGE_CHUNK_EVENT, (event) => {
        const req = event.payload;
        void answerChunkRequest(req, effectiveDeps)
            // Spread: a TS interface is not assignable to invoke's
            // `Record<string, unknown>` args, a fresh object literal is.
            .then((answer) => invoke('hcloud_range_chunk', { ...answer }))
            .catch((err: unknown) =>
                log(
                    `desktop range provider: could not answer chunk ${req.requestId}: ` +
                        (err instanceof Error ? err.message : String(err))
                )
            );
    });
    unlistenPromise.catch((err: unknown) =>
        log(
            `desktop range provider: listen failed: ` +
                (err instanceof Error ? err.message : String(err))
        )
    );
    installedUnlisten = () => {
        // Runs even if dispose lands before listen() resolves: the promise
        // carries the unlisten function, so the listener cannot leak.
        void unlistenPromise.then((fn) => fn()).catch(() => {});
        installedUnlisten = null;
    };
    log('desktop range provider installed (hcloud-range-need-chunk)');
    return () => {
        installedUnlisten?.();
    };
}

/** Tell Rust where local sync/download cache files live (source (a)). */
export async function setRangeCacheRoot(path: string): Promise<void> {
    await invoke('hcloud_range_set_cache_root', { path });
}

export interface LocalFileBinding {
    manifestId: string;
    fileName: string;
    localPath: string;
    token: string;
    size: number;
    mime: string;
}

/**
 * Bind one manifest to a file already on disk, so Rust serves its ranges
 * straight from the filesystem without asking JS for chunks. Rust validates
 * the path against the cache root at registration (no directory traversal)
 * and checks the token on every request.
 */
export async function registerLocalFile(binding: LocalFileBinding): Promise<void> {
    await invoke('hcloud_range_register_local', {
        manifestId: binding.manifestId,
        fileName: binding.fileName,
        path: binding.localPath,
        token: binding.token,
        size: binding.size,
        mime: binding.mime,
    });
}

/** Drop a local-file binding (file trashed, or the cache moved). */
export async function unregisterLocalFile(manifestId: string): Promise<void> {
    await invoke('hcloud_range_unregister', { manifestId });
}
