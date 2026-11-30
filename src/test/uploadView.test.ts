import { describe, it, expect } from 'vitest';
import {
    MAX_CONCURRENT_UPLOADS,
    batchSummary,
    checkResume,
    createPauseGate,
    cancelUploadRow,
    durableOnRefresh,
    interruptedNote,
    isAbortError,
    isFileDrag,
    isResumable,
    phaseLabel,
    planFolderUpload,
    planUpload,
    splitRelativePath,
    advanceCalm,
    calmLine,
    newCalmProgress,
    type UploadState,
    cancelQueuedUpload,
    queueHeaderLine,
    uploadFileKey,
    queueTotals,
    sortUploads,
} from '@/pages/uploadView';
import type { IndexEntry } from '@/index/fileIndex';
import { beginManifest, bitmapSet, type FileManifest } from '@/lib/fileManifest';
import type { PhaseProgress } from '@/services/accountStorage';

/**
 * The upload decisions, tested without a browser.
 *
 * The case that matters most is `checkResume`: a browser cannot re-open a File across a
 * reload, so resume asks the user to pick the file again — and nothing stops them picking a
 * different one. Splicing two files would produce a Merkle root matching neither.
 */

/** A manifest with `acked` protocol parts marked, as an interrupted upload leaves it. */
function interrupted(size: number, acked: number, over: Partial<FileManifest> = {}): FileManifest {
    const m = beginManifest({
        id: 'u1',
        name: 'big.bin',
        mimeType: 'application/octet-stream',
        size,
        sourceLastModified: 1000,
        chatId: '-1004332910998',
        logicalPartSize: 2 * 1024 * 1024,
    });
    let remaining = acked;
    for (const part of m.parts) {
        for (let i = 0; i < part.protocolParts && remaining > 0; i++, remaining--) {
            bitmapSet(part.sentBitmap, i);
        }
    }
    return { ...m, durableBytes: acked * 512 * 1024, ...over };
}

function entryFor(m: FileManifest | null, over: Partial<IndexEntry> = {}): IndexEntry {
    return {
        id: 'u1',
        name: m?.name ?? 'x',
        parentId: null,
        kind: 'file',
        size: m?.size ?? 0,
        mimeType: 'application/octet-stream',
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
        trashedAt: null,
        status: 'uploading',
        durableBytes: m?.durableBytes ?? 0,
        contentRoot: '',
        manifest: m,
        ...over,
    };
}

function fileOf(size: number, lastModified: number, name = 'big.bin'): File {
    // A real File, allocating the FULL size: `checkResume` compares `file.size` against the
    // manifest, so a helper that quietly allocated fewer bytes would make every match fail
    // and every test here pass for the wrong reason. 4 MiB is cheap.
    return new File([new Uint8Array(size)], name, { lastModified });
}

