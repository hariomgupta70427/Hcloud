import {
    getMtprotoClient,
    handleSessionRevocation,
    takeNetTrace,
    type NetTraceEntry,
} from '@/lib/mtprotoPort';
import { getManifest } from '@/lib/manifestStore';
import { decideOpenMode } from '@/lib/openMode';
import { nextWindow, resolveRange, type WindowState } from '@/lib/rangeMath';
import { newReadPhases, READ_CONCURRENCY, TelegramFileReader, type ReadPhases } from '@/services/fileReader';
import { isStreamWorker, resolveStreamUrl, STREAM_PREFIX, STREAM_WORKER_URL, streamUrl } from '@/lib/streamUrl';
import { isTauriShell } from '@/lib/tauriShell';
import { validateStreamToken } from '@/lib/streamToken';
import type { FileManifest } from '@/lib/fileManifest';

/**
 * Page side of the streaming path.
 *
 * The Service Worker intercepts `/hcloud-stream/...` and asks whichever page made
 * the request to serve it; this is the answering half. It exists in the page and not
 * in the worker because the MTProto client lives in a SharedWorker, and a
 * ServiceWorker can neither construct nor connect to one — the page holds the only
 * port to it. Invariant 5 (one client per browser) is the reason, not an accident.
 *
 * 🔴 EVERY HOP IS LOGGED WITH A BYTE COUNT.
 *
 * The first version was a black box: it failed in 20 ms with no output, which let a
 * bridge fault be reported to the user as a codec problem. A path that cannot be
 * observed cannot be diagnosed, so each hop announces itself — request received,
 * manifest resolved, range resolved, first byte from Telegram, bytes streamed — and
 * each failure names its stage rather than collapsing into one 500.
 */

export const SERVICE_WORKER_URL = STREAM_WORKER_URL;

export { STREAM_PREFIX, STREAM_WORKER_URL, streamUrl, isStreamWorker };

/**
 * Caches written by the retired `sw.js`.
 *
 * Deleted rather than left: its fetch handler cached any same-origin 200 into
 * `hcloud-dynamic-v1`, and a whole-entity stream response IS a 200 (a no-Range request
 * on a small file returns one — §21.11 item 2). So a user's file bytes could be sitting
 * in Cache Storage on disk, written by a worker nothing owns any more, with no eviction
 * policy of ours. Nothing reads these once that worker is gone.
 */
const RETIRED_CACHES = ['hcloud-v1', 'hcloud-static-v1', 'hcloud-dynamic-v1'];


export interface StreamActivity {
    kind: 'request' | 'served' | 'cancelled' | 'error';
    detail: string;
    /** Ranges in flight after this event. */
    inFlight: number;
}

export interface BridgeHooks {
    log: (line: string) => void;
    onActivity?: (a: StreamActivity) => void;
}

/** A failure with a stage, so the response says WHERE it broke, not just that it did. */
class StageError extends Error {
    constructor(
        readonly stage: string,
        readonly status: number,
        message: string
    ) {
        super(message);
        this.name = 'StageError';
    }
}

/** One reader per file, kept so a seek back into cached bytes costs nothing. */
const readers = new Map<string, TelegramFileReader>();

export function readerFor(manifestId: string): TelegramFileReader | undefined {
    return readers.get(manifestId);
}

export function dropReader(manifestId: string): void {
    readers.delete(manifestId);
}

/** What getting a reader cost, so a cold first request can be told from a warm one. */
export interface ReaderSetup {
    reader: TelegramFileReader;
    /** IndexedDB lookup of the manifest. */
    manifestMs: number;
    /** Bringing the MTProto port to a usable state. Zero after the first file. */
    clientMs: number;
    /** False when an existing reader (and its chunk cache) was reused. */
    created: boolean;
}

async function getReader(manifestId: string, log: (l: string) => void): Promise<ReaderSetup> {
    const existing = readers.get(manifestId);
    if (existing) return { reader: existing, manifestMs: 0, clientMs: 0, created: false };

    const manifestStartedAt = performance.now();
    const manifest = await getManifest(manifestId);
    const manifestMs = performance.now() - manifestStartedAt;
    if (!manifest) {
        // 404, not 500: the file is not on this device. Distinguished from a read
        // failure because the two need completely different actions from the user.
        throw new StageError(
            'manifest-missing',
            404,
            `no manifest ${manifestId} on this device — it may have been forgotten locally`
        );
    }
    if (manifest.status !== 'complete') {
        throw new StageError(
            'manifest-incomplete',
            409,
            `${manifest.name} is still uploading (${manifest.durableBytes} of ${manifest.size} bytes durable) — resume it before streaming`
        );
    }

    let tg;
    const clientStartedAt = performance.now();
    try {
        ({ tg } = await getMtprotoClient());
    } catch (err) {
        await handleSessionRevocation(err);
        throw new StageError(
            'mtproto-unavailable',
            503,
            `the MTProto client is not ready: ${err instanceof Error ? err.message : String(err)}`
        );
    }
    const clientMs = performance.now() - clientStartedAt;

    const reader = new TelegramFileReader(tg, manifest, log);
    readers.set(manifestId, reader);
    return { reader, manifestMs, clientMs, created: true };
}

