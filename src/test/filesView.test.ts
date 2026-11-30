import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    checkRename,
    decideRowAction,
    densityRowHeight,
    sharedEntries,
    detailsActivity,
    fmtBytes,
    fmtDate,
    fmtDateShort,
    globalSearch,
    moveTargets,
    moveTargetsForMany,
    planClick,
    RECLAIMS_STORAGE,
    RECENTS_CAP,
    RECENTS_GRID_LIMIT,
    RENAME_CAVEAT,
    checkNewFolder,
    crumbTrail,
    dropVerdict,
    emptyState,
    filterByQuery,
    folderFromSearch,
    purgePlan,
    recentEntries,
    searchForFolder,
    selectedEntriesIn,
    selectionActions,
    selectionAfterClick,
    selectView,
    sortEntries,
    sortEntriesBy,
    nextSort,
    nextDensity,
    storageSegments,
    starredEntries,
    syncLine,
    thumbKind,
    thumbCaptureFor,
    thumbUrlFor,
    streamGate,
    toggleStarred,
    totalsLine,
    trashPlan,
    trashPlanMany,
    uploadProgress,
} from '@/pages/filesView';
import type { IndexEntry } from '@/index/index';
import { beginManifest, bitmapSet, MANIFEST_SCHEMA_VERSION, type FileManifest } from '@/lib/fileManifest';
import type { Prober } from '@/lib/openMode';
import { validateStreamToken } from '@/lib/streamToken';

/**
 * /files shipped with no tests: the count was 214 before it and 214 after, and the
 * evidence offered in its place was every state string being present in the built
 * chunk — which is on the list of things that never counts as coverage.
 *
 * This is that coverage. None of it needs a browser, and every case here is one that
 * would misreport someone's files rather than merely look wrong: a sort that buries a
 * folder, a size that reads 0 B, an "interrupted" badge on a finished upload, or an
 * empty state shown while the listing is still loading.
 */

/** The `t` param a stream URL carries; null when the URL has none. */
function streamTokenOf(url: string): string | null {
    return new URL(url, 'http://localhost').searchParams.get('t');
}

function entry(over: Partial<IndexEntry> = {}): IndexEntry {
    return {
        id: over.id ?? crypto.randomUUID(),
        name: 'file.bin',
        parentId: null,
        kind: 'file',
        size: 1024,
        mimeType: 'application/octet-stream',
        createdAt: new Date(1_000_000).toISOString(),
        updatedAt: new Date(1_000_000).toISOString(),
        trashedAt: null,
        status: 'complete',
        durableBytes: 1024,
        contentRoot: 'a'.repeat(64),
        manifest: null,
        ...over,
    };
}

function folder(name: string, over: Partial<IndexEntry> = {}): IndexEntry {
    return entry({ kind: 'folder', name, size: 0, durableBytes: 0, contentRoot: '', ...over });
}

/** A real manifest whose bitmap can be filled part-way. */
function manifestWith(size: number, ackedParts: number): FileManifest {
    const m = beginManifest({
        id: 'm1',
        name: 'big.bin',
        mimeType: 'application/octet-stream',
        size,
        sourceLastModified: 0,
        chatId: '-1001',
    });
    let remaining = ackedParts;
    for (const part of m.parts) {
        for (let i = 0; i < part.protocolParts && remaining > 0; i++, remaining--) {
            bitmapSet(part.sentBitmap, i);
        }
    }
    return m;
}

describe('fmtBytes', () => {
    it('reports a zero-byte file as 0 B, not as unknown', () => {
        expect(fmtBytes(0)).toBe('0 B');
    });

    it('stays in bytes below 1 KiB', () => {
        expect(fmtBytes(1)).toBe('1 B');
        expect(fmtBytes(1023)).toBe('1023 B');
    });

    it('switches unit at each 1024 boundary', () => {
        expect(fmtBytes(1024)).toBe('1.00 KB');
        expect(fmtBytes(1024 * 1024)).toBe('1.00 MB');
        expect(fmtBytes(1024 * 1024 * 1024)).toBe('1.00 GB');
        expect(fmtBytes(1024 ** 4)).toBe('1.00 TB');
    });

    it('drops to one decimal at ten or more, so the column stays narrow', () => {
        expect(fmtBytes(10 * 1024)).toBe('10.0 KB');
        expect(fmtBytes(9 * 1024)).toBe('9.00 KB');
    });

    it('formats the real 2.5 GB test file recognisably', () => {
        // 2 499 363 605 / 1024^3 = 2.3277…, which is under 10 and so keeps two decimals.
        // This is the exact byte count of the flagship 2.3a/2.3b/2.3d test file, and the
        // browser renders "2.33 GB" for it.
        expect(fmtBytes(2_499_363_605)).toBe('2.33 GB');
    });

    it('labels on 1024, matching what Windows and Telegram show for the same file', () => {
        // Pinned because the alternative is defensible and someone will "fix" it: a
        // 1000-based reading of the same 2 499 363 605 bytes is 2.50 GB, and a 1024-based
        // one labelled GiB is 2.33 GiB. HCloud shows 2.33 GB — the same number and the
        // same label the OS file properties and the Telegram client show, so a user
        // comparing the two never sees a discrepancy. Settled; do not change the base.
        expect(fmtBytes(2_499_363_605)).not.toBe('2.50 GB');
        expect(fmtBytes(2_499_363_605)).toMatch(/ GB$/);
        expect(fmtBytes(1024 ** 3)).toBe('1.00 GB');
        expect(fmtBytes(1_000_000_000)).toBe('953.7 MB');
    });

    it('says unknown rather than NaN for a broken size', () => {
        expect(fmtBytes(Number.NaN)).toBe('unknown size');
        expect(fmtBytes(-1)).toBe('unknown size');
        expect(fmtBytes(Number.POSITIVE_INFINITY)).toBe('unknown size');
    });

    it('never exceeds TB, so a huge value does not fall off the unit list', () => {
        expect(fmtBytes(1024 ** 6)).toMatch(/TB$/);
    });
});

describe('fmtDate', () => {
    it('formats a just-uploaded timestamp without throwing, including the year', () => {
        const now = new Date();
        expect(fmtDate(now.toISOString())).toContain(String(now.getFullYear()));
    });

    it('says unknown date rather than rendering Invalid Date', () => {
        expect(fmtDate('not a date')).toBe('unknown date');
        expect(fmtDate('')).toBe('unknown date');
    });

    it('formats the unix epoch as a real date rather than falling back', () => {
        expect(fmtDate(new Date(0).toISOString())).not.toBe('unknown date');
    });
});

describe('fmtDateShort — date only, for narrow surfaces', () => {
    it('renders month, day and year but no time', () => {
        const out = fmtDateShort('2026-11-24T10:12:00.000Z');
        expect(out).toMatch(/Nov 24, 2026/);
        expect(out).not.toMatch(/AM|PM|:/);
    });

    it('says unknown date rather than rendering Invalid Date', () => {
        expect(fmtDateShort('not a date')).toBe('unknown date');
        expect(fmtDateShort('')).toBe('unknown date');
    });

    it('is strictly shorter than the full timestamp for the same instant', () => {
        const iso = '2026-09-15T15:21:00.000Z';
        expect(fmtDateShort(iso).length).toBeLessThan(fmtDate(iso).length);
    });
});

describe('sortEntries: folders first by name, then files newest first', () => {
    it('puts every folder above every file', () => {
        const rows = sortEntries([
            entry({ name: 'a.bin', createdAt: new Date(9_000_000).toISOString() }),
            folder('zzz'),
            entry({ name: 'b.bin' }),
            folder('aaa'),
        ]);
        expect(rows.map((r) => r.kind)).toEqual(['folder', 'folder', 'file', 'file']);
    });

    it('sorts folders by name, ignoring case', () => {
        const rows = sortEntries([folder('zebra'), folder('Apple'), folder('mango')]);
        expect(rows.map((r) => r.name)).toEqual(['Apple', 'mango', 'zebra']);
    });

    it('sorts files newest first', () => {
        const rows = sortEntries([
            entry({ name: 'old.bin', createdAt: new Date(1000).toISOString() }),
            entry({ name: 'new.bin', createdAt: new Date(9000).toISOString() }),
            entry({ name: 'mid.bin', createdAt: new Date(5000).toISOString() }),
        ]);
        expect(rows.map((r) => r.name)).toEqual(['new.bin', 'mid.bin', 'old.bin']);
    });

    it('keeps a folder above a file that shares its exact name', () => {
        const rows = sortEntries([entry({ name: 'Reports' }), folder('Reports')]);
        expect(rows.map((r) => r.kind)).toEqual(['folder', 'file']);
    });

    it('breaks a folder-name tie stably by id rather than by storage order', () => {
        const a = folder('same', { id: 'id-a' });
        const b = folder('same', { id: 'id-b' });
        expect(sortEntries([b, a]).map((r) => r.id)).toEqual(['id-a', 'id-b']);
        expect(sortEntries([a, b]).map((r) => r.id)).toEqual(['id-a', 'id-b']);
    });

    it('breaks an identical-timestamp tie stably by id', () => {
        const at = new Date(4242).toISOString();
        const a = entry({ id: 'id-a', createdAt: at });
        const b = entry({ id: 'id-b', createdAt: at });
        expect(sortEntries([b, a]).map((r) => r.id)).toEqual(['id-a', 'id-b']);
        expect(sortEntries([a, b]).map((r) => r.id)).toEqual(['id-a', 'id-b']);
    });

    it('does not mutate the array it was given', () => {
        const input = [entry({ name: 'b' }), folder('a')];
        const copy = [...input];
        sortEntries(input);
        expect(input).toEqual(copy);
    });

    it('puts a file with an unparseable date last rather than dropping it', () => {
        const rows = sortEntries([
            entry({ id: 'bad', createdAt: 'nonsense' }),
            entry({ id: 'good', createdAt: new Date(5000).toISOString() }),
        ]);
        expect(rows).toHaveLength(2);
        expect(rows.map((r) => r.id)).toContain('bad');
    });
});