describe('planUpload', () => {
    it('accepts a normal file into the folder being viewed', () => {
        const plan = planUpload([fileOf(1024, 1)], 'folder-1');
        expect(plan.refused).toEqual([]);
        expect(plan.accepted).toHaveLength(1);
        expect(plan.accepted[0].parentId).toBe('folder-1');
    });

    it('normalises "" to null, so an upload cannot become invisible', () => {
        // Invariant 4: a parentId of '' matches no folder query and effectively deletes.
        const plan = planUpload([fileOf(1024, 1)], '' as unknown as string);
        expect(plan.accepted[0].parentId).toBeNull();
    });

    it('refuses a zero-byte file per file, without failing the batch', () => {
        const empty = new File([], 'empty.txt');
        const plan = planUpload([empty, fileOf(10, 1, 'good.bin')], null);
        expect(plan.accepted.map((a) => a.file.name)).toEqual(['good.bin']);
        expect(plan.refused).toHaveLength(1);
        expect(plan.refused[0].reason).toMatch(/zero-byte/);
    });

    it('points a dropped directory at the folder picker, since it looks like an empty file', () => {
        const dir = new File([], 'My Folder');
        expect(planUpload([dir], null).refused[0].reason).toMatch(/Upload folder/);
    });

    it('applies NO client-side size cap — a 3.6 GB file is accepted like any other', () => {
        // Verified end-to-end on a FREE account: 3.6 GB uploaded and played. There is no
        // per-file cap because there is no single network file — see the chunking test below.
        const huge = { name: 'huge.bin', size: 3_865_470_566 } as File;
        const plan = planUpload([huge], null);
        expect(plan.refused).toEqual([]);
        expect(plan.accepted).toHaveLength(1);
    });

    it('🔴 locks the chunking mechanism: a 3.6 GB file becomes 4 documents, each inside the free-account per-document cap', () => {
        // The network caps ONE document at 4000 protocol parts × 512 KiB ≈ 1.95 GiB for a
        // non-premium account. HCloud never creates such a document: each 1 GiB logical
        // part is its own document (2048 protocol parts). So the per-FILE size is unbounded.
        const m = beginManifest({
            id: 'big',
            name: 'huge.bin',
            mimeType: 'application/octet-stream',
            size: 3_865_470_566, // 3.6 GB — uploaded and played on a free account
            sourceLastModified: 1,
            chatId: '-1004332910998',
        });
        expect(m.parts).toHaveLength(4);
        for (const p of m.parts) {
            expect(p.size).toBeLessThanOrEqual(1024 * 1024 * 1024); // ≤ 1 GiB per document
            expect(p.protocolParts).toBeLessThanOrEqual(2048); // ≤ 4000-part non-premium cap
        }
        expect(m.parts.reduce((a, p) => a + p.size, 0)).toBe(3_865_470_566);
    });

    it('runs one upload at a time', () => {
        // Four senders already saturate the link for one file; a second would only halve
        // the first and double the number of interruptible uploads.
        expect(MAX_CONCURRENT_UPLOADS).toBe(1);
    });
});

describe('splitRelativePath', () => {
    it('splits a webkitRelativePath into clean segments', () => {
        expect(splitRelativePath('Docs/2026/report.pdf')).toEqual(['Docs', '2026', 'report.pdf']);
        expect(splitRelativePath('single.bin')).toEqual(['single.bin']);
    });

    it('rejects paths that would escape the folder (..)', () => {
        expect(splitRelativePath('../secret.txt')).toBeNull();
        expect(splitRelativePath('a/../../b.txt')).toBeNull();
        expect(splitRelativePath('')).toBeNull();
        expect(splitRelativePath('/')).toBeNull();
    });
});

describe('planFolderUpload', () => {
    const inFolder = (rel: string, size = 100): File =>
        ({ name: rel.split('/').pop()!, size, webkitRelativePath: rel }) as File;

    it('collects distinct folders shallowest-first and keeps every file, labelled by relative path', () => {
        const plan = planFolderUpload([
            inFolder('Photos/2025/a.jpg'),
            inFolder('Photos/2025/b.jpg'),
            inFolder('Photos/2026/c.jpg'),
            inFolder('root.txt'),
        ]);
        expect(plan.folders).toEqual([['Photos'], ['Photos', '2025'], ['Photos', '2026']]);
        expect(plan.uploads.map((u) => u.label)).toEqual([
            'Photos/2025/a.jpg',
            'Photos/2025/b.jpg',
            'Photos/2026/c.jpg',
            'root.txt',
        ]);
        expect(plan.uploads[3].folderPath).toEqual([]);
        expect(plan.refused).toEqual([]);
    });

    it('refuses zero-byte files by their relative path without failing the batch', () => {
        const plan = planFolderUpload([inFolder('Docs/empty.txt', 0), inFolder('Docs/ok.txt', 5)]);
        expect(plan.refused).toHaveLength(1);
        expect(plan.refused[0].name).toBe('Docs/empty.txt');
        expect(plan.uploads).toHaveLength(1);
    });

    it('refuses paths that cannot become folder names', () => {
        const plan = planFolderUpload([inFolder('../evil.txt')]);
        expect(plan.uploads).toEqual([]);
        expect(plan.refused).toHaveLength(1);
    });
});