/**
 * The reader for a manifest, creating it (manifest lookup + MTProto client
 * + chunk cache) on first use and reusing it after that.
 *
 * Shared by the Service Worker path (`serveRange` above) and the desktop
 * Range seam (`desktopRange.ts`): one reader per file, so a seek back into
 * already-played bytes is served from the same chunk cache whichever
 * transport asked for it.
 */
export async function getStreamReader(
    manifestId: string,
    log: (l: string) => void
): Promise<TelegramFileReader> {
    const setup = await getReader(manifestId, log);
    return setup.reader;
}

/** `/hcloud-stream/<id>/<name>?d=inline` → the id and the disposition. */
function parseStreamPath(pathAndQuery: string): { id: string; disposition: 'inline' | 'attachment'; token: string | null } {
    const [path, query] = pathAndQuery.split('?');
    if (!path.startsWith(STREAM_PREFIX)) {
        throw new StageError('parse', 400, `unrecognised stream path ${pathAndQuery}`);
    }
    const rest = path.slice(STREAM_PREFIX.length);
    const id = decodeURIComponent(rest.split('/')[0] ?? '');
    if (!id) throw new StageError('parse', 400, `stream path carries no manifest id: ${pathAndQuery}`);
    const params = new URLSearchParams(query ?? '');
    const d = params.get('d');
    return { id, disposition: d === 'attachment' ? 'attachment' : 'inline', token: params.get('t') };
}

function fmtRate(bytes: number, ms: number): string {
    if (ms <= 0 || bytes <= 0) return '—';
    return `${(bytes / (ms / 1000) / (1024 * 1024)).toFixed(2)} MB/s`;
}

/**
 * How long to wait for the Service Worker's own numbers before printing.
 *
 * 🔴 THE BUG THIS REPLACES. The breakdown used to be printed from `setTimeout(…, 0)`
 * immediately after `postMessage({type:'end'})`, and then reported "worker stats not
 * received" on EVERY request in the 2c60f64 logs — not intermittently, always. The
 * worker was reporting correctly the whole time; the page simply asked before the reply
 * could arrive. `end` has to cross a thread boundary, be handled, and the reply cross
 * back, while a 0 ms timer fires on the page's own timer queue in the same turn — the
 * page always won.
 *
 * So this waits for the message instead of hoping. It runs AFTER the body has been
 * closed, so no byte and no player waits on it; the only thing that can be late is a
 * log line. It is a diagnostic wait, not a transport timeout — the worker's own
 * `REQUEST_TIMEOUT_MS` is untouched.
 */
const SW_STATS_WAIT_MS = 500;

interface SwStats {
    chunks: number;
    bytes: number;
    /** null when the two clocks could not be compared. Never a placeholder number. */
    transferMs: number | null;
    transferSamples: number;
    enqueueMs: number;
}

/**
 * Milliseconds since the Unix epoch, at `performance.now()` resolution.
 *
 * The page and the Service Worker each have their own `timeOrigin`, so `now()` alone is
 * not comparable between them — that is what made `port transfer` negative on every
 * line. Returns NaN where `timeOrigin` is unavailable, so the receiver can report the
 * measurement as missing instead of inventing one.
 */
function absNow(): number {
    const origin = typeof performance !== 'undefined' ? performance.timeOrigin : undefined;
    if (typeof origin !== 'number' || !Number.isFinite(origin)) return Number.NaN;
    return origin + performance.now();
}

/** Non-overlapping page-side costs, in the order they are actually paid. */
interface BridgeCost {
    /** t0 to the first turn of the read loop: manifest, client, parse, headers. */
    setupMs: number;
    manifestMs: number;
    clientMs: number;
    /** Time the loop spent waiting for the reader, which `phases` then splits. */
    waitMs: number;
    sliceMs: number;
    postMs: number;
}

function round(n: number): number {
    return Math.round(n);
}

/**
 * One line saying where the time went, and one saying what the worker's own RPCs cost.
 *
 * The page-side figures are serial by construction and sum to the elapsed time. The
 * worker-side figures are NOT added to that sum: `transferMs` and `enqueueMs` happen on
 * the Service Worker's thread after `postMessage` has already returned, so adding them
 * would double-count concurrent work — which the previous version did.
 */