describe('sortEntriesBy: folders stay on top, files obey the chosen key', () => {
    const at = (n: number) => new Date(n).toISOString();
    const rows = () => [
        entry({ id: 'f-old', name: 'old.bin', size: 10, createdAt: at(100), updatedAt: at(1000) }),
        entry({ id: 'f-new', name: 'new.bin', size: 30, createdAt: at(900), updatedAt: at(9000) }),
        folder('Zeta', { id: 'd-z', updatedAt: at(500) }),
        folder('alpha', { id: 'd-a', updatedAt: at(7000) }),
        entry({ id: 'f-mid', name: 'mid.bin', size: 20, createdAt: at(500), updatedAt: at(5000) }),
    ];

    it('keeps every folder above every file, whatever the key or direction', () => {
        const states = [
            { key: 'name', dir: 'asc' },
            { key: 'name', dir: 'desc' },
            { key: 'size', dir: 'desc' },
            { key: 'modified', dir: 'asc' },
            { key: 'kind', dir: 'desc' },
        ] as const;
        for (const state of states) {
            const kinds = sortEntriesBy(rows(), state).map((r) => r.kind);
            expect(kinds.slice(0, 2)).toEqual(['folder', 'folder']);
            expect(kinds.slice(2)).toEqual(['file', 'file', 'file']);
        }
    });

    it('sorts names both ways with a case-insensitive comparison', () => {
        expect(sortEntriesBy(rows(), { key: 'name', dir: 'asc' }).map((r) => r.name))
            .toEqual(['alpha', 'Zeta', 'mid.bin', 'new.bin', 'old.bin']);
        expect(sortEntriesBy(rows(), { key: 'name', dir: 'desc' }).map((r) => r.name))
            .toEqual(['Zeta', 'alpha', 'old.bin', 'new.bin', 'mid.bin']);
    });

    it('sorts size biggest-first by default and smallest-first on reversal', () => {
        const byId = (state: { key: 'size'; dir: 'asc' | 'desc' }) =>
            sortEntriesBy(rows(), state).filter((r) => r.kind === 'file').map((r) => r.id);
        expect(byId({ key: 'size', dir: 'desc' })).toEqual(['f-new', 'f-mid', 'f-old']);
        expect(byId({ key: 'size', dir: 'asc' })).toEqual(['f-old', 'f-mid', 'f-new']);
    });

    it('breaks a size tie by name so two zero-byte rows never swap between renders', () => {
        const a = entry({ id: 'b', name: 'beta.bin', size: 0 });
        const b = entry({ id: 'a', name: 'Alpha.bin', size: 0 });
        expect(sortEntriesBy([a, b], { key: 'size', dir: 'desc' }).map((r) => r.name))
            .toEqual(['Alpha.bin', 'beta.bin']);
    });

    it('sorts by MODIFIED using updatedAt, not createdAt', () => {
        // A file uploaded long ago and renamed today belongs at the top of "Modified".
        const untouched = entry({ id: 'u', name: 'untouched.bin', createdAt: at(900), updatedAt: at(100) });
        const edited = entry({ id: 'e', name: 'edited.bin', createdAt: at(100), updatedAt: at(900) });
        expect(sortEntriesBy([untouched, edited], { key: 'modified', dir: 'desc' }).map((r) => r.id))
            .toEqual(['e', 'u']);
    });

    it('puts an unparseable modified date last in BOTH directions', () => {
        const bad = entry({ id: 'bad', name: 'bad.bin', createdAt: 'nonsense', updatedAt: 'nonsense' });
        const good = entry({ id: 'good', name: 'good.bin', updatedAt: at(500) });
        for (const dir of ['asc', 'desc'] as const) {
            const ids = sortEntriesBy([bad, good], { key: 'modified', dir }).map((r) => r.id);
            expect(ids).toEqual(['good', 'bad']);
        }
    });

    it('groups files by kind in a stable, human order', () => {
        const image = entry({ id: 'i', name: 'pic.png', mimeType: 'image/png' });
        const video = entry({ id: 'v', name: 'clip.mp4', mimeType: 'video/mp4' });
        const audio = entry({ id: 'a', name: 'song.mp3', mimeType: 'audio/mpeg' });
        const doc = entry({ id: 'd', name: 'notes.txt', mimeType: 'text/plain' });
        const order = (dir: 'asc' | 'desc') =>
            sortEntriesBy([doc, audio, video, image], { key: 'kind', dir }).map((r) => r.id);
        expect(order('asc')).toEqual(['i', 'v', 'a', 'd']);
        expect(order('desc')).toEqual(['d', 'a', 'v', 'i']);
    });

    it('does not mutate the input and breaks exact ties by id', () => {
        const a = entry({ id: 'id-a', name: 'same.bin', size: 1 });
        const b = entry({ id: 'id-b', name: 'same.bin', size: 1 });
        const input = [b, a];
        const copy = [...input];
        expect(sortEntriesBy(input, { key: 'name', dir: 'desc' }).map((r) => r.id))
            .toEqual(['id-a', 'id-b']);
        expect(input).toEqual(copy);
    });

    it('selectView applies an explicit sort without changing its counts or summary', () => {
        const v = selectView({
            loading: false,
            failure: null,
            entries: [
                entry({ name: 'small.bin', size: 1 }),
                folder('Docs'),
                entry({ name: 'big.bin', size: 900 }),
            ],
            parentId: null,
            sort: { key: 'size', dir: 'desc' },
        });
        expect(v.kind).toBe('list');
        if (v.kind !== 'list') return;
        expect(v.entries.map((e) => e.name)).toEqual(['Docs', 'big.bin', 'small.bin']);
        expect(v.summary).toBe('1 folder · 2 files');
    });
});

describe('nextSort: clicking a header toggles, a new header picks its natural direction', () => {
    it('toggles the direction when the same key is clicked again', () => {
        expect(nextSort({ key: 'name', dir: 'asc' }, 'name')).toEqual({ key: 'name', dir: 'desc' });
        expect(nextSort({ key: 'name', dir: 'desc' }, 'name')).toEqual({ key: 'name', dir: 'asc' });
    });

    it('starts dates and sizes newest/biggest first, names and kinds A→Z', () => {
        expect(nextSort({ key: 'name', dir: 'desc' }, 'modified')).toEqual({ key: 'modified', dir: 'desc' });
        expect(nextSort({ key: 'name', dir: 'asc' }, 'size')).toEqual({ key: 'size', dir: 'desc' });
        expect(nextSort({ key: 'size', dir: 'desc' }, 'name')).toEqual({ key: 'name', dir: 'asc' });
        expect(nextSort({ key: 'name', dir: 'desc' }, 'kind')).toEqual({ key: 'kind', dir: 'asc' });
    });
});

describe('storageSegments: the bar can never claim bytes that are not there', () => {
    it('splits stored and trashed into percentages that sum to 100', () => {
        const segments = storageSegments(3 * 1024 ** 3, 1024 ** 3);
        expect(segments.map((s) => s.key)).toEqual(['stored', 'trashed']);
        expect(segments.map((s) => s.pct)).toEqual([75, 25]);
        expect(segments.reduce((sum, s) => sum + s.pct, 0)).toBe(100);
    });

    it('keeps the sum at 100 even when the thirds do not divide evenly', () => {
        const segments = storageSegments(2, 1);
        expect(segments.reduce((sum, s) => sum + s.pct, 0)).toBe(100);
        expect(segments[0].pct).toBeCloseTo(66.7, 1);
        expect(segments[1].pct).toBeCloseTo(33.3, 1);
    });

    it('omits a zero segment rather than drawing a sliver', () => {
        expect(storageSegments(500, 0).map((s) => s.key)).toEqual(['stored']);
        expect(storageSegments(0, 500).map((s) => s.key)).toEqual(['trashed']);
    });

    it('is empty for an empty drive, so the bar has nothing to misrepresent', () => {
        expect(storageSegments(0, 0)).toEqual([]);
    });

    it('treats negative, NaN and infinite values as zero', () => {
        expect(storageSegments(Number.NaN, 10)).toEqual([{ key: 'trashed', bytes: 10, pct: 100 }]);
        expect(storageSegments(-5, -5)).toEqual([]);
        expect(storageSegments(Number.POSITIVE_INFINITY, 1).every((s) => s.pct >= 0 && s.pct <= 100)).toBe(true);
    });
});

describe('uploadProgress: "interrupted" must mean bytes are actually missing', () => {
    const size = 3 * 1024 * 1024; // 3 MiB = 6 protocol parts of 512 KiB

    it('reports a complete file as not interrupted', () => {
        const p = uploadProgress(entry({ status: 'complete', durableBytes: size, size }));
        expect(p.interrupted).toBe(false);
    });

    it('reports a partly acknowledged upload as interrupted, with the durable count', () => {
        const m = manifestWith(size, 2);
        const p = uploadProgress(
            entry({ status: 'uploading', size, durableBytes: 1024 * 1024, manifest: m })
        );
        expect(p.interrupted).toBe(true);
        expect(p.ackedParts).toBe(2);
        expect(p.totalParts).toBe(6);
        expect(p.durableBytes).toBe(1024 * 1024);
    });

    it('does NOT say interrupted when every part is acknowledged but the status has not caught up', () => {
        // The window between the last acknowledgement and the finalising write. Saying
        // "interrupted" here tells the user bytes are missing when they are not.
        const m = manifestWith(size, 6);
        const p = uploadProgress(entry({ status: 'uploading', size, durableBytes: size, manifest: m }));
        expect(p.ackedParts).toBe(6);
        expect(p.totalParts).toBe(6);
        expect(p.interrupted).toBe(false);
    });

    it('reports zero acknowledged parts as interrupted with nothing durable', () => {
        const m = manifestWith(size, 0);
        const p = uploadProgress(entry({ status: 'uploading', size, durableBytes: 0, manifest: m }));
        expect(p.interrupted).toBe(true);
        expect(p.ackedParts).toBe(0);
        expect(p.durableBytes).toBe(0);
    });

    it('never marks a folder as interrupted', () => {
        expect(uploadProgress(folder('a', { status: 'uploading' })).interrupted).toBe(false);
    });

    it('falls back to the status when there is no manifest to inspect', () => {
        expect(uploadProgress(entry({ status: 'uploading', manifest: null })).interrupted).toBe(true);
        expect(uploadProgress(entry({ status: 'complete', manifest: null })).interrupted).toBe(false);
    });
});

