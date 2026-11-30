import Long from 'long';
import type { TelegramClient, tl } from '@mtcute/web';
import {
    BlockHasher,
    HASH_BLOCK_SIZE,
    fromHex,
    hashBlock,
    merkleRoot,
    toHex,
    type ContentHash,
} from '@/lib/contentHash';
import {
    PROTOCOL_PART_SIZE,
    beginManifest,
    bitmapCount,
    bitmapGet,
    bitmapPrefix,
    bitmapSet,
    bitmapSummary,
    type FileManifest,
    type UploadedPart,
} from '@/lib/fileManifest';
import { putManifest } from '@/lib/manifestStore';

/**
 * Account-mode upload and read-back over MTProto.
 *
 * Both directions go browser <-> Telegram. Nothing here touches our infrastructure,
 * which is invariant 1.
 *
 * 2.3b replaced mtcute's `uploadFile` with the loop below. That was not a
 * preference: `uploadFile` owns its own `file_id` and its own part loop, so it can
 * neither report which parts Telegram acknowledged nor resume a half-finished
 * upload — and it reads the file a second time, because the digest had to be taken
 * in a separate pass beforehand. Owning the loop buys the part bitmap, exact resume,
 * and one read of the file instead of two.
 */

export { PROTOCOL_PART_SIZE };

/**
 * Protocol parts in flight.
 *
 * mtcute's own uploader would run `poolSize × requestsPerConnection` here, but the
 * `mediaThrottle` middleware caps upload bytes in flight at 4 MiB, i.e. 8 parts of
 * 512 KiB, so anything above 8 is not actually concurrent. 4 is the agreed number
 * and sits below that cap, which means this constant is the only thing deciding
 * concurrency — no hidden second limit.
 */
export const UPLOAD_SENDERS = 4;

/**
 * Bounded flood-wait retries (audit #2/#3).
 *
 * mtcute's own uploader retries and sleeps through flood waits INDEFINITELY, so
 * a rate-limited 3–5 GB upload used to stall forever reading "Stalled — retrying"
 * while Telegram lengthened the penalty. These bounds are the fix: at most 5
 * retries per part, and a flood wait is slept through for at most 300 s — after
 * that the error surfaces as a named failure with a Resume action instead of a
 * silent stall. The same ceiling pattern already exists in storageChannel.ts
 * (`FLOOD_WAIT_CEILING_SEC = 45`); 300 s here is the per-part cap, not a target.
 */
export const FLOOD_WAIT_MAX_RETRIES = 5;
export const FLOOD_WAIT_MAX_SLEEP_SEC = 300;

/** The options every `upload.saveBigFilePart` call carries. */
export function floodWaitOptions(): { maxRetryCount: number; floodSleepThreshold: number } {
    return { maxRetryCount: FLOOD_WAIT_MAX_RETRIES, floodSleepThreshold: FLOOD_WAIT_MAX_SLEEP_SEC };
}

/**
 * Read stall timeout (audit #3).
 *
 * mtcute's `downloadAsIterable` hardcodes `maxRetryCount: Infinity` /
 * `floodSleepThreshold: Infinity` INTERNALLY — no call-site option can change
 * that — but `FileDownloadParameters` offers `stallTimeout`: the download is
 * aborted with an `MtTimeoutError` if no new chunk arrives within this long.
 * 120 s is generous for a 1 MiB chunk at any real throughput (a chunk normally
 * arrives in well under a second) and still bounds a throttled read: a stall
 * becomes a named failure with a Retry, never a silent forever-read.
 */
export const READ_STALL_TIMEOUT_MS = 120_000;

/** Bytes read per pass: one hash block, exactly two protocol parts. */
const READ_SIZE = HASH_BLOCK_SIZE;

/**
 * Acknowledged parts between manifest writes.
 *
 * A write per part would be ~5000 IndexedDB transactions on a 2.5 GB file. The cost
 * of batching is that a crash can lose up to this many bits, so resume re-sends up
 * to 8 MiB. That is safe rather than merely cheap: `upload.saveBigFilePart` is
 * idempotent for a given (file_id, part), so re-sending an acknowledged part
 * overwrites it with identical bytes.
 */