function logBreakdown(
    log: (l: string) => void,
    label: string,
    elapsedMs: number,
    chunks: number,
    cost: BridgeCost,
    phases: ReadPhases,
    swStats: SwStats | null,
    trace: { entries: NetTraceEntry[]; dropped: number }
): void {
    const laterChunksMs = Math.max(
        0,
        cost.waitMs -
            phases.settleMs -
            phases.locateMs -
            phases.poolQueryMs -
            Math.max(0, phases.firstChunkMs)
    );
    const accounted = cost.setupMs + cost.waitMs + cost.sliceMs + cost.postMs;
    log(
        `${label} over ${chunks} chunk(s), ${round(elapsedMs)} ms: ` +
        `setup ${round(cost.setupMs)} ms (manifest ${round(cost.manifestMs)}, client ${round(cost.clientMs)}), ` +
        `reference resolve ${round(phases.locateMs)} ms (${phases.locateCalls} call(s)), ` +
        `pool query ${round(phases.poolQueryMs)} ms, ` +
        `settle ${round(phases.settleMs)} ms, ` +
        `first chunk ${phases.firstChunkMs < 0 ? 'never arrived' : `${round(phases.firstChunkMs)} ms`}, ` +
        `later chunks ${round(laterChunksMs)} ms, ` +
        `slice ${round(cost.sliceMs)} ms, postMessage ${round(cost.postMs)} ms — ` +
        `${round(accounted)} of ${round(elapsedMs)} ms accounted for, ` +
        `${round(elapsedMs - accounted)} ms elsewhere`
    );
    log(
        `  scheduler: ${phases.rpcCalls} upload.getFile issued, ${phases.cacheHits} from cache, ` +
        `longest queued for a slot ${round(phases.queuedMaxMs)} ms, ` +
        `slowest call ${round(phases.rpcMaxMs)} ms, ` +
        `${round(phases.rpcMs)} ms summed across up to ${READ_CONCURRENCY} concurrent (so it exceeds elapsed by design)`
    );
    log(
        swStats
            ? `  worker (concurrent with the above, not added to it): ${swStats.chunks} chunk(s), ` +
              `${swStats.bytes} bytes, port transfer ` +
              (swStats.transferMs === null
                  ? 'unavailable (the two clocks are not comparable)'
                  : `${round(swStats.transferMs)} ms over ${swStats.transferSamples} chunk(s)`) +
              `, stream enqueue ${round(swStats.enqueueMs)} ms`
            : `  worker stats still not received after ${SW_STATS_WAIT_MS} ms — the Service Worker ` +
              `did not answer 'end' with 'sw-stats'`
    );
    if (trace.entries.length === 0) {
        log('  worker RPC trace: no entries — the SharedWorker returned none for this window');
        return;
    }
    interface Group {
        n: number;
        rpc: number;
        max: number;
        queued: number;
        cold: number;
        objects: number | null;
        ready: number;
        /** Our own cancellations, counted by reason. Never filed as errors. */
        aborts: Map<string, number>;
        errors: Map<string, number>;
    }
    const groups = new Map<string, Group>();
    for (const e of trace.entries) {
        const key = `${e.method} dc${e.dcId ?? '?'} ${e.kind}`;
        const g =
            groups.get(key) ??
            { n: 0, rpc: 0, max: 0, queued: 0, cold: 0, objects: null, ready: 0, aborts: new Map(), errors: new Map() };
        g.n++;
        g.rpc += e.rpcMs;
        g.queued += e.queuedMs;
        if (e.rpcMs > g.max) g.max = e.rpcMs;
        if (e.dcExisted === false) g.cold++;
        if (e.error) {
            // 🔴 An abort is not an error. The d3a32ea log said "4 returned an error" with
            // no name on 12-15 ms calls; those were seek cancellations working correctly,
            // and filing them under "error" sends the next reader hunting a server fault.
            const bucket = e.aborted ? g.aborts : g.errors;
            bucket.set(e.error, (bucket.get(e.error) ?? 0) + 1);
        }
        if (e.poolObjects !== null) g.objects = e.poolObjects;
        if (e.poolReady !== null && e.poolReady > g.ready) g.ready = e.poolReady;
        groups.set(key, g);
    }
    const named = (m: Map<string, number>) =>
        [...m.entries()].map(([reason, n]) => `${n}× ${reason}`).join('; ');
    for (const [key, g] of groups) {
        log(
            `  worker RPC ${key} ×${g.n}: wire ${round(g.rpc)} ms summed (slowest ${round(g.max)} ms), ` +
            `queued in mtcute ${round(g.queued)} ms` +
            (g.objects !== null
                ? `, pool ${g.ready} of ${g.objects} connection(s) actually CONNECTED`
                : '') +
            (g.cold > 0 ? `, ${g.cold} paid for DC connection setup` : '') +
            (g.aborts.size > 0 ? `, cancelled by us: ${named(g.aborts)}` : '') +
            (g.errors.size > 0 ? `, FAILED: ${named(g.errors)}` : '')
        );
    }
    if (trace.dropped > 0) log(`  worker RPC trace dropped ${trace.dropped} older entries`);
}

/**
 * Coerce a string into something `new Headers()` will accept.
 *
 * 🔴 THE BUG THIS EXISTS FOR. Header values are limited to ISO-8859-1, and
 * `new Headers()` THROWS on anything outside it. The first version put a `…`
 * (U+2026) in `X-HCloud-Provenance`, so every single response died in the Service
 * Worker with `Failed to construct 'Headers': String contains non ISO-8859-1 code
 * point`, after the bytes had already been fetched from Telegram — a 500 for every
 * file, caused by one decorative character.
 *
 * Applied to every value rather than to the one that broke, because the same hazard
 * is live wherever a value can contain user data: an error message quoting a filename
 * with an em-dash, a Devanagari title, or an emoji would do exactly the same thing.
 * Non-representable code points become '?' so the header stays informative.
 */
