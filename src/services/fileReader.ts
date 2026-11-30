import type { TelegramClient, tl } from '@mtcute/web';
import type { FileManifest } from '@/lib/fileManifest';
import { READ_CHUNK, planChunks, type ChunkPlan } from '@/lib/rangeMath';
import { floodWaitOptions } from '@/services/accountStorage';

/**
 * Range reads from Telegram, for the streaming path.
 *
 * One reader per file, held for as long as the file is open, because the chunk cache
 * is what makes a seek back into already-played territory instant instead of a
 * round trip.
 */

/**
 * Read requests in flight.
 *
 * MEASURED, not guessed. The read-concurrency probe on a real connection:
 *
 *     N=1   ~3 MB/s
 *     N=4   12.09 MB/s   315 ms mean per request
 *     N=8   12.13 MB/s   591 ms mean per request
 *     N=16  12.11 MB/s  1031 ms mean per request
 *
 * Throughput plateaus at 4 — the link is the limit, not concurrency — while mean
 * per-request latency keeps climbing. Since 2.3d spends its whole 2-second budget on
 * seek responsiveness, and a seek costs one round trip, going above 4 buys no
 * bandwidth and makes every seek three times slower. No FLOOD_WAIT appeared at any
 * level, including 16.
 */
export const READ_CONCURRENCY = 4;

/** Chunk cache size. 64 chunks of 1 MiB — enough to absorb a seek back a minute. */
const CACHE_BYTES = 64 * 1024 * 1024;

/**
 * Delay before the FIRST read of a new stream.
 *
 * The 2.3d storm showed the player issuing ranges it abandons within milliseconds —
 * two open-ended ranges for positions 306 MB and 1585 MB arrived in the same
 * millisecond, and both were cancelled 7 ms later. Starting a 4-deep read-ahead for
 * each of those spends eight RPCs on bytes nobody will ever read.
 *
 * 40 ms lets a burst of superseded probes coalesce before any RPC is spent. It is
 * charged once per stream, not per chunk, so against a 2000 ms seek budget it costs
 * 2% to remove 21% of the wasted pool.
 */
const SETTLE_MS = 40;

interface PartLocation {
    location: tl.TypeInputFileLocation;
    dcId: number;
}

/** Insertion-ordered LRU over 1 MiB chunks, bounded by bytes. */
class ChunkCache {
    private map = new Map<number, Uint8Array>();
    private bytes = 0;

    get(index: number): Uint8Array | undefined {
        const hit = this.map.get(index);
        if (hit) {
            // Re-insert so it becomes the most recently used.
            this.map.delete(index);
            this.map.set(index, hit);
        }
        return hit;
    }

    put(index: number, data: Uint8Array): void {
        if (this.map.has(index)) return;
        this.map.set(index, data);
        this.bytes += data.length;
        while (this.bytes > CACHE_BYTES) {
            const oldest = this.map.keys().next();
            if (oldest.done) break;
            const evicted = this.map.get(oldest.value)!;
            this.map.delete(oldest.value);
            this.bytes -= evicted.length;
        }
    }

    get size(): number {
        return this.map.size;
    }
}

export interface ReadStats {
    requests: number;
    cacheHits: number;
    refreshedReferences: number;
    aborted: number;
    migrations: number;
    /** Highest number of upload.getFile calls in flight at once, across this file. */
    maxInFlight: number;
    /** Reads never issued because the stream was superseded during the settle delay. */
    settled: number;
    /** What the worker reports for the download pool — proves the raised config applies. */
    downloadPoolSize: number;
}

function rpcText(err: unknown): string | null {
    const text = (err as { text?: unknown }).text;
    return typeof text === 'string' ? text : null;
}

/**
 * Where one range read's time actually went.
 *
 * 🔴 WRITTEN BECAUSE "waiting for Telegram" WAS ONE NUMBER. The 2c60f64 logs accounted
 * for 652 of 655 ms and 966 of 968 ms — so the page-side arithmetic was complete and
 * useless: everything unexplained sat inside a single bucket that could not be split,
 * while the same path costs 42-47 ms once warm. These fields are that bucket, opened.
 *
 * Filled per `read()` call, i.e. per HTTP range, not per file.
 */
export interface ReadPhases {
    /** The settle delay actually taken before the first RPC. Charged per REQUEST. */
    settleMs: number;
    /** `getPoolSize` — a round trip to the SharedWorker. Once per reader. */
    poolQueryMs: number;
    /** `messages.getMessages`, resolving a logical part's file reference. */
    locateMs: number;
    locateCalls: number;
    /** Longest a chunk waited between the plan being ready and its RPC being issued. */
    queuedMaxMs: number;
    /** Summed queueing across chunks. */
    queuedMs: number;
    /** Summed `upload.getFile` wall time. Calls OVERLAP, so this exceeds elapsed time. */
    rpcMs: number;
    rpcMaxMs: number;
    rpcCalls: number;
    /** Time to the first chunk of this range — what `seeked` and first byte wait on. */
    firstChunkMs: number;
    cacheHits: number;
}