const PERSIST_EVERY_PARTS = 16;

export type TransferPhase = 'hashing' | 'uploading' | 'posting' | 'reading' | 'done';

/**
 * Progress within ONE phase.
 *
 * There is deliberately NO `percent` field. The first version carried one, and it
 * drifted from the byte counts it was supposed to summarise — the hashing phase
 * reported `0 of 339078874 bytes` and `100%` in the same frame, because `percent`
 * was derived from the hash offset while `bytesSent` still described the upload.
 * Two fields that must agree, updated from different sources, will eventually
 * disagree. The percentage is now computed from `bytes`/`total` at the point of
 * display, so it cannot say anything the byte counts don't.
 */
export interface PhaseProgress {
    phase: TransferPhase;
    /** Bytes processed in THIS phase. */
    bytes: number;
    /** Total bytes for THIS phase. 0 when the phase has no byte measure. */
    total: number;
    /** Throughput over a recent window for THIS phase, not a whole-run average. */
    bytesPerSecond: number;
    /** Time spent in this phase so far. */
    elapsedMs: number;
    /** Free-text detail, e.g. which logical part is in flight. */
    detail?: string;
}

/**
 * The ONE place a percentage is produced from a phase's byte counts.
 *
 * Lives here, next to the interface that deliberately has no `percent` field, so
 * there is exactly one implementation and it is testable. Floored, not rounded:
 * 99.6% must not display as 100%, because "100%" is the only signal that a phase
 * actually finished.
 */
export function percentOf(bytes: number, total: number): number {
    if (total <= 0) return 0;
    return Math.min(100, Math.floor((bytes / total) * 100));
}

export interface UploadResult {
    manifest: FileManifest;
    sourceHash: ContentHash;
}

/** True when an error is a user cancellation rather than a failure. */
export function isAbortError(err: unknown): boolean {
    return (
        (typeof err === 'object' &&
            err !== null &&
            'name' in err &&
            (err as { name?: unknown }).name === 'AbortError') ||
        (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError')
    );
}

function abortError(): DOMException {
    return new DOMException('Upload cancelled', 'AbortError');
}

/**
 * The pause control for one upload, owned by the page.
 *
 * `waitIfPaused` resolves at once while unpaused and holds while paused; an
 * abort while held rejects with AbortError instead of waiting for a resume
 * that will never come. The implementation lives in uploadView.ts (the
 * state machine); this interface is what the transport awaits.
 */
export interface PauseGate {
    waitIfPaused(signal?: AbortSignal): Promise<void>;
}

/** What a caller may pass to an upload: cancel it, pause it, or neither. */
export interface UploadOptions {
    signal?: AbortSignal;
    pauseGate?: PauseGate;
}

function throwIfAborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw abortError();
}

/**
 * Throughput over a sliding window.
 *
 * A whole-run average is misleading on a long upload — it hides a stall behind a
 * good first minute. This reports what the last few seconds actually did.
 */
class Rate {
    private samples: Array<{ t: number; bytes: number }> = [];
    private readonly windowMs = 3000;

    push(bytes: number): void {
        const t = performance.now();
        this.samples.push({ t, bytes });
        while (this.samples.length > 1 && t - this.samples[0].t > this.windowMs) {
            this.samples.shift();
        }
    }

    perSecond(): number {
        if (this.samples.length < 2) return 0;
        const first = this.samples[0];
        const last = this.samples[this.samples.length - 1];
        const dt = (last.t - first.t) / 1000;
        if (dt <= 0) return 0;
        return (last.bytes - first.bytes) / dt;
    }
}

/** Minimum gap between emitted samples. A 2.5 GB upload is ~5000 parts. */
const PROGRESS_INTERVAL_MS = 120;

/**
 * One phase's reporting: owns its own clock, its own rate window, and its own
 * throttle.
 *
 * The throttle never suppresses the sample where `bytes === total`, so a phase
 * always finishes on screen at its true byte count instead of stopping at 97%.
 */
class PhaseReporter {
    private readonly startedAt = performance.now();
    private readonly rate = new Rate();
    private lastEmit = 0;
    private detail: string | undefined;