describe('selectView: exactly one state, and never a misleading one', () => {
    it('shows loading while the listing is in flight', () => {
        const v = selectView({ loading: true, failure: null, entries: [], parentId: null });
        expect(v.kind).toBe('loading');
    });

    it('does NOT show empty while still loading', () => {
        // An empty state during a load reads as "your files are gone" to someone who
        // just uploaded one.
        const v = selectView({ loading: true, failure: null, entries: [], parentId: null });
        expect(v.kind).not.toBe('empty');
    });

    it('shows the error even when a stale list is still in hand', () => {
        const v = selectView({
            loading: false,
            failure: { stage: 'index-list', message: 'boom' },
            entries: [entry()],
            parentId: null,
        });
        expect(v.kind).toBe('error');
    });

    it('prefers the error over loading, so a failure is never hidden by a spinner', () => {
        const v = selectView({
            loading: true,
            failure: { stage: 'index-open', message: 'boom' },
            entries: [],
            parentId: null,
        });
        expect(v.kind).toBe('error');
    });

    it('names each stage with its own headline rather than one generic message', () => {
        const headlines = (['index-open', 'index-list', 'index-path'] as const).map((stage) => {
            const v = selectView({ loading: false, failure: { stage, message: 'x' }, entries: [], parentId: null });
            return v.kind === 'error' ? v.headline : '';
        });
        expect(new Set(headlines).size).toBe(3);
        expect(headlines[0]).toMatch(/index could not be opened/);
        expect(headlines[1]).toMatch(/could not be listed/);
        expect(headlines[2]).toMatch(/path could not be resolved/);
    });

    it('carries the raw message through, so the detail is not lost', () => {
        const v = selectView({
            loading: false,
            failure: { stage: 'index-open', message: 'InvalidStateError: db closed' },
            entries: [],
            parentId: null,
        });
        expect(v.kind === 'error' && v.detail).toBe('InvalidStateError: db closed');
    });

    it('words the empty state differently at the root and inside a folder', () => {
        const root = selectView({ loading: false, failure: null, entries: [], parentId: null });
        const inside = selectView({ loading: false, failure: null, entries: [], parentId: 'folder-1' });
        expect(root).toMatchObject({ kind: 'empty', title: 'No files yet' });
        expect(inside).toMatchObject({ kind: 'empty', title: 'This folder is empty' });
        expect(root.kind === 'empty' && inside.kind === 'empty' && root.detail !== inside.detail).toBe(true);
    });

    it('lists sorted entries with counts, and pluralises both', () => {
        const v = selectView({
            loading: false,
            failure: null,
            entries: [entry({ name: 'a' }), folder('z'), folder('b')],
            parentId: null,
        });
        expect(v.kind).toBe('list');
        if (v.kind !== 'list') return;
        expect(v.folders).toBe(2);
        expect(v.files).toBe(1);
        expect(v.summary).toBe('2 folders · 1 file');
        expect(v.entries.map((e) => e.name)).toEqual(['b', 'z', 'a']);
    });

    it('carries the visible bytes, so a view can state its own total instead of the account total', () => {
        const v = selectView({
            loading: false,
            failure: null,
            entries: [entry({ name: 'a', size: 1000 }), folder('z'), entry({ name: 'b', size: 2000 })],
            parentId: null,
        });
        expect(v.kind).toBe('list');
        if (v.kind !== 'list') return;
        // Folders contribute 0 — the total is the files in this view only.
        expect(v.bytes).toBe(3000);
    });

    it('a query scopes the bytes to the matches, not the whole folder', () => {
        const v = selectView({
            loading: false,
            failure: null,
            entries: [entry({ name: 'alpha', size: 1000 }), entry({ name: 'beta', size: 2000 })],
            parentId: null,
            query: 'alp',
        });
        expect(v.kind).toBe('list');
        if (v.kind !== 'list') return;
        expect(v.bytes).toBe(1000);
    });

    it('pluralises a single folder and multiple files correctly', () => {
        const v = selectView({
            loading: false,
            failure: null,
            entries: [folder('one'), entry({ name: 'a' }), entry({ name: 'b' })],
            parentId: null,
        });
        expect(v.kind === 'list' && v.summary).toBe('1 folder · 2 files');
    });

    it('a blank query changes nothing — no filtering, original summary', () => {
        const all = [entry({ name: 'a' }), folder('z')];
        for (const q of ['', '   ']) {
            const v = selectView({ loading: false, failure: null, entries: all, parentId: null, query: q });
            expect(v.kind).toBe('list');
            if (v.kind === 'list') expect(v.entries).toHaveLength(2);
        }
    });

    it('filters by case-insensitive name substring, keeping the sorted order', () => {
        const v = selectView({
            loading: false,
            failure: null,
            entries: [entry({ name: 'Report.pdf' }), entry({ name: 'clip.mp4' }), folder('Reports')],
            parentId: null,
            query: 'report',
        });
        expect(v.kind).toBe('list');
        if (v.kind !== 'list') return;
        expect(v.entries.map((e) => e.name)).toEqual(['Reports', 'Report.pdf']);
        expect(v.summary).toMatch(/2 of 3 match/);
    });

    it('matches the extension too, so "mp4" finds videos', () => {
        const v = selectView({
            loading: false,
            failure: null,
            entries: [entry({ name: 'clip.mp4' }), entry({ name: 'song.mp3' })],
            parentId: null,
            query: 'MP4',
        });
        expect(v.kind === 'list' && v.entries.map((e) => e.name)).toEqual(['clip.mp4']);
    });

    it('a query that matches nothing says NO MATCHES, never "this folder is empty"', () => {
        // The folder holds files; claiming it is empty behind a typo would read as data loss.
        const v = selectView({
            loading: false,
            failure: null,
            entries: [entry({ name: 'a' })],
            parentId: 'folder-1',
            query: 'zzz',
        });
        expect(v.kind).toBe('empty');
        if (v.kind === 'empty') {
            expect(v.title).toMatch(/No matches for "zzz"/);
            expect(v.title).not.toMatch(/empty/i);
            expect(v.detail).toMatch(/1 item in this folder/);
        }
    });
});

describe('filterByQuery', () => {
    const rows = [entry({ name: 'Holiday Photos' }), entry({ name: 'invoice.pdf' }), folder('Archive')];

    it('returns a copy, not the input array, when the query is blank', () => {
        const out = filterByQuery(rows, '   ');
        expect(out).toEqual(rows);
        expect(out).not.toBe(rows);
    });

    it('matches case-insensitively and trims the query', () => {
        expect(filterByQuery(rows, '  holiday ').map((e) => e.name)).toEqual(['Holiday Photos']);
        expect(filterByQuery(rows, 'ARCHIVE').map((e) => e.name)).toEqual(['Archive']);
    });

    it('never throws on unicode or empty input', () => {
        expect(filterByQuery(rows, '')).toHaveLength(3);
        expect(filterByQuery(rows, 'é')).toHaveLength(0);
    });
});

/* ── clicking a row ──────────────────────────────────────────────────────────── */

/** jsdom's canPlayType returns '' for everything, so the prober must be injected. */
const canPlay: Prober = () => 'probably';

function complete(name: string, mime: string, size = 3 * 1024 * 1024): FileManifest {
    const m = beginManifest({
        id: `mf-${name}`,
        name,
        mimeType: mime,
        size,
        sourceLastModified: 0,
        chatId: '-1001',
    });
    for (const part of m.parts) {
        for (let i = 0; i < part.protocolParts; i++) bitmapSet(part.sentBitmap, i);
    }
    return { ...m, status: 'complete', durableBytes: size, contentRoot: 'a'.repeat(64) };
}

function fileWith(manifest: FileManifest | null, over: Partial<IndexEntry> = {}): IndexEntry {
    return entry({
        name: manifest?.name ?? 'file.bin',
        mimeType: manifest?.mimeType ?? 'application/octet-stream',
        size: manifest?.size ?? 1024,
        durableBytes: manifest?.durableBytes ?? 1024,
        status: manifest?.status ?? 'complete',
        manifest,
        ...over,
    });
}

describe('decideRowAction: a row never starts a stream that cannot complete', () => {
    it('navigates into a folder', () => {
        const f = folder('Holiday', { id: 'fld-1' });
        expect(decideRowAction(f, canPlay)).toEqual({ kind: 'open-folder', folderId: 'fld-1' });
    });

    it('opens a finished mp4 in the viewer', () => {
        const action = decideRowAction(fileWith(complete('clip.mp4', 'video/mp4')), canPlay);
        expect(action.kind).toBe('view');
        expect(action.kind === 'view' && action.mode.kind).toBe('video');
    });

    it('addresses the file by its MANIFEST id, not the index entry id', () => {
        // The serving path looks the file up in the manifest store by that key. An index
        // entry is not required to reuse it, and a stream URL built from the wrong id is
        // a 404 the user reads as a missing file.
        const m = complete('clip.mp4', 'video/mp4');
        const action = decideRowAction(fileWith(m, { id: 'entry-id-differs' }), canPlay);
        expect(action.kind === 'view' && action.manifestId).toBe(m.id);
        expect(action.kind === 'view' && action.manifestId).not.toBe('entry-id-differs');
    });

    it('REFUSES an interrupted upload and names how far it got', () => {
        // The explicit requirement: clicking a file whose upload was interrupted must not
        // attempt a stream. The bridge would answer 409 after a Service Worker round
        // trip; the user would watch a player fail instead of reading what to do.
        const size = 3 * 1024 * 1024;
        const m = beginManifest({
            id: 'mf-part', name: 'big.bin', mimeType: 'video/mp4',
            size, sourceLastModified: 0, chatId: '-1001',
        });
        bitmapSet(m.parts[0].sentBitmap, 0);
        bitmapSet(m.parts[0].sentBitmap, 1);
        const action = decideRowAction(
            fileWith({ ...m, durableBytes: 1024 * 1024 }, { size, durableBytes: 1024 * 1024, status: 'uploading' }),
            canPlay
        );
        expect(action.kind).toBe('blocked');
        expect(action.kind === 'blocked' && action.why).toBe('incomplete');
        expect(action.kind === 'blocked' && action.detail).toContain('1.00 MB');
        expect(action.kind === 'blocked' && action.detail).toContain('2 of 6 parts');
    });

    it('does NOT claim bytes are missing when every part is acknowledged', () => {
        // The window between the last acknowledgement and the finalising write. Still
        // refused — the bridge gates on `status` — but the reason is different, and
        // saying "still uploading, bytes missing" here would be a false report.
        const size = 3 * 1024 * 1024;
        const m = complete('big.bin', 'video/mp4', size);
        const uploading = { ...m, status: 'uploading' as const };
        const action = decideRowAction(fileWith(uploading, { status: 'uploading' }), canPlay);
        expect(action.kind === 'blocked' && action.why).toBe('finalising');
        expect(action.kind === 'blocked' && action.detail).toMatch(/Nothing is missing/);
    });

    it('never returns view or download for anything the bridge would reject', () => {
        const size = 3 * 1024 * 1024;
        const m = complete('big.bin', 'video/mp4', size);
        const rejected: IndexEntry[] = [
            fileWith({ ...m, status: 'uploading' }, { status: 'uploading' }),
            fileWith({ ...m, schemaVersion: MANIFEST_SCHEMA_VERSION - 1 }),
            fileWith(null),
            fileWith(complete('empty.mp4', 'video/mp4', 0), { size: 0, durableBytes: 0 }),
        ];
        for (const e of rejected) {
            expect(decideRowAction(e, canPlay).kind).toBe('blocked');
        }
    });

    it('distinguishes all five refusals rather than collapsing them', () => {
        const size = 3 * 1024 * 1024;
        const m = complete('big.bin', 'video/mp4', size);
        const partial = beginManifest({
            id: 'p', name: 'p.mp4', mimeType: 'video/mp4', size, sourceLastModified: 0, chatId: '-1',
        });
        const whys = [
            fileWith(partial, { status: 'uploading', durableBytes: 0 }),
            fileWith({ ...m, status: 'uploading' }, { status: 'uploading' }),
            fileWith(null),
            fileWith({ ...m, schemaVersion: 1 }),
            fileWith(complete('e.mp4', 'video/mp4', 0), { size: 0 }),
        ].map((e) => {
            const a = decideRowAction(e, canPlay);
            return a.kind === 'blocked' ? a.why : 'not-blocked';
        });
        expect(whys).toEqual(['incomplete', 'finalising', 'no-manifest', 'stale-manifest', 'empty']);
        expect(new Set(whys).size).toBe(5);
    });

    it('sends an archive down the download path with a reason', () => {
        const action = decideRowAction(fileWith(complete('backup.zip', 'application/zip')), canPlay);
        expect(action.kind).toBe('download');
        expect(action.kind === 'download' && action.reason.length).toBeGreaterThan(0);
    });

    it('offers MKV rather than refusing it, whatever the browser claims', () => {
        // §22.1b: nothing is refused on the strength of a brand string. canPlayType
        // returns '' for Matroska even where playback works, so a refusal here would
        // deny a Chromium user a file that plays.
        const never: Prober = () => 'no';
        const action = decideRowAction(fileWith(complete('movie.mkv', 'video/x-matroska')), never, 'unknown');
        expect(action.kind).toBe('view');
        expect(action.kind === 'view' && action.userMessage).toMatch(/MKV/);
    });

    it('shows a text file as text', () => {
        const action = decideRowAction(fileWith(complete('notes.md', 'text/markdown')), canPlay);
        expect(action.kind === 'view' && action.mode.kind).toBe('text');
    });
});

/* ── the gate build d3a32ea did not have ─────────────────────────────────────── */

const OURS = 'http://localhost:4178/hcloud-sw.js';
const FOREIGN = 'http://localhost:4178/sw.js';
const ready = {
    workerSupported: true,
    serviceWorkerSupported: true,
    controllerScriptUrl: OURS,
};