describe('checkResume: never splice two files', () => {
    it('accepts the same file and reports what will be skipped', () => {
        const m = interrupted(4 * 1024 * 1024, 3);
        const check = checkResume(entryFor(m), fileOf(m.size, 1000));
        expect(check.kind).toBe('ok');
        if (check.kind !== 'ok') return;
        expect(check.ackedParts).toBe(3);
        expect(check.skipBytes).toBe(m.durableBytes);
    });

    it('refuses a file of a different size', () => {
        const m = interrupted(4 * 1024 * 1024, 3);
        const check = checkResume(entryFor(m), fileOf(999, 1000));
        expect(check.kind).toBe('wrong-file');
        if (check.kind !== 'wrong-file') return;
        expect(check.reason).toMatch(/999 bytes but the interrupted upload was/);
    });

    it('refuses a same-size file with a different mtime, and says why that matters', () => {
        const m = interrupted(4 * 1024 * 1024, 3);
        const check = checkResume(entryFor(m), fileOf(m.size, 9999));
        expect(check.kind).toBe('wrong-file');
        if (check.kind !== 'wrong-file') return;
        expect(check.reason).toMatch(/may be a different copy/);
        expect(check.reason).toMatch(/mix two files/);
    });

    it('refuses an entry that already finished', () => {
        const m = interrupted(4 * 1024 * 1024, 8);
        const done = entryFor(m, { status: 'complete' });
        expect(checkResume(done, fileOf(m.size, 1000)).kind).toBe('not-resumable');
    });

    it('refuses an entry with no manifest', () => {
        expect(checkResume(entryFor(null), fileOf(10, 1)).kind).toBe('not-resumable');
    });
});

describe('isResumable', () => {
    it('is true only for an unfinished file with stored state', () => {
        const m = interrupted(4 * 1024 * 1024, 2);
        expect(isResumable(entryFor(m))).toBe(true);
        expect(isResumable(entryFor(m, { status: 'complete' }))).toBe(false);
        expect(isResumable(entryFor(null))).toBe(false);
        expect(isResumable(entryFor(m, { kind: 'folder' }))).toBe(false);
    });
});

describe('interruptedNote: says what the bitmap bought', () => {
    it('states that acknowledged pieces are NOT sent again', () => {
        const m = interrupted(4 * 1024 * 1024, 3);
        const note = interruptedNote(entryFor(m))!;
        expect(note).toMatch(/3 of 8 pieces/);
        expect(note).toMatch(/will NOT be\s+sent again/);
        expect(note).toMatch(String(m.durableBytes));
    });

    it('is null for anything not resumable', () => {
        expect(interruptedNote(entryFor(null))).toBeNull();
    });
});

describe('durableOnRefresh', () => {
    it('splits what survives from what must be read again', () => {
        const m = interrupted(4 * 1024 * 1024, 3);
        const { durable, lost } = durableOnRefresh(m);
        expect(durable).toBe(m.durableBytes);
        expect(durable + lost).toBe(m.size);
    });

    it('reports zero for a file with no manifest yet', () => {
        expect(durableOnRefresh(null)).toEqual({ durable: 0, lost: 0 });
    });
});

describe('drag detection', () => {
    it('reads DataTransfer.types, which is populated during dragover', () => {
        expect(isFileDrag(['Files'])).toBe(true);
        expect(isFileDrag(['text/plain'])).toBe(false);
        expect(isFileDrag([])).toBe(false);
        expect(isFileDrag(undefined)).toBe(false);
    });
});

describe('batchSummary', () => {
    it('reports a mixed batch once, rather than per file', () => {
        const states: UploadState[] = [
            { kind: 'done', name: 'a', size: 1, elapsedMs: 5, verifiable: true },
            { kind: 'failed', name: 'b', size: 1, reason: 'x', durableBytes: 0 },
            { kind: 'queued', name: 'c', size: 1 },
        ];
        expect(batchSummary(states)).toBe('1 uploaded · 1 failed · 1 to go');
    });

    it('says so when there is nothing', () => {
        expect(batchSummary([])).toBe('nothing to upload');
    });
});