    constructor(
        private readonly phase: TransferPhase,
        private readonly total: number,
        private readonly emit: (p: PhaseProgress) => void,
        /** Bytes already done before this phase started, e.g. a resumed prefix. */
        private readonly baseline = 0
    ) {
        this.rate.push(baseline);
        this.send(baseline, true);
    }

    report(bytes: number, detail?: string): void {
        if (detail !== undefined) this.detail = detail;
        this.rate.push(bytes);
        this.send(bytes, this.total > 0 && bytes >= this.total);
    }

    elapsedMs(): number {
        return Math.round(performance.now() - this.startedAt);
    }

    private send(bytes: number, force: boolean): void {
        const now = performance.now();
        if (!force && now - this.lastEmit < PROGRESS_INTERVAL_MS) return;
        this.lastEmit = now;
        this.emit({
            phase: this.phase,
            bytes,
            total: this.total,
            bytesPerSecond: this.rate.perSecond(),
            elapsedMs: this.elapsedMs(),
            detail: this.detail,
        });
    }
}

/**
 * Counting semaphore.
 *
 * This, not a batch loop, is what keeps exactly N sends in flight. A batched
 * `Promise.all` of N would idle up to N-1 senders whenever one part in a batch runs
 * long, because the next batch cannot start until the slowest of the current one
 * lands. With a semaphore the reader simply blocks until any single slot frees, so a
 * slow part costs one slot rather than the whole group.
 *
 * `release` hands the permit straight to a waiter instead of incrementing, so a
 * permit can never be double-counted between a release and a pending acquire.
 */
class Semaphore {
    private free: number;
    private waiters: Array<() => void> = [];

    constructor(n: number) {
        this.free = n;
    }

    acquire(): Promise<void> {
        if (this.free > 0) {
            this.free--;
            return Promise.resolve();
        }
        return new Promise<void>((resolve) => this.waiters.push(resolve));
    }

    release(): void {
        const next = this.waiters.shift();
        if (next) next();
        else this.free++;
    }
}

/** A random client-chosen Telegram file id. */
function randomFileId(): Long {
    const words = new Uint32Array(2);
    crypto.getRandomValues(words);
    return Long.fromBits(words[0] | 0, words[1] | 0, false);
}

/**
 * Byte offset where a logical part starts.
 *
 * Takes the part size from the manifest rather than the module constant: the
 * manifest records the layout it was written with, and a file must stay readable if
 * the constant ever changes — the same reason `hashBlockSize` is stamped.
 */
function partOffset(m: FileManifest, index: number): number {
    return index * m.logicalPartSize;
}

/** Size of one protocol part, accounting for the short tail of a logical part. */
function protocolPartSize(part: UploadedPart, protocolIdx: number): number {
    return Math.min(PROTOCOL_PART_SIZE, part.size - protocolIdx * PROTOCOL_PART_SIZE);
}

/** Bytes of a logical part that Telegram has acknowledged. */
function ackedBytesOf(part: UploadedPart): number {
    let n = 0;
    for (let i = 0; i < part.protocolParts; i++) {
        if (bitmapGet(part.sentBitmap, i)) n += protocolPartSize(part, i);
    }
    return n;
}

/**
 * The offset that both hashing and sending have durably passed.
 *
 * Walks logical parts in order and stops at the first gap. The result is floored to
 * a hash-block boundary because resume re-reads from here and the digests it then
 * computes must line up with the ones `hashBlob` would produce for the same file —
 * a resume starting mid-block would hash a short block in the middle of the file and
 * produce a different root from the same bytes.
 */
export function computeDurableBytes(m: FileManifest): number {
    let contiguous = 0;
    for (const part of m.parts) {
        const prefix = bitmapPrefix(part.sentBitmap, part.protocolParts);
        contiguous = partOffset(m, part.index) + Math.min(prefix * PROTOCOL_PART_SIZE, part.size);
        if (prefix < part.protocolParts) break;
    }
    return Math.min(m.size, Math.floor(contiguous / HASH_BLOCK_SIZE) * HASH_BLOCK_SIZE);
}