describe('streamGate: a controller is not the same as OUR controller', () => {
    it('passes only when the controlling script is hcloud-sw.js', () => {
        expect(streamGate(ready)).toEqual({ kind: 'ready' });
    });

    it('🔴 REFUSES when a foreign service worker holds the page', () => {
        // The d3a32ea defect exactly: `public/sw.js` held scope "/", the old gate saw a
        // non-null controller and passed, and every click 404'd in 7 ms while the error
        // card said the problem was not the file or its format.
        const gate = streamGate({ ...ready, controllerScriptUrl: FOREIGN });
        expect(gate.kind).toBe('blocked');
        expect(gate.kind === 'blocked' && gate.stage).toBe('sw-foreign-worker');
        expect(gate.kind === 'blocked' && gate.reloadFixes).toBe(true);
        expect(gate.kind === 'blocked' && gate.detail).toContain('sw.js');
    });

    it('refuses when nothing controls the page at all', () => {
        const gate = streamGate({ ...ready, controllerScriptUrl: null });
        expect(gate.kind === 'blocked' && gate.stage).toBe('sw-not-controlling');
        expect(gate.kind === 'blocked' && gate.reloadFixes).toBe(true);
    });

    it('accepts our worker whatever the origin or query, and rejects a lookalike path', () => {
        for (const url of [
            'https://hcloud.example/hcloud-sw.js',
            '/hcloud-sw.js',
            'http://localhost:4178/hcloud-sw.js?v=2',
        ]) {
            expect(streamGate({ ...ready, controllerScriptUrl: url })).toEqual({ kind: 'ready' });
        }
        for (const url of ['/assets/hcloud-sw.js', '/hcloud-sw.js.map', '/sw.js', '/hcloud-swx.js']) {
            expect(streamGate({ ...ready, controllerScriptUrl: url }).kind).toBe('blocked');
        }
    });

    it('does not offer a reload for a browser that will never support it', () => {
        for (const gate of [
            streamGate({ ...ready, workerSupported: false }),
            streamGate({ ...ready, serviceWorkerSupported: false }),
        ]) {
            expect(gate.kind).toBe('blocked');
            expect(gate.kind === 'blocked' && gate.reloadFixes).toBe(false);
        }
    });

    it('reports the missing worker first, since it blocks downloads too', () => {
        const gate = streamGate({
            workerSupported: false,
            serviceWorkerSupported: false,
            controllerScriptUrl: null,
        });
        expect(gate.kind === 'blocked' && gate.stage).toBe('worker-unsupported');
    });

    it('names four distinct stages, in the X-HCloud-Stage vocabulary', () => {
        const stages = [
            streamGate({ ...ready, workerSupported: false }),
            streamGate({ ...ready, serviceWorkerSupported: false }),
            streamGate({ ...ready, controllerScriptUrl: null }),
            streamGate({ ...ready, controllerScriptUrl: FOREIGN }),
        ].map((g) => (g.kind === 'blocked' ? g.stage : 'ready'));
        expect(stages).toEqual([
            'worker-unsupported',
            'sw-unsupported',
            'sw-not-controlling',
            'sw-foreign-worker',
        ]);
        expect(new Set(stages).size).toBe(4);
    });

    it('discriminates on a string, so the blocked branch narrows without strictNullChecks', () => {
        // Guards the reason the field is `kind` and not `ok`. With `strict: false` — which
        // is what tsconfig.app.json sets — `if (!gate.ok)` does not narrow the union, and
        // the ready case would flow into code that reads `headline`.
        const gate = streamGate({ ...ready, controllerScriptUrl: null });
        expect(typeof (gate as { kind: string }).kind).toBe('string');
        expect(Object.prototype.hasOwnProperty.call(gate, 'ok')).toBe(false);
    });
});

/* ── no URL exists unless the gate is ready ──────────────────────────────────── */