export function newReadPhases(): ReadPhases {
    return {
        settleMs: 0,
        poolQueryMs: 0,
        locateMs: 0,
        locateCalls: 0,
        queuedMaxMs: 0,
        queuedMs: 0,
        rpcMs: 0,
        rpcMaxMs: 0,
        rpcCalls: 0,
        firstChunkMs: -1,
        cacheHits: 0,
    };
}

export class TelegramFileReader {
    private readonly locations = new Map<number, PartLocation>();
    private readonly cache = new ChunkCache();
    readonly stats: ReadStats = {
        requests: 0,
        cacheHits: 0,
        refreshedReferences: 0,
        aborted: 0,
        migrations: 0,
        maxInFlight: 0,
        settled: 0,
        downloadPoolSize: -1,
    };

    private inFlight = 0;

    constructor(
        private readonly tg: TelegramClient,
        readonly manifest: FileManifest,
        private readonly log: (line: string) => void = () => {}
    ) {}

    get cachedChunks(): number {
        return this.cache.size;
    }

    /**
     * Resolve a logical part's read location.
     *
     * From `media.raw`, not the string file_id: a file_id is session-scoped, and the
     * whole point of the manifest is coordinates that survive a reload.
     */
    private async locate(partIndex: number, refresh = false, phases?: ReadPhases): Promise<PartLocation> {
        if (!refresh) {
            const hit = this.locations.get(partIndex);
            if (hit) return hit;
        }
        const part = this.manifest.parts[partIndex];
        if (!part || part.messageId === null) {
            throw new Error(`logical part ${partIndex} has no posted message`);
        }
        const chatId = Number(part.chatId);
        const startedAt = performance.now();
        const [msg] = await this.tg.getMessages(chatId, [part.messageId]);
        if (phases) {
            // A serial RPC before any byte can be asked for, and invisible until now:
            // a seek into a logical part this reader has not touched pays it in full.
            phases.locateMs += performance.now() - startedAt;
            phases.locateCalls++;
        }
        if (!msg) throw new Error(`message ${part.messageId} not found in ${chatId}`);
        const media = msg.media;
        if (!media || media.type !== 'document') {
            throw new Error(`message ${part.messageId} carries no document`);
        }
        const doc = media.raw;
        const loc: PartLocation = {
            location: {
                _: 'inputDocumentFileLocation',
                id: doc.id,
                accessHash: doc.accessHash,
                fileReference: doc.fileReference,
                thumbSize: '',
            },
            dcId: doc.dcId,
        };
        this.locations.set(partIndex, loc);
        if (refresh) {
            this.stats.refreshedReferences++;
            this.log(`refreshed the file reference for logical part ${partIndex + 1}`);
        }
        return loc;
    }

    /**
     * One aligned 1 MiB read.
     *
     * FILE_REFERENCE_EXPIRED is recovered rather than surfaced: the reference is a
     * short-lived token, so a file left open long enough WILL hit this, and a player
     * that dies on it looks like corruption. FILE_MIGRATE is handled too, because
     * this bypasses mtcute's own download iterator, which is where that retry
     * normally lives.
     */
    private async fetchChunk(plan: ChunkPlan, signal: AbortSignal, phases?: ReadPhases): Promise<Uint8Array> {
        const cached = this.cache.get(plan.index);
        if (cached) {
            this.stats.cacheHits++;
            if (phases) phases.cacheHits++;
            return cached;
        }

        let loc = await this.locate(plan.partIndex, false, phases);
        let refreshed = false;
        let migrated = false;

        for (;;) {
            signal.throwIfAborted();
            this.stats.requests++;
            this.inFlight++;
            if (this.inFlight > this.stats.maxInFlight) this.stats.maxInFlight = this.inFlight;
            const rpcStartedAt = performance.now();
            try {
                const res = await this.tg.call(
                    {
                        _: 'upload.getFile',
                        location: loc.location,
                        offset: plan.partOffset,
                        limit: plan.limit,
                        // `precise` relaxes offset alignment to 1024 and makes a short
                        // tail come back short rather than padded.
                        precise: true,
                    },
                    {
                        dcId: loc.dcId,
                        kind: 'download',
                        abortSignal: signal,
                        // Bounded flood-wait (audit #3): without these a throttled
                        // read sleeps through the flood wait on mtcute's defaults
                        // and looks exactly like a slow read, forever. After 5
                        // retries / 300 s the error surfaces and the player shows
                        // a named failure with a Retry instead.
                        ...floodWaitOptions(),
                    }
                );
                if (phases) {
                    const rpcMs = performance.now() - rpcStartedAt;
                    phases.rpcCalls++;
                    phases.rpcMs += rpcMs;
                    if (rpcMs > phases.rpcMaxMs) phases.rpcMaxMs = rpcMs;
                }
                if (res._ !== 'upload.file') {
                    throw new Error(
                        `upload.getFile returned ${res._}; CDN redirects are not supported`
                    );
                }
                const bytes = res.bytes;
                this.cache.put(plan.index, bytes);
                this.inFlight--;
                return bytes;
            } catch (err) {
                this.inFlight--;
                if (phases) {
                    // Counted even when it failed: a 900 ms call that ends in
                    // FILE_REFERENCE_EXPIRED still spent 900 ms of the seek budget.
                    const rpcMs = performance.now() - rpcStartedAt;
                    phases.rpcCalls++;
                    phases.rpcMs += rpcMs;
                    if (rpcMs > phases.rpcMaxMs) phases.rpcMaxMs = rpcMs;
                }
                if (signal.aborted) {
                    this.stats.aborted++;
                    throw err;
                }
                const text = rpcText(err);
                if (text === 'FILE_REFERENCE_EXPIRED' && !refreshed) {
                    refreshed = true;
                    loc = await this.locate(plan.partIndex, true, phases);
                    continue;
                }
                if (text?.startsWith('FILE_MIGRATE_') && !migrated) {
                    migrated = true;
                    const dc = Number((err as { newDc?: number }).newDc ?? text.slice('FILE_MIGRATE_'.length));
                    if (Number.isInteger(dc)) {
                        this.stats.migrations++;
                        this.log(`FILE_MIGRATE → dc ${dc} for logical part ${plan.partIndex + 1}`);
                        loc = { ...loc, dcId: dc };
                        this.locations.set(plan.partIndex, loc);
                        continue;
                    }
                }
                throw err;
            }
        }
    }