/** Human summary of what a resume will and will not redo. */
export function resumePlan(m: FileManifest): {
    durableBytes: number;
    ackedParts: number;
    totalParts: number;
    skippableParts: number;
} {
    const durableBytes = computeDurableBytes(m);
    let ackedParts = 0;
    let totalParts = 0;
    let skippableParts = 0;
    for (const part of m.parts) {
        totalParts += part.protocolParts;
        ackedParts += bitmapCount(part.sentBitmap, part.protocolParts);
        // Acknowledged parts that sit ABOVE the frontier: these are the ones the
        // bitmap saves, because a frontier-only resume would re-send them.
        for (let i = 0; i < part.protocolParts; i++) {
            const off = partOffset(m, part.index) + i * PROTOCOL_PART_SIZE;
            if (off >= durableBytes && bitmapGet(part.sentBitmap, i)) skippableParts++;
        }
    }
    return { durableBytes, ackedParts, totalParts, skippableParts };
}

/** Name each logical part carries in Telegram. */
function partFileName(m: FileManifest, index: number): string {
    if (m.parts.length === 1) return m.name;
    // A fragment of a container is not a playable file, so it does not pretend to
    // be one: the real name plus an ordinal, which also sorts correctly in the
    // channel view when someone looks at the raw messages.
    return `${m.name}.${String(index + 1).padStart(3, '0')}of${String(m.parts.length).padStart(3, '0')}`;
}

function partMime(m: FileManifest): string {
    return m.parts.length === 1 ? m.mimeType : 'application/octet-stream';
}

/**
 * Upload a file, hashing it in the same pass, resumable at protocol-part
 * granularity.
 *
 * `manifest` is created by `beginManifest` on a fresh upload and loaded from storage
 * on a resume; either way it is the single source of what has already happened, and
 * it is written back as the upload proceeds.
 *
 * ONE READ OF THE FILE. Each 1 MiB read is hashed and then split into its two
 * 512 KiB protocol parts. 1 GiB is an exact multiple of both, so a read never
 * straddles a logical-part boundary and block digests stay aligned with what
 * `hashBlob` would compute over the whole file.
 */