describe('planClick: a stream URL cannot come into existence before the gate passes', () => {
    const openable = () => fileWith(complete('clip.mp4', 'video/mp4'));
    const notReadyGates = [
        streamGate({ ...ready, controllerScriptUrl: null }),
        streamGate({ ...ready, controllerScriptUrl: FOREIGN }),
        streamGate({ ...ready, workerSupported: false }),
        streamGate({ ...ready, serviceWorkerSupported: false }),
    ];

    it('builds both URLs for a viewable file when the gate is ready', () => {
        const plan = planClick(openable(), streamGate(ready), canPlay);
        expect(plan.kind).toBe('view');
        if (plan.kind !== 'view') return;
        // Stream URLs carry a per-request token (audit #8): the shape is
        // pinned, and the token must actually validate for this manifest.
        expect(plan.inlineUrl).toMatch(/^\/hcloud-stream\/mf-clip\.mp4\/clip\.mp4\?d=inline&t=[A-Za-z0-9_-]{22}$/);
        expect(plan.downloadUrl).toMatch(/^\/hcloud-stream\/mf-clip\.mp4\/clip\.mp4\?d=attachment&t=[A-Za-z0-9_-]{22}$/);
        expect(validateStreamToken(streamTokenOf(plan.inlineUrl), 'mf-clip.mp4')).toBe(true);
        expect(validateStreamToken(streamTokenOf(plan.downloadUrl), 'mf-clip.mp4')).toBe(true);
    });

    it('🔴 NEVER returns a URL, or a view or download plan, when the gate is not ready', () => {
        // This is the test that fails if a stream is attempted in that state. `planClick`
        // is the only thing that builds a URL, and FilesPage.tsx calls nothing else, so a
        // not-ready gate makes the request unconstructable rather than merely discouraged.
        for (const gate of notReadyGates) {
            for (const entry of [openable(), fileWith(complete('backup.zip', 'application/zip'))]) {
                const plan = planClick(entry, gate, canPlay);
                expect(plan.kind).toBe('not-ready');
                expect(JSON.stringify(plan)).not.toContain('/hcloud-stream/');
                expect(plan.kind === 'not-ready' && plan.stage.length).toBeGreaterThan(0);
            }
        }
    });

    it('carries the gate stage and the reload hint into the plan', () => {
        const plan = planClick(openable(), streamGate({ ...ready, controllerScriptUrl: FOREIGN }), canPlay);
        expect(plan.kind === 'not-ready' && plan.stage).toBe('sw-foreign-worker');
        expect(plan.kind === 'not-ready' && plan.reloadFixes).toBe(true);
    });

    it('still opens a folder when the gate is not ready — navigation needs no worker', () => {
        for (const gate of notReadyGates) {
            expect(planClick(folder('Holiday', { id: 'f1' }), gate, canPlay)).toEqual({
                kind: 'open-folder',
                folderId: 'f1',
            });
        }
    });

    it('reports the file’s own refusal ahead of the gate, because it is more specific', () => {
        // True whether or not the worker is running, and actionable either way.
        const plan = planClick(fileWith(null), streamGate({ ...ready, controllerScriptUrl: null }), canPlay);
        expect(plan.kind).toBe('blocked');
        expect(plan.kind === 'blocked' && plan.why).toBe('no-manifest');
    });

    it('FilesPage.tsx never calls the URL builder itself', () => {
        // Structural, not stylistic: on build d3a32ea the page built its own URL and fired
        // it on the strength of `controller` being non-null. If this file can build one, a
        // future edit can bypass the gate again and nothing would notice.
        const source = readFileSync('src/pages/FilesPage.tsx', 'utf8');
        expect(source).not.toMatch(/streamUrl\s*\(/);
        expect(source).not.toMatch(/['"]\/hcloud-stream\//);
        expect(source).toContain('planClick');
    });
});

/* ── Task 2b ─────────────────────────────────────────────────────────────────── */

describe('checkRename', () => {
    const e = () => fileWith(complete('report.pdf', 'application/pdf'));

    it('accepts a trimmed new name', () => {
        expect(checkRename(e(), '  quarterly.pdf  ')).toEqual({ kind: 'ok', name: 'quarterly.pdf' });
    });

    it('reports the same name as unchanged, not as an error', () => {
        expect(checkRename(e(), 'report.pdf').kind).toBe('unchanged');
        expect(checkRename(e(), '  report.pdf ').kind).toBe('unchanged');
    });

    it('rejects empty, over-long and path-separator names with a reason each', () => {
        const reasons = ['', '   ', 'a'.repeat(256), 'a/b', 'a\\b'].map((n) => {
            const r = checkRename(e(), n);
            return r.kind === 'invalid' ? r.reason : 'ACCEPTED';
        });
        expect(reasons.every((r) => r !== 'ACCEPTED')).toBe(true);
        expect(reasons[2]).toContain('256');
        expect(reasons[3]).toContain('/');
    });

    it('accepts a name at exactly the 255-character limit', () => {
        expect(checkRename(e(), 'a'.repeat(255)).kind).toBe('ok');
    });

    it('accepts non-Latin names and emoji, which the index also allows', () => {
        expect(checkRename(e(), 'रिपोर्ट.pdf').kind).toBe('ok');
        expect(checkRename(e(), '📄 report.pdf').kind).toBe('ok');
    });

    it('states on screen that the stored copy keeps the original filename', () => {
        expect(RENAME_CAVEAT).toMatch(/stored copy/);
        expect(RENAME_CAVEAT).toMatch(/original name/);
    });

    it('no longer claims a rebuild would undo the rename', () => {
        // 🔴 THE ASSERTION EXISTS BECAUSE THE OLD WORDING WAS TRUE AND BECAME FALSE. Before
        // Task 2.4 a rebuild really did restore the uploaded name; now a rename is an oplog
        // entry and is replayed. A caveat that outlives the limitation it describes tells
        // the user their data is fragile when it is not.
        expect(RENAME_CAVEAT).not.toMatch(/restore the old name/);
        expect(RENAME_CAVEAT).toMatch(/survives clearing this browser/);
    });
});

describe('moveTargets: a cycle is never offered', () => {
    const tree = () => {
        const a = folder('Alpha', { id: 'a', parentId: null });
        const b = folder('Beta', { id: 'b', parentId: 'a' });
        const c = folder('Gamma', { id: 'c', parentId: 'b' });
        const d = folder('Delta', { id: 'd', parentId: null });
        return { a, b, c, d, all: [a, b, c, d] };
    };

    it('🔴 excludes the folder itself and every descendant', () => {
        const { a, all } = tree();
        const ids = moveTargets(a, all).map((t) => t.id);
        expect(ids).not.toContain('a');
        expect(ids).not.toContain('b');
        expect(ids).not.toContain('c');
        expect(ids).toContain('d');
    });

    it('excludes the current parent, because moving there does nothing', () => {
        const { b, all } = tree();
        const ids = moveTargets(b, all).map((t) => t.id);
        expect(ids).not.toContain('a');
        expect(ids).toContain('d');
    });

    it('offers the root only when the entry is not already there', () => {
        const { b, d, all } = tree();
        expect(moveTargets(b, all).some((t) => t.id === null)).toBe(true);
        expect(moveTargets(d, all).some((t) => t.id === null)).toBe(false);
    });

    it('lets a file move anywhere except its current folder', () => {
        const { all } = tree();
        const file = fileWith(complete('x.mp4', 'video/mp4'), { id: 'f1', parentId: 'b' });
        const ids = moveTargets(file, all).map((t) => t.id);
        expect(ids).toEqual(expect.arrayContaining([null, 'a', 'c', 'd']));
        expect(ids).not.toContain('b');
    });

    it('survives a pre-existing cycle in the stored tree instead of hanging', () => {
        // Defensive: the index refuses to create one, but a corrupted store must not
        // freeze the page. Without the visited set this recurses until the stack dies.
        const x = folder('X', { id: 'x', parentId: 'y' });
        const y = folder('Y', { id: 'y', parentId: 'x' });
        expect(() => moveTargets(x, [x, y])).not.toThrow();
    });

    it('indents by depth so a deep folder is distinguishable from a sibling', () => {
        const { d, all } = tree();
        const targets = moveTargets(d, all);
        const gamma = targets.find((t) => t.id === 'c');
        const alpha = targets.find((t) => t.id === 'a');
        expect(alpha!.depth).toBeLessThan(gamma!.depth);
    });
});

describe('trashPlan and totalsLine: never claim space came back', () => {
    it('🔴 says the bytes stay in private storage and nothing is destroyed', () => {
        const plan = trashPlan(fileWith(complete('big.mp4', 'video/mp4')), 7000);
        expect(plan.detail).toMatch(/stay in your private storage/);
        expect(plan.detail).toMatch(/frees no storage/);
        expect(plan.confirmLabel).toBe('Move to Trash');
    });

    it('never uses the word "permanently", which nothing here can deliver', () => {
        const plan = trashPlan(fileWith(complete('big.mp4', 'video/mp4')), 7000);
        for (const text of [plan.headline, plan.detail, plan.confirmLabel]) {
            expect(text.toLowerCase()).not.toContain('permanent');
            expect(text.toLowerCase()).not.toContain('forever');
        }
    });

    it('says a folder takes its contents with it', () => {
        const plan = trashPlan(folder('Holiday'), 7000);
        expect(plan.headline).toMatch(/everything in it/);
        expect(plan.detail).toMatch(/everything inside it/);
    });

    it('reports the undo window in seconds', () => {
        expect(trashPlan(folder('x'), 7000).undoSeconds).toBe(7);
    });

    it('🔴 reports trashed bytes separately and says they are not reclaimed', () => {
        const line = totalsLine({ files: 3, folders: 1, bytes: 1024, trashedBytes: 2_499_363_605, uploading: 0 });
        expect(line.stored).toBe('1.00 KB stored');
        expect(line.trashed).toContain('2.33 GB');
        expect(line.trashed).toMatch(/not reclaimed/);
    });

    it('says so explicitly when the Trash is empty, rather than omitting the line', () => {
        // An absent line reads as "there is nothing held back"; that must be stated, not
        // inferred from silence.
        expect(totalsLine({ files: 1, folders: 0, bytes: 10, trashedBytes: 0, uploading: 0 }).trashed)
            .toBe('nothing in Trash');
    });

    it('a 0 B trashed folder is not "nothing in Trash" — the count decides, not the bytes', () => {
        // Batch 4I integration (item 6): a trashed folder holds 0 B, so the
        // bytes-only reading said the Trash was empty while the Trash badge
        // showed (1). With counts present, the folder counts.
        const line = totalsLine({
            files: 1,
            folders: 0,
            bytes: 10,
            trashedBytes: 0,
            uploading: 0,
            trashedFiles: 0,
            trashedFolders: 1,
        });
        expect(line.trashed).not.toBe('nothing in Trash');
        expect(line.trashed).toMatch(/1 item/);
        expect(line.trashed).toMatch(/not reclaimed/);
    });

    it('never repeats "in Trash" — the header already says it', () => {
        // Batch 4I integration (item 6): the Trash header read "2 items in
        // Trash · 7.80 KB in Trash". The trashed string carries the bytes and
        // the not-reclaimed warning, never the location.
        const line = totalsLine({
            files: 3,
            folders: 1,
            bytes: 1024,
            trashedBytes: 7800,
            uploading: 0,
            trashedFiles: 1,
            trashedFolders: 1,
        });
        expect(line.trashed).toContain('7.62 KB');
        expect(line.trashed).not.toContain('in Trash');
        expect(line.trashed).toMatch(/not reclaimed/);
    });

    it('pluralises counts and mentions unfinished uploads only when there are some', () => {
        expect(totalsLine({ files: 1, folders: 1, bytes: 0, trashedBytes: 0, uploading: 0 }).counts)
            .toBe('1 file · 1 folder');
        expect(totalsLine({ files: 2, folders: 3, bytes: 0, trashedBytes: 0, uploading: 0 }).counts)
            .toBe('2 files · 3 folders');
        expect(totalsLine({ files: 0, folders: 0, bytes: 0, trashedBytes: 0, uploading: 0 }).uploading).toBeNull();
        expect(totalsLine({ files: 0, folders: 0, bytes: 0, trashedBytes: 0, uploading: 2 }).uploading)
            .toBe('2 uploads unfinished');
    });
});


describe('checkNewFolder: the page chooses nothing', () => {
    const siblings = [
        folder('Movies', { id: 'd1', parentId: null }),
        folder('Deleted', { id: 'd2', parentId: null, trashedAt: '2026-01-01T00:00:00.000Z' }),
    ];

    it('accepts a clean name and trims it', () => {
        expect(checkNewFolder('  Holiday  ', siblings)).toEqual({ kind: 'ok', name: 'Holiday', warning: null });
    });

    it('refuses the names assertName would throw on', () => {
        // A page calling createFolder with these would surface a raw throw.
        expect(checkNewFolder('', siblings).kind).toBe('invalid');
        expect(checkNewFolder('   ', siblings).kind).toBe('invalid');
        expect(checkNewFolder('a/b', siblings).kind).toBe('invalid');
        expect(checkNewFolder('a\\b', siblings).kind).toBe('invalid');
        expect(checkNewFolder('x'.repeat(256), siblings).kind).toBe('invalid');
    });

    it('accepts 255 characters exactly, the documented ceiling', () => {
        expect(checkNewFolder('x'.repeat(255), siblings).kind).toBe('ok');
    });

    it('warns about a duplicate rather than refusing it', () => {
        // The index permits it; a person cannot tell them apart. Refusing would invent a
        // constraint the data model does not have.
        const r = checkNewFolder('movies', siblings);
        expect(r.kind).toBe('ok');
        if (r.kind !== 'ok') return;
        expect(r.warning).toMatch(/already has something called/);
    });

    it('ignores a trashed folder when checking for a duplicate', () => {
        const r = checkNewFolder('Deleted', siblings);
        expect(r.kind).toBe('ok');
        if (r.kind !== 'ok') return;
        expect(r.warning).toBeNull();
    });

    it('accepts unicode and emoji, like rename does', () => {
        expect(checkNewFolder('रिपोर्ट', siblings).kind).toBe('ok');
        expect(checkNewFolder('📁 Trips', siblings).kind).toBe('ok');
    });
});

describe('the folder lives in the URL', () => {
    it('round-trips a folder id', () => {
        expect(folderFromSearch(searchForFolder('abc-123'))).toBe('abc-123');
    });

    it('treats the root as the ABSENCE of the parameter, never an empty value', () => {
        // Invariant 4: '' matches no folder query. A `?folder=` that round-tripped to ''
        // would show an empty list at the root and look like every file had vanished.
        expect(searchForFolder(null)).toBe('');
        expect(folderFromSearch('')).toBeNull();
        expect(folderFromSearch('?folder=')).toBeNull();
    });

    it('encodes an id that needs it', () => {
        const id = 'a b&c=d';
        expect(folderFromSearch(searchForFolder(id))).toBe(id);
    });

    it('ignores other parameters', () => {
        expect(folderFromSearch('?x=1&folder=f2&y=3')).toBe('f2');
    });
});

describe('crumbTrail', () => {
    it('always starts at My Files, and marks it current at the root', () => {
        const trail = crumbTrail([]);
        expect(trail).toEqual([{ id: null, name: 'My Files', current: true }]);
    });

    it('marks only the last segment current', () => {
        const a = folder('Movies', { id: 'a' });
        const b = folder('Action', { id: 'b', parentId: 'a' });
        const trail = crumbTrail([a, b]);
        expect(trail.map((c) => c.name)).toEqual(['My Files', 'Movies', 'Action']);
        expect(trail.map((c) => c.current)).toEqual([false, false, true]);
    });
});

describe('selection', () => {
    const order = ['a', 'b', 'c', 'd', 'e'];

    it('a plain click replaces the selection and sets the anchor', () => {
        const r = selectionAfterClick(new Set(['a', 'b']), 'a', 'd', 'none', order);
        expect([...r.selected]).toEqual(['d']);
        expect(r.anchor).toBe('d');
    });

    it('ctrl-click toggles without clearing', () => {
        let r = selectionAfterClick(new Set(['a']), 'a', 'c', 'toggle', order);
        expect([...r.selected].sort()).toEqual(['a', 'c']);
        r = selectionAfterClick(r.selected, r.anchor, 'a', 'toggle', order);
        expect([...r.selected]).toEqual(['c']);
    });

    it('shift-click selects the visible range, in either direction', () => {
        const down = selectionAfterClick(new Set(['b']), 'b', 'd', 'range', order);
        expect([...down.selected]).toEqual(['b', 'c', 'd']);
        const up = selectionAfterClick(new Set(['d']), 'd', 'b', 'range', order);
        expect([...up.selected]).toEqual(['b', 'c', 'd']);
    });

    it('keeps the anchor put, so re-ranging does not walk the selection', () => {
        const first = selectionAfterClick(new Set(['b']), 'b', 'd', 'range', order);
        expect(first.anchor).toBe('b');
        const second = selectionAfterClick(first.selected, first.anchor, 'c', 'range', order);
        expect([...second.selected]).toEqual(['b', 'c']);
    });

    it('falls back to a single selection when there is no anchor', () => {
        const r = selectionAfterClick(new Set(), null, 'c', 'range', order);
        expect([...r.selected]).toEqual(['c']);
    });

    it('describes what the toolbar may do', () => {
        const f = entry({ id: 'f1', name: 'a.mp4' });
        const d = folder('Docs', { id: 'd1' });
        expect(selectionActions([])).toMatchObject({ count: 0, canRename: false, canTrash: false });
        expect(selectionActions([f])).toMatchObject({ count: 1, downloadable: 1, canRename: true, label: 'a.mp4' });
        expect(selectionActions([f, d])).toMatchObject({
            count: 2,
            downloadable: 1, // a folder has no bytes
            canRename: false,
            label: '2 items selected',
        });
    });
});

describe('purgePlan: hard delete really reclaims (§16 closed 2026-11-06)', () => {
    it('RECLAIMS_STORAGE is on — purge deletes the stored data before the record', () => {
        expect(RECLAIMS_STORAGE).toBe(true);
        const plan = purgePlan([entry({ name: 'a.mp4' })]);
        expect(plan.reclaimsStorage).toBe(true);
        expect(plan.body).toMatch(/deletes the stored data from your storage/);
        expect(plan.body).not.toMatch(/does NOT free/);
        expect(plan.title).toMatch(/forever/);
    });

    it('still has the conservative wording behind the flag, for a transport that cannot delete', () => {
        const plan = purgePlan([entry({ name: 'a.mp4' })], false);
        expect(plan.reclaimsStorage).toBe(false);
        expect(plan.body).toMatch(/does NOT free up storage/);
        expect(plan.body).toMatch(/cannot delete it yet/);
        expect(plan.title).toMatch(/forever/);
    });

    it('warns that a folder takes its contents with it', () => {
        expect(purgePlan([folder('Docs')]).body).toMatch(/Everything inside/);
        expect(purgePlan([entry({ name: 'a' })]).body).not.toMatch(/Everything inside/);
    });

    it('counts a multi-selection', () => {
        expect(purgePlan([entry({ name: 'a' }), entry({ name: 'b' })]).title).toMatch(/2 items/);
    });
});

describe('emptyState', () => {
    it('says something different, and actionable, for each case', () => {
        expect(emptyState('root').detail).toMatch(/Upload files/);
        expect(emptyState('folder', 'Movies').title).toBe('Movies is empty');
        expect(emptyState('trash').title).toMatch(/Trash is empty/);
        expect(emptyState('loading').title).toMatch(/Loading/);
        // Never the same text twice — a blank page and a generic one are the same defect.
        const titles = ['root', 'folder', 'trash', 'loading'].map((k) => emptyState(k as never).title);
        expect(new Set(titles).size).toBe(4);
    });
});

describe('dropVerdict: a drag can never orphan a subtree', () => {
    const tree = () => {
        const a = folder('Alpha', { id: 'a', parentId: null });
        const b = folder('Beta', { id: 'b', parentId: 'a' });
        const c = folder('Gamma', { id: 'c', parentId: 'b' });
        const f = entry({ id: 'f', name: 'x.mp4', parentId: null });
        return [a, b, c, f];
    };

    it('accepts a file dropped on a folder', () => {
        const v = dropVerdict(['f'], tree()[0], tree());
        expect(v.kind).toBe('ok');
        if (v.kind !== 'ok') return;
        expect(v.targetId).toBe('a');
        expect(v.label).toMatch(/Move 1 item to "Alpha"/);
    });

    it('accepts a drop on the root', () => {
        const v = dropVerdict(['f'], null, tree());
        expect(v.kind).toBe('ok');
        if (v.kind !== 'ok') return;
        expect(v.targetId).toBeNull();
        expect(v.label).toMatch(/My Files/);
    });

    it('refuses a folder dropped into its own descendant', () => {
        // Alpha into Gamma, which is Alpha's grandchild: both would leave the tree.
        const v = dropVerdict(['a'], tree()[2], tree());
        expect(v.kind).toBe('refused');
        if (v.kind !== 'refused') return;
        expect(v.reason).toMatch(/inside itself/);
    });

    it('refuses a folder dropped onto itself', () => {
        expect(dropVerdict(['a'], tree()[0], tree()).kind).toBe('refused');
    });

    it('refuses a drop onto a file', () => {
        const v = dropVerdict(['a'], tree()[3], tree());
        expect(v.kind).toBe('refused');
        if (v.kind !== 'refused') return;
        expect(v.reason).toMatch(/not a folder/);
    });

    it('refuses an empty drag', () => {
        expect(dropVerdict([], tree()[0], tree()).kind).toBe('refused');
    });

    it('counts a multi-item move in the label', () => {
        const v = dropVerdict(['f', 'b'], tree()[0], tree());
        // 'b' is already inside Alpha, but moving it there again is legal and idempotent.
        expect(v.kind).toBe('ok');
        if (v.kind !== 'ok') return;
        expect(v.label).toMatch(/Move 2 items/);
    });
});

describe('moveTargetsForMany: a destination legal for all, or not offered', () => {
    /**
     * Alpha ▸ Beta ▸ Gamma, plus a loose file at the root.
     *
     * The case that matters is a MIXED selection: a destination that is fine for the file
     * can be illegal for the folder dragged alongside it. Offering it would let half the
     * move succeed and leave the pair split across a subtree detached from the root.
     */
    const a = () => folder('Alpha', { id: 'a', parentId: null });
    const b = () => folder('Beta', { id: 'b', parentId: 'a' });
    const c = () => folder('Gamma', { id: 'c', parentId: 'b' });
    const tree = () => [a(), b(), c()];

    it('matches moveTargets exactly for a single entry', () => {
        const one = entry({ id: 'f', parentId: null });
        expect(moveTargetsForMany([one], tree())).toEqual(moveTargets(one, tree()));
    });

    it('is empty for an empty selection, rather than offering the whole tree', () => {
        expect(moveTargetsForMany([], tree())).toEqual([]);
    });

    it('🔴 never offers a destination inside a folder that is itself being moved', () => {
        // Alpha and a root file, together. Beta and Gamma are under Alpha, so moving the
        // pair into either would detach Alpha's subtree — legal for the file, fatal for
        // the folder, and therefore not offered at all.
        const targets = moveTargetsForMany([a(), entry({ id: 'f', parentId: null })], tree());
        const ids = targets.map((t) => t.id);
        expect(ids).not.toContain('a');
        expect(ids).not.toContain('b');
        expect(ids).not.toContain('c');
    });

    it('offers a folder that is legal for every member', () => {
        // Two loose files: Alpha, Beta and Gamma are all legal for both.
        const targets = moveTargetsForMany(
            [entry({ id: 'f1', parentId: null }), entry({ id: 'f2', parentId: null })],
            tree()
        );
        expect(targets.map((t) => t.id)).toEqual(expect.arrayContaining(['a', 'b', 'c']));
    });

    it('keeps the root only when it is legal for every member', () => {
        // One file is already at the root, so the root is a no-op for it and excluded.
        const targets = moveTargetsForMany(
            [entry({ id: 'f1', parentId: null }), entry({ id: 'f2', parentId: 'a' })],
            tree()
        );
        expect(targets.map((t) => t.id)).not.toContain(null);
    });

    it('offers the root when every member is somewhere else', () => {
        const targets = moveTargetsForMany(
            [entry({ id: 'f1', parentId: 'a' }), entry({ id: 'f2', parentId: 'b' })],
            tree()
        );
        expect(targets.map((t) => t.id)).toContain(null);
    });
});

describe('selectedEntriesIn', () => {
    it('returns the selected rows in the order they are shown, not set order', () => {
        const rows = [entry({ id: '1' }), entry({ id: '2' }), entry({ id: '3' })];
        // Insertion order deliberately reversed: the answer must follow the list.
        expect(selectedEntriesIn(rows, new Set(['3', '1'])).map((e) => e.id)).toEqual(['1', '3']);
    });

    it('ignores ids that are not in the list', () => {
        const rows = [entry({ id: '1' })];
        expect(selectedEntriesIn(rows, new Set(['1', 'gone'])).map((e) => e.id)).toEqual(['1']);
    });

    it('is empty for an empty selection', () => {
        expect(selectedEntriesIn([entry({ id: '1' })], new Set())).toEqual([]);
    });
});

describe('trashPlanMany', () => {
    it('defers to trashPlan for a single item, so one wording lives in one place', () => {
        const one = entry({ name: 'report.pdf' });
        expect(trashPlanMany([one], 10_000)).toEqual(trashPlan(one, 10_000));
    });

    it('counts the items and the folders among them', () => {
        const plan = trashPlanMany([entry({ name: 'a' }), folder('Movies'), folder('Docs')], 10_000);
        expect(plan.headline).toMatch(/3 items/);
        expect(plan.detail).toMatch(/2 of them are folders/);
        expect(plan.confirmLabel).toBe('Move 3 items to Trash');
    });

    it('🔴 never claims storage was freed, however many items are going', () => {
        // Trash is a soft delete, so the bytes stay until a purge. A multi-item wording is
        // exactly where "freed 12 GB" would be tempting and wrong.
        const plan = trashPlanMany([entry({ name: 'a' }), entry({ name: 'b' })], 10_000);
        expect(plan.detail).toMatch(/frees no storage/);
        expect(plan.detail).not.toMatch(/permanently|freed|reclaim/i);
    });

    it('reports the undo window in seconds', () => {
        expect(trashPlanMany([entry({ name: 'a' }), entry({ name: 'b' })], 10_000).undoSeconds).toBe(10);
    });
});

describe('FilesPage routes every drive decision through this module', () => {
    /**
     * Structural, like the stream-URL test above, and for the same reason: "the component
     * is careful" is not a property anything can check. These are the decisions that were
     * written and tested here precisely because getting them wrong costs the user data — a
     * cycle that detaches a subtree, a wording that claims storage was freed, a sort order
     * a shift-range is computed against.
     */
    const source = readFileSync('src/pages/FilesPage.tsx', 'utf8');

    it('makes no ordering or formatting decision of its own', () => {
        // A sort in the page is a second source of truth for the visible order, and
        // `selectionAfterClick` resolves a shift-range against that order.
        expect(source).not.toMatch(/\.sort\(/);
        expect(source).not.toMatch(/localeCompare/);
        expect(source).not.toMatch(/toFixed|toLocaleString/);
    });

    it('calls the tested decision for every destructive or structural action', () => {
        for (const fn of [
            'dropVerdict',
            'moveTargetsForMany',
            'trashPlanMany',
            'purgePlan',
            'emptyState',
            'crumbTrail',
            'selectionAfterClick',
            'selectionActions',
            'selectedEntriesIn',
            'nextSort',
            // Batch 4I integration (item 7): 'storageSegments' was on this
            // list because the sidebar rendered its percentages — there is
            // no quota, so the percentages were fake and the sidebar no
            // longer calls it. The function itself stays in filesView.ts
            // with its unit tests below; it is uncalled in production now.
        ]) {
            expect(source).toContain(fn);
        }
    });

    it('wires the details pane without touching the row double-click', () => {
        // P5: the pane opens from an Info action and the I key, closes on
        // Escape, and follows navigation — and the row's double-click still
        // opens the file, because the pane never wraps the rows.
        expect(source).toContain('DetailsPane');
        expect(source).toContain('detailsActivity');
        expect(source).toContain('setDetailsEntry');
        expect(source).toContain("Details for ${entry.name} (I)");
        expect(source).toContain("onDoubleClick={() => void activate(entry)}");
    });

    it('navigates Drive-order Home / Starred / Shared / Files with a Recents grid', () => {
        // P3: the sidebar and the mobile bottom nav share the same order; the
        // list rendering is shared by Files, Starred and Shared through
        // displayView, and Home adds the Recents grid + quick-access chips.
        for (const token of [
            "setNavView('home')",
            "setNavView('starred')",
            "setNavView('shared')",
            "setNavView('files')",
            'starredView',
            'sharedView',
            'displayView',
            'recentEntries(allEntries',
            'RECENTS_GRID_LIMIT',
            // Round 3: the `hc-recents` section moved into RecentsGrid — the
            // page renders the component, the component owns the class.
            'RecentsGrid',
            'hc-chips',
            'toggleStarred(prev, entry.id)',
            // Round 3: the star toggle left the inline row button for the ⋯
            // menu, where it is a menuitemcheckbox — same state, new surface.
            'checked: starred.has(entry.id)',
        ]) {
            expect(source).toContain(token);
        }
        // Trash is not a bottom-nav item any more (page-head button + sidebar).
        const bottomNav = source.slice(source.indexOf('hc-bottom-nav'));
        expect(bottomNav).not.toContain('setShowTrash(true)');
    });

    it('toggles row density and keeps touch at 56px (research Top 10 #5)', () => {
        // The control lives with the view toggle (there is no sort menu in
        // this build — sorting is via column headers), and the CSS pins
        // compact to 44px on desktop and 56px under a coarse pointer.
        expect(source).toContain('data-density={density}');
        expect(source).toContain('nextDensity(d)');
        expect(source).toContain('hcloud-density-v1');
        expect(source).toContain('Density: {density');
        const css = readFileSync('src/index.css', 'utf8');
        expect(css).toContain('.hc-app[data-density="compact"] .hc-file-row { min-height: 44px; }');
        expect(css).toContain('@media (pointer: coarse)');
        expect(css).toContain('.hc-app[data-density="compact"] .hc-file-row { min-height: 56px; }');
    });

    it('opens a CmdK palette with Jump to folder first (P6)', () => {
        expect(source).toContain('CommandPalette');
        expect(source).toContain('cmdkOpen');
        expect(source).toContain("setCmdkOpen((v) => !v)");
        expect(source).toContain("e.metaKey || e.ctrlKey");
        expect(source).toContain('Search all files and folders');
    });

    it('runs the transfer manager: header totals, sort, pause, queued cancel, confirm-on-close', () => {
        // P4: the tray header is queueHeaderLine over queueTotals (never the
        // old batchSummary), rows sort through sortUploads, a queued row can
        // be cancelled by id, a running row cancels through the transport
        // AbortSignal (Track D item 10a) and pauses through its gate, the
        // queue pause waits on the run's own signal, rows keep stable keys
        // across re-sorts (flicker fix), and closing the tab mid-upload asks first.
        for (const token of [
            'queueHeaderLine(queueTotals(uploads), fmtBytes)',
            'sortUploads(uploads, queueSort)',
            'cancelQueuedUpload(prev, id)',
            'cancelUploadRow(prev, id)',
            'cancelledUploadIds.current.has(uploadFileKey(file))',
            'waitForResume(controls.abort.signal)',
            'signal: controls.abort.signal',
            'pauseGate: controls.gate',
            'isAbortError(err)',
            'key={u.id ?? u.name}',
            'resumeQueue()',
            "addEventListener('beforeunload'",
            'hc-upload-minibar',
            'fabSheetOpen',
            'aria-label="Add files or folders"',
        ]) {
            expect(source).toContain(token);
        }
        expect(source).not.toContain('batchSummary(uploads)');
        // The FAB sheet has at most 4 actions (research Top 10 #8).
        const sheet = source.slice(source.indexOf('aria-label="Add"'));
        expect((sheet.match(/btn-sm-ghost justify-start/g) || []).length).toBe(4);
    });

    it('serves a stream only with a live token for that manifest (audit #8)', () => {
        // streamUrl mints the token; serveRange validates it before any
        // manifest/Telegram work; trashing revokes the file's tokens.
        const bridge = readFileSync('src/lib/streamBridge.ts', 'utf8');
        const url = readFileSync('src/lib/streamUrl.ts', 'utf8');
        expect(url).toContain('mintStreamToken(manifest.id)');
        expect(bridge).toContain('validateStreamToken(parsed.token, parsed.id)');
        expect(bridge).toContain("'auth',");
        expect(bridge).toContain('401,');
        expect(source).toContain('revokeStreamTokens(id)');
    });

    it('renders the premium shell: a real view switch, an honest storage breakdown, and live confirmations', () => {
        // Each is a visible promise to the user, so each is structural rather than
        // something a screenshot of the happy path could prove. The storage bar
        // is gone (it read as a full quota with no quota): the sidebar now
        // states the composition — Stored / Trash with values — instead.
        expect(source).toContain('data-view');
        expect(source).toContain('hc-storage-breakdown');
        expect(source).not.toContain('hc-storage-bar');
        expect(source).toContain('Toast');
        expect(source).toContain('aria-live');
    });

    it('still funnels every destructive operation (invariant 6)', () => {
        expect(source).toContain('destructiveFunnel.request');
    });

    it('opens on double-click and moves on drag, so neither is only a claim', () => {
        expect(source).toContain('onDoubleClick');
        expect(source).toContain('draggable');
        // Touch has no double-click worth waiting for; a tap must open.
        expect(source).toContain('pointerType');
    });
});

/* ── row thumbnails ────────────────────────────────────────────────────────── */

describe('syncLine: cross-device sync evidence, never a false "synced"', () => {
    const at = '2026-11-06T21:44:00.000Z';

    it('says nothing has been exchanged yet when nothing has happened — never a bare "synced"', () => {
        const line = syncLine({ connected: true, pending: 0, lastSyncAt: null, arrivedFromChannel: 0, error: null });
        expect(line).toMatch(/nothing has been exchanged/);
        expect(line).not.toContain('Synced with your storage');
        expect(line).not.toMatch(/all changes synced/);
        // and no clock time is invented
        expect(line).not.toMatch(/ at /);
    });

    it('never nags about the pending queue while connected — a queued op is the batching window, not an unsaved change (round 3, item 9)', () => {
        // Before the first sync, with changes owed: no "not yet synced", no queue size.
        const beforeFirst = syncLine({ connected: true, pending: 3, lastSyncAt: null, arrivedFromChannel: 0, error: null });
        expect(beforeFirst).toMatch(/nothing has been exchanged/);
        expect(beforeFirst).not.toMatch(/not yet synced/);
        expect(beforeFirst).not.toContain('3');
        // While syncing, with changes owed: same — the line says Syncing, nothing else.
        const syncing = syncLine({ connected: true, pending: 2, lastSyncAt: null, arrivedFromChannel: 0, error: null, syncing: true });
        expect(syncing).toMatch(/Syncing with your storage/);
        expect(syncing).not.toMatch(/not yet synced/);
        // After a sync, with changes owed: arrivals are named, the queue is not —
        // and a queue on its own never claims "all changes synced" either.
        const synced = syncLine({ connected: true, pending: 2, lastSyncAt: at, arrivedFromChannel: 3, error: null });
        expect(synced).toContain('3 changes arrived from your other devices');
        expect(synced).not.toMatch(/not yet synced/);
        expect(synced).not.toMatch(/all changes synced/);
    });

    it('says "Syncing…" while a reconcile is running — never "Synced", even with a stale last sync', () => {
        const syncing = syncLine({ connected: true, pending: 0, lastSyncAt: null, arrivedFromChannel: 0, error: null, syncing: true });
        expect(syncing).toMatch(/Syncing with your storage/);
        expect(syncing).not.toContain('Synced with your storage');
        expect(syncing).not.toMatch(/ at /);
        // A previous sync does not make the current reconcile "synced".
        const resyncing = syncLine({ connected: true, pending: 0, lastSyncAt: at, arrivedFromChannel: 2, error: null, syncing: true });
        expect(resyncing).toMatch(/Syncing with your storage/);
        expect(resyncing).not.toContain('Synced with your storage');
        expect(resyncing).not.toContain('arrived from your other device');
    });

    it('names the arrival count from other devices', () => {
        const line = syncLine({ connected: true, pending: 2, lastSyncAt: at, arrivedFromChannel: 3, error: null });
        expect(line).toContain('3 changes arrived from your other devices');
        expect(line).toContain('at ');
    });

    it('singularises correctly', () => {
        const line = syncLine({ connected: true, pending: 1, lastSyncAt: at, arrivedFromChannel: 1, error: null });
        expect(line).toContain('1 change arrived from your other device');
        // and NOT the plural forms
        expect(line).not.toContain('devices');
        expect(line).not.toContain('changes arrived');
    });

    it('local-only is stated as local-only, with the queue size when ops are owed', () => {
        const off = syncLine({ connected: false, pending: 4, lastSyncAt: null, arrivedFromChannel: 0, error: 'no session' });
        expect(off).toMatch(/Local only/);
        expect(off).toContain('4 changes queued');
        const offEmpty = syncLine({ connected: false, pending: 0, lastSyncAt: null, arrivedFromChannel: 0, error: null });
        expect(offEmpty).toMatch(/Local only/);
        expect(offEmpty).not.toContain('queued');
    });
});

describe('thumbKind', () => {
    it('classifies folders, images, videos, audio and the rest', () => {
        expect(thumbKind(folder('Docs'))).toBe('folder');
        expect(thumbKind(fileWith(complete('pic.png', 'image/png')))).toBe('image');
        expect(thumbKind(fileWith(complete('clip.mp4', 'video/mp4')))).toBe('video');
        expect(thumbKind(fileWith(complete('song.mp3', 'audio/mpeg')))).toBe('audio');
        expect(thumbKind(entry({ name: 'report.pdf', mimeType: 'application/pdf' }))).toBe('file');
    });

    it('classifies by EXTENSION when the stored MIME is generic', () => {
        // Windows leaves File.type empty for .mkv; the stored MIME can be the
        // generic octet-stream, and the extension is what saves the row.
        expect(thumbKind(entry({ name: 'movie.mkv', mimeType: 'application/octet-stream' }))).toBe('video');
        expect(thumbKind(entry({ name: 'photo.heic', mimeType: '' }))).toBe('image');
    });

    it('an interrupted upload has no bytes to thumbnail, so it gets the glyph', () => {
        const m = manifestWith(4 * 1024 * 1024, 3); // partial bitmap
        const e = fileWith(m, { name: 'big.mp4', mimeType: 'video/mp4', status: 'uploading' });
        expect(thumbKind(e)).toBe('file');
    });
});

describe('thumbUrlFor', () => {
    const gate = streamGate(ready);

    it('returns the inline URL for a viewable image when the gate is ready', () => {
        // The URL carries the MANIFEST id (mf-<name> from the complete() helper).
        const e = fileWith(complete('pic.png', 'image/png', 50 * 1024), { id: 'img-1' });
        const url = thumbUrlFor(e, gate, canPlay);
        expect(url).toMatch(/^\/hcloud-stream\/mf-pic\.png\/pic\.png\?d=inline&t=[A-Za-z0-9_-]{22}$/);
        expect(validateStreamToken(streamTokenOf(url), 'mf-pic.png')).toBe(true);
    });

    it('🔴 video rows return NO URL: a row must never open its own media stream', () => {
        // Competition, not style. A video row used to mount a metadata-only <video>
        // pointed at the file's own stream URL, so a folder of N videos fired N
        // concurrent full-bridge reads through the one page client — and opening a
        // file queued behind the very thumbnails it had asked for, worst for long
        // files. The only element allowed to open a video's stream is the player.
        // Images keep their thumbnail: an <img> read is bounded and small.
        const e = fileWith(complete('clip.mp4', 'video/mp4'), { id: 'vid-1' });
        expect(thumbUrlFor(e, gate, canPlay)).toBeNull();
    });

    it('returns null for folders, audio, docs and anything not viewable', () => {
        expect(thumbUrlFor(folder('Docs'), gate, canPlay)).toBeNull();
        expect(thumbUrlFor(fileWith(complete('song.mp3', 'audio/mpeg')), gate, canPlay)).toBeNull();
        expect(thumbUrlFor(entry({ name: 'r.pdf', mimeType: 'application/pdf', manifest: complete('r.pdf', 'application/pdf') }), gate, canPlay)).toBeNull();
    });

    it('returns null when the gate is not ready — the tile falls back to the glyph, never a broken image', () => {
        const e = fileWith(complete('pic.png', 'image/png'), { id: 'img-2' });
        const blocked = streamGate({ ...ready, controllerScriptUrl: FOREIGN });
        expect(thumbUrlFor(e, blocked, canPlay)).toBeNull();
    });

    it('never hands back a download URL — a thumbnail streams inline only', () => {
        const e = fileWith(complete('clip.webm', 'video/webm'), { id: 'vid-2' });
        const url = thumbUrlFor(e, gate, () => 'probably');
        expect(url === null || url.includes('d=inline')).toBe(true);
        expect(url === null || !url.includes('attachment')).toBe(true);
    });
});

describe('recentEntries — Recents grid (research D-2026-11-27-K)', () => {
    const at = (n: number) => new Date(n).toISOString();
    it('returns files most-recently-updated first, files only', () => {
        const rows = [
            entry({ id: 'old', name: 'old.pdf', updatedAt: at(1000) }),
            folder('Docs', { id: 'd', updatedAt: at(99999) }),
            entry({ id: 'new', name: 'new.pdf', updatedAt: at(9000) }),
            entry({ id: 'mid', name: 'mid.pdf', updatedAt: at(5000) }),
        ];
        expect(recentEntries(rows).map((e) => e.id)).toEqual(['new', 'mid', 'old']);
    });

    it('caps the grid at 8 and the Recents list at 1,000 (Box cap)', () => {
        const rows = Array.from({ length: 1200 }, (_, i) =>
            entry({ id: `f${i}`, name: `f${i}.bin`, updatedAt: at(1000 + i) })
        );
        expect(recentEntries(rows)).toHaveLength(8);
        expect(recentEntries(rows, { limit: 1000 })).toHaveLength(1000);
        expect(RECENTS_CAP).toBe(1000);
        expect(RECENTS_GRID_LIMIT).toBe(8);
    });

    it('an unparseable date parks last, never first', () => {
        const rows = [
            entry({ id: 'bad', name: 'bad.bin', updatedAt: 'nonsense' }),
            entry({ id: 'good', name: 'good.bin', updatedAt: at(5000) }),
        ];
        expect(recentEntries(rows).map((e) => e.id)).toEqual(['good', 'bad']);
    });

    it('a trashed file is never recent — Trash is where it lives now (Batch 4G)', () => {
        const rows = [
            entry({ id: 'live', name: 'live.pdf', updatedAt: at(9000) }),
            entry({
                id: 'trashed',
                name: 'trashed.pdf',
                updatedAt: at(99999),
                trashedAt: at(99999),
            }),
        ];
        expect(recentEntries(rows).map((e) => e.id)).toEqual(['live']);
    });
});

describe('globalSearch — search every folder, not just this one (audit #12)', () => {
    const at = (n: number) => new Date(n).toISOString();
    const all = [
        entry({ id: 'a', name: 'report.pdf', parentId: null, updatedAt: at(1000) }),
        entry({ id: 'b', name: 'Report final.pdf', parentId: 'f1', updatedAt: at(9000) }),
        entry({ id: 'c', name: 'photo.jpg', parentId: 'f1', updatedAt: at(5000) }),
        folder('Reports', { id: 'f1', parentId: null, updatedAt: at(8000) }),
    ];
    it('finds matches in subfolders, grouped folders first', () => {
        const out = globalSearch(all, 'report');
        expect(out.map((e) => e.id)).toEqual(['f1', 'b', 'a']);
    });

    it('ranks an exact-name match above a recent partial match (Drive ranking)', () => {
        const out = globalSearch(all, 'report.pdf');
        expect(out[0].id).toBe('a');
    });

    it('is case-insensitive and returns nothing for a blank query', () => {
        expect(globalSearch(all, 'REPORT').length).toBe(3);
        expect(globalSearch(all, '  ')).toEqual([]);
        expect(globalSearch(all, 'zzz')).toEqual([]);
    });
});

describe('density — Drive Comfortable/Compact (research D-2026-11-27-B/I)', () => {
    it('Comfortable is 56 px, Compact is 44 px on desktop', () => {
        expect(densityRowHeight('comfortable', false)).toBe(56);
        expect(densityRowHeight('compact', false)).toBe(44);
    });

    it('touch always stays 56 px, whatever the density setting', () => {
        expect(densityRowHeight('compact', true)).toBe(56);
        expect(densityRowHeight('comfortable', true)).toBe(56);
    });

    it('the toggle flips between the two densities only', () => {
        expect(nextDensity('comfortable')).toBe('compact');
        expect(nextDensity('compact')).toBe('comfortable');
    });
});

describe('starred — local-only starring (no server, no index change)', () => {
    it('toggles one id at a time and never mutates the input set', () => {
        const start = new Set(['a']);
        const added = toggleStarred(start, 'b');
        expect([...added].sort()).toEqual(['a', 'b']);
        expect([...start]).toEqual(['a']);
        expect([...toggleStarred(added, 'a')]).toEqual(['b']);
    });

    it('starredEntries keeps only starred, still in drive order', () => {
        const rows = [entry({ id: 'a' }), entry({ id: 'b' }), entry({ id: 'c' })];
        expect(starredEntries(rows, new Set(['c', 'a'])).map((e) => e.id)).toEqual(['a', 'c']);
    });
});

describe('detailsActivity — the Activity tab lists only what the app knows (no invented history)', () => {
    it('lists creation, modification and share events, newest first', () => {
        const e = entry({
            id: 'f1',
            name: 'a.pdf',
            createdAt: '2026-11-20T10:00:00.000Z',
            updatedAt: '2026-11-22T10:00:00.000Z',
        });
        const shares = [
            {
                token: 't1',
                entryId: 'f1',
                createdAt: '2026-11-23T10:00:00.000Z',
                revokedAt: null,
                expiresAt: '2026-12-23T10:00:00.000Z',
                views: 2,
                downloads: 0,
                passwordSalt: null,
            },
        ];
        const events = detailsActivity(e, shares);
        expect(events.map((v) => v.label)).toEqual([
            // fmtDate renders in the runner's local timezone (the app shows the
            // user their own local time), so the expected label is built from
            // the same formatter instead of a hardcoded UTC rendering — a
            // hardcoded "10:00 AM" only passed when the runner was in UTC and
            // failed in IST (03:30 PM). The ordering and label shape are what
            // this test pins, not one timezone's rendering.
            `Share link created — expires ${fmtDate('2026-12-23T10:00:00.000Z')}`,
            'File modified',
            'File created',
        ]);
        expect(events[0].at).toBe('2026-11-23T10:00:00.000Z');
    });

    it('skips a modification event when nothing changed since creation', () => {
        const e = entry({ createdAt: '2026-11-20T10:00:00.000Z', updatedAt: '2026-11-20T10:00:00.000Z' });
        expect(detailsActivity(e, []).map((v) => v.label)).toEqual(['File created']);
    });

    it('records a revocation as its own event', () => {
        const e = entry({ id: 'f1', createdAt: '2026-11-20T10:00:00.000Z', updatedAt: '2026-11-20T10:00:00.000Z' });
        const shares = [
            {
                token: 't1',
                entryId: 'f1',
                createdAt: '2026-11-21T10:00:00.000Z',
                revokedAt: '2026-11-24T10:00:00.000Z',
                expiresAt: null,
                views: 0,
                downloads: 0,
                passwordSalt: null,
            },
        ];
        expect(detailsActivity(e, shares).map((v) => v.label)).toEqual([
            'Share link revoked',
            'Share link created',
            'File created',
        ]);
    });
});

describe('selectView empty override — Starred/Shared get their own honest empty copy', () => {
    it('uses the override when the list is empty', () => {
        const v = selectView({
            loading: false,
            failure: null,
            entries: [],
            parentId: null,
            empty: { title: 'Nothing starred yet', detail: 'Tap the star on any file to pin it here.' },
        });
        expect(v.kind).toBe('empty');
        if (v.kind === 'empty') {
            expect(v.title).toBe('Nothing starred yet');
            expect(v.detail).toBe('Tap the star on any file to pin it here.');
        }
    });

    it('ignores the override when there are entries', () => {
        const v = selectView({
            loading: false,
            failure: null,
            entries: [entry({ name: 'a.pdf' })],
            parentId: null,
            empty: { title: 'Nothing starred yet', detail: 'Tap the star.' },
        });
        expect(v.kind).toBe('list');
    });

    it('keeps the default empty copy without an override', () => {
        const v = selectView({ loading: false, failure: null, entries: [], parentId: null });
        expect(v.kind).toBe('empty');
        if (v.kind === 'empty') expect(v.title).toBe('No files yet');
    });
});

describe('sharedEntries — the Shared view lists only entries with a live link', () => {
    const NOW = Date.parse('2026-11-27T12:00:00.000Z');
    const share = (over: Record<string, unknown>) => ({
        token: 't',
        entryId: 'f1',
        createdAt: '2026-11-20T10:00:00.000Z',
        revokedAt: null,
        expiresAt: '2026-12-20T10:00:00.000Z',
        views: 0,
        downloads: 0,
        passwordSalt: null,
        ...over,
    });
    it('keeps an entry with an active share and drops the rest', () => {
        const all = [entry({ id: 'f1' }), entry({ id: 'f2' })];
        expect(sharedEntries(all, [share({ entryId: 'f1' })], NOW).map((e) => e.id)).toEqual(['f1']);
    });
    it('drops revoked and expired shares', () => {
        const all = [entry({ id: 'f1' }), entry({ id: 'f2' }), entry({ id: 'f3' })];
        const shares = [
            share({ token: 'a', entryId: 'f1', revokedAt: '2026-11-26T10:00:00.000Z' }),
            share({ token: 'b', entryId: 'f2', expiresAt: '2026-11-26T10:00:00.000Z' }),
            share({ token: 'c', entryId: 'f3' }),
        ];
        expect(sharedEntries(all, shares, NOW).map((e) => e.id)).toEqual(['f3']);
    });
    it('ignores shares for entries that no longer exist', () => {
        expect(sharedEntries([], [share({ entryId: 'gone' })], NOW)).toEqual([]);
    });
});

describe('thumbCaptureFor — video posters and PDF first pages, same gate as every stream', () => {
    /**
     * Track D, real thumbnails. Images already get a real thumbnail from
     * thumbUrlFor; video and PDF rows get a CAPTURE request instead: the
     * stream URL the player would use, handed to the thumbnail service
     * (one capture at a time, visible rows only, cached per file). The row
     * itself still never mounts a media element — the service owns the one
     * detached element. Audio keeps its glyph: no meaningful visual
     * thumbnail exists for sound.
     */
    const gate = streamGate(ready);

    it('hands a finished mp4 its inline stream URL for a poster capture', () => {
        const cap = thumbCaptureFor(fileWith(complete('clip.mp4', 'video/mp4')), gate, canPlay);
        expect(cap).not.toBeNull();
        expect(cap?.kind).toBe('video');
        expect(cap?.entryId).toBeDefined();
        expect(cap?.url).toMatch(/^\/hcloud-stream\/mf-clip\.mp4\/clip\.mp4\?d=inline&t=[A-Za-z0-9_-]{22}$/);
        expect(validateStreamToken(streamTokenOf(cap!.url), 'mf-clip.mp4')).toBe(true);
    });

    it('hands a finished PDF its inline stream URL for a first-page capture', () => {
        const cap = thumbCaptureFor(fileWith(complete('doc.pdf', 'application/pdf')), gate, canPlay);
        expect(cap).not.toBeNull();
        expect(cap?.kind).toBe('pdf');
        expect(cap?.url).toMatch(/^\/hcloud-stream\/mf-doc\.pdf\/doc\.pdf\?d=inline&t=/);
    });

    it('returns null for images (thumbUrlFor already covers them), audio, folders and plain files', () => {
        expect(thumbCaptureFor(fileWith(complete('pic.png', 'image/png')), gate, canPlay)).toBeNull();
        expect(thumbCaptureFor(fileWith(complete('song.mp3', 'audio/mpeg')), gate, canPlay)).toBeNull();
        expect(thumbCaptureFor(folder('Docs'), gate, canPlay)).toBeNull();
        expect(thumbCaptureFor(fileWith(complete('notes.txt', 'text/plain')), gate, canPlay)).toBeNull();
        expect(thumbCaptureFor(fileWith(complete('backup.zip', 'application/zip')), gate, canPlay)).toBeNull();
    });

    it('returns null when the file cannot stream — interrupted, no manifest, gate not ready', () => {
        const uploading = fileWith(complete('clip.mp4', 'video/mp4'), { status: 'uploading' });
        expect(thumbCaptureFor(uploading, gate, canPlay)).toBeNull();
        expect(thumbCaptureFor(fileWith(null), gate, canPlay)).toBeNull();
        const notReady = streamGate({ ...ready, controllerScriptUrl: null });
        expect(thumbCaptureFor(fileWith(complete('clip.mp4', 'video/mp4')), notReady, canPlay)).toBeNull();
        expect(thumbCaptureFor(fileWith(complete('doc.pdf', 'application/pdf')), notReady, canPlay)).toBeNull();
    });

    it('classifies a PDF by extension when the stored MIME is generic', () => {
        const cap = thumbCaptureFor(
            fileWith(complete('doc.pdf', 'application/octet-stream')),
            gate,
            canPlay
        );
        expect(cap?.kind).toBe('pdf');
    });
});