describe('the upload line stays calm', () => {
    /**
     * 🔴 THE BUG THIS ENCODES. During a real upload the status thrashed between
     * "uploading", "checksumming" and "reading logical part 3/4" many times a second,
     * because hashing and sending report from the same pass over the file and interleave at
     * the rate bytes move. Correct instrumentation, rendered raw, looked like a malfunction.
     */
    const p = (over: Partial<PhaseProgress> = {}): PhaseProgress => ({
        phase: 'uploading',
        bytes: 0,
        total: 1000,
        bytesPerSecond: 100,
        elapsedMs: 0,
        ...over,
    });

    it('holds the label for a second even as phases interleave', () => {
        let c = newCalmProgress(0);
        c = advanceCalm(c, p({ phase: 'uploading', bytes: 10 }), 0);
        const first = c.label;

        // Ten alternations inside the same 200 ms, exactly as the real reports arrive.
        for (let i = 0; i < 10; i++) {
            c = advanceCalm(c, p({ phase: i % 2 ? 'hashing' : 'uploading', bytes: 10 + i }), 20 * i);
        }
        expect(c.label).toBe(first);
    });

    it('uses one word for hashing and uploading, since they are one pass', () => {
        let c = newCalmProgress(0);
        c = advanceCalm(c, p({ phase: 'hashing', bytes: 1 }), 0);
        const afterHashing = c.label;
        c = advanceCalm(c, p({ phase: 'uploading', bytes: 2 }), 5000);
        expect(c.label).toBe(afterHashing);
        expect(c.label).toBe('Uploading');
    });

    it('never says checksumming, logical part, or manifest', () => {
        let c = newCalmProgress(0);
        for (const phase of ['hashing', 'uploading', 'posting', 'reading', 'done'] as const) {
            c = advanceCalm(c, p({ phase, bytes: 500 }), 10_000);
            expect(c.label).not.toMatch(/checksum|logical|manifest|hash/i);
        }
    });

    it('gives one percentage for the whole job, not per phase', () => {
        let c = newCalmProgress(0);
        c = advanceCalm(c, p({ phase: 'uploading', bytes: 500, total: 1000 }), 0);
        expect(c.percent).toBe(48); // half the file, within the 97% sending share

        // `posting` reports its OWN small byte counts. A per-phase number would jump to
        // 100% and then back; this must not.
        c = advanceCalm(c, p({ phase: 'posting', bytes: 1, total: 4 }), 2000);
        expect(c.percent).toBe(98);
    });

    it('never moves backwards, even when a resumed read re-reads a block', () => {
        let c = newCalmProgress(0);
        c = advanceCalm(c, p({ bytes: 800, total: 1000 }), 0);
        const high = c.percent;
        c = advanceCalm(c, p({ bytes: 700, total: 1000 }), 1000);
        expect(c.percent).toBe(high);
        expect(c.bytes).toBe(800);
    });

    it('reaches exactly 100 only when done', () => {
        let c = newCalmProgress(0);
        c = advanceCalm(c, p({ bytes: 1000, total: 1000 }), 0);
        expect(c.percent).toBeLessThan(100);
        c = advanceCalm(c, p({ phase: 'done', bytes: 1000, total: 1000 }), 1500);
        expect(c.percent).toBe(100);
        expect(c.label).toBe('Done');
    });

    it('reports a stall after ten seconds with no bytes, and recovers', () => {
        let c = newCalmProgress(0);
        c = advanceCalm(c, p({ bytes: 100, total: 1000 }), 0);
        expect(c.stalled).toBe(false);

        c = advanceCalm(c, p({ bytes: 100, total: 1000 }), 9_000);
        expect(c.stalled).toBe(false);
        c = advanceCalm(c, p({ bytes: 100, total: 1000 }), 10_000);
        expect(c.stalled).toBe(true);

        c = advanceCalm(c, p({ bytes: 200, total: 1000 }), 11_000);
        expect(c.stalled).toBe(false);
    });

    it('shows no speed while no bytes are moving', () => {
        let c = newCalmProgress(0);
        c = advanceCalm(c, p({ phase: 'posting', bytes: 1, total: 4, bytesPerSecond: 9999 }), 0);
        expect(c.bytesPerSecond).toBe(0);
    });

    it('writes one line with name, percent, bytes and speed — and no phase', () => {
        let c = newCalmProgress(0);
        c = advanceCalm(c, p({ bytes: 500, total: 1000, bytesPerSecond: 250 }), 0);
        const line = calmLine('movie.mp4', c, (n) => `${n}B`);
        expect(line).toBe('movie.mp4 — 48% · 500B of 1000B · 250B/s');
        expect(line).not.toMatch(/uploading|hashing|posting/i);
    });

    it('says Stalled — retrying in the line itself', () => {
        let c = newCalmProgress(0);
        c = advanceCalm(c, p({ bytes: 1, total: 1000 }), 0);
        c = advanceCalm(c, p({ bytes: 1, total: 1000 }), 20_000);
        expect(calmLine('a.bin', c, String)).toMatch(/Stalled — retrying/);
    });

    it('keeps the technical line available for the Details toggle', () => {
        let c = newCalmProgress(0);
        c = advanceCalm(c, p({ phase: 'uploading', bytes: 5, total: 10, detail: 'logical part 3/4' }), 0);
        expect(c.detail).toContain('logical part 3/4');
    });
});