export function toHeaderValue(value: string): string {
    let out = '';
    for (const ch of value) {
        const code = ch.codePointAt(0) ?? 0;
        // Control characters are also illegal in a header value.
        if (code < 0x20 || code === 0x7f) out += ' ';
        else if (code <= 0xff) out += ch;
        else out += '?';
    }
    return out;
}

export interface StreamHeaderInput {
    contentType: string;
    contentLength: number;
    disposition: 'inline' | 'attachment';
    fileName: string;
    partCount: number;
    contentRoot: string;
    /** Present only for a partial or unsatisfiable response. */
    contentRange?: string;
}

/**
 * The response headers for a served range.
 *
 * Extracted so it is testable: this is the one place a non-ISO-8859-1 code point can
 * reach `new Headers()`, and a unit test can assert that it never does.
 */
/**
 * Every header value must be ASCII by construction.
 *
 * The sanitiser below is a BACKSTOP, not the defence. Stripping a non-Latin-1
 * character keeps the bug class alive in a quieter form: a mangled provenance value
 * nobody notices. The real rule is that free-form prose never goes in a header, and
 * user data reaches one only through an encoder — so this throws, loudly, and the
 * suite catches it before a browser ever does.
 */
function assertAsciiAuthored(name: string, value: string): string {
    for (const ch of value) {
        const code = ch.codePointAt(0) ?? 0;
        if (code > 0x7f) {
            throw new Error(
                `header ${name} was authored with a non-ASCII character ${JSON.stringify(ch)}. ` +
                `Header values are ISO-8859-1 only; free-form prose must not go in one, and user ` +
                `data must be encoded (RFC 5987) before it does.`
            );
        }
    }
    return value;
}

export function buildStreamHeaders(input: StreamHeaderInput): Record<string, string> {
    const headers: Record<string, string> = {
        'Content-Type': input.contentType,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(input.contentLength),
        'Cache-Control': 'no-store',
        // The bytes are user data on our own origin; never let a browser sniff a
        // different type out of them than the one we chose.
        'X-Content-Type-Options': 'nosniff',
        // RFC 6266: the percent-encoded form is pure ASCII, which is what carries a
        // non-Latin-1 filename safely.
        'Content-Disposition':
            `${input.disposition}; filename*=UTF-8''${encodeURIComponent(input.fileName)}`,
        'X-HCloud-Provenance':
            `upload.getFile; ${input.partCount} logical part(s); root ${input.contentRoot.slice(0, 16)}`,
    };
    if (input.contentRange) headers['Content-Range'] = input.contentRange;

    // Assert first: an authored non-ASCII byte is a bug that must fail the suite, not
    // be quietly replaced. The sanitiser then runs as a backstop for anything that
    // slips through a path this function does not own.
    for (const key of Object.keys(headers)) {
        headers[key] = toHeaderValue(assertAsciiAuthored(key, headers[key]));
    }
    return headers;
}

/**
 * Hooks are mutable so the listener can be installed ONCE, early, while still calling
 * whatever the current page passed in.
 */
let hooks: BridgeHooks = { log: () => {} };
let listenerInstalled = false;
let inFlight = 0;

interface ActiveStream {
    id: number;
    abort: AbortController;
    start: number;
    end: number;
}

/**
 * Streams currently serving each file, so a superseded one can be stopped at once.
 *
 * The 2.3d storm showed why waiting for the browser's own cancel is not enough: one
 * stream buffered 113 MB over 15 s before a seek discarded it, and both seeks that
 * blew the 2 s budget started while earlier streams were still draining the download
 * pool. 55 of 262 RPCs went on bytes nobody read.
 */
const active = new Map<string, ActiveStream[]>();

/**
 * The last window served per file, so the next one can ramp.
 *
 * Kept separately from `active` because it must OUTLIVE the stream: the ramp decision
 * for request N+1 depends on what N served, and N is gone by then.
 */
const lastServed = new Map<string, WindowState>();

/**
 * Abort the streams for this file that the player has clearly moved away from.
 *
 * DIVERGENCE, not recency: a new range whose start falls INSIDE what an existing
 * stream is already serving is the ordinary sequential case — the player asking for
 * the next contiguous piece — and killing that would break playback. A start outside
 * that window means the player has jumped, so the older stream is serving bytes
 * nobody will read. Chrome issues two open-ended ranges for distant positions in the
 * same millisecond, which is exactly the case this catches.
 */
function supersede(manifestId: string, start: number, log: (l: string) => void): void {
    const streams = active.get(manifestId);
    if (!streams) return;
    for (const s of streams.slice()) {
        if (start >= s.start && start <= s.end) continue;
        log(`superseding request #${s.id} (${s.start}-${s.end}) — the player moved to ${start}`);
        s.abort.abort(new DOMException('superseded by a newer range', 'AbortError'));
    }
}

