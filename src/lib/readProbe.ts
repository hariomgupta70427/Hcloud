import type { TelegramClient, tl } from '@mtcute/web';
import { takeFloodWaits, type FloodWaitObservation } from '@/lib/mtprotoPort';

/**
 * Read-concurrency probe.
 *
 * WHY THIS EXISTS. The 2.3a run measured read-back at 1.52 MB/s against 10.8 MB/s
 * upload — a 7× asymmetry. Streaming lives or dies on the read rate, so the number
 * had to be understood before the 2.3c read path was designed, not after.
 *
 * WHAT THE SOURCE ALREADY SETTLES (@mtcute/core 0.32.1, so it is not measured here):
 *
 *   • `downloadAsIterable` is NOT serial. It starts
 *     `poolSize × REQUESTS_PER_CONNECTION` workers (download-iterable.js:216), with
 *     REQUESTS_PER_CONNECTION = 3.
 *   • The default download pool is 2 connections for non-premium, against 8 for
 *     upload (network-manager.js:10). So the default is 6 reads in flight.
 *   • `mediaThrottle` independently caps bytes in flight: 2 MiB download
 *     non-premium, 4 MiB upload (media-throttle.js). At 256 KiB chunks the pool
 *     binds first; at 1 MiB chunks the byte cap binds first, at 2 requests.
 *   • `determinePartSize(339 MB)` picks 256 KiB, so 2.3a's read-back issued ~1293
 *     requests where 1 MiB chunks would have issued 324.
 *   • A download FLOOD_WAIT is slept through silently and indefinitely, so it can
 *     never appear as an error — see takeFloodWaits().
 *
 * WHAT ONLY A REAL RUN CAN ANSWER, which is what this probe does: whether requests
 * scale with concurrency or the per-request service time collapses, and where
 * Telegram starts pushing back. The worker raises both library caps
 * (mtprotoWorker.ts) so the number below is the only thing limiting concurrency.
 *
 * The probe never hashes and never writes anything. It measures the wire only, so
 * its numbers are not polluted by the main-thread SHA-256 that runs during a real
 * read-back — which is itself a candidate explanation for part of the 7× gap.
 */

/** `upload.getFile` accepts at most 1 MiB per request, and limit must divide 1 MiB. */
export const PROBE_CHUNK_SIZE = 1024 * 1024;

export interface ProbeLevel {
    /** Requests allowed in flight. */
    concurrency: number;
    bytes: number;
    elapsedMs: number;
    bytesPerSecond: number;
    /** Mean wall time of one `upload.getFile`, the per-slot service time. */
    meanRequestMs: number;
    requests: number;
    floodWaits: FloodWaitObservation[];
    /** Set when the level stopped early; the numbers above then cover what did land. */
    error?: string;
}

export interface ProbeResult {
    fileSize: number;
    dcId: number;
    chunkSize: number;
    levels: ProbeLevel[];
}

/** A document's durable read location, taken from the raw TL rather than a file_id. */
export interface ProbeTarget {
    location: tl.TypeInputFileLocation;
    dcId: number;
    size: number;
}

/**
 * Build a read location from a message's document.
 *
 * Uses the raw `Document` fields rather than the string file_id: a file_id is
 * session-scoped, and this has to keep working across the reload that the 2.3a gate
 * depends on.
 */
export function targetFromDocument(doc: tl.RawDocument): ProbeTarget {
    return {
        location: {
            _: 'inputDocumentFileLocation',
            id: doc.id,
            accessHash: doc.accessHash,
            fileReference: doc.fileReference,
            thumbSize: '',
        },
        dcId: doc.dcId,
        size: Number(doc.size),
    };
}

/**
 * Run one concurrency level: N requests in flight until `budgetBytes` have landed.
 *
 * `floodSleepThreshold: 0` is deliberate and is what makes the ceiling observable.
 * The default behaviour for `upload.getFile` is to sleep through a flood wait
 * without a log line, so a rate-limited level would report a low throughput and
 * look like slow network. At 0, the flood wait is returned as an error instead and
 * the level stops with the reason named.
 */
