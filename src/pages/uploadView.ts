import type { IndexEntry } from '@/index/fileIndex';
import { bitmapCount, type FileManifest } from '@/lib/fileManifest';
import {
    isAbortError,
    percentOf,
    type PauseGate,
    type PhaseProgress,
    type TransferPhase,
} from '@/services/accountStorage';

/** Re-exported so the page can tell a cancellation from a failure. */
export { isAbortError };

/**
 * Every decision the upload UI on `/files` makes.
 *
 * 🔴 THE PAGE CHOOSES NOTHING. Same rule as `filesView.ts`, and for the same reason: a
 * component cannot be unit-tested without a browser, and an upload is the one operation
 * where a wrong decision costs the user bytes rather than a redraw. Refusals, resume
 * matching, progress arithmetic and every string live here.
 *
 * Kept separate from `filesView.ts` because that module is already large and this one has a
 * different dependency: it needs the upload phase type from `accountStorage`.
 */

/**
 * Uploads running at once.
 *
 * ONE, deliberately. `UPLOAD_SENDERS = 4` already saturates the link with four concurrent
 * `saveBigFilePart` calls for a single file (§20), so a second file would not go faster —
 * it would halve the first file's throughput while doubling the number of half-finished
 * uploads a refresh can interrupt. Files are queued and run in order; the queue is visible.
 */
export const MAX_CONCURRENT_UPLOADS = 1;

/** A file accepted for upload. */
export interface PlannedUpload {
    file: File;
    /** Folder it will land in — the one being viewed. Never `''` (invariant 4). */
    parentId: string | null;
    /**
     * Row label. Defaults to `file.name`; a folder upload sets the relative path, so two
     * same-named files from different subfolders stay distinct rows in the queue.
     */
    label?: string;
}

export interface RefusedFile {
    name: string;
    reason: string;
}

export interface UploadPlan {
    accepted: PlannedUpload[];
    refused: RefusedFile[];
}

/**
 * Decide what to do with a picked or dropped set of files.
 *
 * A refusal is per-file and never aborts the batch: dropping ten files of which one is
 * empty must upload nine, not fail. `startUpload` throws on a zero-byte file, so catching
 * it here is what turns a thrown error into a row the user can read.
 *
 * A DIRECTORY dropped into the browser arrives as an entry with size 0 and no type, which
 * is indistinguishable from an empty file at this layer — so the message names both
 * possibilities rather than guessing. (Folder upload has its own picker; a folder that
 * arrives here was dropped, not picked.)
 *
 * 🔴 THERE IS NO PER-FILE SIZE CAP, ON PURPOSE, BECAUSE THERE IS NO SINGLE NETWORK FILE.
 * Every file is split into 1 GiB logical parts and each part is posted as its OWN document
 * (2048 protocol parts — inside the network's 4000-part per-document cap even on a free
 * account). So the network's ~2 GB free / 4 GB Premium cap applies per DOCUMENT, never
 * per HCloud file: a 3.6 GB file is 4 documents and has been uploaded and played end-to-end
 * on a FREE account. A client-side per-file cap here would be a wrong second limit.
 */
export function planUpload(files: readonly File[], parentId: string | null): UploadPlan {
    const accepted: PlannedUpload[] = [];
    const refused: RefusedFile[] = [];
    for (const file of files) {
        if (file.size === 0) {
            refused.push({
                name: file.name,
                reason:
                    'A zero-byte file has nothing to store. If this is a folder, ' +
                    'use "Upload folder" to add it whole.',
            });
            continue;
        }
        accepted.push({ file, parentId: parentId === '' ? null : parentId });
    }
    return { accepted, refused };
}

/**
 * Split a `webkitRelativePath` (`"Docs/2026/report.pdf"`) into clean segments.
 * Returns null when the path cannot become folder names (empty, or escaping with `..`).
 */
export function splitRelativePath(relPath: string): string[] | null {
    const segs = relPath
        .split('/')
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s !== '.');
    if (segs.length === 0) return null;
    if (segs.some((s) => s === '..')) return null;
    return segs;
}

/** One file picked through the folder picker. */
export interface PlannedFolderUpload {
    file: File;
    /** Folder segments BELOW the folder being viewed, e.g. `['Docs', '2026']`. Empty = the viewed folder itself. */
    folderPath: string[];
    /** Row label — the relative path, so same-named files in different subfolders stay distinct. */
    label: string;
}