export async function runUpload(
    tg: TelegramClient,
    file: File,
    manifest: FileManifest,
    onProgress: (p: PhaseProgress) => void,
    log: (line: string) => void,
    /** Where progress is persisted. Injected so the loop has no storage dependency. */
    save: (m: FileManifest) => Promise<void> = putManifest,
    /** Cancel (AbortSignal) and pause (PauseGate) for this upload. */
    opts: UploadOptions = {}
): Promise<UploadResult> {
    const { signal, pauseGate } = opts;
    throwIfAborted(signal);
    const started = performance.now();
    const m = manifest;

    // ── Refuse to splice two different files together ─────────────────────────
    if (file.size !== m.size || file.lastModified !== m.sourceLastModified) {
        throw new Error(
            `this file does not match the interrupted upload: picked ${file.name} ` +
            `(${file.size} bytes, modified ${new Date(file.lastModified).toISOString()}) ` +
            `but the manifest describes ${m.name} (${m.size} bytes, modified ` +
            `${new Date(m.sourceLastModified).toISOString()}). Pick the same file, or forget the manifest.`
        );
    }

    // ── Restore hashing and sending state ─────────────────────────────────────
    const durableBytes = computeDurableBytes(m);
    const blocksDurable = Math.floor(durableBytes / HASH_BLOCK_SIZE);
    if (m.contentBlocks.length !== blocksDurable) {
        // Belt and braces: the two are written together, so a disagreement means the
        // record is torn and resuming from it would produce a wrong root silently.
        throw new Error(
            `manifest ${m.id} is inconsistent: ${m.contentBlocks.length} recorded block ` +
            `digests but the acknowledged prefix covers ${blocksDurable}. Refusing to resume ` +
            `from a torn record — forget it and upload again.`
        );
    }
    m.durableBytes = durableBytes;

    const digests: Uint8Array[] = m.contentBlocks.map(fromHex);
    for (const part of m.parts) {
        if (!part.fileId) part.fileId = randomFileId().toString();
    }

    let ackedBytes = m.parts.reduce((sum, p) => sum + ackedBytesOf(p), 0);
    const plan = resumePlan(m);
    if (durableBytes > 0 || plan.ackedParts > 0) {
        log(
            `resuming ${m.name}: ${plan.ackedParts}/${plan.totalParts} protocol parts already ` +
            `acknowledged, re-reading from byte ${durableBytes} ` +
            `(${plan.skippableParts} acknowledged parts above that offset will be skipped, not re-sent)`
        );
    }

    // Hashing and sending advance in the SAME pass, so both are reported: hashing
    // runs ahead of sending by at most the in-flight window, and seeing the gap is
    // how you tell a stalled sender from a stalled disk.
    const hashing = new PhaseReporter('hashing', m.size, onProgress, durableBytes);
    const uploading = new PhaseReporter('uploading', m.size, onProgress, ackedBytes);

    const sem = new Semaphore(UPLOAD_SENDERS);
    const inFlight = new Set<Promise<void>>();
    let failure: unknown = null;
    let acksSincePersist = 0;

    const persist = async (): Promise<void> => {
        const nowDurable = computeDurableBytes(m);
        m.durableBytes = nowDurable;
        m.contentBlocks = digests
            .slice(0, Math.floor(nowDurable / HASH_BLOCK_SIZE))
            .map(toHex);
        await save(m);
        acksSincePersist = 0;
    };

    // Written before a single byte goes up, so an interruption anywhere leaves
    // something to resume from.
    await persist();

    const sendPart = async (part: UploadedPart, protocolIdx: number, bytes: Uint8Array): Promise<void> => {
        const ok = await tg.call(
            {
                _: 'upload.saveBigFilePart',
                fileId: Long.fromString(part.fileId, false),
                filePart: protocolIdx,
                fileTotalParts: part.protocolParts,
                bytes,
            },
            {
                kind: 'upload',
                // Bounded retries (audit #2): at most 5 retries per part and at
                // most 300 s asleep on a flood wait — after that the error
                // surfaces as a named failure with a Resume action, instead of
                // stalling forever while Telegram lengthens the penalty.
                ...floodWaitOptions(),
                // Cancel reaches the transport: mtcute's RpcCallOptions
                // carries abortSignal, so an in-flight part — including one
                // asleep on a flood wait — is abandoned instead of finishing
                // behind a row that claims to be cancelled. Omitted when no
                // signal was passed, so the call options stay exactly as
                // the audit #2 test pins them.
                ...(signal ? { abortSignal: signal } : {}),
            }
        );
        if (!ok) throw new Error(`Storage rejected part ${protocolIdx} of logical part ${part.index}`);

        bitmapSet(part.sentBitmap, protocolIdx);
        ackedBytes += bytes.length;
        acksSincePersist++;
        uploading.report(ackedBytes, `logical part ${part.index + 1}/${m.parts.length}`);
    };

    let posting: PhaseReporter | null = null;

    /**
     * Post every logical part whose bitmap is full, in order.
     *
     * In order, and stopping at the first incomplete part, so the messages land in
     * the channel in the same sequence as the bytes. Posting happens as soon as a
     * part completes rather than at the end, so an interrupted upload leaves its
     * finished parts already posted and resume has nothing to redo for them.
     */
    const postCompletedParts = async (): Promise<void> => {
        for (const part of m.parts) {
            if (part.messageId !== null) continue;
            if (bitmapCount(part.sentBitmap, part.protocolParts) < part.protocolParts) break;

            const name = partFileName(m, part.index);
            posting ??= new PhaseReporter('posting', 0, onProgress);
            posting.report(0, `logical part ${part.index + 1}/${m.parts.length}`);

            const msg = await tg.sendMedia(Number(part.chatId), {
                type: 'document',
                // A raw inputFileBig, because this loop chose the file id and counted
                // the parts itself; there is no UploadedFile from mtcute to hand over.
                file: {
                    _: 'inputFileBig',
                    id: Long.fromString(part.fileId, false),
                    parts: part.protocolParts,
                    name,
                },
                fileName: name,
                fileMime: partMime(m),
            });
            part.messageId = msg.id;
            await persist();
            log(
                `logical part ${part.index + 1}/${m.parts.length} posted as message ${msg.id} ` +
                `(${part.size} bytes, ${part.protocolParts} protocol parts)`
            );
        }
    };

    // ── The single pass: read 1 MiB, hash it, send its two protocol parts ─────
    let offset = durableBytes;

    try {
        while (offset < m.size && failure === null) {
            // Cancel and pause are checked at the top of every block, before
            // a single byte of it is read: a paused upload stops reading, a
            // cancelled one stops here rather than after the next block.
            throwIfAborted(signal);
            await pauseGate?.waitIfPaused(signal);
            const end = Math.min(offset + READ_SIZE, m.size);
            const block = new Uint8Array(await file.slice(offset, end).arrayBuffer());

            // Hashed FIRST, from the bytes as they leave the File and before the send
            // path can touch them. That is what keeps the digest an independent
            // reference rather than a restatement of whatever was transmitted.
            digests.push(await hashBlock(block));
            hashing.report(end);

            const logicalIdx = Math.floor(offset / m.logicalPartSize);
            const part = m.parts[logicalIdx];
            const withinLogical = offset - partOffset(m, logicalIdx);

            for (let o = 0; o < block.length; o += PROTOCOL_PART_SIZE) {
                if (failure !== null) break;
                const protocolIdx = (withinLogical + o) / PROTOCOL_PART_SIZE;

                // The bitmap earning its keep: an acknowledged part above the frontier
                // is skipped rather than re-sent. Its bytes were still read, because
                // hashing has to be sequential.
                if (bitmapGet(part.sentBitmap, protocolIdx)) continue;

                const slice = block.subarray(o, Math.min(o + PROTOCOL_PART_SIZE, block.length));
                await sem.acquire();
                if (failure !== null) {
                    sem.release();
                    break;
                }
                void (async () => {
                    try {
                        await sendPart(part, protocolIdx, slice);
                    } catch (err) {
                        failure ??= err;
                    } finally {
                        sem.release();
                    }
                })();
            }

            offset = end;
            if (acksSincePersist >= PERSIST_EVERY_PARTS) await persist();
            await postCompletedParts();
        }
    } catch (err) {
        // An abort (or a pause-gate rejection on abort) lands here rather
        // than in `failure`: fold it in, so the persist below still runs and
        // the interrupted upload stays resumable from its durable frontier.
        // A cancellation wins over an earlier send failure — the user asked
        // for the upload to stop, so "cancelled" is the honest report.
        if (isAbortError(err)) failure = err;
        else failure ??= err;
    } finally {
        // Acquiring every permit is the drain: it can only succeed once no send holds
        // one. Cheaper and harder to get wrong than tracking a set of promises.
        // An aborted in-flight send rejects through its own abortSignal, so
        // the drain cannot hang on a part that will never land.
        for (let i = 0; i < UPLOAD_SENDERS; i++) await sem.acquire();
    }

    if (failure !== null) {
        await persist();
        throw failure;
    }

    // Cancelled during the final posting: the parts are stored and the
    // manifest is persisted, but the file is not complete — refusing to
    // finalise keeps the entry honestly interrupted and resumable.
    throwIfAborted(signal);
    await postCompletedParts();
    const unposted = m.parts.filter((p) => p.messageId === null);
    if (unposted.length > 0) {
        await persist();
        throw new Error(
            `upload finished reading but ${unposted.length} logical part(s) were not posted ` +
            `(first: index ${unposted[0].index}, ${bitmapSummary(unposted[0])})`
        );
    }

    // ── Finalise ──────────────────────────────────────────────────────────────
    const expectedBlocks = Math.ceil(m.size / HASH_BLOCK_SIZE);
    if (digests.length !== expectedBlocks) {
        throw new Error(
            `hashed ${digests.length} blocks but ${m.size} bytes needs ${expectedBlocks} — ` +
            `refusing to publish a root over the wrong block count`
        );
    }

    m.contentRoot = await merkleRoot(digests);
    m.contentBlocks = digests.map(toHex);
    m.durableBytes = m.size;
    m.status = 'complete';
    // Accumulated, not replaced: on a resume this is the total time spent uploading
    // the file across attempts, which is the honest answer to "how long did it take".
    m.uploadMs += Math.round(performance.now() - started);
    await save(m);

    log(
        `complete — root ${m.contentRoot} over ${digests.length} block(s), ${m.size} bytes, ` +
        `${m.parts.length} logical part(s), ${m.uploadMs} ms total`
    );
    onProgress({
        phase: 'done',
        bytes: m.size,
        total: m.size,
        bytesPerSecond: 0,
        elapsedMs: m.uploadMs,
    });

    return {
        manifest: m,
        sourceHash: { root: m.contentRoot, blocks: m.contentBlocks, byteLength: m.size },
    };
}