async function runLevel(
    tg: TelegramClient,
    target: ProbeTarget,
    concurrency: number,
    budgetBytes: number,
    log: (line: string) => void
): Promise<ProbeLevel> {
    const totalChunks = Math.ceil(Math.min(budgetBytes, target.size) / PROBE_CHUNK_SIZE);
    let nextChunk = 0;
    let bytes = 0;
    let requests = 0;
    let requestMsTotal = 0;
    let failure: string | undefined;

    await takeFloodWaits(); // start each level with a clean slate
    const started = performance.now();

    const worker = async (): Promise<void> => {
        for (;;) {
            if (failure) return;
            const idx = nextChunk++;
            if (idx >= totalChunks) return;
            const offset = idx * PROBE_CHUNK_SIZE;
            const limit = Math.min(PROBE_CHUNK_SIZE, target.size - offset);
            if (limit <= 0) return;

            const t0 = performance.now();
            try {
                const res = await tg.call(
                    {
                        _: 'upload.getFile',
                        location: target.location,
                        offset,
                        // `limit` must divide 1 MiB; the tail is handled by `precise`.
                        limit: PROBE_CHUNK_SIZE,
                        precise: true,
                    },
                    {
                        dcId: target.dcId,
                        kind: 'download',
                        maxRetryCount: 0,
                        floodSleepThreshold: 0,
                    }
                );
                requestMsTotal += performance.now() - t0;
                requests++;
                if (res._ !== 'upload.file') {
                    failure = `unexpected response ${res._}`;
                    return;
                }
                bytes += res.bytes.length;
            } catch (err) {
                const text = (err as { text?: string }).text;
                failure = text ?? (err instanceof Error ? err.message : String(err));
                return;
            }
        }
    };

    await Promise.all(Array.from({ length: concurrency }, worker));
    const elapsedMs = Math.round(performance.now() - started);
    const floods = await takeFloodWaits();

    const level: ProbeLevel = {
        concurrency,
        bytes,
        elapsedMs,
        bytesPerSecond: elapsedMs > 0 ? (bytes / elapsedMs) * 1000 : 0,
        meanRequestMs: requests > 0 ? Math.round(requestMsTotal / requests) : 0,
        requests,
        floodWaits: floods,
        error: failure,
    };

    log(
        `N=${concurrency}: ${(level.bytesPerSecond / (1024 * 1024)).toFixed(2)} MB/s · ` +
        `${requests} requests, mean ${level.meanRequestMs} ms each · ${bytes} bytes in ${elapsedMs} ms` +
        (floods.length > 0 ? ` · ${floods.length} FLOOD_WAIT` : '') +
        (failure ? ` · STOPPED: ${failure}` : '')
    );
    return level;
}

/**
 * Sweep concurrency levels against one already-uploaded document.
 *
 * Levels run low-to-high so a flood wait triggered by a high level cannot
 * contaminate the lower numbers. A level that hits FLOOD_WAIT ends the sweep:
 * past that point the account is being throttled and every later number would
 * measure the throttle rather than the concurrency.
 */
export async function probeReadConcurrency(
    tg: TelegramClient,
    target: ProbeTarget,
    opts: { levels?: number[]; budgetBytes?: number; log: (line: string) => void }
): Promise<ProbeResult> {
    const levels = opts.levels ?? [1, 2, 4, 8, 16];
    // 32 MiB per level: long enough to leave the ramp-up behind, short enough that
    // the whole sweep is a couple of minutes rather than an afternoon.
    const budgetBytes = opts.budgetBytes ?? 32 * 1024 * 1024;
    const out: ProbeLevel[] = [];

    opts.log(
        `probing reads of ${target.size} bytes on dc ${target.dcId}, ` +
        `${PROBE_CHUNK_SIZE} B chunks, ${budgetBytes} B per level`
    );

    for (const concurrency of levels) {
        const level = await runLevel(tg, target, concurrency, budgetBytes, opts.log);
        out.push(level);
        if (level.floodWaits.length > 0 || level.error?.startsWith('FLOOD_WAIT')) {
            opts.log(
                `stopping the sweep at N=${concurrency}: the account is being rate-limited, ` +
                `so any higher level would measure the throttle rather than concurrency`
            );
            break;
        }
    }

    return { fileSize: target.size, dcId: target.dcId, chunkSize: PROBE_CHUNK_SIZE, levels: out };
}

/**
 * Probe the first logical part of an already-uploaded file.
 *
 * The first part is enough: every part is a document on the same DC, read through the
 * same pool, so the throughput curve is a property of the connection rather than of
 * the part. Probing one keeps the sweep short.
 */
export async function probeManifest(
    tg: TelegramClient,
    manifest: { name: string; parts: Array<{ index: number; chatId: string; messageId: number | null }> },
    opts: { levels?: number[]; budgetBytes?: number; log: (line: string) => void }
): Promise<ProbeResult> {
    const part = manifest.parts[0];
    if (part.messageId === null) {
        throw new Error(`${manifest.name} has no posted part to probe`);
    }
    const chatId = Number(part.chatId);
    const [msg] = await tg.getMessages(chatId, [part.messageId]);
    if (!msg) throw new Error(`message ${part.messageId} not found in ${chatId}`);
    const media = msg.media;
    if (!media || media.type !== 'document') {
        throw new Error(`message ${part.messageId} carries no document`);
    }

    // `.raw` rather than the string file_id: a file_id is session-scoped, and the
    // probe has to keep working across the reload the 2.3a gate depends on.
    const target = targetFromDocument(media.raw);
    opts.log(`probe target: message ${part.messageId} in ${chatId}, dc ${target.dcId}, ${target.size} bytes`);
    return probeReadConcurrency(tg, target, opts);
}