export interface FolderPlan {
    /** Distinct relative folder paths to ensure, shallowest first (parents before children), deduped. */
    folders: string[][];
    uploads: PlannedFolderUpload[];
    refused: RefusedFile[];
}

/**
 * Plan a whole-folder pick: which folders must exist under the folder being viewed, and
 * where each file lands. Pure — resolving segment chains to real folder ids is the page's
 * job, because only it can call the index.
 */
export function planFolderUpload(files: readonly File[]): FolderPlan {
    const folders = new Map<string, string[]>();
    const uploads: PlannedFolderUpload[] = [];
    const refused: RefusedFile[] = [];
    for (const file of files) {
        const rel =
            (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const segs = splitRelativePath(rel);
        if (!segs) {
            refused.push({
                name: file.name,
                reason: 'That path cannot be stored as folder names.',
            });
            continue;
        }
        if (file.size === 0) {
            refused.push({ name: segs.join('/'), reason: 'A zero-byte file has nothing to store.' });
            continue;
        }
        const folderPath = segs.slice(0, -1);
        // Register EVERY ancestor prefix, not just the immediate parent: a file at
        // 'Photos/2025/a.jpg' requires 'Photos' to exist too, and the page resolves
        // chains shallowest-first, so every prefix must be in this list.
        for (let depth = 1; depth <= folderPath.length; depth++) {
            const prefix = folderPath.slice(0, depth);
            // NUL separator: join('/') or join(' ') can collide (['a/b'] vs ['a','b']).
            const key = prefix.join('\u0000');
            if (!folders.has(key)) folders.set(key, prefix);
        }
        uploads.push({ file, folderPath, label: segs.join('/') });
    }
    const folderList = [...folders.values()].sort(
        (a, b) => a.length - b.length || a.join('/').localeCompare(b.join('/'))
    );
    return { folders: folderList, uploads, refused };
}

/** What a queued, running or finished upload looks like on screen. */
export type UploadState =
    | {
          kind: 'queued';
          name: string;
          size: number;
          /** Stable key (name|size|lastModified) so the page can cancel this row. */
          id?: string;
      }
    | { kind: 'running'; name: string; size: number; calm: CalmProgress; id?: string }
    | {
          kind: 'paused';
          name: string;
          size: number;
          /** The progress snapshot from when it was paused; absent when a queued row was held before it started. */
          calm?: CalmProgress;
          /** Stable key (name|size|lastModified) so the page can cancel or resume this row. */
          id?: string;
      }
    | { kind: 'done'; name: string; size: number; elapsedMs: number; verifiable: boolean; id?: string }
    | {
          kind: 'failed';
          name: string;
          size: number;
          reason: string;
          durableBytes: number;
          /**
           * Re-runs this upload when set (a channel-resolution failure or a dropped
           * connection is worth one click, not a re-pick of the file). Absent on
           * plan refusals, which no retry can fix.
           */
          onRetry?: () => void;
          id?: string;
      };

/**
 * Human label per phase.
 *
 * `hashing` and `uploading` are ONE pass over the file (§20) but are reported separately
 * because they finish at different times — the reader runs ahead of the senders — and a
 * single merged number would appear to stall while the senders caught up.
 */
export function phaseLabel(phase: TransferPhase): string {
    switch (phase) {
        case 'hashing':
            return 'Reading and checksumming';
        case 'uploading':
            return 'Uploading';
        case 'posting':
            return 'Saving to your storage';
        case 'reading':
            return 'Verifying';
        case 'done':
            return 'Done';
        default:
            return phase;
    }
}

/** Whether an entry is an upload that stopped part-way and could be resumed. */
export function isResumable(entry: IndexEntry): boolean {
    if (entry.kind !== 'file' || entry.status === 'complete') return false;
    return entry.manifest !== null;
}

export type ResumeCheck =
    | { kind: 'ok'; manifest: FileManifest; ackedParts: number; totalParts: number; skipBytes: number }
    | { kind: 'wrong-file'; reason: string }
    | { kind: 'not-resumable'; reason: string };

/**
 * Does this re-picked File match the interrupted manifest?
 *
 * 🔴 THE CHECK THAT PREVENTS SPLICING TWO FILES INTO ONE. A browser cannot re-open a `File`
 * from a previous page load — the handle dies with the document — so resume REQUIRES the
 * user to pick the file again, and nothing stops them picking a different one. `runUpload`
 * refuses on `size` or `lastModified` mismatch, but by then the user has already chosen and
 * the error arrives as a thrown exception. Deciding here means the UI can say which file it
 * wants before anything is read.
 *
 * `lastModified` as well as size, because two files of identical length are common (a
 * re-export, a truncated copy) and splicing them would produce a file whose Merkle root
 * matches neither.
 */
export function checkResume(entry: IndexEntry, file: File): ResumeCheck {
    const m = entry.manifest;
    if (!m) return { kind: 'not-resumable', reason: 'this entry has no stored upload state' };
    if (entry.status === 'complete') {
        return { kind: 'not-resumable', reason: 'this upload already finished' };
    }
    if (file.size !== m.size) {
        return {
            kind: 'wrong-file',
            reason:
                `That file is ${file.size} bytes but the interrupted upload was ${m.size}. ` +
                `Pick the same file, or delete the entry and start again.`,
        };
    }
    if (file.lastModified !== m.sourceLastModified) {
        return {
            kind: 'wrong-file',
            reason:
                `That file was last modified ${new Date(file.lastModified).toLocaleString()} but the ` +
                `interrupted upload recorded ${new Date(m.sourceLastModified).toLocaleString()}. ` +
                `It is the same size, so it may be a different copy — resuming would mix two files.`,
        };
    }
    let acked = 0;
    let total = 0;
    for (const part of m.parts) {
        total += part.protocolParts;
        acked += bitmapCount(part.sentBitmap, part.protocolParts);
    }
    return { kind: 'ok', manifest: m, ackedParts: acked, totalParts: total, skipBytes: m.durableBytes };
}

/**
 * What the interrupted note says, and what resume will actually do.
 *
 * 🔴 THIS IS WHERE THE `sentBitmap` PAYS FOR ITSELF. The bitmap records one bit per
 * acknowledged 512 KiB protocol part, and it is the reason resume does NOT re-send bytes
 * Telegram already has. Before this text existed the note said only "interrupted — N MB
 * durable", which told the user a number without telling them what it bought.
 */
export function interruptedNote(entry: IndexEntry): string | null {
    if (!isResumable(entry)) return null;
    const m = entry.manifest!;
    let acked = 0;
    let total = 0;
    for (const part of m.parts) {
        total += part.protocolParts;
        acked += bitmapCount(part.sentBitmap, part.protocolParts);
    }
    const pct = percentOf(acked, total);
    return (
        `Interrupted. ${acked} of ${total} pieces (${pct}%) are already in your storage and will NOT be ` +
        `sent again — resume continues from ${m.durableBytes} bytes. Pick the same file to continue.`
    );
}

/**
 * Whether a drag carries files we would accept.
 *
 * Read from `DataTransfer.types` rather than `items`, because during `dragover` the item
 * list is length-0 for security in some browsers while `types` is always populated — a
 * highlight that depends on `items` never appears.
 */
export function isFileDrag(types: readonly string[] | undefined): boolean {
    return !!types && Array.from(types).includes('Files');
}

/** One line summarising a finished batch, so a multi-file drop reports once. */
export function batchSummary(states: readonly UploadState[]): string {
    const done = states.filter((s) => s.kind === 'done').length;
    const failed = states.filter((s) => s.kind === 'failed').length;
    const running = states.filter((s) => s.kind === 'running' || s.kind === 'queued' || s.kind === 'paused').length;
    const parts: string[] = [];
    if (done > 0) parts.push(`${done} uploaded`);
    if (failed > 0) parts.push(`${failed} failed`);
    if (running > 0) parts.push(`${running} to go`);
    return parts.length > 0 ? parts.join(' · ') : 'nothing to upload';
}

/**
 * Bytes that survive a refresh mid-upload, and bytes that do not.
 *
 * Stated as a function rather than prose so the number on screen is the number the resume
 * logic uses. `durableBytes` is floored to a hash-block boundary by `computeDurableBytes`
 * precisely so a resumed hash lines up with the digests already recorded.
 */
export function durableOnRefresh(m: FileManifest | null): { durable: number; lost: number } {
    if (!m) return { durable: 0, lost: 0 };
    return { durable: m.durableBytes, lost: Math.max(0, m.size - m.durableBytes) };
}

/**
 * One calm line per file — the state machine behind it.
 *
 * 🔴 WRITTEN BECAUSE THE STATUS LOOKED BROKEN. During a real upload the text thrashed
 * between "uploading", "checksumming" and "reading logical part 3/4" many times a second.
 * `runUpload` reports hashing and sending from the SAME pass over the file (§20), so the
 * two phases interleave at the rate bytes move — hundreds of times a second — and rendering
 * each report as it arrives turns correct instrumentation into an app that appears to be
 * malfunctioning.
 *
 * Three separate rules, because they fail separately:
 *
 *   1. **One number for the whole job.** A per-phase percentage resets to 0 every time the
 *      phase changes, so it runs 0→100 several times. The number here is the fraction of
 *      the FILE that has been uploaded, which only ever goes one way.
 *   2. **Monotonic.** Even within one phase the byte count can step back: a resumed upload
 *      re-reads from a hash-block boundary. A bar that goes backwards reads as data loss.
 *   3. **The words are rate-limited, the number is not.** The percentage and byte counts may
 *      update as often as they like — they are stable by construction. Only the LABEL is
 *      held for a minimum interval, because that is the part that was flickering.
 */

/** Minimum time a label is shown before it may change. */
export const LABEL_HOLD_MS = 1000;

/** No bytes for this long and the upload is reported as stalled. */
export const STALL_AFTER_MS = 10_000;

/**
 * Share of the bar given to sending the bytes.
 *
 * Posting the parts as messages and finishing the manifest are real work but are bounded
 * and short, so they get the last 3% rather than a share proportional to nothing. A bar
 * that sits at 100% while work continues is the same lie as one that jumps.
 */
const SENDING_SHARE = 97;

export interface CalmProgress {
    /** 0-100 across the WHOLE job. Never decreases. */
    percent: number;
    /** Bytes of the file that have been sent. */
    bytes: number;
    total: number;
    bytesPerSecond: number;
    /** Plain words. Never "checksumming", never "logical part". */
    label: string;
    /** The raw technical line, for the Details toggle. */
    detail: string;
    /** True when nothing has moved for STALL_AFTER_MS. */
    stalled: boolean;
    /** Internal: when the label was last allowed to change. */
    labelAt: number;
    /** Internal: when `bytes` last increased. */
    movedAt: number;
    /** Internal: when the detail text was last allowed to change. */
    detailAt: number;
}

export function newCalmProgress(nowMs: number): CalmProgress {
    return {
        percent: 0,
        bytes: 0,
        total: 0,
        bytesPerSecond: 0,
        label: 'Preparing',
        detail: '',
        stalled: false,
        labelAt: nowMs,
        movedAt: nowMs,
        detailAt: nowMs,
    };
}

/**
 * Plain-English label for a phase.
 *
 * `hashing` and `uploading` are one pass, so they share a word: from the user's point of
 * view the file is being uploaded either way, and naming the internal distinction is what
 * made the line flicker between two words that both meant "working".
 */
function calmLabel(phase: TransferPhase): string {
    switch (phase) {
        case 'hashing':
        case 'uploading':
            return 'Uploading';
        case 'posting':
            return 'Finishing';
        case 'reading':
            return 'Verifying';
        case 'done':
            return 'Done';
        default:
            return 'Preparing';
    }
}

/**
 * Fold one raw phase report into the calm state.
 *
 * Pure, and takes `nowMs` rather than reading the clock, so the hold and the stall timeout
 * are testable without waiting for real seconds to pass.
 */
export function advanceCalm(prev: CalmProgress, p: PhaseProgress, nowMs: number): CalmProgress {
    // Only the sending phases carry file bytes. `posting` counts messages, not bytes, so
    // taking its numbers would make the bar leap to 100% and back.
    const carriesBytes = p.phase === 'hashing' || p.phase === 'uploading';
    const bytes = carriesBytes ? Math.max(prev.bytes, p.bytes) : prev.bytes;
    const total = carriesBytes && p.total > 0 ? p.total : prev.total;

    let target: number;
    if (p.phase === 'done') target = 100;
    else if (p.phase === 'posting' || p.phase === 'reading') target = SENDING_SHARE + 1;
    else target = total > 0 ? Math.floor((bytes / total) * SENDING_SHARE) : 0;

    const percent = Math.min(100, Math.max(prev.percent, target));
    const moved = bytes > prev.bytes || p.phase === 'done';
    const movedAt = moved ? nowMs : prev.movedAt;

    const wanted = calmLabel(p.phase);
    // The FIRST real phase is never held. 'Preparing' is only ever the initial placeholder
    // — `calmLabel` never returns it for a real phase — so holding it would make every
    // upload sit on a placeholder for a full second, which is worse than the flicker this
    // hold exists to stop.
    const mayChange =
        prev.label === 'Preparing' || nowMs - prev.labelAt >= LABEL_HOLD_MS || p.phase === 'done';
    const label = wanted === prev.label || !mayChange ? prev.label : wanted;
    const labelAt = label === prev.label ? prev.labelAt : nowMs;

    // The detail text is held on the same cadence as the label, for the same
    // reason: it is rebuilt from live byte counts and the phase name on every
    // report, so unheld it re-lays-out several times a second while the
    // phases alternate — the "show details" flicker (Track D, item 10b).
    // The first detail is never held (an empty line for the first second
    // would be worse), and 'done' refreshes at once.
    const freshDetail = `${p.phase} · ${p.bytes}/${p.total} · ${p.detail ?? ''}`.trim();
    const mayRefreshDetail =
        prev.detail === '' || nowMs - prev.detailAt >= LABEL_HOLD_MS || p.phase === 'done';
    const detail = mayRefreshDetail ? freshDetail : prev.detail;
    const detailAt = detail === prev.detail ? prev.detailAt : nowMs;

    return {
        percent,
        bytes,
        total,
        // Speed is reported only while bytes are moving; a stale rate during `posting`
        // would claim throughput that is not happening.
        bytesPerSecond: carriesBytes ? p.bytesPerSecond : 0,
        label,
        detail,
        stalled: p.phase !== 'done' && nowMs - movedAt >= STALL_AFTER_MS,
        labelAt,
        movedAt,
        detailAt,
    };
}

/** The one line a person reads. Never mentions a phase. */
export function calmLine(name: string, c: CalmProgress, fmt: (n: number) => string): string {
    if (c.stalled) return `${name} — Stalled — retrying`;
    if (c.total <= 0) return `${name} — ${c.label}`;
    return `${name} — ${c.percent}% · ${fmt(c.bytes)} of ${fmt(c.total)} · ${fmt(c.bytesPerSecond)}/s`;
}

/* ── Transfer manager (MEGA model, research Top-10 #2) ───────────────────── */

/** Sort keys for the upload queue. Drag-to-reorder is queue order, so a sort is a re-prioritisation. */
export type QueueSortKey = 'name' | 'size' | 'status' | 'progress';

/** Progress share of one row, for the progress sort. Done is 100; failed is its durable share. */
function rowProgress(s: UploadState): number {
    switch (s.kind) {
        case 'done':
            return 100;
        case 'running':
            return s.calm.percent;
        case 'paused':
            return s.calm?.percent ?? 0;
        case 'failed':
            return s.size > 0 ? Math.floor((s.durableBytes / s.size) * 100) : 0;
        default:
            return 0;
    }
}

/** Status rank for the status sort: active first, then failed (needs attention), then done. */
function rowStatusRank(s: UploadState): number {
    switch (s.kind) {
        case 'running':
        case 'paused':
            return 0;
        case 'queued':
            return 1;
        case 'failed':
            return 2;
        default:
            return 3;
    }
}

/**
 * Sort a copy of the queue. Never mutates the input: the page owns the queue
 * order, and a sort that reordered it in place would fight the drag-to-reorder
 * that writes the same array. Name is A–Z; size is largest first (the files
 * that matter); status is active → failed → done; progress is most-done first.
 */
export function sortUploads(states: readonly UploadState[], key: QueueSortKey): UploadState[] {
    const rows = [...states];
    switch (key) {
        case 'name':
            return rows.sort((a, b) => a.name.localeCompare(b.name));
        case 'size':
            return rows.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
        case 'status':
            return rows.sort((a, b) => rowStatusRank(a) - rowStatusRank(b) || a.name.localeCompare(b.name));
        case 'progress':
            return rows.sort((a, b) => rowProgress(b) - rowProgress(a) || a.name.localeCompare(b.name));
    }
}

/**
 * Cancel a QUEUED upload: drop its row. A running row is refused here — it
 * is cancelled through the transport instead (AbortSignal, see
 * `cancelUploadRow` + the page's per-upload controller), because a "cancel"
 * that only hid the row while the bytes kept flowing would be a lie. The
 * page must also mark the id cancelled so the chained `runOne` becomes a
 * no-op when its turn comes; this function only decides the row list.
 */
/**
 * Stable key for one picked file (name|size|lastModified). Two picks of the
 * same file get the same key; two same-named files do not. Used so a queued
 * row can be cancelled by id rather than by row index (which shifts).
 */
export function uploadFileKey(file: { name: string; size: number; lastModified: number }): string {
    return `${file.name}|${file.size}|${file.lastModified}`;
}

export function cancelQueuedUpload(states: readonly UploadState[], id: string): UploadState[] {
    if (!states.some((s) => s.kind === 'queued' && s.id === id)) return [...states];
    return states.filter((s) => !(s.kind === 'queued' && s.id === id));
}

/**
 * Cancel a QUEUED or PAUSED upload: drop its row. A running row is refused
 * here — its removal is the transport aborting (the AbortSignal in
 * accountStorage.ts), not a list edit: dropping the row while the bytes
 * kept flowing would be the lie audit #4 warned about. The page aborts the
 * running row's controller and runOne removes the row when the abort lands.
 */
export function cancelUploadRow(states: readonly UploadState[], id: string): UploadState[] {
    if (!states.some((s) => (s.kind === 'queued' || s.kind === 'paused') && s.id === id)) {
        return [...states];
    }
    return states.filter((s) => !((s.kind === 'queued' || s.kind === 'paused') && s.id === id));
}

/**
 * The pause control for one upload (the PauseGate accountStorage awaits).
 *
 * Pure, and takes no clock: `waitIfPaused` resolves at once while unpaused
 * and holds while paused; an abort while held rejects with AbortError
 * instead of waiting for a resume that will never come. `resume` releases
 * every waiter, not just the first — the transport can hold in more than
 * one place (queue wait + read loop).
 */
export interface PauseGateHandle extends PauseGate {
    pause(): void;
    resume(): void;
    readonly isPaused: boolean;
}

export function createPauseGate(): PauseGateHandle {
    let paused = false;
    const waiters = new Set<() => void>();
    return {
        get isPaused() {
            return paused;
        },
        pause() {
            paused = true;
        },
        resume() {
            paused = false;
            for (const resolve of [...waiters]) resolve();
            waiters.clear();
        },
        waitIfPaused(signal?: AbortSignal): Promise<void> {
            if (!paused) return Promise.resolve();
            if (signal?.aborted) return Promise.reject(new DOMException('Upload cancelled', 'AbortError'));
            return new Promise<void>((resolve, reject) => {
                const onAbort = () => {
                    waiters.delete(release);
                    reject(new DOMException('Upload cancelled', 'AbortError'));
                };
                const release = () => {
                    signal?.removeEventListener('abort', onAbort);
                    resolve();
                };
                signal?.addEventListener('abort', onAbort, { once: true });
                waiters.add(release);
            });
        },
    };
}

export interface QueueTotals {
    active: number;
    completed: number;
    failed: number;
    /** Bytes already durable: running bytes + done sizes + failed durable bytes. */
    bytesDone: number;
    bytesTotal: number;
}

/**
 * The transfer-manager header numbers (MEGA: "250 active transfers, 1,270
 * completed" + aggregate bytes). Counts come from the same rows the tray
 * renders, so the header can never disagree with the list below it.
 */
export function queueTotals(states: readonly UploadState[]): QueueTotals {
    let active = 0;
    let completed = 0;
    let failed = 0;
    let bytesDone = 0;
    let bytesTotal = 0;
    for (const s of states) {
        bytesTotal += s.size;
        switch (s.kind) {
            case 'running':
                active++;
                bytesDone += s.calm.bytes;
                break;
            case 'paused':
                active++;
                bytesDone += s.calm?.bytes ?? 0;
                break;
            case 'queued':
                active++;
                break;
            case 'done':
                completed++;
                bytesDone += s.size;
                break;
            case 'failed':
                failed++;
                bytesDone += s.durableBytes;
                break;
        }
    }
    return { active, completed, failed, bytesDone, bytesTotal };
}

/** The one header line: counts first, aggregate bytes second. Empty queue says so. */
export function queueHeaderLine(t: QueueTotals, fmt: (n: number) => string): string {
    if (t.active === 0 && t.completed === 0 && t.failed === 0) return 'No transfers';
    const parts: string[] = [];
    if (t.active > 0) parts.push(`${t.active} uploading`);
    if (t.completed > 0) parts.push(`${t.completed} done`);
    if (t.failed > 0) parts.push(`${t.failed} failed`);
    return `${parts.join(' · ')} — ${fmt(t.bytesDone)} of ${fmt(t.bytesTotal)}`;
}