describe('transfer manager — sort the queue, count it honestly (research Top-10 #2)', () => {
    const calm = (bytes: number, total: number) => ({
        ...newCalmProgress(0),
        bytes,
        total,
        percent: total > 0 ? Math.floor((bytes / total) * 100) : 0,
    });
    const states: UploadState[] = [
        { kind: 'queued', name: 'b.zip', size: 300 },
        { kind: 'running', name: 'a.zip', size: 100, calm: calm(40, 100) },
        { kind: 'done', name: 'c.zip', size: 200, elapsedMs: 1000, verifiable: true },
        { kind: 'failed', name: 'd.zip', size: 400, reason: 'stalled', durableBytes: 100 },
    ];

    it('sorts by name, size, status and progress', () => {
        expect(sortUploads(states, 'name').map((s) => s.name)).toEqual(['a.zip', 'b.zip', 'c.zip', 'd.zip']);
        expect(sortUploads(states, 'size').map((s) => s.name)).toEqual(['d.zip', 'b.zip', 'c.zip', 'a.zip']);
        // active first: running, queued, failed, done
        expect(sortUploads(states, 'status').map((s) => s.name)).toEqual(['a.zip', 'b.zip', 'd.zip', 'c.zip']);
        // most progress first; done counts as 100, failed as its durable share
        expect(sortUploads(states, 'progress').map((s) => s.name)).toEqual(['c.zip', 'a.zip', 'd.zip', 'b.zip']);
    });

    it('never mutates the input order', () => {
        const copy = [...states];
        sortUploads(states, 'name');
        expect(states).toEqual(copy);
    });

    it('queueTotals counts active + completed and aggregates bytes (MEGA header)', () => {
        const t = queueTotals(states);
        expect(t.active).toBe(2);
        expect(t.completed).toBe(1);
        expect(t.failed).toBe(1);
        expect(t.bytesDone).toBe(40 + 200 + 100);
        expect(t.bytesTotal).toBe(100 + 200 + 300 + 400);
    });

    it('queueHeaderLine reads like a transfer manager, not a spinner', () => {
        const fmt = (n: number) => `${n} B`;
        expect(queueHeaderLine(queueTotals(states), fmt)).toBe('2 uploading · 1 done · 1 failed — 340 B of 1000 B');
        expect(queueHeaderLine(queueTotals([]), fmt)).toBe('No transfers');
    });
});

describe('cancelQueuedUpload — a queued file can be taken out of the queue', () => {
    const queued = (id: string, name: string): UploadState => ({ kind: 'queued', name, size: 100, id });
    const running = (name: string): UploadState => ({
        kind: 'running',
        name,
        size: 100,
        calm: { ...newCalmProgress(0), percent: 50, bytes: 50, total: 100, bytesPerSecond: 10 },
    });
    it('removes only the queued row with that id', () => {
        const rows = [queued('a', 'a.pdf'), queued('b', 'b.pdf'), running('c.pdf')];
        const next = cancelQueuedUpload(rows, 'a');
        expect(next.map((r) => r.name)).toEqual(['b.pdf', 'c.pdf']);
        expect(rows).toHaveLength(3); // never mutates the input
    });
    it('refuses to cancel a running row — the transport has no abort signal', () => {
        const rows = [running('c.pdf')];
        expect(cancelQueuedUpload(rows, 'c.pdf')).toEqual(rows);
    });
    it('is a no-op for an unknown id', () => {
        const rows = [queued('a', 'a.pdf')];
        expect(cancelQueuedUpload(rows, 'nope')).toEqual(rows);
    });
});