    /**
     * Yield the bytes of `[start, end]`, in order, with READ_CONCURRENCY in flight.
     *
     * A sliding window rather than a batch: one chunk is launched for each chunk
     * consumed, so a slow read costs one slot instead of stalling the group. Abort
     * propagates into the in-flight MTProto calls, which is what makes a seek cancel
     * work rather than merely stop being awaited.
     */
    async *read(
        start: number,
        end: number,
        signal: AbortSignal,
        phases?: ReadPhases
    ): AsyncGenerator<Uint8Array> {
        const plan = planChunks(start, end, this.manifest.logicalPartSize);
        const pending = new Map<number, Promise<Uint8Array>>();

        // Report the pool the worker actually gave this connection kind, once per
        // reader. This is the difference between "the raised download pool applies to
        // the streaming route" and "the streaming route is quietly on library
        // defaults", which is not answerable by reading the config.
        if (this.stats.downloadPoolSize < 0) {
            try {
                const loc = await this.locate(plan[0]?.partIndex ?? 0, false, phases);
                const askedAt = performance.now();
                this.stats.downloadPoolSize = await this.tg.getPoolSize('download', loc.dcId);
                if (phases) phases.poolQueryMs += performance.now() - askedAt;
                this.log(
                    `download pool for dc ${loc.dcId}: ${this.stats.downloadPoolSize} connection(s), ` +
                    `scheduler concurrency ${READ_CONCURRENCY} — a QUERY of the pool the SharedWorker ` +
                    `already holds, not a pool being created here`
                );
            } catch {
                this.stats.downloadPoolSize = -2; // asked and could not be told
            }
        }

        // Let a burst of superseded probes coalesce before any RPC is spent. Charged
        // once per stream, and skipped entirely if the stream is already dead.
        if (SETTLE_MS > 0) {
            const settleStartedAt = performance.now();
            await new Promise<void>((resolve) => setTimeout(resolve, SETTLE_MS));
            if (phases) phases.settleMs += performance.now() - settleStartedAt;
            if (signal.aborted) {
                this.stats.settled++;
                return;
            }
        }

        const readyAt = performance.now();

        const launch = (i: number) => {
            if (i >= plan.length || pending.has(i)) return;
            if (phases) {
                // How long this chunk waited for a concurrency slot. Position 0 always
                // reads ~0, which is why the scheduler limit cannot be blamed for a slow
                // FIRST byte however much it costs later chunks.
                const waited = performance.now() - readyAt;
                phases.queuedMs += waited;
                if (waited > phases.queuedMaxMs) phases.queuedMaxMs = waited;
            }
            // Errors are captured on the promise and surface when it is awaited in
            // order; without the catch an abort would raise an unhandled rejection
            // from a chunk nobody ever consumed.
            const p = this.fetchChunk(plan[i], signal, phases);
            p.catch(() => {});
            pending.set(i, p);
        };

        for (let i = 0; i < READ_CONCURRENCY; i++) launch(i);

        for (let i = 0; i < plan.length; i++) {
            const bytes = await pending.get(i)!;
            if (phases && phases.firstChunkMs < 0) phases.firstChunkMs = performance.now() - readyAt;
            pending.delete(i);
            launch(i + READ_CONCURRENCY);
            if (signal.aborted) return;
            const slice = bytes.subarray(plan[i].from, plan[i].to + 1);
            if (slice.length > 0) yield slice;
        }
    }

    /** Read a whole range into one buffer. For text previews and small files. */
    async readAll(start: number, end: number, signal: AbortSignal): Promise<Uint8Array> {
        const parts: Uint8Array[] = [];
        let total = 0;
        for await (const chunk of this.read(start, end, signal)) {
            parts.push(chunk);
            total += chunk.length;
        }
        const out = new Uint8Array(total);
        let at = 0;
        for (const p of parts) {
            out.set(p, at);
            at += p.length;
        }
        return out;
    }
}

export { READ_CHUNK };