function unregister(manifestId: string, id: number): void {
    const streams = active.get(manifestId);
    if (!streams) return;
    const next = streams.filter((s) => s.id !== id);
    if (next.length === 0) active.delete(manifestId);
    else active.set(manifestId, next);
}

/**
 * Start answering range requests.
 *
 * Called at page MOUNT, not behind the Connect button. If the Service Worker is
 * already controlling the page from an earlier session, it can be asked for bytes
 * before any button is pressed — and with no handler installed that request would sit
 * unanswered until the worker's timeout, which the first version then reported as a
 * codec failure. Idempotent, and safe to call before the worker is registered.
 */
export function attachRangeHandler(next: BridgeHooks): void {
    hooks = next;
    if (listenerInstalled) return;
    if (!('serviceWorker' in navigator)) return;
    listenerInstalled = true;
    navigator.serviceWorker.addEventListener('message', onWorkerMessage);
    // Messages from a controlling worker are queued until DOMContentLoaded unless
    // this is called. A bridge that may be asked before the page finishes loading
    // cannot rely on that timing.
    navigator.serviceWorker.startMessages?.();
    hooks.log('range handler attached (before worker registration)');
}

function note(kind: StreamActivity['kind'], detail: string): void {
    hooks.onActivity?.({ kind, detail, inFlight });
}

function onWorkerMessage(event: MessageEvent): void {
    const msg = event.data as
        | { type: 'hcloud-range-request'; id: number; url: string; range: string | null; swVersion?: string }
        | undefined;
    if (!msg || msg.type !== 'hcloud-range-request') return;
    const port = event.ports[0];
    if (!port) {
        hooks.log('range request arrived with no MessagePort — cannot answer it');
        return;
    }
    void serveRange(msg, port);
}