describe('uploadFileKey — a stable id for one picked file', () => {
    it('distinguishes two files with the same name by size and time', () => {
        const a = { name: 'a.pdf', size: 100, lastModified: 1 };
        const b = { name: 'a.pdf', size: 100, lastModified: 2 };
        expect(uploadFileKey(a)).not.toBe(uploadFileKey(b));
        expect(uploadFileKey(a)).toBe(uploadFileKey({ ...a }));
    });
});

/**
 * Track D, item 10 — pause/resume/cancel state machine.
 *
 * Pause must actually pause: the transport stops reading and sending while
 * paused, and resumes from exactly where it stopped (the manifest's durable
 * frontier already makes that safe). Cancel must actually cancel: aborting
 * the transport's AbortSignal stops bytes flowing, not just the row.
 * The gate is the pure half of that contract; accountStorage.test.ts pins
 * the transport half.
 */
describe('createPauseGate — pause really holds, resume really releases', () => {
    it('lets work through while unpaused', async () => {
        const gate = createPauseGate();
        expect(gate.isPaused).toBe(false);
        await expect(gate.waitIfPaused()).resolves.toBeUndefined();
    });

    it('holds a waiter while paused and releases it on resume', async () => {
        const gate = createPauseGate();
        gate.pause();
        expect(gate.isPaused).toBe(true);
        let released = false;
        const waiting = gate.waitIfPaused().then(() => {
            released = true;
        });
        await new Promise((r) => setTimeout(r, 10));
        expect(released).toBe(false);
        gate.resume();
        await waiting;
        expect(released).toBe(true);
        expect(gate.isPaused).toBe(false);
    });

    it('releases every waiter on resume, not just the first', async () => {
        const gate = createPauseGate();
        gate.pause();
        let count = 0;
        const waits = [gate.waitIfPaused(), gate.waitIfPaused(), gate.waitIfPaused()].map((p) =>
            p.then(() => count++)
        );
        gate.resume();
        await Promise.all(waits);
        expect(count).toBe(3);
    });

    it('an abort while waiting rejects with AbortError, promptly', async () => {
        const gate = createPauseGate();
        gate.pause();
        const ctrl = new AbortController();
        const waiting = gate.waitIfPaused(ctrl.signal);
        // The wait must NOT resolve while paused: 50 ms pass with no release.
        const outcome = await Promise.race([
            waiting.then(
                () => 'resolved',
                () => 'rejected'
            ),
            new Promise((r) => setTimeout(() => r('timeout'), 50)),
        ]);
        expect(outcome).toBe('timeout');
        ctrl.abort();
        await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('an already-aborted signal rejects at once, even while paused', async () => {
        const gate = createPauseGate();
        gate.pause();
        const ctrl = new AbortController();
        ctrl.abort();
        await expect(gate.waitIfPaused(ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('resume when not paused is a no-op, pause twice stays paused until one resume', async () => {
        const gate = createPauseGate();
        gate.resume();
        expect(gate.isPaused).toBe(false);
        gate.pause();
        gate.pause();
        gate.resume();
        expect(gate.isPaused).toBe(false);
    });
});

describe('isAbortError — only a real abort reads as a cancellation', () => {
    it('matches DOMException AbortError and plain { name } objects', () => {
        expect(isAbortError(new DOMException('Upload cancelled', 'AbortError'))).toBe(true);
        expect(isAbortError({ name: 'AbortError' })).toBe(true);
        expect(isAbortError(new Error('network down'))).toBe(false);
        expect(isAbortError(null)).toBe(false);
        expect(isAbortError(undefined)).toBe(false);
    });
});

describe('cancelUploadRow — queued AND paused rows can be dropped; running rows are removed by the abort path, not here', () => {
    const queued = (id: string, name: string): UploadState => ({ kind: 'queued', name, size: 100, id });
    const paused = (id: string, name: string): UploadState => ({ kind: 'paused', name, size: 100, id });
    const running = (name: string): UploadState => ({
        kind: 'running',
        name,
        size: 100,
        calm: { ...newCalmProgress(0), percent: 50, bytes: 50, total: 100, bytesPerSecond: 10 },
    });

    it('drops a queued row and a paused row, leaves the running row alone', () => {
        const rows = [queued('a', 'a.pdf'), paused('b', 'b.pdf'), running('c.pdf')];
        expect(cancelUploadRow(rows, 'a').map((r) => r.name)).toEqual(['b.pdf', 'c.pdf']);
        expect(cancelUploadRow(rows, 'b').map((r) => r.name)).toEqual(['a.pdf', 'c.pdf']);
        expect(rows).toHaveLength(3); // never mutates the input
    });

    it('leaves a running row in place — its removal is the transport aborting, not this list edit', () => {
        const rows = [running('c.pdf')];
        expect(cancelUploadRow(rows, 'c.pdf')).toEqual(rows);
    });

    it('is a no-op for an unknown id', () => {
        const rows = [queued('a', 'a.pdf')];
        expect(cancelUploadRow(rows, 'nope')).toEqual(rows);
    });
});

describe('paused rows count as active transfers, with their durable bytes', () => {
    const calmAt = (percent: number, bytes: number) => ({
        ...newCalmProgress(0),
        percent,
        bytes,
        total: 100,
        bytesPerSecond: 0,
    });
    it('queueTotals counts a paused row as active and keeps its bytes', () => {
        const states: UploadState[] = [
            { kind: 'paused', name: 'p.bin', size: 100, calm: calmAt(40, 40), id: 'p' },
            { kind: 'queued', name: 'q.bin', size: 100, id: 'q' },
            { kind: 'done', name: 'd.bin', size: 100, elapsedMs: 1, verifiable: true },
        ];
        expect(queueTotals(states)).toEqual({ active: 2, completed: 1, failed: 0, bytesDone: 140, bytesTotal: 300 });
    });

    it('batchSummary counts paused as still to go, sortUploads keeps paused with the active rows', () => {
        const states: UploadState[] = [
            { kind: 'done', name: 'd.bin', size: 100, elapsedMs: 1, verifiable: true },
            { kind: 'paused', name: 'p.bin', size: 100, calm: calmAt(40, 40), id: 'p' },
        ];
        expect(batchSummary(states)).toBe('1 uploaded · 1 to go');
        expect(sortUploads(states, 'status').map((s) => s.name)).toEqual(['p.bin', 'd.bin']);
        expect(sortUploads(states, 'progress').map((s) => s.name)).toEqual(['d.bin', 'p.bin']);
    });
});

describe('advanceCalm — the detail line is throttled, so "show details" stops flickering', () => {
    /**
     * Root cause (item 10b): `detail` was rebuilt on EVERY raw phase report —
     * up to ~8/s, alternating hashing/uploading with changing byte counts and
     * "logical part N/M" — so the mono detail line under a running row
     * re-laid-out several times a second. The number and the label were
     * already calm; the detail text was not. The fix holds the detail text
     * for LABEL_HOLD_MS like the label, and refreshes it at once on done.
     */
    const report = (phase: 'hashing' | 'uploading', bytes: number): PhaseProgress => ({
        phase,
        bytes,
        total: 1000,
        bytesPerSecond: 100,
        elapsedMs: 10,
        detail: `logical part 1/3`,
    });

    it('holds the detail text while reports arrive faster than the hold', () => {
        let calm = newCalmProgress(0);
        calm = advanceCalm(calm, report('hashing', 100), 0);
        const firstDetail = calm.detail;
        // A flood of reports inside the hold: bytes move, detail does not.
        for (let t = 100; t < 900; t += 100) {
            calm = advanceCalm(calm, report('uploading', 100 + t), t);
        }
        expect(calm.detail).toBe(firstDetail);
        expect(calm.bytes).toBeGreaterThan(100); // the number still moves
    });

    it('refreshes the detail once the hold elapses, and at once on done', () => {
        let calm = newCalmProgress(0);
        calm = advanceCalm(calm, report('hashing', 100), 0);
        calm = advanceCalm(calm, { ...report('uploading', 500), detail: 'logical part 2/3' }, 1000);
        expect(calm.detail).toContain('logical part 2/3');
        const held = advanceCalm(calm, { ...report('uploading', 600), detail: 'logical part 3/3' }, 1100);
        expect(held.detail).toContain('logical part 2/3');
        const done = advanceCalm(held, { phase: 'done', bytes: 1000, total: 1000, bytesPerSecond: 0, elapsedMs: 2000 }, 1150);
        expect(done.label).toBe('Done');
        expect(done.percent).toBe(100);
    });
});