/** Begin a fresh upload: writes a resumable manifest, then runs the pass. */
export async function startUpload(
    tg: TelegramClient,
    channelId: number,
    file: File,
    onProgress: (p: PhaseProgress) => void,
    log: (line: string) => void,
    /** Test seam. Production always uses the locked 1 GiB. */
    logicalPartSize?: number,
    save?: (m: FileManifest) => Promise<void>,
    /** Cancel (AbortSignal) and pause (PauseGate) for this upload. */
    opts?: UploadOptions
): Promise<UploadResult> {
    if (file.size === 0) {
        throw new Error('A zero-byte file cannot be stored, so there is nothing to upload.');
    }

    const m = beginManifest({
        id: crypto.randomUUID(),
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        size: file.size,
        sourceLastModified: file.lastModified,
        chatId: String(channelId),
        logicalPartSize,
    });

    const totalProtocol = m.parts.reduce((n, p) => n + p.protocolParts, 0);
    log(
        `${file.name}: ${m.parts.length} logical part(s) of up to ${m.logicalPartSize} bytes, ` +
        `${totalProtocol} protocol parts of ${PROTOCOL_PART_SIZE} bytes, ${UPLOAD_SENDERS} senders, ` +
        `hashing in the same pass`
    );
    return runUpload(tg, file, m, onProgress, log, save, opts);
}