async function serveRange(
    msg: { id: number; url: string; range: string | null; swVersion?: string },
    port: MessagePort
): Promise<void> {
    const log = hooks.log;
    const t0 = performance.now();
    // Wall clock too: the worker's `performance.now()` has a different time origin, so
    // only Date.now() can be used to ask it "what did you do after this moment".
    const t0Wall = Date.now();
    const abort = new AbortController();
    let headSent = false;
    let registered: { manifestId: string; id: number } | null = null;

    // Worker-side timings, delivered at `end`. Awaited rather than hoped for — see
    // SW_STATS_WAIT_MS.
    let swStats: SwStats | null = null;
    let statsResolve: (() => void) | null = null;
    const statsArrived = new Promise<void>((resolve) => {
        statsResolve = resolve;
    });

    // Installed before any await, so a cancel that arrives immediately is not missed.
    port.onmessage = (m: MessageEvent) => {
        const inbound = m.data as
            | {
                  type?: string;
                  chunks?: number;
                  bytes?: number;
                  transferMs?: number | null;
                  transferSamples?: number;
                  enqueueMs?: number;
              }
            | undefined;
        if (inbound?.type === 'cancel') {
            // This is what makes abort-on-seek real: the player cancelling the body
            // reaches the MTProto calls already in flight.
            abort.abort(new DOMException('range cancelled by the player', 'AbortError'));
        } else if (inbound?.type === 'sw-stats') {
            swStats = {
                chunks: inbound.chunks ?? 0,
                bytes: inbound.bytes ?? 0,
                transferMs: typeof inbound.transferMs === 'number' ? inbound.transferMs : null,
                transferSamples: inbound.transferSamples ?? 0,
                enqueueMs: inbound.enqueueMs ?? 0,
            };
            statsResolve?.();
        }
    };

    /** Wait for the worker's reply, then print. Nothing user-visible waits on this. */
    const reportCost = async (
        label: string,
        elapsedMs: number,
        chunks: number,
        cost: BridgeCost,
        phases: ReadPhases
    ): Promise<void> => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
            statsArrived,
            new Promise<void>((resolve) => {
                timer = setTimeout(resolve, SW_STATS_WAIT_MS);
            }),
        ]);
        if (timer !== undefined) clearTimeout(timer);
        logBreakdown(log, label, elapsedMs, chunks, cost, phases, swStats, await takeNetTrace(t0Wall));
    };

    /**
     * The same, but incapable of failing anything.
     *
     * These are floating promises on a body that has already been closed. A rejection
     * here would surface as an unhandled rejection with no owner and no consequence for
     * the stream, which is noise that looks like a fault.
     */
    const reportCostSafely = (
        label: string,
        elapsedMs: number,
        chunks: number,
        cost: BridgeCost,
        phases: ReadPhases
    ): void => {
        void reportCost(label, elapsedMs, chunks, cost, phases).catch(() => {});
    };

    log(
        `hop 1 — request #${msg.id} received from sw v${msg.swVersion ?? '?'}: ` +
        `${msg.url} Range: ${msg.range ?? '(none)'}`
    );

    try {
        const parsed = parseStreamPath(msg.url);
        // Audit #8: reject before any manifest or Telegram work. A missing,
        // expired, revoked or wrong-manifest token gets a 401 and the user is
        // told to reopen the file (which mints a fresh token) — never a 500,
        // never a silent 404 that reads as "your file is gone".
        if (!validateStreamToken(parsed.token, parsed.id)) {
            throw new StageError(
                'auth',
                401,
                'this stream link has expired or was revoked — reopen the file to get a fresh link'
            );
        }
        const setup = await getReader(parsed.id, log);
        const reader = setup.reader;
        const manifest = reader.manifest;
        log(
            `hop 2 — manifest resolved: ${manifest.name}, ${manifest.size} bytes, ` +
            `${manifest.parts.length} logical part(s), root ${manifest.contentRoot.slice(0, 12)}… ` +
            `(reader ${setup.created ? 'created' : 'reused'})`
        );

        const decision = decideOpenMode(manifest.name, manifest.mimeType);

        // Ramp the window: a cold or diverged offset gets a small first window so
        // `seeked` fires sooner; sequential continuations double up to the ceiling,
        // where the read-ahead is already warm and the extra round trips are ~45 ms.
        const previous = lastServed.get(parsed.id);
        const probe = resolveRange(msg.range, manifest.size, Number.MAX_SAFE_INTEGER);
        const window = nextWindow(previous, probe.start);
        const range = resolveRange(msg.range, manifest.size, window);
        log(
            `hop 3 — range resolved: ${range.status} ${range.note}, ${range.length} bytes to send ` +
            `(window ${window}${previous ? `, previous ${previous.window} ending ${previous.end}` : ', cold'})`
        );
        if (range.status !== 416) {
            lastServed.set(parsed.id, { start: range.start, end: range.end, window });
        }

        // Stop what the player has moved away from BEFORE spending a slot on this one.
        if (range.status !== 416) {
            supersede(parsed.id, range.start, log);
            const streams = active.get(parsed.id) ?? [];
            streams.push({ id: msg.id, abort, start: range.start, end: range.end });
            active.set(parsed.id, streams);
            registered = { manifestId: parsed.id, id: msg.id };
        }

        inFlight++;
        note('request', `${manifest.name} ${msg.range ?? '(no Range)'} → ${range.status} ${range.start}-${range.end}`);

        // `attachment` always serves octet-stream: a download must never be
        // interpreted, and this is also the escape hatch for HTML, which is never
        // given a renderable Content-Type on our own origin.
        const contentType =
            parsed.disposition === 'attachment' || decision.mode.kind === 'download'
                ? 'application/octet-stream'
                : decision.mode.mime;

        const disposition = parsed.disposition;
        const headers = buildStreamHeaders({
            contentType,
            contentLength: range.length,
            disposition,
            fileName: manifest.name,
            partCount: manifest.parts.length,
            contentRoot: manifest.contentRoot,
            contentRange: range.status === 200 ? undefined : range.contentRange,
        });

        port.postMessage({ type: 'head', status: range.status, headers });
        headSent = true;
        log(
            `hop 4 — replied ${range.status}, Content-Type ${contentType}, ` +
            `Content-Range ${headers['Content-Range'] ?? '(none)'}`
        );

        if (range.status === 416) {
            inFlight--;
            note('served', `416 for ${manifest.name} — ${range.note}`);
            port.postMessage({ type: 'end' });
            return;
        }

        let sent = 0;
        let chunks = 0;
        let firstByteMs = -1;
        // Bridge cost, measured rather than inferred, and SERIAL: setup, then the loop's
        // waiting, then the copy, then the transfer. `phases` splits the waiting into the
        // reference resolve, the pool query, the settle delay and the chunks themselves,
        // which is what the previous single "waiting for Telegram" bucket could not do.
        const phases = newReadPhases();
        let waitMs = 0;   // time the loop spent waiting for the reader
        let sliceMs = 0;  // the defensive copy before transfer
        let postMs = 0;   // postMessage itself
        const loopStartedAt = performance.now();
        const cost = (): BridgeCost => ({
            setupMs: loopStartedAt - t0,
            manifestMs: setup.manifestMs,
            clientMs: setup.clientMs,
            waitMs,
            sliceMs,
            postMs,
        });
        try {
            let lastResume = loopStartedAt;
            for await (const chunk of reader.read(range.start, range.end, abort.signal, phases)) {
                const arrived = performance.now();
                waitMs += arrived - lastResume;
                if (firstByteMs < 0) {
                    firstByteMs = arrived - t0;
                    log(`hop 5 — first byte from Telegram after ${Math.round(firstByteMs)} ms`);
                }
                // Copied before transfer: the chunk is a view into the cache, and
                // transferring its buffer would detach the cached copy.
                const copy = chunk.slice();
                const sliced = performance.now();
                sliceMs += sliced - arrived;
                sent += copy.length;
                chunks++;
                port.postMessage(
                    // 🔴 `timeOrigin + now()`, NOT `now()`. The worker has its own time
                    // origin, so a bare `performance.now()` made every `port transfer`
                    // reading the constant gap between two startups: -5877 ms for one
                    // chunk, -52898 for nine. Epoch-based on both sides is comparable and
                    // keeps sub-millisecond resolution, which Date.now() would lose.
                    { type: 'chunk', bytes: copy.buffer, postedAt: absNow() },
                    [copy.buffer]
                );
                const posted = performance.now();
                postMs += posted - sliced;
                lastResume = posted;
            }
            // The final await — the one that returned "done", or returned early because
            // the signal was aborted — is waiting time too, and was previously dropped.
            waitMs += performance.now() - lastResume;
            inFlight--;
            const ms = performance.now() - t0;
            // The reader returns cleanly when the signal is aborted, so a cancellation
            // reaches this branch. Reporting it as a byte-count MISMATCH read as data
            // loss -- the same mislabelling as calling a broken bridge a codec fault.
            if (abort.signal.aborted) {
                log(
                    `hop 6 — cancelled after ${sent} of ${range.length} bytes in ${chunks} chunk(s), ` +
                    `${Math.round(ms)} ms — not a shortfall`
                );
                note('cancelled', `${manifest.name} ${range.start}-${range.end} after ${sent} bytes`);
                port.postMessage({ type: 'end' });
                // Printed for a cancellation too: the wasted RPCs of an abandoned
                // read-ahead are exactly what needs attributing, and the old code only
                // reported the breakdown on success.
                void reportCostSafely('hop 6 breakdown (cancelled)', ms, chunks, cost(), phases);
            } else if (sent !== range.length) {
                log(
                    `hop 6 — SHORT READ: sent ${sent} of ${range.length} bytes in ${chunks} chunk(s) ` +
                    `over ${Math.round(ms)} ms, with no cancellation — this IS a shortfall`
                );
                note('error', `short read: ${sent} of ${range.length} bytes`);
                port.postMessage({ type: 'error', message: `short read: ${sent} of ${range.length} bytes` });
            } else {
                log(
                    `hop 6 — sent ${sent} bytes in ${chunks} chunk(s) over ${Math.round(ms)} ms ` +
                    `(${fmtRate(sent, ms)})`
                );
                note('served', `${manifest.name} ${range.start}-${range.end}; ${sent} bytes; ${fmtRate(sent, ms)}`);
                port.postMessage({ type: 'end' });
                void reportCostSafely('hop 6 breakdown', ms, chunks, cost(), phases);
            }
        } catch (err) {
            inFlight--;
            if (abort.signal.aborted) {
                log(`hop 6 — cancelled after ${sent} bytes in ${chunks} chunk(s) — not a failure`);
                note('cancelled', `${manifest.name} ${range.start}-${range.end} after ${sent} bytes`);
                // `end`, not `error`: the consumer cancelled, so closing the body is the
                // truthful signal. An error here would surface a cancellation as a
                // network fault on a body nobody is reading.
                port.postMessage({ type: 'end' });
                void reportCostSafely(
                    'hop 6 breakdown (cancelled mid-read)',
                    performance.now() - t0,
                    chunks,
                    cost(),
                    phases
                );
                return;
            }
            const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
            log(`hop 6 — READ FAILED after ${sent} bytes: ${text}`);
            note('error', `read failed after ${sent} bytes: ${text}`);
            port.postMessage({ type: 'error', message: `Read failed after ${sent} bytes: ${text}` });
        }
    } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
            // Superseded before the head was even sent. Not a failure worth a status.
            log(`request #${msg.id} superseded before it began — no RPC spent`);
            note('cancelled', `superseded before start`);
            if (!headSent) port.postMessage({ type: 'head', status: 204, headers: {} });
            else port.postMessage({ type: 'end' });
            if (registered) unregister(registered.manifestId, registered.id);
            return;
        }
        const stage = err instanceof StageError ? err.stage : 'bridge-exception';
        const status = err instanceof StageError ? err.status : 500;
        const text = err instanceof Error ? err.message : String(err);
        log(`bridge FAILED at "${stage}" (${status}): ${text}`);
        note('error', `${stage}: ${text}`);
        if (headSent) {
            // The status is already committed; the only honest signal left is to error
            // the body rather than close it and pretend the range was complete.
            port.postMessage({ type: 'error', message: `${stage}: ${text}` });
        } else {
            port.postMessage({ type: 'head', status, stage, error: text });
        }
    } finally {
        if (registered) unregister(registered.manifestId, registered.id);
    }
}