/** Continue an interrupted upload from the manifest's frontier and bitmaps. */
export function resumeUpload(
    tg: TelegramClient,
    file: File,
    manifest: FileManifest,
    onProgress: (p: PhaseProgress) => void,
    log: (line: string) => void,
    save?: (m: FileManifest) => Promise<void>,
    /** Cancel (AbortSignal) and pause (PauseGate) for this upload. */
    opts?: UploadOptions
): Promise<UploadResult> {
    return runUpload(tg, file, manifest, onProgress, log, save, opts);
}

/**
 * Read chunk size, in KiB, for `downloadAsIterable`.
 *
 * mtcute's own choice for a 300 MB file is 256 KiB (`determinePartSize`), which
 * issued ~1293 requests during the 2.3a read-back. 1 MiB is the maximum
 * `upload.getFile` accepts, matches the hash block and the future cipher block
 * (§4.3/§4.4), and cuts the request count fourfold. Combined with the raised
 * download caps in the worker, this is the first half of the read-path fix; the
 * probe measures whether concurrency is the other half.
 */
export const READ_CHUNK_KB = 1024;

export interface ReadBackResult {
    hash: ContentHash;
    /** Where the bytes came from. Printed, because a digest of the wrong source
     *  proves nothing. */
    provenance: string;
    elapsedMs: number;
}

/**
 * Read the file back from Telegram and hash what comes off the wire.
 *
 * The digest is computed ONLY from bytes yielded by the download iterator. Nothing
 * here can see the original `File`: the caller looks the manifest up after a page
 * reload, by which point the File handle no longer exists.
 *
 * Logical parts are read in order into ONE hasher. 1 GiB is an exact multiple of the
 * 1 MiB hash block, so a part boundary is always a block boundary — the digests come
 * out identical to hashing the reassembled file in one go, which is what makes the
 * comparison against `contentRoot` meaningful.
 */