/**
 * Register the stream worker, and make sure nothing else owns our scope.
 *
 * 🔴 THE SECOND HALF IS THE FIX FOR THE d3a32ea 404s, NOT AN OPTIMISATION.
 *
 * `public/sw.js` — an offline cache from January, registered by `main.tsx` with no
 * scope, so also at `/` — has been removed and its registration is no longer created.
 * But a browser that visited an earlier build still HAS that registration, and a worker
 * already installed keeps controlling the page until something removes it. Registering
 * `hcloud-sw.js` at the same scope replaces it, and any registration left over at a
 * different scope is unregistered here, so the failure cannot survive one load.
 *
 * Returns whether OUR worker is controlling the page by the time this resolves. The
 * caller must not issue a stream request on `false`.
 */
export async function registerStreamWorker(log: (l: string) => void): Promise<boolean> {
    if (!('serviceWorker' in navigator)) {
        throw new Error(
            'This browser has no Service Worker support, which the streaming path needs to serve ' +
            'byte ranges to the player.'
        );
    }

    await evictForeignWorkers(log);

    const registration = await navigator.serviceWorker.register(STREAM_WORKER_URL, { scope: '/' });
    await navigator.serviceWorker.ready;
    const controller = navigator.serviceWorker.controller;
    const ours = isStreamWorker(controller?.scriptURL);
    log(
        `service worker ready (scope ${registration.scope}, ` +
        `${controller ? `controller ${controller.scriptURL}` : 'no controller'}, ` +
        `${ours ? 'ours' : 'NOT ours — a stream request would go to the network'})`
    );
    return ours;
}