export async function readBackFromChannel(
    tg: TelegramClient,
    manifest: FileManifest,
    onProgress: (p: PhaseProgress) => void,
    log: (line: string) => void
): Promise<ReadBackResult> {
    const started = performance.now();
    const hasher = new BlockHasher();
    const reading = new PhaseReporter('reading', manifest.size, onProgress);
    const provenance: string[] = [];
    let read = 0;

    for (const part of manifest.parts) {
        if (part.messageId === null) {
            throw new Error(`logical part ${part.index} was never posted — nothing to read back`);
        }
        const chatId = Number(part.chatId);
        const label = `logical part ${part.index + 1}/${manifest.parts.length}`;
        log(`fetching message ${part.messageId} from channel ${chatId} (${label})`);

        const [msg] = await tg.getMessages(chatId, [part.messageId]);
        if (!msg) {
            throw new Error(`message ${part.messageId} not found in ${chatId} — cannot read back`);
        }
        const media = msg.media;
        if (!media || media.type !== 'document') {
            throw new Error(`message ${part.messageId} carries no document`);
        }
        provenance.push(
            `part ${part.index}: chatId=${chatId} messageId=${part.messageId} ` +
            `fileId=${media.fileId.slice(0, 16)}…`
        );

        let partRead = 0;
        for await (const chunk of tg.downloadAsIterable(media, {
            partSize: READ_CHUNK_KB,
            // Bounded read (audit #3): mtcute's iterator sleeps through flood
            // waits forever internally, so the stall timeout is what makes a
            // throttled read fail loudly instead of looking like a slow read.
            stallTimeout: READ_STALL_TIMEOUT_MS,
        })) {
            await hasher.update(chunk);
            read += chunk.byteLength;
            partRead += chunk.byteLength;
            reading.report(read, label);
        }
        if (partRead !== part.size) {
            throw new Error(
                `logical part ${part.index} returned ${partRead} bytes, expected ${part.size} — ` +
                `a short part would make the root mismatch look like corruption`
            );
        }
    }

    const hash = await hasher.finish();
    const elapsedMs = Math.round(performance.now() - started);
    const provenanceText =
        `upload.getFile via mtcute downloadAsIterable at ${READ_CHUNK_KB} KiB chunks — ` +
        provenance.join('; ');
    log(`read back ${hash.byteLength} bytes in ${elapsedMs} ms, root ${hash.root}`);

    return { hash, provenance: provenanceText, elapsedMs };
}

/**
 * The REAL hard delete (§16, closed 2026-11-06): remove a file's part documents from
 * the storage channel, so the bytes are actually reclaimed.
 *
 * Every logical part was posted as its OWN document (invariant 7), so deleting the
 * file means deleting one message per posted part — mtcute's `deleteMessagesById`
 * resolves the storage peer and issues `channels.deleteMessages`, batched at 100 per
 * call (the protocol's comfortable bound; a 2.5 GB file is 3 messages, so one call,
 * a 100 GB file is 100 calls).
 *
 * Parts never posted (`messageId === null`, an interrupted upload) have no document
 * and are skipped. Deleting an id twice is harmless (Telegram just reports fewer
 * affected), so a retry after a partial failure is safe.
 *
 * Returns how many documents were deleted. Throws on the first failed batch — the
 * caller must then NOT remove the index record, or the bytes would become orphans
 * while the UI claimed success.
 */
export async function deleteFileDocuments(
    tg: TelegramClient,
    manifest: FileManifest,
    log: (line: string) => void = () => {}
): Promise<number> {
    const posted = manifest.parts.filter((p) => p.messageId !== null);
    let deleted = 0;
    for (let i = 0; i < posted.length; i += 100) {
        const batch = posted.slice(i, i + 100);
        // All parts of one file live in the one storage channel; take the id from the
        // first part of the batch and assert the rest agree rather than silently
        // deleting from the wrong chat if a manifest were ever corrupted.
        const chatId = Number(batch[0].chatId);
        for (const p of batch) {
            if (Number(p.chatId) !== chatId) {
                throw new Error(`part ${p.index} is in chat ${p.chatId}, expected ${chatId}`);
            }
        }
        await tg.deleteMessagesById(
            chatId,
            batch.map((p) => p.messageId as number),
            { revoke: true }
        );
        deleted += batch.length;
        log(`deleted ${batch.length} document(s) from channel ${chatId} (${deleted}/${posted.length})`);
    }
    return deleted;
}