/**
 * Remove any Service Worker registration for this origin that is not the stream worker,
 * and delete the caches the retired one wrote.
 *
 * Scoped to registrations whose script is not `hcloud-sw.js`. Only this app registers
 * workers on this origin, so there is nothing else here to break — and a foreign worker
 * controlling our scope is precisely the fault being removed.
 */
async function evictForeignWorkers(log: (l: string) => void): Promise<void> {
    try {
        const registrations = await navigator.serviceWorker.getRegistrations();
        for (const reg of registrations) {
            const script = reg.active?.scriptURL ?? reg.waiting?.scriptURL ?? reg.installing?.scriptURL;
            if (isStreamWorker(script)) continue;
            log(`unregistering a non-stream service worker at ${reg.scope}: ${script ?? 'unknown script'}`);
            await reg.unregister();
        }
    } catch (err) {
        // Never fatal: the register() below is what matters, and a browser that refuses
        // to enumerate registrations still lets us claim the scope.
        log(`could not enumerate service worker registrations: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (typeof caches === 'undefined') return;
    for (const name of RETIRED_CACHES) {
        try {
            if (await caches.delete(name)) log(`deleted the retired ${name} cache`);
        } catch {
            /* a cache that cannot be deleted is not worth failing a page load over */
        }
    }
}


export interface BridgeSelfTest {
    ok: boolean;
    status: number;
    statusText: string;
    contentRange: string | null;
    contentType: string | null;
    bytes: number;
    expectedBytes: number;
    stage: string | null;
    error: string | null;
    swVersion: string | null;
    bridgeMs: string | null;
    elapsedMs: number;
    /** Set when the request produced no response at all. */
    networkError?: string;
    /**
     * What served the probe, in the user's words. The failure classifier
     * names this transport in its detail — 'Rust Range seam' in the shell,
     * 'Service Worker bridge' on the web (finding 5: the old probe always
     * fetched the SW URL, so in the shell it 404'd on a route that does not
     * exist and every real playback failure was misdiagnosed as a bridge
     * fault).
     */
    transportName?: string;
}

/**
 * Fetch 16 bytes through the whole path and report exactly what came back.
 *
 * A media element is a terrible diagnostic instrument: it reports every failure as a
 * decode error, with no status, no headers and no body. This asks the same question
 * with `fetch`, where all three are visible — so "the bridge is broken" and "this
 * browser cannot decode this file" stop presenting as the same symptom.
 */
export async function selfTestBridge(
    manifest: Pick<FileManifest, 'id' | 'name'> & { size?: number; mimeType?: string }
): Promise<BridgeSelfTest> {
    const started = performance.now();
    const want = 16;
    // Probe through the transport the player actually uses: in the Tauri
    // shell that is the Rust Range seam (resolveStreamUrl), NOT the web
    // /hcloud-stream/ path — the shell has no route for it, so probing it
    // could only ever report a bridge fault (finding 5).
    const transportName = isTauriShell() ? 'Rust Range seam' : 'Service Worker bridge';
    const probeUrl = resolveStreamUrl({
        id: manifest.id,
        name: manifest.name,
        size: manifest.size ?? 0,
        mimeType: manifest.mimeType,
    });
    try {
        const res = await fetch(probeUrl, { headers: { Range: `bytes=0-${want - 1}` } });
        const buf = await res.arrayBuffer();
        return {
            ok: res.ok && buf.byteLength === want,
            status: res.status,
            statusText: res.statusText,
            contentRange: res.headers.get('content-range'),
            contentType: res.headers.get('content-type'),
            bytes: buf.byteLength,
            expectedBytes: want,
            stage: res.headers.get('x-hcloud-stage'),
            error: res.headers.get('x-hcloud-error'),
            swVersion: res.headers.get('x-hcloud-sw'),
            bridgeMs: res.headers.get('x-hcloud-bridge-ms'),
            elapsedMs: Math.round(performance.now() - started),
            transportName,
        };
    } catch (err) {
        // A rejected fetch means the request produced no response at all: the worker
        // is not controlling the page, or it threw out of respondWith.
        return {
            ok: false,
            status: 0,
            statusText: 'no response',
            contentRange: null,
            contentType: null,
            bytes: 0,
            expectedBytes: want,
            stage: null,
            error: null,
            swVersion: null,
            bridgeMs: null,
            elapsedMs: Math.round(performance.now() - started),
            networkError: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
            transportName,
        };
    }
}
